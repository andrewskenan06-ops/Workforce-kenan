// Goal detail + check-ins.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { addCheckin } from '@/lib/workforce/goals';
import { sql } from '@/lib/db';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  const { id } = await params;
  const goalId = Number(id);

  const [goalRows, checkinRows] = await Promise.all([
    sql`SELECT * FROM workforce_employee_goals WHERE tenant_id = ${ctx.tenant.id} AND id = ${goalId} LIMIT 1`,
    sql`SELECT * FROM workforce_goal_checkins WHERE tenant_id = ${ctx.tenant.id} AND goal_id = ${goalId} ORDER BY checkin_date DESC`,
  ]);
  const goal = (goalRows as any)[0];
  if (!goal) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({ goal, checkins: checkinRows });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  const { id } = await params;
  const goalId = Number(id);
  const body = await req.json();

  if (body.action === 'checkin') {
    const result = await addCheckin(ctx.tenant.id, goalId, {
      new_value: body.new_value,
      status_note: body.status_note,
      blockers: body.blockers,
      ai_analyze: body.ai_analyze ?? true,
    });
    return NextResponse.json(result);
  }
  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
}
