// Goals API.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { createGoal, listGoals, autoTrackGoals, type GoalStatus } from '@/lib/workforce/goals';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  const { searchParams } = new URL(req.url);
  const goals = await listGoals(ctx.tenant.id, {
    employee_id: searchParams.get('employee_id') ? Number(searchParams.get('employee_id')) : undefined,
    status: (searchParams.get('status') as GoalStatus | null) ?? undefined,
  });
  return NextResponse.json({ goals });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext();
  const body = await req.json();

  if (body.action === 'auto_track') {
    const result = await autoTrackGoals(ctx.tenant.id);
    return NextResponse.json({ updated: result });
  }

  const goal = await createGoal(ctx.tenant.id, body);
  return NextResponse.json({ goal }, { status: 201 });
}
