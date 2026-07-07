import { NextResponse } from 'next/server';
import { getEmployeeSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import { getEmployeePunchDetail } from '@/lib/workforce/daily-timesheet';

export async function GET(req: Request) {
  const session = await getEmployeeSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const ctx = await requireTenantContext(session);
  const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
  if (!employee) {
    return NextResponse.json({ error: 'No employee record linked to this user' }, { status: 404 });
  }

  const url = new URL(req.url);
  const days = Math.min(31, Math.max(1, Number(url.searchParams.get('days')) || 7));

  const end = new Date();
  const start = new Date(end);
  start.setDate(start.getDate() - (days - 1));
  const fmt = (d: Date) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d);

  const detail = await getEmployeePunchDetail(ctx.tenant.id, employee.id, fmt(start), fmt(end));
  return NextResponse.json({ days: detail, range: { start: fmt(start), end: fmt(end) } });
}
