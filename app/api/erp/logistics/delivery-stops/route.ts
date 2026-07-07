// Delivery stops — list with filters.

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';

export const runtime = 'nodejs';

const ALLOWED_STATUSES = new Set([
  'unscheduled', 'scheduled', 'released', 'loading', 'loaded',
  'in_transit', 'arrived', 'delivered', 'skipped', 'cancelled',
]);

export const GET = withTenant('inventory', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const date = url.searchParams.get('date');
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  const status = url.searchParams.get('status');
  const truckId = url.searchParams.get('truck_id');
  const routeId = url.searchParams.get('route_id');
  const customerId = url.searchParams.get('customer_id');
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '500', 10) || 500, 5000);

  const statusFilter = status && ALLOWED_STATUSES.has(status) ? status : null;
  const truckFilter = truckId ? parseInt(truckId, 10) : null;
  const routeFilter = routeId ? parseInt(routeId, 10) : null;
  const customerFilter = customerId ? parseInt(customerId, 10) : null;

  const rows = await tsql<Record<string, unknown>>`
    SELECT ds.id, ds.stop_number, ds.sales_order_id, so.so_number,
           ds.route_id, r.route_number,
           ds.truck_shift_id, ds.truck_id,
           tr.truck_number, tr.name AS truck_name,
           tt.code AS truck_type_code,
           ds.sequence, ds.load_number,
           ds.customer_id, ds.customer_name_snap, ds.customer_phone_snap,
           ds.ship_city, ds.ship_state, ds.ship_zip,
           ds.zone_location, ds.distance_from_fc,
           ds.delivery_date, ds.time_window, ds.scheduled_time,
           ds.total_tsv, ds.pallet_count, ds.cubic_yards,
           ds.status,
           ds.ready_to_load_at, ds.released_at, ds.loading_started_at, ds.loaded_at,
           ds.trip_started_at, ds.arrived_at, ds.delivered_at,
           ds.is_skipped, ds.skip_reason,
           ds.delivery_notes, ds.dispatch_notes,
           ds.shipping_fee, ds.invoice_id,
           ds.source, ds.legacy_trip_id,
           ds.created_at, ds.updated_at
    FROM delivery_stops ds
    LEFT JOIN erp_sales_orders so ON so.id = ds.sales_order_id AND so.tenant_id = ds.tenant_id
    LEFT JOIN routes r            ON r.id  = ds.route_id       AND r.tenant_id  = ds.tenant_id
    LEFT JOIN trucks tr           ON tr.id = ds.truck_id       AND tr.tenant_id = ds.tenant_id
    LEFT JOIN truck_types tt      ON tt.id = tr.truck_type_id  AND tt.tenant_id = ds.tenant_id
    WHERE ds.tenant_id = ${ctx.tenant.id}
      AND (${date}::date IS NULL OR ds.delivery_date = ${date}::date)
      AND (${from}::date IS NULL OR ds.delivery_date >= ${from}::date)
      AND (${to}::date   IS NULL OR ds.delivery_date <= ${to}::date)
      AND (${statusFilter}::text IS NULL OR ds.status = ${statusFilter})
      AND (${truckFilter}::int  IS NULL OR ds.truck_id = ${truckFilter})
      AND (${routeFilter}::int  IS NULL OR ds.route_id = ${routeFilter})
      AND (${customerFilter}::int IS NULL OR ds.customer_id = ${customerFilter})
    ORDER BY ds.delivery_date DESC, ds.truck_id, ds.sequence NULLS LAST, ds.id
    LIMIT ${limit}
  `;
  return NextResponse.json({ delivery_stops: rows, count: rows.length });
});
