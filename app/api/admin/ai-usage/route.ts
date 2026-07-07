// /api/admin/ai-usage — Anthropic spend dashboard data.
//
// Returns rollups for the active tenant:
//   - summary:  totals for the selected window
//   - byDay:    cost + tokens per day
//   - byFeature: cost + tokens per feature
//   - byModel:  cost + tokens per model
//   - recent:   last N raw calls
//
// Tenant scoping: uses requireTenantContext() so the page only ever shows
// the active tenant's spend. Owners only.

import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@/lib/db';
import { requireTenantContext } from '@/lib/tenant';

export const runtime = 'nodejs';

interface DayRow {
  day: string;
  calls: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  cost_usd: number;
}

interface BucketRow {
  bucket: string;
  calls: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  cost_usd: number;
}

interface RecentRow {
  id: number;
  created_at: string;
  feature: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  duration_ms: number | null;
  status: string;
  error: string | null;
}

export async function GET(req: NextRequest) {
  let ctx;
  try {
    ctx = await requireTenantContext();
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (ctx.role !== 'owner' && !ctx.isSuperAdmin) {
    return NextResponse.json({ error: 'Owners only' }, { status: 403 });
  }

  const url = new URL(req.url);
  const days = Math.min(parseInt(url.searchParams.get('days') ?? '30', 10) || 30, 365);
  const tenantId = ctx.tenant.id;

  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

  const [summary, byDay, byFeature, byModel, recent, monthToDate] = await Promise.all([
    sql`
      SELECT
        COUNT(*)::int                          AS calls,
        COALESCE(SUM(input_tokens), 0)::int    AS input_tokens,
        COALESCE(SUM(output_tokens), 0)::int   AS output_tokens,
        COALESCE(SUM(cache_read_tokens), 0)::int  AS cache_read_tokens,
        COALESCE(SUM(cache_write_tokens), 0)::int AS cache_write_tokens,
        COALESCE(SUM(cost_usd), 0)::float      AS cost_usd,
        COALESCE(SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END), 0)::int AS errors
      FROM ai_usage_log
      WHERE tenant_id = ${tenantId}
        AND created_at >= ${since}
    `,
    sql`
      SELECT
        TO_CHAR(date_trunc('day', created_at), 'YYYY-MM-DD') AS day,
        COUNT(*)::int                          AS calls,
        COALESCE(SUM(input_tokens), 0)::int    AS input_tokens,
        COALESCE(SUM(output_tokens), 0)::int   AS output_tokens,
        COALESCE(SUM(cache_read_tokens), 0)::int  AS cache_read_tokens,
        COALESCE(SUM(cache_write_tokens), 0)::int AS cache_write_tokens,
        COALESCE(SUM(cost_usd), 0)::float      AS cost_usd
      FROM ai_usage_log
      WHERE tenant_id = ${tenantId}
        AND created_at >= ${since}
      GROUP BY 1
      ORDER BY 1 ASC
    `,
    sql`
      SELECT
        feature                                AS bucket,
        COUNT(*)::int                          AS calls,
        COALESCE(SUM(input_tokens), 0)::int    AS input_tokens,
        COALESCE(SUM(output_tokens), 0)::int   AS output_tokens,
        COALESCE(SUM(cache_read_tokens), 0)::int  AS cache_read_tokens,
        COALESCE(SUM(cache_write_tokens), 0)::int AS cache_write_tokens,
        COALESCE(SUM(cost_usd), 0)::float      AS cost_usd
      FROM ai_usage_log
      WHERE tenant_id = ${tenantId}
        AND created_at >= ${since}
      GROUP BY 1
      ORDER BY cost_usd DESC
    `,
    sql`
      SELECT
        model                                  AS bucket,
        COUNT(*)::int                          AS calls,
        COALESCE(SUM(input_tokens), 0)::int    AS input_tokens,
        COALESCE(SUM(output_tokens), 0)::int   AS output_tokens,
        COALESCE(SUM(cache_read_tokens), 0)::int  AS cache_read_tokens,
        COALESCE(SUM(cache_write_tokens), 0)::int AS cache_write_tokens,
        COALESCE(SUM(cost_usd), 0)::float      AS cost_usd
      FROM ai_usage_log
      WHERE tenant_id = ${tenantId}
        AND created_at >= ${since}
      GROUP BY 1
      ORDER BY cost_usd DESC
    `,
    sql`
      SELECT id, created_at, feature, model,
             input_tokens, output_tokens, cost_usd, duration_ms, status, error
      FROM ai_usage_log
      WHERE tenant_id = ${tenantId}
      ORDER BY created_at DESC
      LIMIT 50
    `,
    sql`
      SELECT
        COALESCE(SUM(cost_usd), 0)::float AS cost_usd,
        COUNT(*)::int                     AS calls
      FROM ai_usage_log
      WHERE tenant_id = ${tenantId}
        AND created_at >= date_trunc('month', NOW())
    `,
  ]);

  return NextResponse.json({
    tenant: { id: ctx.tenant.id, name: ctx.tenant.name },
    window: { days, since },
    summary: summary[0],
    monthToDate: monthToDate[0],
    byDay: byDay as DayRow[],
    byFeature: byFeature as BucketRow[],
    byModel: byModel as BucketRow[],
    recent: recent as RecentRow[],
  });
}
