// Sales tax — NetSuite historical backfill trigger + run history.
//
// POST /api/erp/sales-tax/backfill { period_start, period_end }
//   Pulls line-level tax data from NetSuite via SuiteQL and upserts
//   into historical_sales_tax_lines. Returns run summary + reconciliation total.
//
// GET /api/erp/sales-tax/backfill
//   Lists recent backfill runs (for UI history / resume).

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';
import { pullTaxHistory } from '@/lib/erp/netsuite-tax-backfill';

export const runtime = 'nodejs';
export const maxDuration = 300;   // long-running SuiteQL pulls

interface RunRow {
  id: number;
  period_start: string;
  period_end: string;
  status: string;
  rows_fetched: number;
  rows_upserted: number;
  rows_skipped: number;
  total_tax_collected: number | null;
  total_taxable_sales: number | null;
  error_message: string | null;
  started_at: string;
  completed_at: string | null;
  triggered_by: string | null;
}

export const GET = withTenant('ar', async (_req, { ctx, tsql }) => {
  const rows = await tsql<RunRow>`
    SELECT id, period_start, period_end, status, rows_fetched, rows_upserted, rows_skipped,
           total_tax_collected, total_taxable_sales, error_message,
           started_at, completed_at, triggered_by
    FROM historical_sales_tax_runs
    WHERE tenant_id = ${ctx.tenant.id}
    ORDER BY started_at DESC
    LIMIT 50
  `;
  return NextResponse.json({ runs: rows, count: rows.length });
});

export const POST = withTenant('ar', async (req, { ctx, tsql }) => {
  const body = await req.json();
  const periodStart = body.period_start as string | undefined;
  const periodEnd = body.period_end as string | undefined;

  if (!periodStart || !periodEnd) {
    return NextResponse.json(
      { error: 'period_start and period_end are required (YYYY-MM-DD)' },
      { status: 400 }
    );
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(periodStart) || !/^\d{4}-\d{2}-\d{2}$/.test(periodEnd)) {
    return NextResponse.json({ error: 'dates must be YYYY-MM-DD' }, { status: 400 });
  }
  if (periodStart > periodEnd) {
    return NextResponse.json({ error: 'period_start must be <= period_end' }, { status: 400 });
  }

  const result = await pullTaxHistory(ctx, tsql, {
    period_start: periodStart,
    period_end: periodEnd,
    triggered_by: ctx.userId.toString(),
  });

  return NextResponse.json(result);
});
