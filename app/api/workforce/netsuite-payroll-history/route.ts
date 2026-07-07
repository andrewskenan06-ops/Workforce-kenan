// Admin NetSuite paycheck history.
//
// GET /api/workforce/netsuite-payroll-history
//   ?view=employees                                 → list of employees with NS paychecks (+ counts)
//   ?view=checks&employee_id=N&start=YYYY-MM-DD&end=YYYY-MM-DD
//                                                    → one row per (batch_number, check_date) with gross/net/hours
//   ?view=lines&employee_id=N&batch=...&check_date=YYYY-MM-DD
//                                                    → full line-item breakdown for one check
//   ?view=ytd&employee_id=N&year=YYYY                → YTD totals by payroll_item
//   ?view=type_summary&employee_id=N&start=...&end=...
//                                                    → totals grouped by payroll_item_type, in range
//
// Tenant-scoped via workforce_employees.netsuite_id.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { sql } from '@/lib/db';

function normalize(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee' || session.employeeId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext(session);
  const body = await req.json().catch(() => ({}));
  if (body.action !== 'backfill_employee_links') {
    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  }

  const employees = (await sql`
    SELECT id, first_name, last_name, preferred_name, netsuite_display_name, netsuite_id
    FROM workforce_employees
    WHERE tenant_id = ${ctx.tenant.id} AND netsuite_id IS NULL
  `) as Array<{
    id: number; first_name: string; last_name: string;
    preferred_name: string | null; netsuite_display_name: string | null;
    netsuite_id: string | null;
  }>;

  const paycheckPeople = (await sql`
    SELECT DISTINCT employee, employee_internal_id
    FROM paycheck
    WHERE employee_internal_id IS NOT NULL AND employee IS NOT NULL
  `) as Array<{ employee: string; employee_internal_id: string }>;

  // index: normalized-name → set of internal ids
  const nameToIds = new Map<string, Set<string>>();
  for (const p of paycheckPeople) {
    const k = normalize(p.employee);
    if (!k) continue;
    if (!nameToIds.has(k)) nameToIds.set(k, new Set());
    nameToIds.get(k)!.add(p.employee_internal_id);
  }

  const candidatesFor = (e: typeof employees[number]): string[] => {
    const tries = new Set<string>();
    const first = e.first_name || '';
    const last = e.last_name || '';
    const pref = e.preferred_name || '';
    if (e.netsuite_display_name) tries.add(normalize(e.netsuite_display_name));
    tries.add(normalize(`${first} ${last}`));
    if (pref) tries.add(normalize(`${pref} ${last}`));
    // Also tolerate names with middle initials in paycheck table:
    // match any paycheck name whose first/last tokens equal ours.
    const hits: string[] = [];
    for (const t of tries) {
      const ids = nameToIds.get(t);
      if (ids) for (const id of ids) hits.push(id);
    }
    if (hits.length === 0 && first && last) {
      const f = normalize(first);
      const l = normalize(last);
      for (const [name, ids] of nameToIds.entries()) {
        const tokens = name.split(' ');
        if (tokens.length < 2) continue;
        if (tokens[0] === f && tokens[tokens.length - 1] === l) {
          for (const id of ids) hits.push(id);
        }
      }
    }
    return Array.from(new Set(hits));
  };

  const linked: Array<{ id: number; name: string; netsuite_id: string }> = [];
  const ambiguous: Array<{ id: number; name: string; matches: string[] }> = [];
  const unmatched: Array<{ id: number; name: string }> = [];

  for (const e of employees) {
    const fullName = `${e.first_name} ${e.last_name}`;
    const hits = candidatesFor(e);
    if (hits.length === 1) {
      await sql`
        UPDATE workforce_employees
        SET netsuite_id = ${hits[0]}, updated_at = NOW()
        WHERE tenant_id = ${ctx.tenant.id} AND id = ${e.id} AND netsuite_id IS NULL
      `;
      linked.push({ id: e.id, name: fullName, netsuite_id: hits[0] });
    } else if (hits.length > 1) {
      ambiguous.push({ id: e.id, name: fullName, matches: hits });
    } else {
      unmatched.push({ id: e.id, name: fullName });
    }
  }

  return NextResponse.json({
    scanned: employees.length,
    linked,
    ambiguous,
    unmatched,
  });
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee' || session.employeeId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext(session);
  const { searchParams } = new URL(req.url);
  const view = searchParams.get('view') ?? 'employees';

  if (view === 'link_status') {
    const rows = await sql`
      SELECT e.id, e.employee_number, e.first_name, e.last_name, e.preferred_name,
             e.netsuite_id, e.employment_status,
             COALESCE(p.check_count, 0)::int AS check_count,
             p.latest_check_date
      FROM workforce_employees e
      LEFT JOIN (
        SELECT employee_internal_id,
               COUNT(DISTINCT (batch_number, check_date))::int AS check_count,
               MAX(check_date) AS latest_check_date
        FROM paycheck
        WHERE employee_internal_id IS NOT NULL
        GROUP BY employee_internal_id
      ) p ON p.employee_internal_id = e.netsuite_id
      WHERE e.tenant_id = ${ctx.tenant.id}
      ORDER BY (e.netsuite_id IS NULL) ASC, e.last_name, e.first_name
    `;
    return NextResponse.json({ rows });
  }

  if (view === 'employees') {
    const rows = await sql`
      SELECT e.id, e.employee_number, e.first_name, e.last_name, e.preferred_name,
             e.netsuite_id, e.employment_status,
             COUNT(DISTINCT (p.batch_number, p.check_date))::int AS check_count,
             MAX(p.check_date) AS latest_check_date
      FROM workforce_employees e
      LEFT JOIN paycheck p ON p.employee_internal_id = e.netsuite_id
      WHERE e.tenant_id = ${ctx.tenant.id}
        AND e.netsuite_id IS NOT NULL
      GROUP BY e.id
      HAVING COUNT(p.netsuite_internal_id) > 0
      ORDER BY e.last_name, e.first_name
    `;
    return NextResponse.json({ employees: rows });
  }

  const empIdRaw = searchParams.get('employee_id');
  if (!empIdRaw) return NextResponse.json({ error: 'employee_id required' }, { status: 400 });
  const empId = parseInt(empIdRaw, 10);

  const empRows = (await sql`
    SELECT id, netsuite_id, first_name, last_name, preferred_name
    FROM workforce_employees
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${empId}
  `) as Array<{ id: number; netsuite_id: string | null; first_name: string; last_name: string; preferred_name: string | null }>;
  if (empRows.length === 0) return NextResponse.json({ error: 'Employee not found' }, { status: 404 });
  const nsId = empRows[0].netsuite_id;
  if (!nsId) return NextResponse.json({ checks: [], lines: [] });

  if (view === 'checks') {
    const start = searchParams.get('start');
    const end = searchParams.get('end');
    const rows = start && end
      ? await sql`
          SELECT batch_number, check_date,
                 MIN(period_start_date)  AS period_start,
                 MAX(period_ending_date) AS period_end,
                 SUM(CASE WHEN LOWER(payroll_item_type) = 'earning'   THEN amount::numeric ELSE 0 END) AS gross,
                 SUM(CASE WHEN LOWER(payroll_item_type) = 'deduction' THEN -amount::numeric ELSE 0 END) AS deductions,
                 SUM(CASE WHEN LOWER(payroll_item_type) = 'tax'       THEN -amount::numeric ELSE 0 END) AS taxes,
                 SUM(CASE WHEN LOWER(payroll_item)      = 'net pay'   THEN -amount::numeric ELSE 0 END) AS net_pay,
                 SUM(CASE WHEN LOWER(payroll_item_type) = 'earning'   THEN COALESCE(hours::numeric, 0) ELSE 0 END) AS hours,
                 COUNT(*)::int AS line_count
          FROM paycheck
          WHERE employee_internal_id = ${nsId}
            AND check_date BETWEEN ${start} AND ${end}
          GROUP BY batch_number, check_date
          ORDER BY check_date DESC, batch_number DESC
        `
      : await sql`
          SELECT batch_number, check_date,
                 MIN(period_start_date)  AS period_start,
                 MAX(period_ending_date) AS period_end,
                 SUM(CASE WHEN LOWER(payroll_item_type) = 'earning'   THEN amount::numeric ELSE 0 END) AS gross,
                 SUM(CASE WHEN LOWER(payroll_item_type) = 'deduction' THEN -amount::numeric ELSE 0 END) AS deductions,
                 SUM(CASE WHEN LOWER(payroll_item_type) = 'tax'       THEN -amount::numeric ELSE 0 END) AS taxes,
                 SUM(CASE WHEN LOWER(payroll_item)      = 'net pay'   THEN -amount::numeric ELSE 0 END) AS net_pay,
                 SUM(CASE WHEN LOWER(payroll_item_type) = 'earning'   THEN COALESCE(hours::numeric, 0) ELSE 0 END) AS hours,
                 COUNT(*)::int AS line_count
          FROM paycheck
          WHERE employee_internal_id = ${nsId}
          GROUP BY batch_number, check_date
          ORDER BY check_date DESC, batch_number DESC
          LIMIT 200
        `;
    return NextResponse.json({ checks: rows });
  }

  if (view === 'lines') {
    const batch = searchParams.get('batch');
    const checkDate = searchParams.get('check_date');
    if (!checkDate) return NextResponse.json({ error: 'check_date required' }, { status: 400 });
    const rows = batch
      ? await sql`
          SELECT netsuite_internal_id, payroll_item, payroll_item_type, account,
                 hours, amount, subject_wages, taxable_wages,
                 period_start_date, period_ending_date, batch_number, check_date
          FROM paycheck
          WHERE employee_internal_id = ${nsId}
            AND batch_number = ${batch}
            AND check_date = ${checkDate}
          ORDER BY payroll_item_type, payroll_item
        `
      : await sql`
          SELECT netsuite_internal_id, payroll_item, payroll_item_type, account,
                 hours, amount, subject_wages, taxable_wages,
                 period_start_date, period_ending_date, batch_number, check_date
          FROM paycheck
          WHERE employee_internal_id = ${nsId}
            AND batch_number IS NULL
            AND check_date = ${checkDate}
          ORDER BY payroll_item_type, payroll_item
        `;
    return NextResponse.json({ lines: rows });
  }

  if (view === 'ytd') {
    const year = parseInt(searchParams.get('year') ?? String(new Date().getFullYear()), 10);
    const yStart = `${year}-01-01`;
    const yEnd   = `${year}-12-31`;
    const rows = await sql`
      SELECT payroll_item, payroll_item_type,
             SUM(amount::numeric) AS amount,
             SUM(COALESCE(hours::numeric, 0)) AS hours
      FROM paycheck
      WHERE employee_internal_id = ${nsId}
        AND check_date BETWEEN ${yStart} AND ${yEnd}
      GROUP BY payroll_item, payroll_item_type
      ORDER BY payroll_item_type, payroll_item
    `;
    return NextResponse.json({ ytd: rows, year });
  }

  if (view === 'type_summary') {
    const start = searchParams.get('start');
    const end = searchParams.get('end');
    if (!start || !end) return NextResponse.json({ error: 'start and end required' }, { status: 400 });
    const rows = await sql`
      SELECT payroll_item_type,
             SUM(amount::numeric) AS amount,
             SUM(COALESCE(hours::numeric, 0)) AS hours,
             COUNT(*)::int AS line_count
      FROM paycheck
      WHERE employee_internal_id = ${nsId}
        AND check_date BETWEEN ${start} AND ${end}
      GROUP BY payroll_item_type
      ORDER BY payroll_item_type
    `;
    return NextResponse.json({ summary: rows });
  }

  return NextResponse.json({ error: 'Unknown view' }, { status: 400 });
}
