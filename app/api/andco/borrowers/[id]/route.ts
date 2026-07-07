import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext, requireModule } from '@/lib/tenant';
import { getBorrower, updateBorrower } from '@/lib/andco/borrowers';

export const runtime = 'nodejs';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  requireModule(ctx, 'andco_lending');

  const { id } = await params;
  const borrower = await getBorrower(ctx.tenant.id, Number(id));
  if (!borrower) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({ borrower });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  requireModule(ctx, 'andco_lending');

  const { id } = await params;
  const body = await req.json();
  const borrower = await updateBorrower(ctx.tenant.id, Number(id), body);
  if (!borrower) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({ borrower });
}
