import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext, requireModule } from '@/lib/tenant';
import { listLoans, createLoan, type LoanStatus } from '@/lib/andco/loans';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  requireModule(ctx, 'andco_lending');

  const { searchParams } = new URL(req.url);
  const status = (searchParams.get('status') ?? undefined) as LoanStatus | undefined;
  const borrowerParam = searchParams.get('borrower_id');

  const loans = await listLoans(ctx.tenant.id, {
    status,
    borrower_id: borrowerParam ? Number(borrowerParam) : undefined,
  });
  return NextResponse.json({ loans });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  requireModule(ctx, 'andco_lending');

  const body = await req.json();

  const required = ['borrower_id', 'principal_amount', 'interest_rate_annual', 'term_months', 'origination_date'];
  for (const key of required) {
    if (body[key] === undefined || body[key] === null || body[key] === '') {
      return NextResponse.json({ error: `${key} is required` }, { status: 400 });
    }
  }

  const loan = await createLoan(ctx.tenant.id, {
    borrower_id: Number(body.borrower_id),
    principal_amount: Number(body.principal_amount),
    interest_rate_annual: Number(body.interest_rate_annual),
    rate_type: body.rate_type,
    loan_type: body.loan_type,
    amortization_type: body.amortization_type,
    term_months: Number(body.term_months),
    payment_frequency: body.payment_frequency,
    balloon_after_months: body.balloon_after_months ? Number(body.balloon_after_months) : undefined,
    origination_date: body.origination_date,
    first_payment_date: body.first_payment_date,
    maturity_date: body.maturity_date,
    compounding: body.compounding,
    day_count: body.day_count,
    purpose: body.purpose,
    funded_from_account: body.funded_from_account,
    funding_reference: body.funding_reference,
    afr_rate_at_origination: body.afr_rate_at_origination ? Number(body.afr_rate_at_origination) : undefined,
    notes: body.notes,
  });

  return NextResponse.json({ loan }, { status: 201 });
}
