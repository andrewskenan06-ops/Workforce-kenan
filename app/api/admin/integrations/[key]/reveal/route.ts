import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { revealIntegration } from '@/lib/tenant-secrets';

export const runtime = 'nodejs';

export async function POST(req: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (session.role !== 'owner') return NextResponse.json({ error: 'Forbidden — owner only' }, { status: 403 });
  const ctx = await requireTenantContext();

  const { key } = await params;
  const decrypted = await revealIntegration({
    tenantId: ctx.tenant.id,
    integrationKey: key,
    actorUserId: ctx.userId,
    actorUsername: session.username,
    requestIp: req.headers.get('x-forwarded-for') ?? req.headers.get('x-real-ip') ?? undefined,
    userAgent: req.headers.get('user-agent') ?? undefined,
  });
  if (!decrypted) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  return NextResponse.json({ values: decrypted });
}
