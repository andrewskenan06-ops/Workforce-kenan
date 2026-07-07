// Recent shifts endpoint — returns the employee's last 14 days of worked
// shifts. Reads from workforce_clock_events natively, falls back to the
// NetSuite employee_time mirror so historical data is always visible.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import { getRecentShifts } from '@/lib/workforce/attendance';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const ctx = await requireTenantContext();
  const { searchParams } = new URL(req.url);
  const days = Math.min(parseInt(searchParams.get('days') ?? '14', 10) || 14, 90);

  if (session.role === 'employee') {
    const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
    if (!employee) return NextResponse.json({ error: 'No employee record' }, { status: 404 });
    const shifts = await getRecentShifts(
      ctx.tenant.id,
      employee.id,
      `${employee.first_name} ${employee.last_name}`,
      days
    );
    return NextResponse.json({ shifts });
  }

  // Admin: pass employee_id explicitly
  const empId = parseInt(searchParams.get('employee_id') ?? '0', 10);
  if (!empId) return NextResponse.json({ error: 'employee_id required for admin' }, { status: 400 });

  const { sql } = await import('@/lib/db');
  const rows = (await sql`
    SELECT first_name, last_name FROM workforce_employees
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${empId}
    LIMIT 1
  `) as unknown as Array<{ first_name: string; last_name: string }>;
  if (!rows[0]) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const shifts = await getRecentShifts(
    ctx.tenant.id,
    empId,
    `${rows[0].first_name} ${rows[0].last_name}`,
    days
  );
  return NextResponse.json({ shifts });
}
