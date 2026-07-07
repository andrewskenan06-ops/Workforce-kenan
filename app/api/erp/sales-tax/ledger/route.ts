// Sales tax ledger — running balance view over a period.
//
// GET /api/erp/sales-tax/ledger?state=GA&from=2026-01-01&to=2026-04-30

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';
import { computeLedger } from '@/lib/erp/sales-tax-management';

export const runtime = 'nodejs';

export const GET = withTenant('ar', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const state = (url.searchParams.get('state') ?? 'GA').toUpperCase();
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  if (!from || !to || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    return NextResponse.json({ error: 'from and to are required (YYYY-MM-DD)' }, { status: 400 });
  }
  const ledger = await computeLedger(ctx, tsql, { state, period_start: from, period_end: to });
  return NextResponse.json(ledger);
});
