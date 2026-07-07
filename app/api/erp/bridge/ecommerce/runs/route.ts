// List recent ecommerce bridge runs from ecommerce_sync_log.
//
// GET /api/erp/bridge/ecommerce/runs

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';

export const runtime = 'nodejs';

interface RunRow {
  id: number;
  run_started_at: string;
  run_completed_at: string | null;
  since_timestamp: string | null;
  pulled_count: number;
  created_count: number;
  updated_count: number;
  skipped_count: number;
  failed_count: number;
  unresolved_items: number;
  status: string;
  error: string | null;
  triggered_by: string | null;
}

export const GET = withTenant('ar', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '50', 10) || 50, 500);

  const rows = await tsql<RunRow>`
    SELECT id, run_started_at, run_completed_at, since_timestamp,
           pulled_count, created_count, updated_count, skipped_count,
           failed_count, unresolved_items, status, error, triggered_by
    FROM ecommerce_sync_log
    WHERE tenant_id = ${ctx.tenant.id}
    ORDER BY run_started_at DESC
    LIMIT ${limit}
  `;

  // Also return summary stats
  const summary = await tsql<{
    total_sos: number;
    from_ecommerce: number;
    last_synced: string | null;
  }>`
    SELECT
      COUNT(*)::int                                                  AS total_sos,
      COUNT(*) FILTER (WHERE ecommerce_order_id IS NOT NULL)::int    AS from_ecommerce,
      MAX(synced_at)                                                 AS last_synced
    FROM erp_sales_orders
    WHERE tenant_id = ${ctx.tenant.id}
  `;

  return NextResponse.json({
    runs: rows,
    summary: summary[0] ?? { total_sos: 0, from_ecommerce: 0, last_synced: null },
  });
});
