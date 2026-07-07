// Safety incidents API.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import { logIncident, listIncidents, generateBriefingFromIncident } from '@/lib/workforce/incidents';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext();
  const { searchParams } = new URL(req.url);
  const incidents = await listIncidents(ctx.tenant.id, {
    status: searchParams.get('status') ?? undefined,
    since: searchParams.get('since') ?? undefined,
  });
  return NextResponse.json({ incidents });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext();
  const body = await req.json();
  const actor = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);

  if (body.action === 'generate_briefing' && body.incident_id) {
    const result = await generateBriefingFromIncident(ctx.tenant.id, body.incident_id, actor?.id);
    return NextResponse.json(result);
  }

  const incident = await logIncident(ctx.tenant.id, {
    occurred_at: body.occurred_at ?? new Date().toISOString(),
    reported_by: actor?.id,
    location_id: body.location_id,
    department_id: body.department_id,
    severity: body.severity,
    category: body.category,
    involved_employee_ids: body.involved_employee_ids,
    summary: body.summary,
    root_cause: body.root_cause,
    corrective_action: body.corrective_action,
    media_urls: body.media_urls,
    auto_generate_briefing: body.auto_generate_briefing,
  });
  return NextResponse.json({ incident }, { status: 201 });
}
