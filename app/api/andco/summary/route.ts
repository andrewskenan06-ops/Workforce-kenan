import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext, requireModule } from '@/lib/tenant';
import { portfolioSummary } from '@/lib/andco/loans';
import { capitalSummary } from '@/lib/andco/capital';
import { expenseSummary } from '@/lib/andco/expenses';

export const runtime = 'nodejs';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  requireModule(ctx, 'andco_lending');

  const [portfolio, capital, expenses] = await Promise.all([
    portfolioSummary(ctx.tenant.id),
    capitalSummary(ctx.tenant.id),
    expenseSummary(ctx.tenant.id),
  ]);

  return NextResponse.json({ portfolio, capital, expenses });
}
