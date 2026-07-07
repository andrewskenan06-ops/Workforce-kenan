// Payroll API
//
// GET  → list payroll runs
// POST → create run, process via Check.com, check status

import { NextRequest, NextResponse } from 'next/server';
import { getSession, getEmployeeSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import { sql } from '@/lib/db';
import {
  createPayrollRun,
  createCheckPayroll,
  getCheckPayrollStatus,
  syncEmployeeToCheck,
} from '@/lib/workforce/payroll';
import { getEstimatedPayStubs } from '@/lib/workforce/pay-stub-estimator';

export async function GET(req: NextRequest) {
  // Prefer the employee cookie so this works for the employee portal even
  // when the user isn't signed in to the staff side. Falls back to staff for
  // the admin payroll-runs view below.
  const session = (await getEmployeeSession()) ?? (await getSession());
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const ctx = await requireTenantContext(session);
  const { searchParams } = new URL(req.url);

  // Employee: own pay stubs
  if (session.role === 'employee' || session.employeeId) {
    const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
    if (!employee) return NextResponse.json({ error: 'No employee record' }, { status: 404 });

    // Employee identity for the earnings statement header.
    const employeeMeta = {
      name: [employee.first_name, employee.last_name].filter(Boolean).join(' '),
      id: employee.employee_number ?? null,
    };

    // Native pay stubs (workforce_pay_stubs) — empty for tenants still on
    // external payroll. Fall back to the NetSuite paycheck mirror, then to
    // an estimate computed from clock + PTO data so the page is never empty.
    const native = (await sql`
      SELECT ps.*, pr.period_start, pr.period_end, pr.pay_date, pr.run_number
      FROM workforce_pay_stubs ps
      JOIN workforce_payroll_runs pr ON pr.id = ps.payroll_run_id
      WHERE ps.tenant_id = ${ctx.tenant.id} AND ps.employee_id = ${employee.id}
      ORDER BY pr.pay_date DESC
      LIMIT 20
    `) as Array<unknown>;

    // In-progress estimate for the current pay period. Used to prepend a
    // "this week" tile so every employee sees their running pay regardless
    // of whether they also have historical NetSuite paychecks. Errors here
    // are swallowed — the page should never go blank because the estimator
    // hit a snag for one employee.
    let currentWeekStub: unknown | null = null;
    try {
      const ests = await getEstimatedPayStubs(ctx.tenant.id, {
        id: employee.id,
        hire_date: employee.hire_date,
        pay_rate: employee.pay_rate,
        pay_type: employee.pay_type,
      }, { count: 1 });
      currentWeekStub = ests[0] ?? null;
    } catch (err) {
      console.warn('[payroll] current-week estimate failed:', err);
    }

    if (native.length > 0) {
      return NextResponse.json({
        stubs: prependCurrentWeek(native, currentWeekStub),
        source: 'native',
        employee: employeeMeta,
      });
    }

    const nsId = (employee as { netsuite_id?: string | null }).netsuite_id ?? null;
    if (nsId) {
      const nsStubs = await assemblePaycheckStubs(nsId, employee.id);
      if (nsStubs.length > 0) {
        return NextResponse.json({
          stubs: prependCurrentWeek(nsStubs, currentWeekStub),
          source: 'netsuite_mirror',
          employee: employeeMeta,
        });
      }
    }

    // Final fallback: estimate from CLS clock + PTO data.
    const estimated = await getEstimatedPayStubs(ctx.tenant.id, {
      id: employee.id,
      hire_date: employee.hire_date,
      pay_rate: employee.pay_rate,
      pay_type: employee.pay_type,
    });
    return NextResponse.json({ stubs: estimated, source: 'estimated', employee: employeeMeta });
  }

  // Admin: payroll runs
  const status = searchParams.get('status');
  const runs = status
    ? await sql`
        SELECT * FROM workforce_payroll_runs
        WHERE tenant_id = ${ctx.tenant.id} AND status = ${status}
        ORDER BY pay_date DESC LIMIT 20
      `
    : await sql`
        SELECT * FROM workforce_payroll_runs
        WHERE tenant_id = ${ctx.tenant.id}
        ORDER BY pay_date DESC LIMIT 20
      `;

  return NextResponse.json({ runs });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const ctx = await requireTenantContext();
  const body = await req.json();
  const { action } = body;
  const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);

  // Create payroll run from approved timesheets
  if (action === 'create') {
    if (!body.period_start || !body.period_end || !body.pay_date) {
      return NextResponse.json({ error: 'period_start, period_end, pay_date required' }, { status: 400 });
    }
    try {
      const result = await createPayrollRun(
        ctx.tenant.id,
        body.period_start,
        body.period_end,
        body.pay_date,
        employee?.id ?? ctx.userId
      );
      return NextResponse.json(result, { status: 201 });
    } catch (err: unknown) {
      return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
    }
  }

  // Process payroll through Check.com
  if (action === 'process') {
    if (!body.payroll_run_id) return NextResponse.json({ error: 'payroll_run_id required' }, { status: 400 });
    const result = await createCheckPayroll(ctx.tenant.id, body.payroll_run_id);
    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  }

  // Check payroll status from Check.com
  if (action === 'check_status') {
    if (!body.payroll_run_id) return NextResponse.json({ error: 'payroll_run_id required' }, { status: 400 });
    const result = await getCheckPayrollStatus(ctx.tenant.id, body.payroll_run_id);
    return NextResponse.json(result);
  }

  // Sync employee to Check.com
  if (action === 'sync_employee') {
    if (!body.employee_id) return NextResponse.json({ error: 'employee_id required' }, { status: 400 });
    const result = await syncEmployeeToCheck(ctx.tenant.id, body.employee_id);
    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  }

  // Approve payroll run (sets status, creates GL journal entry reference)
  if (action === 'approve') {
    if (!body.payroll_run_id) return NextResponse.json({ error: 'payroll_run_id required' }, { status: 400 });
    const rows = await sql`
      UPDATE workforce_payroll_runs SET
        status = 'approved', approved_by = ${employee?.id ?? ctx.userId}, approved_at = NOW(), updated_at = NOW()
      WHERE tenant_id = ${ctx.tenant.id} AND id = ${body.payroll_run_id} AND status = 'draft'
      RETURNING *
    `;
    if (!(rows as any[]).length) return NextResponse.json({ error: 'Run not found or not draft' }, { status: 404 });
    return NextResponse.json({ run: (rows as any[])[0] });
  }

  return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
}

// ── Helpers ────────────────────────────────────────────────────────

/**
 * Prepend the in-progress current-week estimate to a list of historical
 * stubs IF that period isn't already represented. Without this, employees
 * with NetSuite paycheck history never see their "this week" running tile.
 *
 * Drops the estimate when the most recent historical stub's period already
 * covers today (the period is paid / in-flight on NS's side, no reason to
 * also estimate it).
 */
function prependCurrentWeek(stubs: unknown[], currentWeek: unknown | null): unknown[] {
  if (!currentWeek) return stubs;
  const today = new Date().toISOString().slice(0, 10);
  const getPeriod = (s: unknown): { start: string; end: string } | null => {
    if (!s || typeof s !== 'object') return null;
    const r = s as { period_start?: unknown; period_end?: unknown };
    const start = r.period_start instanceof Date ? r.period_start.toISOString().slice(0, 10) : typeof r.period_start === 'string' ? r.period_start.slice(0, 10) : null;
    const end = r.period_end instanceof Date ? r.period_end.toISOString().slice(0, 10) : typeof r.period_end === 'string' ? r.period_end.slice(0, 10) : null;
    if (!start || !end) return null;
    return { start, end };
  };
  for (const s of stubs) {
    const p = getPeriod(s);
    if (p && p.start <= today && p.end >= today) return stubs; // already covered
  }
  return [currentWeek, ...stubs];
}


interface PaycheckLine {
  batch_number: string | null;
  check_date: string;
  payroll_item: string | null;
  payroll_item_type: string | null;
  hours: string | null;
  amount: string | null;
  period_start_date: string | null;
  period_ending_date: string | null;
}

/**
 * Build pay-stub-shaped objects from the NetSuite paycheck mirror table.
 * Groups line items by (batch_number, check_date) and rolls them up into
 * the shape the /employee/pay UI expects.
 */
async function assemblePaycheckStubs(netsuiteId: string, employeeId: number) {
  const lines = (await sql`
    SELECT batch_number, check_date, payroll_item, payroll_item_type,
           hours, amount, period_start_date, period_ending_date
    FROM paycheck
    WHERE employee_internal_id = ${netsuiteId}
    ORDER BY check_date DESC
    LIMIT 2000
  `) as unknown as PaycheckLine[];

  // Group by (batch_number, check_date) — that's what defines a paystub.
  type Group = { lines: PaycheckLine[]; period_start: string | null; period_end: string | null };
  const groups = new Map<string, Group>();
  for (const ln of lines) {
    const key = `${ln.batch_number ?? 'na'}|${ln.check_date}`;
    if (!groups.has(key)) {
      groups.set(key, {
        lines: [],
        period_start: ln.period_start_date,
        period_end: ln.period_ending_date,
      });
    }
    groups.get(key)!.lines.push(ln);
  }

  // Per-line earnings / net by calendar year + check date, so each stub can
  // carry a real "year to date" figure (sum of this calendar year's pay up to
  // and including that check) instead of the UI summing whatever stubs loaded.
  const ytdLines = lines.map((ln) => {
    const dt = new Date(ln.check_date as unknown as string | Date);
    const type = (ln.payroll_item_type || '').toLowerCase();
    const item = (ln.payroll_item || '').toLowerCase();
    const amt = ln.amount ? parseFloat(ln.amount) : 0;
    return {
      year: dt.getFullYear(),
      ms: dt.getTime(),
      earn: type === 'earning' ? amt : 0,
      net: item === 'net pay' ? -amt : 0,
    };
  });

  // Assemble stubs from the 20 most recent groups (chronological by check_date desc).
  // check_date arrives as a JS Date from neon (typed as string in PaycheckLine,
  // but the driver returns Date objects). Coerce to epoch millis for sorting.
  const sorted = [...groups.entries()]
    .sort(([, a], [, b]) => {
      const ad = new Date(a.lines[0].check_date as unknown as string | Date).getTime();
      const bd = new Date(b.lines[0].check_date as unknown as string | Date).getTime();
      return bd - ad;
    })
    .slice(0, 20);

  return sorted.map(([key, g], idx) => {
    const checkDate = g.lines[0].check_date;
    // YTD as-of this check: this calendar year's pay through this check date.
    const stubDt = new Date(checkDate as unknown as string | Date);
    const stubYear = stubDt.getFullYear();
    const stubMs = stubDt.getTime();
    let ytdGross = 0;
    let ytdNet = 0;
    const ytdCheckMs = new Set<number>();
    for (const e of ytdLines) {
      if (e.year === stubYear && e.ms <= stubMs) {
        ytdGross += e.earn;
        ytdNet += e.net;
        ytdCheckMs.add(e.ms);
      }
    }
    let regularPay = 0;
    let regularHours = 0;
    let overtimePay = 0;
    let overtimeHours = 0;
    let otherPay = 0;
    let totalEarnings = 0;
    // NetSuite stores both employee- and employer-side tax legs in the same
    // paycheck table. Anything ending in "Company" plus the unemployment /
    // admin-assessment taxes are paid by the employer and should NOT appear
    // on an employee-facing stub.
    const isEmployerTax = (name: string) => {
      const n = name.toLowerCase();
      return /\bcompany\b/.test(n)
        || n.includes('unemployment')
        || n.includes('futa')
        || n.includes('suta')
        || n.includes('administrative assessment');
    };

    // Aggregate by description so duplicate journal-entry legs collapse
    // into one row (e.g. two "Medicare Employee" lines → one line).
    const taxAgg = new Map<string, { type: string; description: string; employee_amount: number }>();
    const dedAgg = new Map<string, { type: string; description: string; employee_amount: number }>();
    let totalDeductions = 0;
    let totalTaxes = 0;
    let netPay = 0;

    for (const ln of g.lines) {
      const amt = ln.amount ? parseFloat(ln.amount) : 0;
      const hrs = ln.hours ? parseFloat(ln.hours) : 0;
      const itemName = (ln.payroll_item || '').toLowerCase();
      const type = (ln.payroll_item_type || '').toLowerCase();

      if (type === 'earning') {
        totalEarnings += amt;
        if (itemName.includes('overtime') || itemName.includes('ot ')) {
          overtimePay += amt;
          overtimeHours += hrs;
        } else if (itemName.includes('hourly') || itemName.includes('regular') || itemName.includes('driver') || itemName.includes('salary')) {
          regularPay += amt;
          regularHours += hrs;
        } else {
          otherPay += amt;
        }
      } else if (type === 'deduction') {
        totalDeductions += -amt; // amounts are stored negative for deductions
        const desc = ln.payroll_item || 'Deduction';
        const prev = dedAgg.get(desc);
        if (prev) prev.employee_amount += Math.abs(amt);
        else dedAgg.set(desc, {
          type: itemName.includes('garnish') ? 'garnishment' : itemName.includes('insurance') ? 'health' : itemName.includes('401') ? 'retirement' : 'deduction',
          description: desc,
          employee_amount: Math.abs(amt),
        });
      } else if (type === 'tax') {
        if (isEmployerTax(ln.payroll_item || '')) continue;
        totalTaxes += -amt;
        const desc = ln.payroll_item || 'Tax';
        const prev = taxAgg.get(desc);
        if (prev) prev.employee_amount += Math.abs(amt);
        else taxAgg.set(desc, {
          type: 'tax',
          description: desc,
          employee_amount: Math.abs(amt),
        });
      } else if ((ln.payroll_item || '').toLowerCase() === 'net pay') {
        netPay = -amt; // net pay stored as negative
      }
    }

    const taxes = [...taxAgg.values()];
    const deductions = [...dedAgg.values()];

    // Fallback when net pay row isn't present — derive it.
    if (netPay === 0 && totalEarnings > 0) {
      netPay = totalEarnings - totalDeductions - totalTaxes;
    }

    return {
      id: `ns-${key}-${idx}`,
      payroll_run_id: 0,
      period_start: g.period_start,
      period_end: g.period_end,
      pay_date: checkDate,
      run_number: g.lines[0].batch_number ?? '',
      regular_hours: Math.round(regularHours * 100) / 100,
      overtime_hours: Math.round(overtimeHours * 100) / 100,
      regular_pay: Math.round(regularPay * 100) / 100,
      overtime_pay: Math.round(overtimePay * 100) / 100,
      other_pay: Math.round(otherPay * 100) / 100,
      gross_pay: Math.round(totalEarnings * 100) / 100,
      deductions,
      taxes,
      total_deductions: Math.round(totalDeductions * 100) / 100,
      total_taxes: Math.round(totalTaxes * 100) / 100,
      net_pay: Math.round(netPay * 100) / 100,
      benefits_summary: [],
      ytd_gross: Math.round(ytdGross * 100) / 100,
      ytd_net: ytdNet !== 0 ? Math.round(ytdNet * 100) / 100 : null,
      ytd_periods: ytdCheckMs.size,
      pdf_url: null,
      _source: 'netsuite_mirror',
      employee_id: employeeId,
    };
  });
}
