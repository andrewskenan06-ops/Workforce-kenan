// Review cycles — list, create, open.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import { createCycle, openCycle, listCycles, listTemplates, createTemplate } from '@/lib/workforce/reviews';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  const { searchParams } = new URL(req.url);

  if (searchParams.get('what') === 'templates') {
    const templates = await listTemplates(ctx.tenant.id);
    return NextResponse.json({ templates });
  }

  const cycles = await listCycles(ctx.tenant.id);
  return NextResponse.json({ cycles });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext();
  const body = await req.json();
  const actor = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);

  if (body.action === 'open' && body.cycle_id) {
    const result = await openCycle(ctx.tenant.id, body.cycle_id);
    return NextResponse.json(result);
  }

  if (body.action === 'create_template') {
    const tmpl = await createTemplate(ctx.tenant.id, body);
    return NextResponse.json({ template: tmpl }, { status: 201 });
  }

  const cycle = await createCycle(ctx.tenant.id, {
    cycle_code: body.cycle_code,
    name: body.name,
    cycle_type: body.cycle_type ?? 'quarterly',
    period_start: body.period_start,
    period_end: body.period_end,
    self_review_due: body.self_review_due ?? null,
    manager_review_due: body.manager_review_due ?? null,
    peer_review_due: body.peer_review_due ?? null,
    calibration_date: body.calibration_date ?? null,
    target_audience: body.target_audience ?? 'all',
    target_ids: body.target_ids ?? null,
    template_id: body.template_id ?? null,
    ai_draft_enabled: body.ai_draft_enabled ?? true,
    created_by: actor?.id ?? null,
  });
  return NextResponse.json({ cycle }, { status: 201 });
}
