import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { listIntegrations } from '@/lib/tenant-secrets';
import { INTEGRATIONS } from '@/lib/integrations/registry';

export const runtime = 'nodejs';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (session.role !== 'owner' && session.role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const ctx = await requireTenantContext();

  const integrations = await listIntegrations(ctx.tenant.id);
  return NextResponse.json({
    integrations,
    types: INTEGRATIONS,
    tenant: { id: ctx.tenant.id, slug: ctx.tenant.slug, name: ctx.tenant.name },
  });
}
