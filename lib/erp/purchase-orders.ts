// Purchase order business logic — validation, computation, persistence.
//
// Extracted from app/api/erp/purchase-orders/route.ts and [id]/route.ts
// so both the HTTP route AND the CAO agent's PO tools share one code
// path. Matches the pattern established by lib/erp/vendor-bills.ts.
//
// POs don't post to GL — the receipt does that on receive. So there's
// no plan / commit split here; a single createPurchaseOrder is enough.
// Validation + vendor snapshot + number generation + line insert all
// live in this module.
//
// Exports:
//   createPurchaseOrder(input, ctx, tsql)
//   updatePurchaseOrder(id, input, ctx, tsql)       — draft-only
//   transitionPurchaseOrderStatus(id, action, reason, ctx, tsql)
//   PurchaseOrderError

import type { TenantContext } from '@/lib/tenant';
import type { tquery } from '@/lib/db/tenant-query';

type Tsql = ReturnType<typeof tquery>;

// ────────────────────────────────────────────────────────────────────
// Types
// ────────────────────────────────────────────────────────────────────

export interface PoLineInput {
  item_id?: number | null;
  description?: string | null;
  qty_ordered: number;
  unit_cost: number;
  required_by_date?: string | null;
  inventory_account_id?: number | null;
  expense_account_id?: number | null;
  memo?: string | null;
}

export interface CreatePurchaseOrderInput {
  vendor_id: number;
  ship_to_location_id?: number | null;
  order_date: string;
  expected_date?: string | null;
  payment_terms?: string | null;
  currency?: string;
  freight_estimate?: number;
  tax_total?: number;
  memo?: string | null;
  internal_notes?: string | null;
  /** Optional explicit PO number; otherwise auto-generated. */
  po_number?: string;
  lines: PoLineInput[];
  /** Actor string stamped on created_by. Defaults to ctx.userId. */
  created_by?: string;
}

export interface CreatePurchaseOrderResult {
  id: number;
  po_number: string;
  vendor_id: number;
  vendor_name: string;
  subtotal: number;
  freight_estimate: number;
  tax_total: number;
  total: number;
  status: string;
}

export interface UpdatePurchaseOrderInput {
  lines: PoLineInput[];
  vendor_id?: number | null;
  ship_to_location_id?: number | null;
  order_date?: string | null;
  expected_date?: string | null;
  payment_terms?: string | null;
  freight_estimate?: number;
  tax_total?: number;
  memo?: string | null;
  internal_notes?: string | null;
}

export type PoStatusAction = 'approve' | 'cancel';

export interface TransitionPurchaseOrderResult {
  id: number;
  status: string;
}

/** Thrown on validation, reference, or state errors in PO logic. */
export class PurchaseOrderError extends Error {
  constructor(
    message: string,
    public readonly status: number = 400
  ) {
    super(message);
    this.name = 'PurchaseOrderError';
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100;

// ────────────────────────────────────────────────────────────────────
// Validation helper
// ────────────────────────────────────────────────────────────────────

function validateLines(lines: PoLineInput[]): void {
  if (!Array.isArray(lines) || lines.length === 0) {
    throw new PurchaseOrderError('at least one line is required');
  }
  for (const [i, line] of lines.entries()) {
    if (typeof line.qty_ordered !== 'number' || line.qty_ordered <= 0) {
      throw new PurchaseOrderError(`line ${i + 1}: qty_ordered must be > 0`);
    }
    if (typeof line.unit_cost !== 'number' || line.unit_cost < 0) {
      throw new PurchaseOrderError(`line ${i + 1}: unit_cost must be >= 0`);
    }
    const hasItem = line.item_id != null;
    const hasDescription = !!(line.description && line.description.trim() !== '');
    if (!hasItem && !hasDescription) {
      throw new PurchaseOrderError(`line ${i + 1}: item or description required`);
    }
  }
}

// ────────────────────────────────────────────────────────────────────
// createPurchaseOrder
// ────────────────────────────────────────────────────────────────────

export async function createPurchaseOrder(
  input: CreatePurchaseOrderInput,
  ctx: TenantContext,
  tsql: Tsql
): Promise<CreatePurchaseOrderResult> {
  // 1. Input validation
  if (!Number.isInteger(input.vendor_id) || input.vendor_id <= 0) {
    throw new PurchaseOrderError('vendor_id is required');
  }
  if (!input.order_date || typeof input.order_date !== 'string') {
    throw new PurchaseOrderError('order_date is required');
  }
  validateLines(input.lines);

  const createdBy = input.created_by ?? ctx.userId.toString();

  // 2. Vendor lookup + address snapshot
  const vendorRows = await tsql<{
    name: string;
    address_line1: string | null;
    address_line2: string | null;
    city: string | null;
    state: string | null;
    postal_code: string | null;
    payment_terms: string | null;
  }>`
    SELECT name, address_line1, address_line2, city, state, postal_code, payment_terms
    FROM vendors
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${input.vendor_id}
    LIMIT 1
  `;
  if (vendorRows.length === 0) {
    throw new PurchaseOrderError(`Vendor ${input.vendor_id} not found`, 404);
  }
  const vendor = vendorRows[0];

  // 3. Compute totals
  const subtotal = round2(
    input.lines.reduce((s, l) => s + l.qty_ordered * l.unit_cost, 0)
  );
  const freightEstimate = round2(Number(input.freight_estimate ?? 0));
  const taxTotal = round2(Number(input.tax_total ?? 0));
  const total = round2(subtotal + freightEstimate + taxTotal);

  // 4. Generate next PO number for this tenant
  const seqRows = await tsql<{ next_num: number }>`
    SELECT COALESCE(
      MAX(NULLIF(SUBSTRING(po_number FROM 'PO-([0-9]+)$'), '')::int),
      0
    ) + 1 AS next_num
    FROM purchase_orders
    WHERE tenant_id = ${ctx.tenant.id}
  `;
  const nextNum = seqRows[0]?.next_num ?? 1;
  const poNumber = input.po_number?.trim() || `PO-${String(nextNum).padStart(5, '0')}`;

  // 5. Insert header
  const headerRows = await tsql<{ id: number }>`
    INSERT INTO purchase_orders (
      tenant_id, po_number, vendor_id, ship_to_location_id,
      vendor_name_snap, vendor_address_line1, vendor_address_line2,
      vendor_city, vendor_state, vendor_postal_code,
      order_date, expected_date, status, payment_terms, currency,
      subtotal, freight_estimate, tax_total, total,
      memo, internal_notes, created_by, sync_source, sync_status
    ) VALUES (
      ${ctx.tenant.id},
      ${poNumber},
      ${input.vendor_id},
      ${input.ship_to_location_id ?? null},
      ${vendor.name},
      ${vendor.address_line1},
      ${vendor.address_line2},
      ${vendor.city},
      ${vendor.state},
      ${vendor.postal_code},
      ${input.order_date},
      ${input.expected_date ?? null},
      'draft',
      ${input.payment_terms ?? vendor.payment_terms ?? null},
      ${input.currency ?? 'USD'},
      ${subtotal},
      ${freightEstimate},
      ${taxTotal},
      ${total},
      ${input.memo ?? null},
      ${input.internal_notes ?? null},
      ${createdBy},
      'erp',
      'pending'
    )
    RETURNING id
  `;
  const poId = headerRows[0].id;

  // 6. Insert lines
  for (let i = 0; i < input.lines.length; i++) {
    const line = input.lines[i];
    await tsql`
      INSERT INTO po_lines (
        tenant_id, po_id, line_number, item_id, description,
        qty_ordered, unit_cost, extended,
        required_by_date, inventory_account_id, expense_account_id, memo
      ) VALUES (
        ${ctx.tenant.id},
        ${poId},
        ${i + 1},
        ${line.item_id ?? null},
        ${line.description ?? null},
        ${line.qty_ordered},
        ${line.unit_cost},
        ${round2(line.qty_ordered * line.unit_cost)},
        ${line.required_by_date ?? null},
        ${line.inventory_account_id ?? null},
        ${line.expense_account_id ?? null},
        ${line.memo ?? null}
      )
    `;
  }

  return {
    id: poId,
    po_number: poNumber,
    vendor_id: input.vendor_id,
    vendor_name: vendor.name,
    subtotal,
    freight_estimate: freightEstimate,
    tax_total: taxTotal,
    total,
    status: 'draft',
  };
}

// ────────────────────────────────────────────────────────────────────
// updatePurchaseOrder — draft only; replaces lines wholesale
// ────────────────────────────────────────────────────────────────────

export async function updatePurchaseOrder(
  id: number,
  input: UpdatePurchaseOrderInput,
  ctx: TenantContext,
  tsql: Tsql
): Promise<{ id: number }> {
  if (!Number.isFinite(id)) {
    throw new PurchaseOrderError('invalid id');
  }
  validateLines(input.lines);

  // Verify PO exists and is editable (draft only)
  const existing = await tsql<{ status: string }>`
    SELECT status FROM purchase_orders
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${id}
    LIMIT 1
  `;
  if (existing.length === 0) {
    throw new PurchaseOrderError('Purchase order not found', 404);
  }
  if (existing[0].status !== 'draft') {
    throw new PurchaseOrderError(
      `Cannot edit a PO with status '${existing[0].status}'. Only draft POs are editable.`,
      409
    );
  }

  const subtotal = round2(
    input.lines.reduce((s, l) => s + l.qty_ordered * l.unit_cost, 0)
  );
  const freightEstimate = round2(Number(input.freight_estimate ?? 0));
  const taxTotal = round2(Number(input.tax_total ?? 0));
  const total = round2(subtotal + freightEstimate + taxTotal);

  await tsql`
    UPDATE purchase_orders SET
      vendor_id           = COALESCE(${input.vendor_id ?? null}, vendor_id),
      ship_to_location_id = COALESCE(${input.ship_to_location_id ?? null}, ship_to_location_id),
      order_date          = COALESCE(${input.order_date ?? null}, order_date),
      expected_date       = COALESCE(${input.expected_date ?? null}, expected_date),
      payment_terms       = COALESCE(${input.payment_terms ?? null}, payment_terms),
      subtotal            = ${subtotal},
      freight_estimate    = ${freightEstimate},
      tax_total           = ${taxTotal},
      total               = ${total},
      memo                = COALESCE(${input.memo ?? null}, memo),
      internal_notes      = COALESCE(${input.internal_notes ?? null}, internal_notes),
      updated_at          = NOW()
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${id}
  `;

  // Replace lines wholesale (draft POs have no downstream refs yet)
  await tsql`
    DELETE FROM po_lines
    WHERE tenant_id = ${ctx.tenant.id} AND po_id = ${id}
  `;

  for (let i = 0; i < input.lines.length; i++) {
    const line = input.lines[i];
    await tsql`
      INSERT INTO po_lines (
        tenant_id, po_id, line_number, item_id, description,
        qty_ordered, unit_cost, extended,
        required_by_date, memo
      ) VALUES (
        ${ctx.tenant.id},
        ${id},
        ${i + 1},
        ${line.item_id ?? null},
        ${line.description ?? null},
        ${line.qty_ordered},
        ${line.unit_cost},
        ${round2(line.qty_ordered * line.unit_cost)},
        ${line.required_by_date ?? null},
        ${line.memo ?? null}
      )
    `;
  }

  return { id };
}

// ────────────────────────────────────────────────────────────────────
// transitionPurchaseOrderStatus — approve / cancel
// ────────────────────────────────────────────────────────────────────

export async function transitionPurchaseOrderStatus(
  id: number,
  action: PoStatusAction,
  reason: string | null | undefined,
  ctx: TenantContext,
  tsql: Tsql
): Promise<TransitionPurchaseOrderResult> {
  if (!Number.isFinite(id)) {
    throw new PurchaseOrderError('invalid id');
  }
  if (action !== 'approve' && action !== 'cancel') {
    throw new PurchaseOrderError('action must be approve or cancel');
  }

  const existing = await tsql<{ status: string }>`
    SELECT status FROM purchase_orders
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${id}
    LIMIT 1
  `;
  if (existing.length === 0) {
    throw new PurchaseOrderError('Purchase order not found', 404);
  }
  const current = existing[0].status;

  if (action === 'approve') {
    if (current !== 'draft' && current !== 'pending_approval') {
      throw new PurchaseOrderError(
        `Cannot approve a PO with status '${current}'`,
        409
      );
    }
    await tsql`
      UPDATE purchase_orders
      SET status = 'approved',
          approved_by = ${ctx.userId.toString()},
          approved_at = NOW(),
          updated_at = NOW()
      WHERE tenant_id = ${ctx.tenant.id} AND id = ${id}
    `;
    return { id, status: 'approved' };
  }

  // cancel
  if (current === 'cancelled' || current === 'closed') {
    throw new PurchaseOrderError(
      `Cannot cancel a PO with status '${current}'`,
      409
    );
  }
  await tsql`
    UPDATE purchase_orders
    SET status = 'cancelled',
        cancelled_at = NOW(),
        cancelled_reason = ${reason ?? null},
        updated_at = NOW()
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${id}
  `;
  return { id, status: 'cancelled' };
}
