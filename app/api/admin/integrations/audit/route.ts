import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { listAuditEntries } from '@/lib/tenant-secrets';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (session.role !== 'owner' && session.role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const ctx = await requireTenantContext();

  const { searchParams } = new URL(req.url);
  const integrationKey = searchParams.get('integration_key') ?? undefined;
  const limit = Number(searchParams.get('limit') ?? 50);

  const entries = await listAuditEntries(ctx.tenant.id, { integrationKey, limit });
  return NextResponse.json({ entries });
}
