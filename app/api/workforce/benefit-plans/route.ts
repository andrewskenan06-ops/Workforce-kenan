// Benefit plan catalog API. Admin-only PUT/POST/DELETE; any authed user
// can GET (so employee enrollment wizard sees what's offered).

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { listPlans, createPlan, updatePlan, setPlanActive } from '@/lib/workforce/benefits';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  const { searchParams } = new URL(req.url);
  const activeOnly = searchParams.get('active') !== 'false';
  const plans = await listPlans(ctx.tenant.id, { activeOnly });
  return NextResponse.json({ plans });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Admin only' }, { status: 401 });
  }
  const ctx = await requireTenantContext();
  const body = await req.json();
  const { action } = body;

  if (action === 'set_active' && body.id !== undefined) {
    await setPlanActive(ctx.tenant.id, body.id, !!body.active);
    return NextResponse.json({ ok: true });
  }

  if (action === 'update' && body.id) {
    const plan = await updatePlan(ctx.tenant.id, body.id, body);
    if (!plan) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json({ plan });
  }

  // Default: create
  if (!body.name || !body.benefit_type || !Array.isArray(body.tiers) || body.tiers.length === 0) {
    return NextResponse.json({ error: 'name, benefit_type, and at least one tier required' }, { status: 400 });
  }
  const plan = await createPlan(ctx.tenant.id, body);
  return NextResponse.json({ plan }, { status: 201 });
}
