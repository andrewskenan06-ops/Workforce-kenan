// Logistics bridge — trigger + run history.
//
// GET  /api/erp/logistics/bridge  - list recent bridge runs
// POST /api/erp/logistics/bridge  - kick off a new pull from the legacy DB
//
// Body (optional):
//   {
//     entities?: ('truck_types'|'trucks'|'zones'|'shifts'|'routes'|'stops')[],
//     since?: ISO timestamp,
//     stops_window_days?: number  // default 30
//   }

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';
import {
  pullLogisticsFromLegacy,
  LogisticsBridgeError,
  type LogisticsEntity,
} from '@/lib/logistics/bridge';

export const runtime = 'nodejs';
// Bridge pulls can touch thousands of rows — give it room.
export const maxDuration = 300;

const ALLOWED: LogisticsEntity[] = ['truck_types', 'trucks', 'zones', 'shifts', 'routes', 'stops'];

export const GET = withTenant('inventory', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '20', 10) || 20, 200);

  const rows = await tsql<Record<string, unknown>>`
    SELECT id, run_started_at, run_completed_at, since_timestamp, entities_requested,
           truck_types_pulled, truck_types_created, truck_types_updated,
           trucks_pulled, trucks_created, trucks_updated,
           zones_pulled, zones_created, zones_updated,
           shifts_pulled, shifts_created, shifts_updated,
           routes_pulled, routes_created, routes_updated,
           stops_pulled, stops_created, stops_updated,
           failed_count, status, error, triggered_by
    FROM logistics_sync_log
    WHERE tenant_id = ${ctx.tenant.id}
    ORDER BY run_started_at DESC
    LIMIT ${limit}
  `;
  return NextResponse.json({ runs: rows, count: rows.length });
});

export const POST = withTenant('inventory', async (req, { ctx, tsql }) => {
  let body: {
    entities?: string[];
    since?: string | null;
    stops_window_days?: number;
  } = {};
  try {
    const text = await req.text();
    if (text) body = JSON.parse(text);
  } catch {
    // empty body is fine
  }

  const entities = body.entities?.filter((e): e is LogisticsEntity =>
    ALLOWED.includes(e as LogisticsEntity)
  );

  try {
    const result = await pullLogisticsFromLegacy(
      {
        entities: entities && entities.length > 0 ? entities : undefined,
        since: body.since ?? null,
        stops_window_days: body.stops_window_days,
        triggered_by: ctx.userId.toString(),
      },
      ctx,
      tsql
    );
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    if (err instanceof LogisticsBridgeError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
});
