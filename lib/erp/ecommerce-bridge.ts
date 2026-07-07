// Ecommerce → ERP bridge.
//
// Reads from the existing ecommerce Neon DB (WEBSITE_DATABASE_URL) and
// upserts into the new ERP sales_orders. Idempotent via
// erp_sales_orders.ecommerce_order_id — re-running pulls of the same
// order UPDATEs in place instead of duplicating.
//
// This is step 1 of folding the nextjs-boilerplate order stream into
// the new ERP. The ecommerce side keeps syncing to NetSuite as-is;
// we add a *second* fork so the ERP sees the same data. Once the ERP
// is the source of truth we cut NetSuite off.
//
// The bridge does NOT touch Helcim, NetSuite, or the ecommerce DB for
// anything other than SELECT. It's pure pull + upsert.

import { neon } from '@neondatabase/serverless';
import type { TenantContext } from '@/lib/tenant';
import type { tquery } from '@/lib/db/tenant-query';
import {
  createOrUpdateSalesOrder,
  SalesOrderError,
  type SalesOrderLineInput,
} from '@/lib/erp/sales-orders';

type Tsql = ReturnType<typeof tquery>;

// ────────────────────────────────────────────────────────────────────
// Types
// ────────────────────────────────────────────────────────────────────

export interface PullEcommerceOrdersOptions {
  /** Only pull orders with created_at >= this ISO timestamp. */
  since?: string | null;
  /** Hard cap on orders fetched this run. Default 100. */
  limit?: number;
  /** Who kicked off the run (user id / 'cron' / 'agent'). */
  triggered_by?: string;
}

export interface PullEcommerceOrdersResult {
  run_id: number;
  pulled: number;
  created: number;
  updated: number;
  skipped: number;
  failed: number;
  unresolved_items: number;
  errors: Array<{ ecommerce_order_id: number; error: string }>;
  duration_ms: number;
}

interface EcommerceOrderRow {
  id: number;
  order_number: string;
  source: string | null;
  netsuite_id: string | null;
  netsuite_order_number: string | null;
  customer_id: number | null;
  customer_email: string | null;
  customer_phone: string | null;
  shipping_name: string | null;
  shipping_address: string | null;
  shipping_city: string | null;
  shipping_state: string | null;
  shipping_zip: string | null;
  billing_address: string | null;
  billing_city: string | null;
  billing_state: string | null;
  billing_zip: string | null;
  subtotal: string | number | null;
  tax: string | number | null;
  shipping_cost: string | number | null;
  delivery_cost: string | number | null;
  total: string | number | null;
  payment_status: string | null;
  fulfillment_status: string | null;
  netsuite_sync_status: string | null;
  created_at: string;
  items: unknown;
  target_delivery_date: string | null;
  target_max_delivery_date: string | null;
  delivery_window_start: string | null;
  delivery_window_end: string | null;
  truck_type: string | null;
  pallet_count: number | null;
  pallet_qty_total: number | null;
  cubic_yards: number | null;
  total_tsv: number | null;
  total_distance: number | null;
  load_time_minutes: number | null;
  unload_time_minutes: number | null;
  total_trip_time_minutes: number | null;
  drive_to_time_minutes: number | null;
  shipping_breakdown: unknown;
  dispatch_notes: string | null;
  notes: string | null;
  zone_location: string | null;
  delivery_instructions: string | null;
}

interface EcommerceItem {
  itemId?: string | number;
  netsuiteId?: number | string;
  name?: string;
  price?: number;
  quantity?: number;
  unitType?: string;
  imageUrl?: string;
  palletDescriptions?: unknown;
}

// ────────────────────────────────────────────────────────────────────
// Bridge — main pull function
// ────────────────────────────────────────────────────────────────────

export async function pullEcommerceOrders(
  ctx: TenantContext,
  tsql: Tsql,
  options: PullEcommerceOrdersOptions = {}
): Promise<PullEcommerceOrdersResult> {
  const runStart = Date.now();
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 1000);
  const since = options.since ?? null;
  const triggeredBy = options.triggered_by ?? ctx.userId.toString();

  const websiteDbUrl = process.env.WEBSITE_DATABASE_URL;
  if (!websiteDbUrl) {
    throw new Error('WEBSITE_DATABASE_URL env var is not set — bridge cannot run.');
  }

  // 1. Open a run row in ecommerce_sync_log
  const runRows = await tsql<{ id: number }>`
    INSERT INTO ecommerce_sync_log (
      tenant_id, run_started_at, since_timestamp, status, triggered_by
    ) VALUES (
      ${ctx.tenant.id},
      NOW(),
      ${since}::timestamptz,
      'running',
      ${triggeredBy}
    )
    RETURNING id
  `;
  const runId = runRows[0].id;

  const errors: PullEcommerceOrdersResult['errors'] = [];
  let createdCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;
  let unresolvedItemCount = 0;

  try {
    // 2. Pull orders from WEBSITE_DATABASE_URL
    const websiteSql = neon(websiteDbUrl);

    // We use a plain string SELECT because neon templating doesn't love
    // conditional WHERE clauses and we're read-only here. The since
    // param is parameterized separately.
    const rows = since
      ? ((await websiteSql`
          SELECT id, order_number, source,
                 netsuite_id, netsuite_order_number,
                 customer_id, customer_email, customer_phone,
                 shipping_name, shipping_address, shipping_city, shipping_state, shipping_zip,
                 billing_address, billing_city, billing_state, billing_zip,
                 subtotal, tax, shipping_cost, delivery_cost, total,
                 payment_status, fulfillment_status, netsuite_sync_status,
                 created_at, items,
                 target_delivery_date, target_max_delivery_date,
                 delivery_window_start, delivery_window_end,
                 truck_type, pallet_count, pallet_qty_total, cubic_yards, total_tsv,
                 total_distance, load_time_minutes, unload_time_minutes,
                 total_trip_time_minutes, drive_to_time_minutes,
                 shipping_breakdown, dispatch_notes, notes, zone_location, delivery_instructions
          FROM orders
          WHERE deleted_at IS NULL
            AND created_at >= ${since}::timestamptz
          ORDER BY created_at DESC
          LIMIT ${limit}
        `) as unknown as EcommerceOrderRow[])
      : ((await websiteSql`
          SELECT id, order_number, source,
                 netsuite_id, netsuite_order_number,
                 customer_id, customer_email, customer_phone,
                 shipping_name, shipping_address, shipping_city, shipping_state, shipping_zip,
                 billing_address, billing_city, billing_state, billing_zip,
                 subtotal, tax, shipping_cost, delivery_cost, total,
                 payment_status, fulfillment_status, netsuite_sync_status,
                 created_at, items,
                 target_delivery_date, target_max_delivery_date,
                 delivery_window_start, delivery_window_end,
                 truck_type, pallet_count, pallet_qty_total, cubic_yards, total_tsv,
                 total_distance, load_time_minutes, unload_time_minutes,
                 total_trip_time_minutes, drive_to_time_minutes,
                 shipping_breakdown, dispatch_notes, notes, zone_location, delivery_instructions
          FROM orders
          WHERE deleted_at IS NULL
          ORDER BY created_at DESC
          LIMIT ${limit}
        `) as unknown as EcommerceOrderRow[]);

    const pulled = rows.length;

    // 3. Map + upsert each one
    for (const row of rows) {
      try {
        const lines = mapItemsToLines(row.items);
        if (lines.unresolved > 0) unresolvedItemCount += lines.unresolved;

        if (lines.lines.length === 0) {
          skippedCount++;
          continue;
        }

        const result = await createOrUpdateSalesOrder(
          {
            source: mapSource(row.source),
            source_display: row.source ?? null,
            ecommerce_order_id: row.id,
            ecommerce_order_number: row.order_number,
            netsuite_id: row.netsuite_id,
            netsuite_order_number: row.netsuite_order_number,
            ecommerce_customer_id: row.customer_id,
            customer_name_snap: row.shipping_name ?? null,
            customer_email_snap: row.customer_email,
            customer_phone_snap: row.customer_phone,
            ship_to_name: row.shipping_name,
            ship_to_address_line1: row.shipping_address,
            ship_to_city: row.shipping_city,
            ship_to_state: row.shipping_state,
            ship_to_postal_code: row.shipping_zip,
            ship_to_delivery_notes: row.delivery_instructions ?? null,
            zone_location: row.zone_location,
            bill_to_address_line1: row.billing_address,
            bill_to_city: row.billing_city,
            bill_to_state: row.billing_state,
            bill_to_postal_code: row.billing_zip,
            order_date: row.created_at.slice(0, 10),
            target_delivery_date: row.target_delivery_date,
            target_max_delivery_date: row.target_max_delivery_date,
            delivery_window_start: row.delivery_window_start,
            delivery_window_end: row.delivery_window_end,
            status: mapFulfillmentStatusToSoStatus(row.fulfillment_status),
            payment_status: row.payment_status,
            fulfillment_status: row.fulfillment_status,
            subtotal: numberOrNull(row.subtotal) ?? undefined,
            tax_total: numberOrNull(row.tax) ?? undefined,
            shipping_total:
              (numberOrNull(row.shipping_cost) ?? 0) +
              (numberOrNull(row.delivery_cost) ?? 0),
            total: numberOrNull(row.total) ?? undefined,
            truck_type: row.truck_type,
            pallet_count: numberOrNull(row.pallet_count) ?? undefined,
            pallet_qty_total: numberOrNull(row.pallet_qty_total) ?? undefined,
            cubic_yards: numberOrNull(row.cubic_yards) ?? undefined,
            total_tsv: numberOrNull(row.total_tsv) ?? undefined,
            total_distance: numberOrNull(row.total_distance) ?? undefined,
            load_time_minutes: row.load_time_minutes ?? undefined,
            unload_time_minutes: row.unload_time_minutes ?? undefined,
            total_trip_time_minutes: row.total_trip_time_minutes ?? undefined,
            drive_to_time_minutes: row.drive_to_time_minutes ?? undefined,
            shipping_breakdown: row.shipping_breakdown,
            dispatch_notes: row.dispatch_notes,
            memo: row.notes,
            lines: lines.lines,
            created_by: triggeredBy,
          },
          ctx,
          tsql
        );

        if (result.created) createdCount++;
        else if (result.updated) updatedCount++;
        else skippedCount++;
      } catch (err) {
        failedCount++;
        const msg = err instanceof SalesOrderError
          ? err.message
          : err instanceof Error
            ? err.message
            : String(err);
        errors.push({ ecommerce_order_id: row.id, error: msg });
      }
    }

    // 4. Close the run row
    const durationMs = Date.now() - runStart;
    await tsql`
      UPDATE ecommerce_sync_log SET
        run_completed_at = NOW(),
        pulled_count     = ${pulled},
        created_count    = ${createdCount},
        updated_count    = ${updatedCount},
        skipped_count    = ${skippedCount},
        failed_count     = ${failedCount},
        unresolved_items = ${unresolvedItemCount},
        status           = ${failedCount > 0 ? 'completed_with_errors' : 'success'},
        details          = ${JSON.stringify({ errors: errors.slice(0, 50), duration_ms: durationMs })}::jsonb
      WHERE tenant_id = ${ctx.tenant.id} AND id = ${runId}
    `;

    return {
      run_id: runId,
      pulled,
      created: createdCount,
      updated: updatedCount,
      skipped: skippedCount,
      failed: failedCount,
      unresolved_items: unresolvedItemCount,
      errors,
      duration_ms: durationMs,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await tsql`
      UPDATE ecommerce_sync_log SET
        run_completed_at = NOW(),
        status           = 'failed',
        error            = ${msg}
      WHERE tenant_id = ${ctx.tenant.id} AND id = ${runId}
    `;
    throw err;
  }
}

// ────────────────────────────────────────────────────────────────────
// Mappers
// ────────────────────────────────────────────────────────────────────

function numberOrNull(v: string | number | null | undefined): number | null {
  if (v == null) return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function mapSource(source: string | null | undefined): string {
  switch (source) {
    case 'website':
    case 'web':
      return 'website';
    case 'phone':
      return 'phone';
    case 'in_store':
      return 'in_store';
    case 'self_checkout':
      return 'self_checkout';
    default:
      return 'ecommerce_bridge';
  }
}

function mapFulfillmentStatusToSoStatus(
  fulfillmentStatus: string | null | undefined
): string {
  switch (fulfillmentStatus) {
    case 'pending':
    case 'ready_to_ship':
      return 'approved';
    case 'trip_created':
    case 'released':
    case 'loaded':
    case 'in_transit':
      return 'partial';
    case 'delivered':
      return 'fulfilled';
    case 'cancelled':
      return 'cancelled';
    default:
      return 'approved';
  }
}

function mapItemsToLines(
  itemsField: unknown
): { lines: SalesOrderLineInput[]; unresolved: number } {
  // The ecommerce orders.items column is JSONB with an array of items.
  // Neon driver returns JSONB as a parsed object, but if it's a string
  // we parse it ourselves.
  let items: EcommerceItem[] = [];
  if (Array.isArray(itemsField)) {
    items = itemsField as EcommerceItem[];
  } else if (typeof itemsField === 'string') {
    try {
      const parsed = JSON.parse(itemsField);
      if (Array.isArray(parsed)) items = parsed;
    } catch {
      /* ignore */
    }
  } else if (itemsField && typeof itemsField === 'object') {
    // Sometimes JSONB unwraps to an object with numeric keys
    const vals = Object.values(itemsField as Record<string, unknown>);
    if (vals.every((v) => typeof v === 'object')) items = vals as EcommerceItem[];
  }

  const lines: SalesOrderLineInput[] = [];
  let unresolved = 0;

  for (const item of items) {
    const qty = Number(item.quantity);
    const price = Number(item.price);
    if (!Number.isFinite(qty) || qty <= 0) continue;
    if (!Number.isFinite(price) || price < 0) continue;
    const name = (item.name ?? '').toString().slice(0, 255);
    if (!name && item.netsuiteId == null) continue;

    const netsuiteIdStr = item.netsuiteId != null ? String(item.netsuiteId) : null;
    // item_id resolution happens in createOrUpdateSalesOrder (via
    // items.netsuite_id lookup). We just pass the snap.
    if (netsuiteIdStr == null) unresolved++;

    lines.push({
      item_id: null,
      item_netsuite_id_snap: netsuiteIdStr,
      item_name_snap: name || null,
      description: name || null,
      qty_ordered: qty,
      unit_price: price,
      uom_name: item.unitType ?? null,
      image_url: item.imageUrl ?? null,
    });
  }

  return { lines, unresolved };
}
