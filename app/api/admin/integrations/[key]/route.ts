import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { upsertIntegration, deleteIntegration, listIntegrations } from '@/lib/tenant-secrets';
import { getIntegrationType } from '@/lib/integrations/registry';

export const runtime = 'nodejs';

function unauthorized() {
  return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
}
function forbidden() {
  return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  const session = await getSession();
  if (!session) return unauthorized();
  if (session.role !== 'owner' && session.role !== 'admin') return forbidden();
  const ctx = await requireTenantContext();

  const { key } = await params;
  const all = await listIntegrations(ctx.tenant.id);
  const integration = all.find(i => i.integration_key === key);
  const type = getIntegrationType(key);
  if (!type) return NextResponse.json({ error: 'Unknown integration type' }, { status: 404 });

  return NextResponse.json({ integration: integration ?? null, type });
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  const session = await getSession();
  if (!session) return unauthorized();
  if (session.role !== 'owner' && session.role !== 'admin') return forbidden();
  const ctx = await requireTenantContext();

  const { key } = await params;
  const body = await req.json();

  const result = await upsertIntegration({
    tenantId: ctx.tenant.id,
    integrationKey: key,
    label: body.label,
    fields: body.fields ?? {},
    notes: body.notes,
    isActive: body.is_active,
    actorUserId: ctx.userId,
    actorUsername: session.username,
  });

  return NextResponse.json({ integration: result });
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  const session = await getSession();
  if (!session) return unauthorized();
  if (session.role !== 'owner') return forbidden();  // delete is owner-only
  const ctx = await requireTenantContext();

  const { key } = await params;
  const ok = await deleteIntegration({
    tenantId: ctx.tenant.id,
    integrationKey: key,
    actorUserId: ctx.userId,
    actorUsername: session.username,
  });
  return NextResponse.json({ success: ok });
}
