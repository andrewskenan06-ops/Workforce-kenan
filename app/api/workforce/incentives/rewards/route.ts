// Incentive rewards catalog — admin upserts items, all roles list.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { listRewards, upsertReward, type RewardType } from '@/lib/workforce/incentives';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  const isAdmin = session.role === 'owner' || session.role === 'admin';
  const rewards = await listRewards(ctx.tenant.id, { active_only: !isAdmin });
  return NextResponse.json({ rewards });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || (session.role !== 'owner' && session.role !== 'admin')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const ctx = await requireTenantContext();
  const body = await req.json();
  const reward = await upsertReward(ctx.tenant.id, {
    slug: body.slug,
    name: body.name,
    description: body.description,
    reward_type: body.reward_type as RewardType,
    points_cost: body.points_cost,
    cash_value: body.cash_value,
    pto_hours: body.pto_hours,
    per_employee_limit: body.per_employee_limit,
    per_employee_limit_days: body.per_employee_limit_days,
    total_stock: body.total_stock,
    active: body.active,
  });
  return NextResponse.json({ reward }, { status: 201 });
}
