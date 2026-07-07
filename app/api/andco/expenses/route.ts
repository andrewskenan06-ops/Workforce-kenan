import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext, requireModule } from '@/lib/tenant';
import { listExpenses, createExpense } from '@/lib/andco/expenses';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  requireModule(ctx, 'andco_lending');

  const { searchParams } = new URL(req.url);
  const expenses = await listExpenses(ctx.tenant.id, {
    from: searchParams.get('from') ?? undefined,
    to: searchParams.get('to') ?? undefined,
    category: searchParams.get('category') ?? undefined,
  });
  return NextResponse.json({ expenses });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  requireModule(ctx, 'andco_lending');

  const body = await req.json();
  if (!body.expense_date || body.amount === undefined) {
    return NextResponse.json({ error: 'expense_date and amount required' }, { status: 400 });
  }

  const expense = await createExpense(ctx.tenant.id, {
    expense_date: body.expense_date,
    amount: Number(body.amount),
    category: body.category,
    vendor: body.vendor,
    payment_method: body.payment_method,
    reference: body.reference,
    account: body.account,
    description: body.description,
    memo: body.memo,
    receipt_url: body.receipt_url,
    is_reimbursable: body.is_reimbursable,
  });
  return NextResponse.json({ expense }, { status: 201 });
}
