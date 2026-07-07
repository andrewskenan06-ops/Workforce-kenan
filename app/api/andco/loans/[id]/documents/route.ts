import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext, requireModule } from '@/lib/tenant';
import { listDocuments, createDocument } from '@/lib/andco/documents';

export const runtime = 'nodejs';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  requireModule(ctx, 'andco_lending');

  const { id } = await params;
  const documents = await listDocuments(ctx.tenant.id, { loan_id: Number(id) });
  return NextResponse.json({ documents });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  requireModule(ctx, 'andco_lending');

  const { id } = await params;
  const body = await req.json();
  if (!body.document_type || !body.title || !body.file_url) {
    return NextResponse.json({ error: 'document_type, title, file_url are required' }, { status: 400 });
  }

  const doc = await createDocument(ctx.tenant.id, {
    ...body,
    loan_id: Number(id),
    uploaded_by: ctx.userId,
  });
  return NextResponse.json({ document: doc }, { status: 201 });
}
