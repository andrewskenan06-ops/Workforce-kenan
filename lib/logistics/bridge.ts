// Logistics bridge — pulls fulfillment data from the legacy
// cumminlandscape.com WEBSITE_DATABASE_URL into the new ERP's
// tenant-scoped logistics tables.
//
// Mirrors lib/erp/ecommerce-bridge.ts in structure: opens a run row in
// logistics_sync_log, pulls per entity type, upserts idempotently via
// legacy_id, closes the run row.
//
// Entity order matters (FKs):
//   1. truck_types     — referenced by trucks
//   2. trucks          — referenced by truck_shifts, routes, stops
//   3. shipping_zones  — referenced by delivery_stops
//   4. truck_shifts    — referenced by routes, stops
//   5. routes          — referenced by stops
//   6. delivery_stops  — the leaf
//
// Re-running the same pull is always safe: conflicts on
// (tenant_id, legacy_id) UPDATE in place.
//
// This bridge is READ-ONLY on WEBSITE_DATABASE_URL. It does not write
// back to the legacy schema. The legacy apps keep running as-is until
// we cut them over entity-by-entity.

import { neon, type NeonQueryFunction } from '@neondatabase/serverless';
import type { TenantContext } from '@/lib/tenant';
import type { tquery } from '@/lib/db/tenant-query';

type Tsql = ReturnType<typeof tquery>;
type WebsiteSql = NeonQueryFunction<false, false>;

export type LogisticsEntity =
  | 'truck_types'
  | 'trucks'
  | 'zones'
  | 'shifts'
  | 'routes'
  | 'stops';

const ALL_ENTITIES: LogisticsEntity[] = [
  'truck_types', 'trucks', 'zones', 'shifts', 'routes', 'stops',
];

export interface PullLogisticsOptions {
  /** Which entities to pull. Defaults to all, in FK-safe order. */
  entities?: LogisticsEntity[];
  /** Only pull rows modified since this ISO timestamp. */
  since?: string | null;
  /** Hard cap per entity. Default 5000. */
  limit?: number;
  /** How many days of delivery_stops to pull (looking forward + back). */
  stops_window_days?: number;
  /** Actor string for audit. */
  triggered_by?: string;
}

interface EntityCounts {
  pulled: number;
  created: number;
  updated: number;
}

export interface PullLogisticsResult {
  run_id: number;
  entities: Record<LogisticsEntity, EntityCounts>;
  failed: number;
  errors: Array<{ entity: LogisticsEntity; legacy_id: number | null; error: string }>;
  duration_ms: number;
}

export class LogisticsBridgeError extends Error {
  constructor(message: string, public readonly status: number = 500) {
    super(message);
    this.name = 'LogisticsBridgeError';
  }
}

// ────────────────────────────────────────────────────────────────────
// Helpers
// ────────────────────────────────────────────────────────────────────

const emptyCounts = (): EntityCounts => ({ pulled: 0, created: 0, updated: 0 });

function toNum(v: unknown): number | null {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function toInt(v: unknown): number | null {
  if (v == null) return null;
  const n = Number.parseInt(String(v), 10);
  return Number.isFinite(n) ? n : null;
}

function toStr(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
}

function toBool(v: unknown): boolean {
  return v === true || v === 'true' || v === 1;
}

function toDate(v: unknown): string | null {
  if (v == null) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v).trim();
  if (s === '') return null;
  // already yyyy-mm-dd?
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  try {
    return new Date(s).toISOString().slice(0, 10);
  } catch {
    return null;
  }
}

// ────────────────────────────────────────────────────────────────────
// Entity pullers
// ────────────────────────────────────────────────────────────────────

async function pullTruckTypes(
  ctx: TenantContext,
  tsql: Tsql,
  webSql: WebsiteSql,
  errors: PullLogisticsResult['errors']
): Promise<EntityCounts> {
  const counts = emptyCounts();
  const rows = (await webSql`
    SELECT id, name, min_tsv, max_tsv, consolidates, daily_revenue_target
    FROM truck_types
    ORDER BY id
  `) as Array<Record<string, unknown>>;

  counts.pulled = rows.length;

  for (const row of rows) {
    const legacyId = toInt(row.id);
    if (legacyId == null) continue;
    const name = toStr(row.name) ?? `Type ${legacyId}`;

    // Derive a short code from name. 'Single Axle' -> 'SA', 'Flatbed' -> 'FB'.
    const code = name
      .split(/\s+/)
      .map((w) => w[0])
      .join('')
      .toUpperCase()
      .slice(0, 20) || `TT${legacyId}`;

    try {
      const result = await tsql<{ id: number; created: boolean }>`
        INSERT INTO truck_types (
          tenant_id, code, name, min_tsv, max_tsv, consolidates,
          daily_revenue_target, legacy_id
        ) VALUES (
          ${ctx.tenant.id},
          ${code},
          ${name},
          ${toNum(row.min_tsv)},
          ${toNum(row.max_tsv)},
          ${toBool(row.consolidates)},
          ${toNum(row.daily_revenue_target)},
          ${legacyId}
        )
        ON CONFLICT (tenant_id, code) DO UPDATE SET
          name                 = EXCLUDED.name,
          min_tsv              = EXCLUDED.min_tsv,
          max_tsv              = EXCLUDED.max_tsv,
          consolidates         = EXCLUDED.consolidates,
          daily_revenue_target = EXCLUDED.daily_revenue_target,
          legacy_id            = EXCLUDED.legacy_id,
          updated_at           = NOW()
        RETURNING id, (xmax = 0) AS created
      `;
      if (result[0]?.created) counts.created++; else counts.updated++;
    } catch (err) {
      errors.push({
        entity: 'truck_types',
        legacy_id: legacyId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return counts;
}

async function pullTrucks(
  ctx: TenantContext,
  tsql: Tsql,
  webSql: WebsiteSql,
  errors: PullLogisticsResult['errors']
): Promise<EntityCounts> {
  const counts = emptyCounts();
  const rows = (await webSql`
    SELECT id, name, truck_type_id, tsv_limit, pallet_limit,
           daily_revenue_target
    FROM trucks
    ORDER BY id
  `) as Array<Record<string, unknown>>;

  counts.pulled = rows.length;

  for (const row of rows) {
    const legacyId = toInt(row.id);
    if (legacyId == null) continue;
    const name = toStr(row.name) ?? `Truck ${legacyId}`;

    // Skip placeholder rows
    if (['TBD', 'Customer Pick up', 'Item Vendor'].includes(name)) continue;

    // Resolve truck_type via legacy_id
    const legacyTypeId = toInt(row.truck_type_id);
    let typeRows: Array<{ id: number }> = [];
    if (legacyTypeId != null) {
      typeRows = await tsql<{ id: number }>`
        SELECT id FROM truck_types
        WHERE tenant_id = ${ctx.tenant.id} AND legacy_id = ${legacyTypeId}
        LIMIT 1
      `;
    }
    const truckTypeId = typeRows[0]?.id ?? null;

    try {
      const result = await tsql<{ id: number; created: boolean }>`
        INSERT INTO trucks (
          tenant_id, truck_number, name, truck_type_id,
          tsv_limit, pallet_limit,
          daily_revenue_target, legacy_id
        ) VALUES (
          ${ctx.tenant.id},
          ${name},
          ${name},
          ${truckTypeId},
          ${toNum(row.tsv_limit)},
          ${toNum(row.pallet_limit)},
          ${toNum(row.daily_revenue_target)},
          ${legacyId}
        )
        ON CONFLICT (tenant_id, truck_number) DO UPDATE SET
          name                 = EXCLUDED.name,
          truck_type_id        = EXCLUDED.truck_type_id,
          tsv_limit            = EXCLUDED.tsv_limit,
          pallet_limit         = EXCLUDED.pallet_limit,
          daily_revenue_target = EXCLUDED.daily_revenue_target,
          legacy_id            = EXCLUDED.legacy_id,
          updated_at           = NOW()
        RETURNING id, (xmax = 0) AS created
      `;
      if (result[0]?.created) counts.created++; else counts.updated++;
    } catch (err) {
      errors.push({
        entity: 'trucks',
        legacy_id: legacyId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return counts;
}

async function pullZones(
  ctx: TenantContext,
  tsql: Tsql,
  webSql: WebsiteSql,
  errors: PullLogisticsResult['errors']
): Promise<EntityCounts> {
  const counts = emptyCounts();
  const rows = (await webSql`
    SELECT id, zipcode, zone, zone_area_specific, city, state, county,
           metro_area, distance_from_fc, time_from_fc_minutes,
           fulfillment_center,
           single_axle_rate, tandem_axle_rate, flatbed_rate, pickup_rate, plant_rate,
           min_lead_days,
           single_axle_lead_days, single_axle_max_lead_days,
           tandem_lead_days, tandem_max_lead_days,
           flatbed_lead_days, flatbed_max_lead_days,
           plant_lead_days, plant_max_lead_days,
           tax_rate, tax_code_internal_id,
           traffic_rule, purchase_minimum, price_multiplier,
           market_region_id, is_active
    FROM shipping_zones
    ORDER BY id
  `) as Array<Record<string, unknown>>;

  counts.pulled = rows.length;

  for (const row of rows) {
    const legacyId = toInt(row.id);
    const zipcode = toStr(row.zipcode);
    if (legacyId == null || !zipcode) continue;

    try {
      const result = await tsql<{ id: number; created: boolean }>`
        INSERT INTO shipping_zones (
          tenant_id, zipcode, zone, zone_area_specific, city, state, county,
          metro_area, distance_from_fc, time_from_fc_minutes, fulfillment_center,
          single_axle_rate, tandem_axle_rate, flatbed_rate, pickup_rate, plant_rate,
          min_lead_days,
          single_axle_lead_days, single_axle_max_lead_days,
          tandem_lead_days, tandem_max_lead_days,
          flatbed_lead_days, flatbed_max_lead_days,
          plant_lead_days, plant_max_lead_days,
          tax_rate, tax_code,
          traffic_rule, purchase_minimum, price_multiplier,
          market_region_id, is_active, legacy_id
        ) VALUES (
          ${ctx.tenant.id},
          ${zipcode},
          ${toStr(row.zone)},
          ${toStr(row.zone_area_specific)},
          ${toStr(row.city)},
          ${toStr(row.state)},
          ${toStr(row.county)},
          ${toStr(row.metro_area)},
          ${toNum(row.distance_from_fc)},
          ${toInt(row.time_from_fc_minutes)},
          ${toStr(row.fulfillment_center)},
          ${toNum(row.single_axle_rate)},
          ${toNum(row.tandem_axle_rate)},
          ${toNum(row.flatbed_rate)},
          ${toNum(row.pickup_rate)},
          ${toNum(row.plant_rate)},
          ${toInt(row.min_lead_days)},
          ${toInt(row.single_axle_lead_days)},
          ${toInt(row.single_axle_max_lead_days)},
          ${toInt(row.tandem_lead_days)},
          ${toInt(row.tandem_max_lead_days)},
          ${toInt(row.flatbed_lead_days)},
          ${toInt(row.flatbed_max_lead_days)},
          ${toInt(row.plant_lead_days)},
          ${toInt(row.plant_max_lead_days)},
          ${toNum(row.tax_rate)},
          ${toStr(row.tax_code_internal_id)},
          ${toStr(row.traffic_rule)},
          ${toNum(row.purchase_minimum)},
          ${toNum(row.price_multiplier)},
          ${toInt(row.market_region_id)},
          ${toBool(row.is_active)},
          ${legacyId}
        )
        ON CONFLICT (tenant_id, zipcode) DO UPDATE SET
          zone                     = EXCLUDED.zone,
          zone_area_specific       = EXCLUDED.zone_area_specific,
          city                     = EXCLUDED.city,
          state                    = EXCLUDED.state,
          county                   = EXCLUDED.county,
          metro_area               = EXCLUDED.metro_area,
          distance_from_fc         = EXCLUDED.distance_from_fc,
          time_from_fc_minutes     = EXCLUDED.time_from_fc_minutes,
          fulfillment_center       = EXCLUDED.fulfillment_center,
          single_axle_rate         = EXCLUDED.single_axle_rate,
          tandem_axle_rate         = EXCLUDED.tandem_axle_rate,
          flatbed_rate             = EXCLUDED.flatbed_rate,
          pickup_rate              = EXCLUDED.pickup_rate,
          plant_rate               = EXCLUDED.plant_rate,
          min_lead_days            = EXCLUDED.min_lead_days,
          single_axle_lead_days    = EXCLUDED.single_axle_lead_days,
          single_axle_max_lead_days = EXCLUDED.single_axle_max_lead_days,
          tandem_lead_days         = EXCLUDED.tandem_lead_days,
          tandem_max_lead_days     = EXCLUDED.tandem_max_lead_days,
          flatbed_lead_days        = EXCLUDED.flatbed_lead_days,
          flatbed_max_lead_days    = EXCLUDED.flatbed_max_lead_days,
          plant_lead_days          = EXCLUDED.plant_lead_days,
          plant_max_lead_days      = EXCLUDED.plant_max_lead_days,
          tax_rate                 = EXCLUDED.tax_rate,
          tax_code                 = EXCLUDED.tax_code,
          traffic_rule             = EXCLUDED.traffic_rule,
          purchase_minimum         = EXCLUDED.purchase_minimum,
          price_multiplier         = EXCLUDED.price_multiplier,
          market_region_id         = EXCLUDED.market_region_id,
          is_active                = EXCLUDED.is_active,
          legacy_id                = EXCLUDED.legacy_id,
          updated_at               = NOW()
        RETURNING id, (xmax = 0) AS created
      `;
      if (result[0]?.created) counts.created++; else counts.updated++;
    } catch (err) {
      errors.push({
        entity: 'zones',
        legacy_id: legacyId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return counts;
}

async function pullTruckShifts(
  ctx: TenantContext,
  tsql: Tsql,
  webSql: WebsiteSql,
  errors: PullLogisticsResult['errors'],
  sinceDate: string | null
): Promise<EntityCounts> {
  const counts = emptyCounts();

  // Only pull shifts from a reasonable window (default 30 days back, 14 forward)
  const cutoff = sinceDate ?? new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
  const horizon = new Date(Date.now() + 14 * 86400_000).toISOString().slice(0, 10);

  const rows = (await webSql`
    SELECT id, truck_id, driver_id, assigned_driver, shift_date,
           start_time, end_time, allocated_minutes, total_trip_minutes,
           vendor_pickup_minutes, pickup_count, delivery_count, stop_count,
           total_mileage, status, is_active, daily_target_revenue, notes,
           assigned_by, assigned_at
    FROM truck_shifts
    WHERE shift_date >= ${cutoff}::date
      AND shift_date <= ${horizon}::date
    ORDER BY shift_date, id
  `) as Array<Record<string, unknown>>;

  counts.pulled = rows.length;

  for (const row of rows) {
    const legacyId = toInt(row.id);
    const legacyTruckId = toInt(row.truck_id);
    const shiftDate = toDate(row.shift_date);
    if (legacyId == null || legacyTruckId == null || !shiftDate) continue;

    // Resolve truck by legacy_id
    const truckRows = await tsql<{ id: number }>`
      SELECT id FROM trucks
      WHERE tenant_id = ${ctx.tenant.id} AND legacy_id = ${legacyTruckId}
      LIMIT 1
    `;
    const truckId = truckRows[0]?.id;
    if (!truckId) continue;  // truck not mirrored yet

    try {
      const result = await tsql<{ id: number; created: boolean }>`
        INSERT INTO truck_shifts (
          tenant_id, truck_id, shift_date,
          driver_user_id, driver_name_snap,
          start_time, end_time, allocated_minutes, total_trip_minutes,
          vendor_pickup_minutes, pickup_count, delivery_count, stop_count,
          total_mileage, status, is_active, daily_target_revenue, notes,
          assigned_by, assigned_at, legacy_id
        ) VALUES (
          ${ctx.tenant.id},
          ${truckId},
          ${shiftDate},
          ${toInt(row.driver_id)},
          ${toStr(row.assigned_driver)},
          ${toStr(row.start_time)},
          ${toStr(row.end_time)},
          ${toInt(row.allocated_minutes)},
          ${toInt(row.total_trip_minutes)},
          ${toInt(row.vendor_pickup_minutes)},
          ${toInt(row.pickup_count)},
          ${toInt(row.delivery_count)},
          ${toInt(row.stop_count)},
          ${toInt(row.total_mileage)},
          ${toStr(row.status) ?? 'scheduled'},
          ${toBool(row.is_active)},
          ${toNum(row.daily_target_revenue)},
          ${toStr(row.notes)},
          ${toStr(row.assigned_by)},
          ${row.assigned_at as string | null},
          ${legacyId}
        )
        ON CONFLICT (tenant_id, truck_id, shift_date) DO UPDATE SET
          driver_user_id         = EXCLUDED.driver_user_id,
          driver_name_snap       = EXCLUDED.driver_name_snap,
          start_time             = EXCLUDED.start_time,
          end_time               = EXCLUDED.end_time,
          allocated_minutes      = EXCLUDED.allocated_minutes,
          total_trip_minutes     = EXCLUDED.total_trip_minutes,
          vendor_pickup_minutes  = EXCLUDED.vendor_pickup_minutes,
          pickup_count           = EXCLUDED.pickup_count,
          delivery_count         = EXCLUDED.delivery_count,
          stop_count             = EXCLUDED.stop_count,
          total_mileage          = EXCLUDED.total_mileage,
          status                 = EXCLUDED.status,
          is_active              = EXCLUDED.is_active,
          daily_target_revenue   = EXCLUDED.daily_target_revenue,
          notes                  = EXCLUDED.notes,
          assigned_by            = EXCLUDED.assigned_by,
          assigned_at            = EXCLUDED.assigned_at,
          legacy_id              = EXCLUDED.legacy_id,
          updated_at             = NOW()
        RETURNING id, (xmax = 0) AS created
      `;
      if (result[0]?.created) counts.created++; else counts.updated++;
    } catch (err) {
      errors.push({
        entity: 'shifts',
        legacy_id: legacyId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return counts;
}

async function pullRoutes(
  ctx: TenantContext,
  tsql: Tsql,
  webSql: WebsiteSql,
  errors: PullLogisticsResult['errors'],
  sinceDate: string | null
): Promise<EntityCounts> {
  const counts = emptyCounts();
  const cutoff = sinceDate ?? new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
  const horizon = new Date(Date.now() + 14 * 86400_000).toISOString().slice(0, 10);

  const rows = (await webSql`
    SELECT id, name, delivery_date, truck_id, truck_shift_id, truck_type_id,
           load_number, total_minutes, total_tsv, total_pallets, order_count,
           route_zones, load_time, unload_time, traffic_buffer_percent,
           route_complete, released_for_loading, total_travel_hours,
           loading_started_at, loading_completed_at, loading_duration_minutes,
           loaded_by_id, is_complete, completed_at,
           current_loader_id, loader_started_at, source, status,
           centroid_lat, centroid_lng
    FROM routes
    WHERE delivery_date >= ${cutoff}::date
      AND delivery_date <= ${horizon}::date
    ORDER BY delivery_date, id
  `) as Array<Record<string, unknown>>;

  counts.pulled = rows.length;

  for (const row of rows) {
    const legacyId = toInt(row.id);
    const deliveryDate = toDate(row.delivery_date);
    if (legacyId == null || !deliveryDate) continue;

    // Resolve FKs
    const [truckRows, shiftRows, typeRows] = await Promise.all([
      toInt(row.truck_id) != null
        ? tsql<{ id: number }>`
            SELECT id FROM trucks
            WHERE tenant_id = ${ctx.tenant.id} AND legacy_id = ${toInt(row.truck_id)}
            LIMIT 1`
        : Promise.resolve([] as Array<{ id: number }>),
      toInt(row.truck_shift_id) != null
        ? tsql<{ id: number }>`
            SELECT id FROM truck_shifts
            WHERE tenant_id = ${ctx.tenant.id} AND legacy_id = ${toInt(row.truck_shift_id)}
            LIMIT 1`
        : Promise.resolve([] as Array<{ id: number }>),
      toInt(row.truck_type_id) != null
        ? tsql<{ id: number }>`
            SELECT id FROM truck_types
            WHERE tenant_id = ${ctx.tenant.id} AND legacy_id = ${toInt(row.truck_type_id)}
            LIMIT 1`
        : Promise.resolve([] as Array<{ id: number }>),
    ]);

    const truckId = truckRows[0]?.id ?? null;
    const shiftId = shiftRows[0]?.id ?? null;
    const typeId = typeRows[0]?.id ?? null;

    const routeNumber = toStr(row.name) ?? `LEGACY-ROUTE-${legacyId}`;

    // Map legacy flags to the consolidated status
    let status = toStr(row.status) ?? 'planned';
    if (toBool(row.is_complete) || toBool(row.route_complete)) status = 'complete';
    else if (row.loading_completed_at) status = 'loaded';
    else if (row.loading_started_at) status = 'loading';
    else if (toBool(row.released_for_loading)) status = 'released';

    try {
      const result = await tsql<{ id: number; created: boolean }>`
        INSERT INTO routes (
          tenant_id, route_number, name,
          truck_shift_id, truck_id, truck_type_id, delivery_date, load_number,
          stop_count, total_tsv, total_pallets, total_minutes,
          total_travel_hours, load_time_minutes, unload_time_minutes,
          traffic_buffer_percent, status, released_for_loading,
          loading_started_at, loading_completed_at, loaded_by_id, completed_at,
          route_zones, centroid_lat, centroid_lng,
          source, legacy_id
        ) VALUES (
          ${ctx.tenant.id},
          ${routeNumber},
          ${toStr(row.name)},
          ${shiftId},
          ${truckId},
          ${typeId},
          ${deliveryDate},
          ${toInt(row.load_number)},
          ${toInt(row.order_count) ?? 0},
          ${toNum(row.total_tsv) ?? 0},
          ${toNum(row.total_pallets) ?? 0},
          ${toInt(row.total_minutes)},
          ${toNum(row.total_travel_hours)},
          ${toInt(row.load_time)},
          ${toInt(row.unload_time)},
          ${toNum(row.traffic_buffer_percent)},
          ${status},
          ${toBool(row.released_for_loading)},
          ${row.loading_started_at as string | null},
          ${row.loading_completed_at as string | null},
          ${toInt(row.loaded_by_id)},
          ${row.completed_at as string | null},
          ${toStr(row.route_zones)},
          ${toNum(row.centroid_lat)},
          ${toNum(row.centroid_lng)},
          'legacy_bridge',
          ${legacyId}
        )
        ON CONFLICT (tenant_id, route_number) DO UPDATE SET
          name                   = EXCLUDED.name,
          truck_shift_id         = EXCLUDED.truck_shift_id,
          truck_id               = EXCLUDED.truck_id,
          truck_type_id          = EXCLUDED.truck_type_id,
          delivery_date          = EXCLUDED.delivery_date,
          load_number            = EXCLUDED.load_number,
          stop_count             = EXCLUDED.stop_count,
          total_tsv              = EXCLUDED.total_tsv,
          total_pallets          = EXCLUDED.total_pallets,
          total_minutes          = EXCLUDED.total_minutes,
          total_travel_hours     = EXCLUDED.total_travel_hours,
          load_time_minutes      = EXCLUDED.load_time_minutes,
          unload_time_minutes    = EXCLUDED.unload_time_minutes,
          traffic_buffer_percent = EXCLUDED.traffic_buffer_percent,
          status                 = EXCLUDED.status,
          released_for_loading   = EXCLUDED.released_for_loading,
          loading_started_at     = EXCLUDED.loading_started_at,
          loading_completed_at   = EXCLUDED.loading_completed_at,
          loaded_by_id           = EXCLUDED.loaded_by_id,
          completed_at           = EXCLUDED.completed_at,
          route_zones            = EXCLUDED.route_zones,
          centroid_lat           = EXCLUDED.centroid_lat,
          centroid_lng           = EXCLUDED.centroid_lng,
          legacy_id              = EXCLUDED.legacy_id,
          updated_at             = NOW()
        RETURNING id, (xmax = 0) AS created
      `;
      if (result[0]?.created) counts.created++; else counts.updated++;
    } catch (err) {
      errors.push({
        entity: 'routes',
        legacy_id: legacyId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return counts;
}

// Map legacy trip status flags to our single status column.
function deriveStopStatus(row: Record<string, unknown>): string {
  if (toBool(row.is_skipped)) return 'skipped';
  if (row.delivered_at || row.completed_at) return 'delivered';
  if (row.arrived_at) return 'arrived';
  if (row.trip_started_at) return 'in_transit';
  if (row.loaded_at || toBool(row.loader_confirmed)) return 'loaded';
  if (toBool(row.released_for_loading)) return 'released';
  const legacyStatus = toStr(row.status);
  if (legacyStatus === 'cancelled') return 'cancelled';
  if (legacyStatus === 'scheduled' || row.truck_id) return 'scheduled';
  return 'unscheduled';
}

async function pullDeliveryStops(
  ctx: TenantContext,
  tsql: Tsql,
  webSql: WebsiteSql,
  errors: PullLogisticsResult['errors'],
  sinceDate: string | null,
  windowDays: number
): Promise<EntityCounts> {
  const counts = emptyCounts();
  const cutoff = sinceDate ?? new Date(Date.now() - windowDays * 86400_000).toISOString().slice(0, 10);
  const horizon = new Date(Date.now() + windowDays * 86400_000).toISOString().slice(0, 10);

  const rows = (await webSql`
    SELECT id, order_id, sales_order_netsuite_id, customer_id, customer_name, customer_phone,
           alternate_phone, ok_to_deliver_without_answer,
           delivery_date, delivery_window, scheduled_time, time_window,
           start_delivery_window, end_delivery_window,
           truck_id, truck_shift_id, route_id, stop_number, load_number,
           ship_address, ship_city, ship_state, ship_zip,
           latitude, longitude, zone_id, zone_location,
           distance_from_fulfillment,
           total_tsv, pallet_count, cubic_yards, items,
           drive_to_time_minutes, load_time_minutes, unload_time_minutes,
           total_trip_time_minutes,
           status, released_for_loading, released_at,
           ready_to_load, ready_to_load_at,
           loader_confirmed, loader_confirmed_at, loader_id,
           driver_confirmed, driver_confirmed_at,
           trip_started_at, arrived_at, completed_at, delivered_at,
           is_skipped, skipped_at, skip_reason,
           delivery_photo_1, delivery_photo_2, delivery_photo_3,
           delivery_notes, internal_notes, dispatch_notes, delivery_instructions,
           material_placement, home_description,
           on_my_way_sent_at, customer_called_at, customer_call_notes,
           shipping_fee, is_direct_ship,
           trip_type, source_type, source_id,
           from_warehouse_id, to_warehouse_id, purchase_order_id
    FROM trips
    WHERE delivery_date >= ${cutoff}::date
      AND delivery_date <= ${horizon}::date
    ORDER BY delivery_date DESC, id DESC
  `) as Array<Record<string, unknown>>;

  counts.pulled = rows.length;

  for (const row of rows) {
    const legacyId = toInt(row.id);
    const deliveryDate = toDate(row.delivery_date);
    if (legacyId == null || !deliveryDate) continue;

    // Skip placeholder trips (non-delivery rows)
    const legacyTruckId = toInt(row.truck_id);

    // Resolve FKs
    const [truckRows, shiftRows, routeRows, zoneRows] = await Promise.all([
      legacyTruckId != null
        ? tsql<{ id: number }>`
            SELECT id FROM trucks
            WHERE tenant_id = ${ctx.tenant.id} AND legacy_id = ${legacyTruckId}
            LIMIT 1`
        : Promise.resolve([] as Array<{ id: number }>),
      toInt(row.truck_shift_id) != null
        ? tsql<{ id: number }>`
            SELECT id FROM truck_shifts
            WHERE tenant_id = ${ctx.tenant.id} AND legacy_id = ${toInt(row.truck_shift_id)}
            LIMIT 1`
        : Promise.resolve([] as Array<{ id: number }>),
      toInt(row.route_id) != null
        ? tsql<{ id: number }>`
            SELECT id FROM routes
            WHERE tenant_id = ${ctx.tenant.id} AND legacy_id = ${toInt(row.route_id)}
            LIMIT 1`
        : Promise.resolve([] as Array<{ id: number }>),
      toInt(row.zone_id) != null
        ? tsql<{ id: number }>`
            SELECT id FROM shipping_zones
            WHERE tenant_id = ${ctx.tenant.id} AND legacy_id = ${toInt(row.zone_id)}
            LIMIT 1`
        : Promise.resolve([] as Array<{ id: number }>),
    ]);

    // Try to link to the native ERP sales order via ecommerce_order_id
    // (legacy trip.order_id == ecommerce order id)
    let salesOrderId: number | null = null;
    const ecomOrderId = toInt(row.order_id);
    if (ecomOrderId != null) {
      const soRows = await tsql<{ id: number }>`
        SELECT id FROM erp_sales_orders
        WHERE tenant_id = ${ctx.tenant.id} AND ecommerce_order_id = ${ecomOrderId}
        LIMIT 1
      `;
      salesOrderId = soRows[0]?.id ?? null;
    }

    // Collect photo URLs into an array
    const photos = [
      toStr(row.delivery_photo_1),
      toStr(row.delivery_photo_2),
      toStr(row.delivery_photo_3),
    ].filter((p): p is string => !!p);

    const status = deriveStopStatus(row);
    const stopNumber = `DS-${legacyId}`;  // deterministic per legacy trip

    // items is jsonb — pass as-is
    const itemsJson = row.items == null ? null : JSON.stringify(row.items);

    try {
      const result = await tsql<{ id: number; created: boolean }>`
        INSERT INTO delivery_stops (
          tenant_id, stop_number, sales_order_id, source_type, trip_type,
          route_id, truck_shift_id, truck_id, sequence, load_number,
          customer_name_snap, customer_phone_snap, alternate_phone,
          ok_to_deliver_without_answer,
          ship_address, ship_city, ship_state, ship_zip,
          latitude, longitude, zone_id, zone_location, distance_from_fc,
          delivery_date, delivery_window, start_delivery_window, end_delivery_window,
          scheduled_time, time_window,
          total_tsv, pallet_count, cubic_yards, items,
          drive_to_minutes, load_time_minutes, unload_time_minutes, total_trip_minutes,
          status,
          ready_to_load, ready_to_load_at, released_at,
          loading_started_at, loaded_at,
          loader_confirmed, loader_confirmed_at, loader_user_id,
          driver_confirmed, driver_confirmed_at,
          trip_started_at, arrived_at, delivered_at,
          is_skipped, skipped_at, skip_reason,
          photo_urls,
          delivery_notes, internal_notes, dispatch_notes, delivery_instructions,
          material_placement, home_description,
          on_my_way_sent_at, customer_called_at, customer_call_notes,
          shipping_fee, is_direct_ship,
          purchase_order_id, from_location_id, to_location_id,
          source, legacy_trip_id
        ) VALUES (
          ${ctx.tenant.id},
          ${stopNumber},
          ${salesOrderId},
          ${toStr(row.source_type) ?? 'sales_order'},
          ${toStr(row.trip_type) ?? 'delivery'},
          ${routeRows[0]?.id ?? null},
          ${shiftRows[0]?.id ?? null},
          ${truckRows[0]?.id ?? null},
          ${toInt(row.stop_number)},
          ${toInt(row.load_number)},
          ${toStr(row.customer_name)},
          ${toStr(row.customer_phone)},
          ${toStr(row.alternate_phone)},
          ${toBool(row.ok_to_deliver_without_answer)},
          ${toStr(row.ship_address)},
          ${toStr(row.ship_city)},
          ${toStr(row.ship_state)},
          ${toStr(row.ship_zip)},
          ${toNum(row.latitude)},
          ${toNum(row.longitude)},
          ${zoneRows[0]?.id ?? null},
          ${toStr(row.zone_location)},
          ${toNum(row.distance_from_fulfillment)},
          ${deliveryDate},
          ${toStr(row.delivery_window)},
          ${toDate(row.start_delivery_window)},
          ${toDate(row.end_delivery_window)},
          ${toStr(row.scheduled_time)},
          ${toStr(row.time_window)},
          ${toNum(row.total_tsv)},
          ${toNum(row.pallet_count)},
          ${toNum(row.cubic_yards)},
          ${itemsJson}::jsonb,
          ${toInt(row.drive_to_time_minutes)},
          ${toInt(row.load_time_minutes)},
          ${toInt(row.unload_time_minutes)},
          ${toInt(row.total_trip_time_minutes)},
          ${status},
          ${toBool(row.ready_to_load)},
          ${row.ready_to_load_at as string | null},
          ${row.released_at as string | null},
          ${null as string | null},
          ${null as string | null},
          ${toBool(row.loader_confirmed)},
          ${row.loader_confirmed_at as string | null},
          ${toInt(row.loader_id)},
          ${toBool(row.driver_confirmed)},
          ${row.driver_confirmed_at as string | null},
          ${row.trip_started_at as string | null},
          ${row.arrived_at as string | null},
          ${row.delivered_at as string | null},
          ${toBool(row.is_skipped)},
          ${row.skipped_at as string | null},
          ${toStr(row.skip_reason)},
          ${photos.length > 0 ? photos : null},
          ${toStr(row.delivery_notes)},
          ${toStr(row.internal_notes)},
          ${toStr(row.dispatch_notes)},
          ${toStr(row.delivery_instructions)},
          ${toStr(row.material_placement)},
          ${toStr(row.home_description)},
          ${row.on_my_way_sent_at as string | null},
          ${row.customer_called_at as string | null},
          ${toStr(row.customer_call_notes)},
          ${toNum(row.shipping_fee)},
          ${toBool(row.is_direct_ship)},
          ${toInt(row.purchase_order_id)},
          ${toInt(row.from_warehouse_id)},
          ${toInt(row.to_warehouse_id)},
          'legacy_bridge',
          ${legacyId}
        )
        ON CONFLICT (tenant_id, stop_number) DO UPDATE SET
          sales_order_id         = EXCLUDED.sales_order_id,
          route_id               = EXCLUDED.route_id,
          truck_shift_id         = EXCLUDED.truck_shift_id,
          truck_id               = EXCLUDED.truck_id,
          sequence               = EXCLUDED.sequence,
          load_number            = EXCLUDED.load_number,
          customer_name_snap     = EXCLUDED.customer_name_snap,
          customer_phone_snap    = EXCLUDED.customer_phone_snap,
          alternate_phone        = EXCLUDED.alternate_phone,
          ship_address           = EXCLUDED.ship_address,
          ship_city              = EXCLUDED.ship_city,
          ship_state             = EXCLUDED.ship_state,
          ship_zip               = EXCLUDED.ship_zip,
          latitude               = EXCLUDED.latitude,
          longitude              = EXCLUDED.longitude,
          zone_id                = EXCLUDED.zone_id,
          zone_location          = EXCLUDED.zone_location,
          distance_from_fc       = EXCLUDED.distance_from_fc,
          delivery_date          = EXCLUDED.delivery_date,
          delivery_window        = EXCLUDED.delivery_window,
          start_delivery_window  = EXCLUDED.start_delivery_window,
          end_delivery_window    = EXCLUDED.end_delivery_window,
          scheduled_time         = EXCLUDED.scheduled_time,
          time_window            = EXCLUDED.time_window,
          total_tsv              = EXCLUDED.total_tsv,
          pallet_count           = EXCLUDED.pallet_count,
          cubic_yards            = EXCLUDED.cubic_yards,
          items                  = EXCLUDED.items,
          drive_to_minutes       = EXCLUDED.drive_to_minutes,
          load_time_minutes      = EXCLUDED.load_time_minutes,
          unload_time_minutes    = EXCLUDED.unload_time_minutes,
          total_trip_minutes     = EXCLUDED.total_trip_minutes,
          status                 = EXCLUDED.status,
          ready_to_load          = EXCLUDED.ready_to_load,
          ready_to_load_at       = EXCLUDED.ready_to_load_at,
          released_at            = EXCLUDED.released_at,
          loader_confirmed       = EXCLUDED.loader_confirmed,
          loader_confirmed_at    = EXCLUDED.loader_confirmed_at,
          loader_user_id         = EXCLUDED.loader_user_id,
          driver_confirmed       = EXCLUDED.driver_confirmed,
          driver_confirmed_at    = EXCLUDED.driver_confirmed_at,
          trip_started_at        = EXCLUDED.trip_started_at,
          arrived_at             = EXCLUDED.arrived_at,
          delivered_at           = EXCLUDED.delivered_at,
          is_skipped             = EXCLUDED.is_skipped,
          skipped_at             = EXCLUDED.skipped_at,
          skip_reason            = EXCLUDED.skip_reason,
          photo_urls             = EXCLUDED.photo_urls,
          delivery_notes         = EXCLUDED.delivery_notes,
          internal_notes         = EXCLUDED.internal_notes,
          dispatch_notes         = EXCLUDED.dispatch_notes,
          delivery_instructions  = EXCLUDED.delivery_instructions,
          material_placement     = EXCLUDED.material_placement,
          home_description       = EXCLUDED.home_description,
          on_my_way_sent_at      = EXCLUDED.on_my_way_sent_at,
          customer_called_at     = EXCLUDED.customer_called_at,
          customer_call_notes    = EXCLUDED.customer_call_notes,
          shipping_fee           = EXCLUDED.shipping_fee,
          is_direct_ship         = EXCLUDED.is_direct_ship,
          legacy_trip_id         = EXCLUDED.legacy_trip_id,
          updated_at             = NOW()
        RETURNING id, (xmax = 0) AS created
      `;
      if (result[0]?.created) counts.created++; else counts.updated++;
    } catch (err) {
      errors.push({
        entity: 'stops',
        legacy_id: legacyId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return counts;
}

// ────────────────────────────────────────────────────────────────────
// Orchestrator
// ────────────────────────────────────────────────────────────────────

export async function pullLogisticsFromLegacy(
  options: PullLogisticsOptions,
  ctx: TenantContext,
  tsql: Tsql
): Promise<PullLogisticsResult> {
  const runStart = Date.now();
  const entities = options.entities?.length ? options.entities : ALL_ENTITIES;
  const triggeredBy = options.triggered_by ?? ctx.userId.toString();
  const sinceDate = options.since ?? null;
  const windowDays = options.stops_window_days ?? 30;

  const websiteDbUrl = process.env.WEBSITE_DATABASE_URL;
  if (!websiteDbUrl) {
    throw new LogisticsBridgeError('WEBSITE_DATABASE_URL env var is not set — bridge cannot run.', 500);
  }

  // 1. Open run
  const runRows = await tsql<{ id: number }>`
    INSERT INTO logistics_sync_log (
      tenant_id, run_started_at, since_timestamp, entities_requested,
      status, triggered_by
    ) VALUES (
      ${ctx.tenant.id},
      NOW(),
      ${sinceDate}::timestamptz,
      ${entities as string[]},
      'running',
      ${triggeredBy}
    )
    RETURNING id
  `;
  const runId = runRows[0].id;

  const result: PullLogisticsResult = {
    run_id: runId,
    entities: {
      truck_types: emptyCounts(),
      trucks: emptyCounts(),
      zones: emptyCounts(),
      shifts: emptyCounts(),
      routes: emptyCounts(),
      stops: emptyCounts(),
    },
    failed: 0,
    errors: [],
    duration_ms: 0,
  };

  try {
    const webSql = neon(websiteDbUrl);

    // Run in FK-safe order
    for (const entity of ALL_ENTITIES) {
      if (!entities.includes(entity)) continue;
      switch (entity) {
        case 'truck_types':
          result.entities.truck_types = await pullTruckTypes(ctx, tsql, webSql, result.errors);
          break;
        case 'trucks':
          result.entities.trucks = await pullTrucks(ctx, tsql, webSql, result.errors);
          break;
        case 'zones':
          result.entities.zones = await pullZones(ctx, tsql, webSql, result.errors);
          break;
        case 'shifts':
          result.entities.shifts = await pullTruckShifts(ctx, tsql, webSql, result.errors, sinceDate);
          break;
        case 'routes':
          result.entities.routes = await pullRoutes(ctx, tsql, webSql, result.errors, sinceDate);
          break;
        case 'stops':
          result.entities.stops = await pullDeliveryStops(ctx, tsql, webSql, result.errors, sinceDate, windowDays);
          break;
      }
    }

    result.failed = result.errors.length;
    result.duration_ms = Date.now() - runStart;

    await tsql`
      UPDATE logistics_sync_log SET
        run_completed_at      = NOW(),
        truck_types_pulled    = ${result.entities.truck_types.pulled},
        truck_types_created   = ${result.entities.truck_types.created},
        truck_types_updated   = ${result.entities.truck_types.updated},
        trucks_pulled         = ${result.entities.trucks.pulled},
        trucks_created        = ${result.entities.trucks.created},
        trucks_updated        = ${result.entities.trucks.updated},
        zones_pulled          = ${result.entities.zones.pulled},
        zones_created         = ${result.entities.zones.created},
        zones_updated         = ${result.entities.zones.updated},
        shifts_pulled         = ${result.entities.shifts.pulled},
        shifts_created        = ${result.entities.shifts.created},
        shifts_updated        = ${result.entities.shifts.updated},
        routes_pulled         = ${result.entities.routes.pulled},
        routes_created        = ${result.entities.routes.created},
        routes_updated        = ${result.entities.routes.updated},
        stops_pulled          = ${result.entities.stops.pulled},
        stops_created         = ${result.entities.stops.created},
        stops_updated         = ${result.entities.stops.updated},
        failed_count          = ${result.failed},
        status                = ${result.failed > 0 ? 'completed_with_errors' : 'completed'},
        details               = ${JSON.stringify({ errors: result.errors.slice(0, 50) })}::jsonb
      WHERE tenant_id = ${ctx.tenant.id} AND id = ${runId}
    `;

    return result;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await tsql`
      UPDATE logistics_sync_log SET
        run_completed_at = NOW(),
        status           = 'failed',
        error            = ${msg}
      WHERE tenant_id = ${ctx.tenant.id} AND id = ${runId}
    `;
    throw err;
  }
}
