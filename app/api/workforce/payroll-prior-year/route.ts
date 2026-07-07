// Prior-year payroll total for the same calendar week as the current week.
//
// GET /api/workforce/payroll-prior-year?start=YYYY-MM-DD&end=YYYY-MM-DD
//   start/end describe the CURRENT week. The endpoint subtracts one year
//   from each and sums actual earnings from the NetSuite paycheck mirror,
//   scoped to employees belonging to the caller's tenant.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { sql } from '@/lib/db';

function shiftYear(dateStr: string, years: number): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return null;
  const y = Number(m[1]) + years;
  return `${y}-${m[2]}-${m[3]}`;
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee' || session.employeeId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext(session);
  const { searchParams } = new URL(req.url);
  const startIn = searchParams.get('start');
  const endIn = searchParams.get('end');
  if (!startIn || !endIn) {
    return NextResponse.json({ error: 'start and end required' }, { status: 400 });
  }
  const start = shiftYear(startIn, -1);
  const end = shiftYear(endIn, -1);
  if (!start || !end) {
    return NextResponse.json({ error: 'Invalid date format' }, { status: 400 });
  }

  const rows = (await sql`
    SELECT COALESCE(SUM(p.amount::numeric), 0) AS earnings,
           COALESCE(SUM(p.hours::numeric), 0)  AS hours,
           COUNT(DISTINCT p.employee_internal_id)::int AS employees
    FROM paycheck p
    JOIN workforce_employees e
      ON e.netsuite_id = p.employee_internal_id
     AND e.tenant_id = ${ctx.tenant.id}
    WHERE LOWER(p.payroll_item_type) = 'earning'
      AND p.check_date BETWEEN ${start} AND ${end}
  `) as Array<{ earnings: string; hours: string; employees: number }>;

  const r = rows[0] ?? { earnings: '0', hours: '0', employees: 0 };
  return NextResponse.json({
    start,
    end,
    earnings: Number(r.earnings) || 0,
    hours: Number(r.hours) || 0,
    employees: r.employees ?? 0,
  });
}
