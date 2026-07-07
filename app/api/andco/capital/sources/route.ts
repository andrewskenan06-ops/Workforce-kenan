import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext, requireModule } from '@/lib/tenant';
import { listSources, createSource } from '@/lib/andco/capital';

export const runtime = 'nodejs';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  requireModule(ctx, 'andco_lending');

  const sources = await listSources(ctx.tenant.id);
  return NextResponse.json({ sources });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  requireModule(ctx, 'andco_lending');

  const body = await req.json();
  if (!body.source_code || !body.source_type || !body.name) {
    return NextResponse.json({ error: 'source_code, source_type, name required' }, { status: 400 });
  }

  const source = await createSource(ctx.tenant.id, body);
  return NextResponse.json({ source }, { status: 201 });
}
