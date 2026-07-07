// Master calendar API — returns one month of data: schedules (with positions),
// approved PTO, closures/holidays, business hours, and staffing-need targets.
//
// GET /api/workforce/calendar?start=YYYY-MM-DD&end=YYYY-MM-DD  (admin only)

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getWeekSchedules } from '@/lib/workforce/schedules';
import { getApprovedTimeOffForTenantInRange } from '@/lib/workforce/time-off';
import { getClosuresInRange, upsertClosure, deleteClosure } from '@/lib/workforce/closures';
import { getStaffingNeeds, setStaffingNeed } from '@/lib/workforce/staffing-needs';
import { getBusinessHours } from '@/lib/workforce/business-hours';
import { listPositions } from '@/lib/workforce/config';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext(session);
  const { searchParams } = new URL(req.url);
  const start = searchParams.get('start') ?? firstOfMonth();
  const end = searchParams.get('end') ?? lastOfMonth(start);

  const [schedules, timeOff, closures, staffingNeeds, businessHours, positions] = await Promise.all([
    getWeekSchedules(ctx.tenant.id, start, end),
    getApprovedTimeOffForTenantInRange(ctx.tenant.id, start, end).catch(() => []),
    getClosuresInRange(ctx.tenant.id, start, end),
    getStaffingNeeds(ctx.tenant.id),
    getBusinessHours(ctx.tenant.id),
    listPositions(ctx.tenant.id).catch(() => []),
  ]);

  return NextResponse.json({
    period: { start, end },
    schedules,
    time_off: timeOff,
    closures,
    staffing_needs: staffingNeeds,
    business_hours: businessHours,
    positions: positions.filter((p) => p.is_active),
  });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext(session);
  const body = await req.json();
  const { action } = body;

  if (action === 'upsert_closure') {
    await upsertClosure(ctx.tenant.id, {
      closure_date: body.closure_date,
      label: body.label,
      closure_type: body.closure_type,
      alt_start_time: body.alt_start_time,
      alt_end_time: body.alt_end_time,
      notes: body.notes,
    });
    return NextResponse.json({ ok: true });
  }

  if (action === 'delete_closure') {
    await deleteClosure(ctx.tenant.id, body.closure_date);
    return NextResponse.json({ ok: true });
  }

  if (action === 'set_staffing_need') {
    await setStaffingNeed(
      ctx.tenant.id,
      Number(body.position_id),
      Number(body.weekday),
      Number(body.required_count),
    );
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
}

function firstOfMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

function lastOfMonth(startStr: string): string {
  const [y, m] = startStr.split('-').map(Number);
  const last = new Date(y, m, 0); // day 0 of next month = last of this
  return `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, '0')}-${String(last.getDate()).padStart(2, '0')}`;
}
