import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext, requireModule } from '@/lib/tenant';
import { listBorrowers, createBorrower } from '@/lib/andco/borrowers';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  requireModule(ctx, 'andco_lending');

  const { searchParams } = new URL(req.url);
  const activeParam = searchParams.get('active');
  const active = activeParam === null ? undefined : activeParam === 'true';

  const borrowers = await listBorrowers(ctx.tenant.id, { active });
  return NextResponse.json({ borrowers });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  requireModule(ctx, 'andco_lending');

  const body = await req.json();
  if (!body.name) return NextResponse.json({ error: 'name is required' }, { status: 400 });

  const borrower = await createBorrower(ctx.tenant.id, body);
  return NextResponse.json({ borrower }, { status: 201 });
}
