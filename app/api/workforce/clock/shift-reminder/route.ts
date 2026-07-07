// Clock-in scheduled-shift reminder.
//
// GET → returns the scheduled shift to show on the clock-in confirmation
// prompt (closest published/confirmed shift to `now` within ±4 hours), or
// null when no shift matches.
//
// This is read-only and never blocks anything. The actual flagging
// (unscheduled / early_punch / late_punch) happens inside clockIn() on
// the POST /api/workforce/clock path.

import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import { getScheduledShiftReminder } from '@/lib/workforce/schedules';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const ctx = await requireTenantContext();
  const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
  if (!employee) return NextResponse.json({ error: 'No employee record' }, { status: 404 });

  const reminder = await getScheduledShiftReminder(ctx.tenant.id, employee.id).catch(() => null);
  return NextResponse.json({ shift: reminder });
}
