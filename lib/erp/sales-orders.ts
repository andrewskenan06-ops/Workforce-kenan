// Sales Order business logic — native entry + ecommerce ingest.
//
// Same pattern as lib/erp/purchase-orders.ts and lib/erp/vendor-bills.ts:
// validation + persistence in a single createSalesOrder call. The HTTP
// route, the CAO agent, and the ecommerce bridge all call this one
// function so every SO goes through the same validation and numbering.
//
// Sales orders don't post to GL — the invoice does, and the fulfillment
// does (COGS). So there's no JE posting step here, just writes.
//
// The `createOrUpdateSalesOrder` variant handles the bridge idempotency:
// if an incoming payload has an `ecommerce_order_id` that already maps
// to an SO, it UPDATEs the existing row instead of erroring on duplicate.

import type { TenantContext } from '@/lib/tenant';
import type { tquery } from '@/lib/db/tenant-query';

type Tsql = ReturnType<typeof tquery>;

// ────────────────────────────────────────────────────────────────────
// Types
// ────────────────────────────────────────────────────────────────────

export interface SalesOrderLineInput {
  item_id?: number | null;
  item_number_snap?: string | null;
  item_name_snap?: string | null;
  item_netsuite_id_snap?: string | null;
  description?: string | null;
  qty_ordered: number;
  unit_price: number;
  uom_name?: string | null;
  tax_amount?: number;
  discount_amount?: number;
  packaging_type?: number | null;
  tsv_total?: number | null;
  pallet_description?: string | null;
  pallet_count?: number | null;
  image_url?: string | null;
  required_by_date?: string | null;
  memo?: string | null;
}

export interface CreateSalesOrderInput {
  source?: string;
  source_display?: string | null;
  /** Caller-provided SO number; auto-generated if omitted. */
  so_number?: string;

  // External refs
  ecommerce_order_id?: number | null;
  ecommerce_order_number?: string | null;
  netsuite_id?: string | null;
  netsuite_order_number?: string | null;

  // Customer
  customer_id?: number | null;
  customer_number_snap?: string | null;
  customer_name_snap?: string | null;
  customer_email_snap?: string | null;
  customer_phone_snap?: string | null;
  ecommerce_customer_id?: number | null;

  // Ship-to
  ship_to_name?: string | null;
  ship_to_address_line1?: string | null;
  ship_to_address_line2?: string | null;
  ship_to_city?: string | null;
  ship_to_state?: string | null;
  ship_to_postal_code?: string | null;
  ship_to_country?: string | null;
  ship_to_latitude?: number | null;
  ship_to_longitude?: number | null;
  ship_to_delivery_notes?: string | null;
  zone_location?: string | null;

  // Bill-to
  bill_to_address_line1?: string | null;
  bill_to_city?: string | null;
  bill_to_state?: string | null;
  bill_to_postal_code?: string | null;

  // Dates
  order_date: string;
  requested_date?: string | null;
  target_delivery_date?: string | null;
  target_max_delivery_date?: string | null;
  delivery_window_start?: string | null;
  delivery_window_end?: string | null;

  // Status
  status?: string;
  payment_status?: string | null;
  fulfillment_status?: string | null;

  // Money
  currency?: string;
  subtotal?: number;
  tax_total?: number;
  shipping_total?: number;
  discount_total?: number;
  total?: number;

  // Logistics
  truck_type?: string | null;
  pallet_count?: number | null;
  pallet_qty_total?: number | null;
  cubic_yards?: number | null;
  total_tsv?: number | null;
  total_distance?: number | null;
  load_time_minutes?: number | null;
  unload_time_minutes?: number | null;
  total_trip_time_minutes?: number | null;
  drive_to_time_minutes?: number | null;
  shipping_method?: string | null;
  shipping_breakdown?: unknown;

  // Meta
  terms?: string | null;
  memo?: string | null;
  internal_notes?: string | null;
  dispatch_notes?: string | null;

  lines: SalesOrderLineInput[];

  created_by?: string;
}

export interface CreateSalesOrderResult {
  id: number;
  so_number: string;
  source: string;
  ecommerce_order_id: number | null;
  netsuite_order_number: string | null;
  total: number;
  created: boolean;
  updated: boolean;
}

/** Thrown on validation, reference, or state errors in SO logic. */
export class SalesOrderError extends Error {
  constructor(
    message: string,
    public readonly status: number = 400
  ) {
    super(message);
    this.name = 'SalesOrderError';
  }
}

const ALLOWED_SOURCES = new Set([
  'manual',
  'website',
  'phone',
  'in_store',
  'self_checkout',
  'agent',
  'netsuite',
  'ecommerce_bridge',
]);

const round2 = (n: number) => Math.round(n * 100) / 100;

// ────────────────────────────────────────────────────────────────────
// createOrUpdateSalesOrder — main entrypoint
// ────────────────────────────────────────────────────────────────────

export async function createOrUpdateSalesOrder(
  input: CreateSalesOrderInput,
  ctx: TenantContext,
  tsql: Tsql
): Promise<CreateSalesOrderResult> {
  // 1. Validation
  if (!input.order_date || typeof input.order_date !== 'string') {
    throw new SalesOrderError('order_date is required');
  }
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    throw new SalesOrderError('at least one line is required');
  }
  const source = input.source ?? 'manual';
  if (!ALLOWED_SOURCES.has(source)) {
    throw new SalesOrderError(
      `source must be one of ${[...ALLOWED_SOURCES].join(', ')}`
    );
  }
  for (const [i, line] of input.lines.entries()) {
    if (typeof line.qty_ordered !== 'number' || line.qty_ordered <= 0) {
      throw new SalesOrderError(`line ${i + 1}: qty_ordered must be > 0`);
    }
    if (typeof line.unit_price !== 'number' || line.unit_price < 0) {
      throw new SalesOrderError(`line ${i + 1}: unit_price must be >= 0`);
    }
    const hasItem = line.item_id != null || line.item_netsuite_id_snap != null;
    const hasLabel = !!((line.item_name_snap ?? line.description ?? '').trim());
    if (!hasItem && !hasLabel) {
      throw new SalesOrderError(`line ${i + 1}: item or name/description required`);
    }
  }

  const createdBy = input.created_by ?? ctx.userId.toString();

  // 2. Compute totals. Respect explicit totals from the caller (ecommerce
  // already computed them) but fall back to computing from lines.
  const linesSubtotal = round2(
    input.lines.reduce((s, l) => s + l.qty_ordered * l.unit_price, 0)
  );
  const subtotal = round2(input.subtotal ?? linesSubtotal);
  const taxTotal = round2(input.tax_total ?? 0);
  const shippingTotal = round2(input.shipping_total ?? 0);
  const discountTotal = round2(input.discount_total ?? 0);
  const total = round2(
    input.total ?? subtotal + taxTotal + shippingTotal - discountTotal
  );

  // 3. If ecommerce_order_id provided, check for existing SO (idempotent upsert)
  let existingId: number | null = null;
  if (input.ecommerce_order_id != null) {
    const existing = await tsql<{ id: number; so_number: string }>`
      SELECT id, so_number
      FROM erp_sales_orders
      WHERE tenant_id = ${ctx.tenant.id}
        AND ecommerce_order_id = ${input.ecommerce_order_id}
      LIMIT 1
    `;
    if (existing.length > 0) {
      existingId = existing[0].id;
    }
  }

  // 4. Generate SO number if new
  let soNumber = input.so_number?.trim() ?? null;
  if (!soNumber && existingId == null) {
    const seqRows = await tsql<{ next_num: number }>`
      SELECT COALESCE(
        MAX(NULLIF(SUBSTRING(so_number FROM 'SO-([0-9]+)$'), '')::int),
        0
      ) + 1 AS next_num
      FROM erp_sales_orders
      WHERE tenant_id = ${ctx.tenant.id}
    `;
    const nextNum = seqRows[0]?.next_num ?? 1;
    soNumber = `SO-${String(nextNum).padStart(6, '0')}`;
  }

  // 5. Resolve item_ids for lines that only have netsuite_id.
  //    We look up our items by items.netsuite_id = line.item_netsuite_id_snap.
  const unresolvedNsIds = Array.from(
    new Set(
      input.lines
        .filter((l) => l.item_id == null && l.item_netsuite_id_snap != null)
        .map((l) => String(l.item_netsuite_id_snap))
    )
  );
  const nsIdToItemId = new Map<string, number>();
  if (unresolvedNsIds.length > 0) {
    const resolved = await tsql<{ id: number; netsuite_id: string | null }>`
      SELECT id, netsuite_id
      FROM items
      WHERE tenant_id = ${ctx.tenant.id}
        AND netsuite_id = ANY(${unresolvedNsIds})
    `;
    for (const r of resolved) {
      if (r.netsuite_id) nsIdToItemId.set(r.netsuite_id, r.id);
    }
  }

  // 6. UPSERT — branch on existingId
  let soId: number;
  let created = false;
  let updated = false;

  if (existingId != null) {
    // UPDATE path — rewrite header + replace lines
    await tsql`
      UPDATE erp_sales_orders SET
        source                = ${source},
        source_display        = ${input.source_display ?? null},
        ecommerce_order_number = ${input.ecommerce_order_number ?? null},
        netsuite_id           = COALESCE(${input.netsuite_id ?? null}, netsuite_id),
        netsuite_order_number = COALESCE(${input.netsuite_order_number ?? null}, netsuite_order_number),
        customer_id           = COALESCE(${input.customer_id ?? null}, customer_id),
        customer_number_snap  = ${input.customer_number_snap ?? null},
        customer_name_snap    = ${input.customer_name_snap ?? null},
        customer_email_snap   = ${input.customer_email_snap ?? null},
        customer_phone_snap   = ${input.customer_phone_snap ?? null},
        ecommerce_customer_id = ${input.ecommerce_customer_id ?? null},
        ship_to_name          = ${input.ship_to_name ?? null},
        ship_to_address_line1 = ${input.ship_to_address_line1 ?? null},
        ship_to_address_line2 = ${input.ship_to_address_line2 ?? null},
        ship_to_city          = ${input.ship_to_city ?? null},
        ship_to_state         = ${input.ship_to_state ?? null},
        ship_to_postal_code   = ${input.ship_to_postal_code ?? null},
        ship_to_country       = ${input.ship_to_country ?? 'US'},
        ship_to_latitude      = ${input.ship_to_latitude ?? null},
        ship_to_longitude     = ${input.ship_to_longitude ?? null},
        ship_to_delivery_notes = ${input.ship_to_delivery_notes ?? null},
        zone_location         = ${input.zone_location ?? null},
        bill_to_address_line1 = ${input.bill_to_address_line1 ?? null},
        bill_to_city          = ${input.bill_to_city ?? null},
        bill_to_state         = ${input.bill_to_state ?? null},
        bill_to_postal_code   = ${input.bill_to_postal_code ?? null},
        order_date            = ${input.order_date},
        requested_date        = ${input.requested_date ?? null},
        target_delivery_date  = ${input.target_delivery_date ?? null},
        target_max_delivery_date = ${input.target_max_delivery_date ?? null},
        delivery_window_start = ${input.delivery_window_start ?? null},
        delivery_window_end   = ${input.delivery_window_end ?? null},
        status                = COALESCE(${input.status ?? null}, status),
        payment_status        = ${input.payment_status ?? null},
        fulfillment_status    = ${input.fulfillment_status ?? null},
        subtotal              = ${subtotal},
        tax_total             = ${taxTotal},
        shipping_total        = ${shippingTotal},
        discount_total        = ${discountTotal},
        total                 = ${total},
        truck_type            = ${input.truck_type ?? null},
        pallet_count          = ${input.pallet_count ?? null},
        pallet_qty_total      = ${input.pallet_qty_total ?? null},
        cubic_yards           = ${input.cubic_yards ?? null},
        total_tsv             = ${input.total_tsv ?? null},
        total_distance        = ${input.total_distance ?? null},
        load_time_minutes     = ${input.load_time_minutes ?? null},
        unload_time_minutes   = ${input.unload_time_minutes ?? null},
        total_trip_time_minutes = ${input.total_trip_time_minutes ?? null},
        drive_to_time_minutes = ${input.drive_to_time_minutes ?? null},
        shipping_method       = ${input.shipping_method ?? null},
        shipping_breakdown    = ${input.shipping_breakdown ? JSON.stringify(input.shipping_breakdown) : null},
        memo                  = ${input.memo ?? null},
        internal_notes        = ${input.internal_notes ?? null},
        dispatch_notes        = ${input.dispatch_notes ?? null},
        sync_status           = 'synced',
        synced_at             = NOW(),
        updated_at            = NOW()
      WHERE tenant_id = ${ctx.tenant.id} AND id = ${existingId}
    `;
    // Replace lines wholesale
    await tsql`
      DELETE FROM erp_so_lines
      WHERE tenant_id = ${ctx.tenant.id} AND so_id = ${existingId}
    `;
    soId = existingId;
    updated = true;
    const row = await tsql<{ so_number: string }>`
      SELECT so_number FROM erp_sales_orders WHERE tenant_id = ${ctx.tenant.id} AND id = ${soId} LIMIT 1
    `;
    soNumber = row[0]?.so_number ?? soNumber;
  } else {
    // INSERT path
    const headerRows = await tsql<{ id: number }>`
      INSERT INTO erp_sales_orders (
        tenant_id, so_number, source, source_display,
        ecommerce_order_id, ecommerce_order_number,
        netsuite_id, netsuite_order_number,
        customer_id, customer_number_snap, customer_name_snap,
        customer_email_snap, customer_phone_snap, ecommerce_customer_id,
        ship_to_name, ship_to_address_line1, ship_to_address_line2,
        ship_to_city, ship_to_state, ship_to_postal_code, ship_to_country,
        ship_to_latitude, ship_to_longitude, ship_to_delivery_notes, zone_location,
        bill_to_address_line1, bill_to_city, bill_to_state, bill_to_postal_code,
        order_date, requested_date, target_delivery_date, target_max_delivery_date,
        delivery_window_start, delivery_window_end,
        status, payment_status, fulfillment_status,
        currency, subtotal, tax_total, shipping_total, discount_total, total,
        truck_type, pallet_count, pallet_qty_total, cubic_yards, total_tsv,
        total_distance, load_time_minutes, unload_time_minutes,
        total_trip_time_minutes, drive_to_time_minutes,
        shipping_method, shipping_breakdown,
        terms, memo, internal_notes, dispatch_notes,
        created_by, sync_source, sync_status, sync_direction, synced_at
      ) VALUES (
        ${ctx.tenant.id},
        ${soNumber!},
        ${source},
        ${input.source_display ?? null},
        ${input.ecommerce_order_id ?? null},
        ${input.ecommerce_order_number ?? null},
        ${input.netsuite_id ?? null},
        ${input.netsuite_order_number ?? null},
        ${input.customer_id ?? null},
        ${input.customer_number_snap ?? null},
        ${input.customer_name_snap ?? null},
        ${input.customer_email_snap ?? null},
        ${input.customer_phone_snap ?? null},
        ${input.ecommerce_customer_id ?? null},
        ${input.ship_to_name ?? null},
        ${input.ship_to_address_line1 ?? null},
        ${input.ship_to_address_line2 ?? null},
        ${input.ship_to_city ?? null},
        ${input.ship_to_state ?? null},
        ${input.ship_to_postal_code ?? null},
        ${input.ship_to_country ?? 'US'},
        ${input.ship_to_latitude ?? null},
        ${input.ship_to_longitude ?? null},
        ${input.ship_to_delivery_notes ?? null},
        ${input.zone_location ?? null},
        ${input.bill_to_address_line1 ?? null},
        ${input.bill_to_city ?? null},
        ${input.bill_to_state ?? null},
        ${input.bill_to_postal_code ?? null},
        ${input.order_date},
        ${input.requested_date ?? null},
        ${input.target_delivery_date ?? null},
        ${input.target_max_delivery_date ?? null},
        ${input.delivery_window_start ?? null},
        ${input.delivery_window_end ?? null},
        ${input.status ?? 'draft'},
        ${input.payment_status ?? null},
        ${input.fulfillment_status ?? null},
        ${input.currency ?? 'USD'},
        ${subtotal},
        ${taxTotal},
        ${shippingTotal},
        ${discountTotal},
        ${total},
        ${input.truck_type ?? null},
        ${input.pallet_count ?? null},
        ${input.pallet_qty_total ?? null},
        ${input.cubic_yards ?? null},
        ${input.total_tsv ?? null},
        ${input.total_distance ?? null},
        ${input.load_time_minutes ?? null},
        ${input.unload_time_minutes ?? null},
        ${input.total_trip_time_minutes ?? null},
        ${input.drive_to_time_minutes ?? null},
        ${input.shipping_method ?? null},
        ${input.shipping_breakdown ? JSON.stringify(input.shipping_breakdown) : null},
        ${input.terms ?? null},
        ${input.memo ?? null},
        ${input.internal_notes ?? null},
        ${input.dispatch_notes ?? null},
        ${createdBy},
        'erp',
        'synced',
        'both',
        NOW()
      )
      RETURNING id
    `;
    soId = headerRows[0].id;
    created = true;
  }

  // 7. Insert lines (after delete on UPDATE, or fresh on INSERT)
  for (let i = 0; i < input.lines.length; i++) {
    const line = input.lines[i];
    const resolvedItemId =
      line.item_id ??
      (line.item_netsuite_id_snap != null
        ? nsIdToItemId.get(String(line.item_netsuite_id_snap)) ?? null
        : null);
    const extended = round2(line.qty_ordered * line.unit_price);
    await tsql`
      INSERT INTO erp_so_lines (
        tenant_id, so_id, line_number,
        item_id, item_number_snap, item_name_snap, item_netsuite_id_snap,
        description,
        qty_ordered, qty_fulfilled, qty_invoiced,
        uom_name, unit_price, extended, tax_amount, discount_amount,
        packaging_type, tsv_total, pallet_description, pallet_count, image_url,
        required_by_date, memo
      ) VALUES (
        ${ctx.tenant.id},
        ${soId},
        ${i + 1},
        ${resolvedItemId},
        ${line.item_number_snap ?? null},
        ${line.item_name_snap ?? null},
        ${line.item_netsuite_id_snap ?? null},
        ${line.description ?? null},
        ${line.qty_ordered},
        ${0},
        ${0},
        ${line.uom_name ?? null},
        ${line.unit_price},
        ${extended},
        ${round2(line.tax_amount ?? 0)},
        ${round2(line.discount_amount ?? 0)},
        ${line.packaging_type ?? null},
        ${line.tsv_total ?? null},
        ${line.pallet_description ?? null},
        ${line.pallet_count ?? null},
        ${line.image_url ?? null},
        ${line.required_by_date ?? null},
        ${line.memo ?? null}
      )
    `;
  }

  return {
    id: soId,
    so_number: soNumber!,
    source,
    ecommerce_order_id: input.ecommerce_order_id ?? null,
    netsuite_order_number: input.netsuite_order_number ?? null,
    total,
    created,
    updated,
  };
}

/** Convenience wrapper for non-bridge callers — always INSERTs (no ecommerce upsert path). */
export async function createSalesOrder(
  input: CreateSalesOrderInput,
  ctx: TenantContext,
  tsql: Tsql
): Promise<CreateSalesOrderResult> {
  if (input.ecommerce_order_id != null) {
    throw new SalesOrderError(
      'createSalesOrder does not accept ecommerce_order_id — use createOrUpdateSalesOrder via the bridge.'
    );
  }
  return createOrUpdateSalesOrder(input, ctx, tsql);
}
