import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext, requireModule } from '@/lib/tenant';
import { getLoan } from '@/lib/andco/loans';

export const runtime = 'nodejs';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  requireModule(ctx, 'andco_lending');

  const { id } = await params;
  const loan = await getLoan(ctx.tenant.id, Number(id));
  if (!loan) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({ loan });
}
