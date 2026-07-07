// Incentive rules — admin-only. List + upsert.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { listRules, upsertRule, type IncentiveTrigger } from '@/lib/workforce/incentives';

export async function GET() {
  const session = await getSession();
  if (!session || (session.role !== 'owner' && session.role !== 'admin')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const ctx = await requireTenantContext();
  const rules = await listRules(ctx.tenant.id);
  return NextResponse.json({ rules });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || (session.role !== 'owner' && session.role !== 'admin')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const ctx = await requireTenantContext();
  const body = await req.json();
  const rule = await upsertRule(ctx.tenant.id, {
    rule_code: body.rule_code,
    trigger_type: body.trigger_type as IncentiveTrigger,
    label: body.label,
    points: body.points,
    cooldown_sec: body.cooldown_sec,
    active: body.active,
  });
  return NextResponse.json({ rule }, { status: 201 });
}
