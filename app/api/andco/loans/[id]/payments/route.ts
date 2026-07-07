import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext, requireModule } from '@/lib/tenant';
import { listPayments, recordPayment } from '@/lib/andco/payments';

export const runtime = 'nodejs';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  requireModule(ctx, 'andco_lending');

  const { id } = await params;
  const payments = await listPayments(ctx.tenant.id, Number(id));
  return NextResponse.json({ payments });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  requireModule(ctx, 'andco_lending');

  const { id } = await params;
  const body = await req.json();
  if (!body.payment_date || body.amount === undefined) {
    return NextResponse.json({ error: 'payment_date and amount are required' }, { status: 400 });
  }

  const payment = await recordPayment(ctx.tenant.id, {
    loan_id: Number(id),
    payment_date: body.payment_date,
    amount: Number(body.amount),
    principal_applied: body.principal_applied !== undefined ? Number(body.principal_applied) : undefined,
    interest_applied: body.interest_applied !== undefined ? Number(body.interest_applied) : undefined,
    fees_applied: body.fees_applied !== undefined ? Number(body.fees_applied) : undefined,
    payment_method: body.payment_method,
    reference: body.reference,
    deposited_to_account: body.deposited_to_account,
    notes: body.notes,
    schedule_id: body.schedule_id ? Number(body.schedule_id) : undefined,
  });

  return NextResponse.json({ payment }, { status: 201 });
}
