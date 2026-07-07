// Check.com Payroll Integration — TAINDOS workforce module
//
// Check.com is purpose-built for platforms embedding payroll.
// We push approved timesheets to Check for tax calculation, withholding,
// and direct deposit. Check handles all compliance.
//
// Docs: https://docs.checkhq.com
//
// Required env vars:
//   CHECK_API_KEY — API key from Check dashboard
//   CHECK_ENV — 'sandbox' or 'production' (defaults to sandbox)
//
// Flow:
//   1. Create company in Check (one-time per tenant)
//   2. Create employees in Check (synced from workforce_employees)
//   3. On payroll run: push approved hours → Check calculates taxes/deductions
//   4. Check returns pay stub data → we store in workforce_pay_stubs
//   5. Check handles direct deposit + tax filing

import { sql } from '@/lib/db';

// ── Check.com API client ────────────────────────────────────────────

const CHECK_API_KEY = process.env.CHECK_API_KEY;
const CHECK_ENV = process.env.CHECK_ENV ?? 'sandbox';
const CHECK_BASE_URL = CHECK_ENV === 'production'
  ? 'https://api.checkhq.com'
  : 'https://api.sandbox.checkhq.com';

interface CheckResponse<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
  status: number;
}

async function checkApi<T = unknown>(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown
): Promise<CheckResponse<T>> {
  if (!CHECK_API_KEY) {
    return { ok: false, error: 'CHECK_API_KEY not configured', status: 0 };
  }

  const res = await fetch(`${CHECK_BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${CHECK_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const data = await res.json().catch(() => null);

  if (!res.ok) {
    return {
      ok: false,
      error: data?.message ?? data?.error ?? `Check API error ${res.status}`,
      status: res.status,
    };
  }

  return { ok: true, data: data as T, status: res.status };
}

// ── Company management ──────────────────────────────────────────────

export interface CheckCompany {
  id: string;
  legal_name: string;
  trade_name: string;
}

export async function createCheckCompany(
  tenantId: string,
  companyData: {
    legal_name: string;
    trade_name?: string;
    ein: string;
    address: { line1: string; city: string; state: string; postal_code: string };
  }
): Promise<CheckResponse<CheckCompany>> {
  const result = await checkApi<CheckCompany>('POST', '/companies', companyData);

  if (result.ok && result.data) {
    // Store Check company ID in tenant settings
    await sql`
      UPDATE tenants SET
        settings = settings || ${JSON.stringify({ check_company_id: result.data.id })}::jsonb,
        updated_at = NOW()
      WHERE id = ${tenantId}
    `;
  }

  return result;
}

export async function getCheckCompanyId(tenantId: string): Promise<string | null> {
  const rows = (await sql`
    SELECT settings->>'check_company_id' AS check_id FROM tenants WHERE id = ${tenantId}
  `) as Array<{ check_id: string | null }>;
  return rows[0]?.check_id ?? null;
}

// ── Employee sync ───────────────────────────────────────────────────

export interface CheckEmployee {
  id: string;
  first_name: string;
  last_name: string;
}

export async function syncEmployeeToCheck(
  tenantId: string,
  employeeId: number
): Promise<CheckResponse<CheckEmployee>> {
  const companyId = await getCheckCompanyId(tenantId);
  if (!companyId) return { ok: false, error: 'No Check company configured for this tenant', status: 0 };

  // Get employee data
  const empRows = (await sql`
    SELECT * FROM workforce_employees WHERE tenant_id = ${tenantId} AND id = ${employeeId}
  `) as any[];

  if (!empRows[0]) return { ok: false, error: 'Employee not found', status: 404 };
  const emp = empRows[0];

  // If already synced, return existing
  if (emp.external_payroll_id) {
    return { ok: true, data: { id: emp.external_payroll_id, first_name: emp.first_name, last_name: emp.last_name }, status: 200 };
  }

  const result = await checkApi<CheckEmployee>('POST', `/companies/${companyId}/employees`, {
    first_name: emp.first_name,
    last_name: emp.last_name,
    email: emp.email,
    start_date: emp.hire_date,
    residence: emp.address_line1 ? {
      line1: emp.address_line1,
      city: emp.city,
      state: emp.state,
      postal_code: emp.postal_code,
    } : undefined,
  });

  if (result.ok && result.data) {
    // Save Check employee ID
    await sql`
      UPDATE workforce_employees SET
        external_payroll_id = ${result.data.id},
        updated_at = NOW()
      WHERE tenant_id = ${tenantId} AND id = ${employeeId}
    `;
  }

  return result;
}

// ── Payroll run ─────────────────────────────────────────────────────

export interface CheckPayroll {
  id: string;
  status: string;
  pay_date: string;
}

export async function createCheckPayroll(
  tenantId: string,
  payrollRunId: number
): Promise<CheckResponse<CheckPayroll>> {
  const companyId = await getCheckCompanyId(tenantId);
  if (!companyId) return { ok: false, error: 'No Check company configured', status: 0 };

  // Get the payroll run with its pay stubs
  const runRows = (await sql`
    SELECT * FROM workforce_payroll_runs WHERE tenant_id = ${tenantId} AND id = ${payrollRunId}
  `) as any[];

  if (!runRows[0]) return { ok: false, error: 'Payroll run not found', status: 404 };
  const run = runRows[0];

  // Get approved timesheets for this period
  const stubs = (await sql`
    SELECT ps.*, e.external_payroll_id, e.pay_rate, e.pay_type
    FROM workforce_pay_stubs ps
    JOIN workforce_employees e ON e.id = ps.employee_id AND e.tenant_id = ps.tenant_id
    WHERE ps.tenant_id = ${tenantId} AND ps.payroll_run_id = ${payrollRunId}
  `) as any[];

  // Build Check payroll items
  const items = stubs
    .filter((s: any) => s.external_payroll_id)
    .map((s: any) => ({
      employee: s.external_payroll_id,
      earnings: [
        ...(s.regular_hours > 0 ? [{
          type: 'regular',
          hours: s.regular_hours,
          rate: s.pay_rate,
        }] : []),
        ...(s.overtime_hours > 0 ? [{
          type: 'overtime',
          hours: s.overtime_hours,
          rate: s.pay_rate * 1.5,
        }] : []),
      ],
    }));

  if (items.length === 0) {
    return { ok: false, error: 'No employees with Check IDs in this payroll run', status: 400 };
  }

  const result = await checkApi<CheckPayroll>('POST', `/companies/${companyId}/payrolls`, {
    pay_date: run.pay_date,
    period_start: run.period_start,
    period_end: run.period_end,
    items,
  });

  if (result.ok && result.data) {
    // Update payroll run with Check reference
    await sql`
      UPDATE workforce_payroll_runs SET
        external_provider = 'check',
        external_run_id = ${result.data.id},
        external_status = ${result.data.status},
        status = 'processing',
        processed_at = NOW(),
        updated_at = NOW()
      WHERE tenant_id = ${tenantId} AND id = ${payrollRunId}
    `;
  }

  return result;
}

export async function getCheckPayrollStatus(
  tenantId: string,
  payrollRunId: number
): Promise<CheckResponse<CheckPayroll>> {
  const companyId = await getCheckCompanyId(tenantId);
  if (!companyId) return { ok: false, error: 'No Check company configured', status: 0 };

  const runRows = (await sql`
    SELECT external_run_id FROM workforce_payroll_runs
    WHERE tenant_id = ${tenantId} AND id = ${payrollRunId}
  `) as any[];

  if (!runRows[0]?.external_run_id) return { ok: false, error: 'No Check payroll ID', status: 404 };

  const result = await checkApi<CheckPayroll>('GET', `/companies/${companyId}/payrolls/${runRows[0].external_run_id}`);

  if (result.ok && result.data) {
    await sql`
      UPDATE workforce_payroll_runs SET
        external_status = ${result.data.status},
        updated_at = NOW()
      WHERE tenant_id = ${tenantId} AND id = ${payrollRunId}
    `;
  }

  return result;
}

// ── Payroll run creation (internal) ─────────────────────────────────

/** Create a payroll run from approved timesheets */
export async function createPayrollRun(
  tenantId: string,
  periodStart: string,
  periodEnd: string,
  payDate: string,
  createdBy: number
): Promise<{ payrollRunId: number; employeeCount: number }> {
  // Get approved timesheets for the period
  const timesheets = (await sql`
    SELECT ts.*, e.pay_rate, e.pay_type
    FROM workforce_timesheets ts
    JOIN workforce_employees e ON e.id = ts.employee_id AND e.tenant_id = ts.tenant_id
    WHERE ts.tenant_id = ${tenantId}
      AND ts.status = 'approved'
      AND ts.period_start >= ${periodStart}
      AND ts.period_end <= ${periodEnd}
  `) as any[];

  if (timesheets.length === 0) throw new Error('No approved timesheets for this period');

  // Generate run number
  const countRows = (await sql`
    SELECT COUNT(*)::int AS n FROM workforce_payroll_runs WHERE tenant_id = ${tenantId}
  `) as Array<{ n: number }>;
  const runNumber = `PR-${new Date().getFullYear()}-${String(countRows[0].n + 1).padStart(4, '0')}`;

  // Calculate totals
  let totalGross = 0;

  // Create run
  const runRows = (await sql`
    INSERT INTO workforce_payroll_runs (
      tenant_id, run_number, period_start, period_end, pay_date,
      employee_count, created_by, status
    ) VALUES (
      ${tenantId}, ${runNumber}, ${periodStart}, ${periodEnd}, ${payDate},
      ${timesheets.length}, ${createdBy}, 'draft'
    ) RETURNING id
  `) as Array<{ id: number }>;

  const runId = runRows[0].id;

  // Create pay stubs for each employee
  for (const ts of timesheets) {
    const rate = ts.pay_rate ?? 0;
    const regularPay = ts.regular_hours * rate;
    const overtimePay = ts.overtime_hours * rate * 1.5;
    const grossPay = regularPay + overtimePay;
    totalGross += grossPay;

    await sql`
      INSERT INTO workforce_pay_stubs (
        tenant_id, payroll_run_id, employee_id, timesheet_id,
        regular_hours, overtime_hours,
        regular_pay, overtime_pay, gross_pay,
        net_pay
      ) VALUES (
        ${tenantId}, ${runId}, ${ts.employee_id}, ${ts.id},
        ${ts.regular_hours}, ${ts.overtime_hours},
        ${regularPay}, ${overtimePay}, ${grossPay},
        ${grossPay}
      )
    `;

    // Mark timesheet as paid
    await sql`
      UPDATE workforce_timesheets SET status = 'paid', updated_at = NOW()
      WHERE tenant_id = ${tenantId} AND id = ${ts.id}
    `;
  }

  // Update run totals
  await sql`
    UPDATE workforce_payroll_runs SET
      total_gross = ${totalGross},
      total_net = ${totalGross},
      updated_at = NOW()
    WHERE id = ${runId}
  `;

  return { payrollRunId: runId, employeeCount: timesheets.length };
}
