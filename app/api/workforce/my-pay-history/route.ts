// Employee's own NetSuite pay history (no admin access path).
//
// GET ?view=checks                   → list of every paycheck for the signed-in employee
// GET ?view=lines&batch=...&check_date=YYYY-MM-DD → line items for one check
//
// Strictly scoped: the signed-in employee's netsuite_id is the ONLY input.
// There is no employee_id query param — you cannot ask for anyone else.

import { NextRequest, NextResponse } from 'next/server';
import { getEmployeeSession, getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import { sql } from '@/lib/db';

export async function GET(req: NextRequest) {
  const session = (await getEmployeeSession()) ?? (await getSession());
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const ctx = await requireTenantContext(session);
  const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
  if (!employee) return NextResponse.json({ error: 'No employee record' }, { status: 404 });

  const nsId = (employee as { netsuite_id?: string | null }).netsuite_id ?? null;
  if (!nsId) return NextResponse.json({ checks: [], linked: false });

  const { searchParams } = new URL(req.url);
  const view = searchParams.get('view') ?? 'checks';

  if (view === 'checks') {
    const rows = await sql`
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
    `;
    return NextResponse.json({ checks: rows, linked: true });
  }

  if (view === 'lines') {
    const batch = searchParams.get('batch');
    const checkDate = searchParams.get('check_date');
    if (!checkDate) return NextResponse.json({ error: 'check_date required' }, { status: 400 });
    const rows = batch
      ? await sql`
          SELECT payroll_item, payroll_item_type, hours, amount, account,
                 employee, employee_internal_id,
                 period_start_date, period_ending_date, batch_number, check_date
          FROM paycheck
          WHERE employee_internal_id = ${nsId}
            AND batch_number = ${batch}
            AND check_date = ${checkDate}
          ORDER BY payroll_item_type, payroll_item
        `
      : await sql`
          SELECT payroll_item, payroll_item_type, hours, amount, account,
                 employee, employee_internal_id,
                 period_start_date, period_ending_date, batch_number, check_date
          FROM paycheck
          WHERE employee_internal_id = ${nsId}
            AND batch_number IS NULL
            AND check_date = ${checkDate}
          ORDER BY payroll_item_type, payroll_item
        `;
    return NextResponse.json({ lines: rows });
  }

  return NextResponse.json({ error: 'Unknown view' }, { status: 400 });
}
