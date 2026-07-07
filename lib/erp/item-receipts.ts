// Item receipt business logic — validation, landed-cost allocation, JE posting.
//
// Extracted from app/api/erp/item-receipts/route.ts. Matches the pattern
// established by lib/erp/vendor-bills.ts: plan (no writes) + create
// (writes + JE, rollback on failure).
//
// The receipt is the highest-value module in the system because it:
//   1. Validates qty_received <= remaining on the PO
//   2. Allocates landed costs (freight / fuel / duty) across receipt lines
//   3. Inserts header + lines + landed costs + allocations
//   4. Updates po_lines.qty_received and rolls the PO status
//   5. Posts a balanced JE: Dr Inventory / Cr GR-IR / Cr Landed Cost Accrual
//
// This is where Cummin's freight-to-676 leak gets fixed at the source.

import type { TenantContext } from '@/lib/tenant';
import type { tquery } from '@/lib/db/tenant-query';
import {
  allocateLandedCosts,
  type ReceiptLineForAllocation,
  type LandedCostForAllocation,
  type AllocationMethod,
  type LandedCostAllocation,
} from '@/lib/erp/landed-cost-allocator';
import {
  postJournalEntry,
  findAccountByNamePatterns,
  findAccountByNumber,
  GlPostingError,
  type JournalLineInput,
} from '@/lib/erp/gl-posting';

type Tsql = ReturnType<typeof tquery>;

// ────────────────────────────────────────────────────────────────────
// Types
// ────────────────────────────────────────────────────────────────────

export interface ItemReceiptLineInput {
  po_line_id?: number | null;
  item_id: number;
  qty_received: number;
  unit_cost: number;
}

export interface ItemReceiptLandedCostInput {
  cost_type: string;
  truck_type?: string | null;
  vendor_id?: number | null;
  amount: number;
  allocation_method?: AllocationMethod;
  accrual_account_id?: number | null;
  description?: string | null;
}

export interface CreateItemReceiptInput {
  po_id: number;
  receipt_date: string;
  location_id?: number | null;
  memo?: string | null;
  lines: ItemReceiptLineInput[];
  landed_costs?: ItemReceiptLandedCostInput[];
  /** Actor string stamped on created_by/posted_by. Defaults to ctx.userId. */
  created_by?: string;
}

export interface CreateItemReceiptResult {
  id: number;
  receipt_number: string;
  journal_entry_id: number;
  journal_entry_number: string;
  po_status: string;
  warnings: string[];
  total_item_cost: number;
  total_landed_cost: number;
  total_inventory_cost: number;
}

/** Thrown on validation, reference, or state errors in receipt logic. */
export class ItemReceiptError extends Error {
  constructor(
    message: string,
    public readonly status: number = 400
  ) {
    super(message);
    this.name = 'ItemReceiptError';
  }
}

const ALLOWED_COST_TYPES = new Set([
  'freight',
  'fuel_surcharge',
  'duty',
  'handling',
  'broker',
  'other',
]);
const round2 = (n: number) => Math.round(n * 100) / 100;

// ────────────────────────────────────────────────────────────────────
// createItemReceipt
// ────────────────────────────────────────────────────────────────────

interface ComputedLine {
  item_id: number;
  item_name: string;
  po_line_id: number | null;
  qty_received: number;
  unit_cost: number;
  extended_cost: number;
  weight_per_unit: number | null;
  extended_weight: number;
  allocated_landed_cost: number;
  total_inventory_cost: number;
  inventory_account_id: number | null;
}

export async function createItemReceipt(
  input: CreateItemReceiptInput,
  ctx: TenantContext,
  tsql: Tsql
): Promise<CreateItemReceiptResult> {
  // 1. Input validation
  if (!Number.isInteger(input.po_id) || input.po_id <= 0) {
    throw new ItemReceiptError('po_id is required');
  }
  if (!input.receipt_date || typeof input.receipt_date !== 'string') {
    throw new ItemReceiptError('receipt_date is required');
  }
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    throw new ItemReceiptError('at least one line is required');
  }

  const incomingLines = input.lines;
  const incomingCosts = input.landed_costs ?? [];
  const createdBy = input.created_by ?? ctx.userId.toString();

  for (const [i, line] of incomingLines.entries()) {
    if (!Number.isInteger(line.item_id) || line.item_id <= 0) {
      throw new ItemReceiptError(`line ${i + 1}: item_id is required`);
    }
    if (typeof line.qty_received !== 'number' || line.qty_received <= 0) {
      throw new ItemReceiptError(`line ${i + 1}: qty_received must be > 0`);
    }
    if (typeof line.unit_cost !== 'number' || line.unit_cost < 0) {
      throw new ItemReceiptError(`line ${i + 1}: unit_cost must be >= 0`);
    }
  }
  for (const [i, cost] of incomingCosts.entries()) {
    if (!ALLOWED_COST_TYPES.has(cost.cost_type)) {
      throw new ItemReceiptError(`landed cost ${i + 1}: invalid cost_type`);
    }
    if (typeof cost.amount !== 'number' || cost.amount < 0) {
      throw new ItemReceiptError(`landed cost ${i + 1}: amount must be >= 0`);
    }
  }

  // 2. Load PO + verify status + PO lines for qty validation
  const poRows = await tsql<{
    id: number;
    status: string;
    vendor_id: number;
    ship_to_location_id: number | null;
  }>`
    SELECT id, status, vendor_id, ship_to_location_id
    FROM purchase_orders
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${input.po_id}
    LIMIT 1
  `;
  if (poRows.length === 0) {
    throw new ItemReceiptError('Purchase order not found', 404);
  }
  const po = poRows[0];
  if (po.status !== 'approved' && po.status !== 'partially_received') {
    throw new ItemReceiptError(
      `Cannot receive against a PO with status '${po.status}'. Approve it first.`,
      409
    );
  }

  const poLines = await tsql<{
    id: number;
    item_id: number | null;
    qty_ordered: number;
    qty_received: number;
    unit_cost: number;
    inventory_account_id: number | null;
  }>`
    SELECT id, item_id, qty_ordered, qty_received, unit_cost, inventory_account_id
    FROM po_lines
    WHERE tenant_id = ${ctx.tenant.id} AND po_id = ${input.po_id}
    ORDER BY line_number
  `;
  const poLineById = new Map(poLines.map((l) => [l.id, l]));

  // 3. Validate qty_received <= remaining
  for (const [i, line] of incomingLines.entries()) {
    if (line.po_line_id == null) continue;
    const poLine = poLineById.get(line.po_line_id);
    if (!poLine) {
      throw new ItemReceiptError(
        `line ${i + 1}: po_line_id ${line.po_line_id} not on this PO`
      );
    }
    const remaining = Number(poLine.qty_ordered) - Number(poLine.qty_received);
    if (line.qty_received > remaining + 0.0001) {
      throw new ItemReceiptError(
        `line ${i + 1}: qty_received ${line.qty_received} exceeds remaining ${remaining}`
      );
    }
  }

  // 4. Snapshot item weight + GL accounts
  const itemIds = Array.from(new Set(incomingLines.map((l) => l.item_id)));
  const itemRows = await tsql<{
    id: number;
    weight_per_unit: number | null;
    default_inventory_account_id: number | null;
    default_landed_cost_allocation: string | null;
    name: string;
  }>`
    SELECT id, weight_per_unit, default_inventory_account_id, default_landed_cost_allocation, name
    FROM items
    WHERE tenant_id = ${ctx.tenant.id} AND id = ANY(${itemIds})
  `;
  const itemById = new Map(itemRows.map((i) => [i.id, i]));

  // 5. Resolve GR/IR Clearing account
  const grIrAccount =
    (await findAccountByNamePatterns(ctx, tsql, [
      '%GR/IR%',
      '%Goods Received%',
      '%GRNI%',
      '%goods received not invoiced%',
    ])) ??
    (await findAccountByNumber(ctx, tsql, '2010').catch(() => null)) ??
    (await findAccountByNumber(ctx, tsql, '2050').catch(() => null));

  if (!grIrAccount) {
    throw new ItemReceiptError(
      'No GR/IR Clearing account found. Create a GL account named "GR/IR Clearing" (or 2010) before receiving against POs.',
      412
    );
  }

  // 6. Build per-line snapshots for allocation
  const linesForAlloc: ReceiptLineForAllocation[] = incomingLines.map((line, i) => {
    const item = itemById.get(line.item_id);
    return {
      index: i,
      qty_received: line.qty_received,
      unit_cost: line.unit_cost,
      weight_per_unit: item?.weight_per_unit ?? null,
    };
  });

  const costsForAlloc: LandedCostForAllocation[] = incomingCosts.map((cost, i) => ({
    index: i,
    amount: cost.amount,
    method: cost.allocation_method ?? 'weight',
  }));

  const allocationResult = allocateLandedCosts(linesForAlloc, costsForAlloc);

  // 7. Compute per-line totals
  const lineComputed: ComputedLine[] = incomingLines.map((line, i) => {
    const item = itemById.get(line.item_id);
    const extendedCost = round2(line.qty_received * line.unit_cost);
    const weight = (item?.weight_per_unit ?? 0) * line.qty_received;
    const allocatedLanded = round2(allocationResult.per_line_totals.get(i) ?? 0);
    return {
      item_id: line.item_id,
      item_name: item?.name ?? '',
      po_line_id: line.po_line_id ?? null,
      qty_received: line.qty_received,
      unit_cost: line.unit_cost,
      extended_cost: extendedCost,
      weight_per_unit: item?.weight_per_unit ?? null,
      extended_weight: round2(weight),
      allocated_landed_cost: allocatedLanded,
      total_inventory_cost: round2(extendedCost + allocatedLanded),
      inventory_account_id: item?.default_inventory_account_id ?? null,
    };
  });

  const totalItemCost = round2(lineComputed.reduce((s, l) => s + l.extended_cost, 0));
  const totalLandedCost = round2(incomingCosts.reduce((s, c) => s + c.amount, 0));
  const totalInventoryCost = round2(totalItemCost + totalLandedCost);
  const totalWeight = round2(lineComputed.reduce((s, l) => s + l.extended_weight, 0));

  // 8. Verify every line has an inventory account
  const missingAccounts: string[] = [];
  for (const line of lineComputed) {
    if (line.inventory_account_id == null) missingAccounts.push(line.item_name);
  }
  if (missingAccounts.length > 0) {
    throw new ItemReceiptError(
      `Cannot post receipt: the following items have no default Inventory account set: ` +
        missingAccounts.slice(0, 5).join(', ') +
        (missingAccounts.length > 5 ? ` (+ ${missingAccounts.length - 5} more)` : '') +
        `. Open Admin → Items, edit each item, and set the Inventory account.`,
      412
    );
  }

  // 9. Resolve landed-cost accrual accounts (per row; fall back to default)
  const resolvedCostAccruals: number[] = [];
  for (let i = 0; i < incomingCosts.length; i++) {
    const cost = incomingCosts[i];
    if (cost.accrual_account_id != null) {
      resolvedCostAccruals.push(cost.accrual_account_id);
      continue;
    }
    const defaultAccrual =
      (await findAccountByNamePatterns(ctx, tsql, [
        '%Landed Cost%',
        '%Freight Accrual%',
      ])) ?? (await findAccountByNumber(ctx, tsql, '2016').catch(() => null));
    if (!defaultAccrual) {
      throw new ItemReceiptError(
        `Landed cost row ${i + 1} (${cost.cost_type}) has no accrual_account_id and no default "Landed Cost" account exists. Pick an account explicitly or create one (e.g., '2016 Landed Cost - Item Vendor').`,
        412
      );
    }
    resolvedCostAccruals.push(defaultAccrual.id);
  }

  // 10. Generate next receipt number
  const seqRows = await tsql<{ next_num: number }>`
    SELECT COALESCE(
      MAX(NULLIF(SUBSTRING(receipt_number FROM 'IR-([0-9]+)$'), '')::int),
      0
    ) + 1 AS next_num
    FROM item_receipts
    WHERE tenant_id = ${ctx.tenant.id}
  `;
  const nextNum = seqRows[0]?.next_num ?? 1;
  const receiptNumber = `IR-${String(nextNum).padStart(5, '0')}`;

  // Effective location — explicit input > PO default > null
  const effectiveLocationId = input.location_id ?? po.ship_to_location_id ?? null;

  // 11. Insert receipt header
  const headerRows = await tsql<{ id: number }>`
    INSERT INTO item_receipts (
      tenant_id, receipt_number, po_id, vendor_id, location_id,
      receipt_date, status,
      total_item_cost, total_landed_cost, total_inventory_cost, total_weight,
      posted_at, posted_by, memo, created_by, sync_source, sync_status
    ) VALUES (
      ${ctx.tenant.id},
      ${receiptNumber},
      ${input.po_id},
      ${po.vendor_id},
      ${effectiveLocationId},
      ${input.receipt_date},
      'posted',
      ${totalItemCost},
      ${totalLandedCost},
      ${totalInventoryCost},
      ${totalWeight},
      NOW(),
      ${createdBy},
      ${input.memo ?? null},
      ${createdBy},
      'erp',
      'pending'
    )
    RETURNING id
  `;
  const receiptId = headerRows[0].id;

  // 12. Insert receipt lines + inventory movements (one movement per line).
  //     The movement's unit_cost includes landed-cost capitalization, so
  //     on-hand value flows correctly even when freight was accrued.
  const insertedLineIds: number[] = [];
  for (let i = 0; i < lineComputed.length; i++) {
    const line = lineComputed[i];
    const lineRows = await tsql<{ id: number }>`
      INSERT INTO receipt_lines (
        tenant_id, receipt_id, po_line_id, item_id, line_number,
        qty_received, unit_cost, extended_cost,
        weight_per_unit, extended_weight,
        allocated_landed_cost, total_inventory_cost,
        inventory_account_id, gr_ir_account_id
      ) VALUES (
        ${ctx.tenant.id},
        ${receiptId},
        ${line.po_line_id},
        ${line.item_id},
        ${i + 1},
        ${line.qty_received},
        ${line.unit_cost},
        ${line.extended_cost},
        ${line.weight_per_unit},
        ${line.extended_weight},
        ${line.allocated_landed_cost},
        ${line.total_inventory_cost},
        ${line.inventory_account_id},
        ${grIrAccount.id}
      )
      RETURNING id
    `;
    const receiptLineId = lineRows[0].id;
    insertedLineIds.push(receiptLineId);

    const movementUnitCost =
      line.qty_received > 0 ? line.total_inventory_cost / line.qty_received : 0;
    await tsql`
      INSERT INTO inventory_movements (
        tenant_id, item_id, location_id, movement_date, movement_type,
        source_type, source_id, source_line_id,
        qty, unit_cost, extended_cost, memo, created_by
      ) VALUES (
        ${ctx.tenant.id},
        ${line.item_id},
        ${effectiveLocationId},
        ${input.receipt_date},
        'receipt',
        'item_receipt',
        ${receiptId},
        ${receiptLineId},
        ${line.qty_received},
        ${movementUnitCost},
        ${line.total_inventory_cost},
        ${`Receipt ${receiptNumber}`},
        ${createdBy}
      )
    `;
  }

  // 13. Insert landed cost rows + allocations
  const insertedCostIds: number[] = [];
  for (let i = 0; i < incomingCosts.length; i++) {
    const cost = incomingCosts[i];
    const costRows = await tsql<{ id: number }>`
      INSERT INTO receipt_landed_costs (
        tenant_id, receipt_id, cost_type, truck_type, vendor_id,
        amount, allocation_method, accrual_account_id, description
      ) VALUES (
        ${ctx.tenant.id},
        ${receiptId},
        ${cost.cost_type},
        ${cost.truck_type ?? null},
        ${cost.vendor_id ?? null},
        ${cost.amount},
        ${cost.allocation_method ?? 'weight'},
        ${resolvedCostAccruals[i]},
        ${cost.description ?? null}
      )
      RETURNING id
    `;
    insertedCostIds.push(costRows[0].id);
  }

  for (const alloc of allocationResult.allocations as LandedCostAllocation[]) {
    await tsql`
      INSERT INTO receipt_landed_cost_allocations (
        tenant_id, receipt_landed_cost_id, receipt_line_id, amount, basis
      ) VALUES (
        ${ctx.tenant.id},
        ${insertedCostIds[alloc.landed_cost_index]},
        ${insertedLineIds[alloc.receipt_line_index]},
        ${alloc.amount},
        ${alloc.basis}
      )
    `;
  }

  // 14. Update PO line qty_received + PO status
  for (const line of incomingLines) {
    if (line.po_line_id == null) continue;
    await tsql`
      UPDATE po_lines
      SET qty_received = qty_received + ${line.qty_received},
          updated_at = NOW()
      WHERE tenant_id = ${ctx.tenant.id} AND id = ${line.po_line_id}
    `;
  }

  const poLineState = await tsql<{ qty_ordered: number; qty_received: number }>`
    SELECT qty_ordered, qty_received
    FROM po_lines
    WHERE tenant_id = ${ctx.tenant.id} AND po_id = ${input.po_id}
  `;
  const allFullyReceived = poLineState.every(
    (l) => Number(l.qty_received) >= Number(l.qty_ordered)
  );
  const anyReceived = poLineState.some((l) => Number(l.qty_received) > 0);
  const newStatus = allFullyReceived
    ? 'received'
    : anyReceived
      ? 'partially_received'
      : po.status;
  const totalReceivedQty = poLineState.reduce((s, l) => s + Number(l.qty_received), 0);

  await tsql`
    UPDATE purchase_orders
    SET status = ${newStatus},
        qty_received_total = ${totalReceivedQty},
        updated_at = NOW()
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${input.po_id}
  `;

  // 15. Build + post JE
  // Group by inventory account so each unique account gets one debit line
  const inventoryByAccount = new Map<number, number>();
  for (const line of lineComputed) {
    const k = line.inventory_account_id!;
    inventoryByAccount.set(k, round2((inventoryByAccount.get(k) ?? 0) + line.total_inventory_cost));
  }

  // Group landed costs by accrual account
  const accrualByAccount = new Map<number, number>();
  for (let i = 0; i < incomingCosts.length; i++) {
    const k = resolvedCostAccruals[i];
    accrualByAccount.set(k, round2((accrualByAccount.get(k) ?? 0) + incomingCosts[i].amount));
  }

  const jeLines: JournalLineInput[] = [];
  for (const [accountId, amount] of inventoryByAccount.entries()) {
    if (amount > 0) {
      jeLines.push({
        account_id: accountId,
        debit: amount,
        memo: `Receipt ${receiptNumber}`,
        entity_type: 'item_receipt',
        entity_id: receiptId,
      });
    }
  }
  if (totalItemCost > 0) {
    jeLines.push({
      account_id: grIrAccount.id,
      credit: totalItemCost,
      memo: `Receipt ${receiptNumber} — items to invoice`,
      entity_type: 'item_receipt',
      entity_id: receiptId,
    });
  }
  for (const [accountId, amount] of accrualByAccount.entries()) {
    if (amount > 0) {
      jeLines.push({
        account_id: accountId,
        credit: amount,
        memo: `Receipt ${receiptNumber} — landed cost accrual`,
        entity_type: 'item_receipt',
        entity_id: receiptId,
      });
    }
  }

  // 16. Post JE. On failure, unwind everything.
  let postedEntry;
  try {
    postedEntry = await postJournalEntry(ctx, tsql, {
      entry_date: input.receipt_date,
      memo: `Item receipt ${receiptNumber}`,
      source: 'erp',
      source_type: 'item_receipt',
      source_id: String(receiptId),
      lines: jeLines,
    });
  } catch (err) {
    // Rollback: undo PO line qty_received, restore PO status, delete
    // inventory movements (no FK cascade from item_receipts), delete receipt.
    for (const line of incomingLines) {
      if (line.po_line_id == null) continue;
      await tsql`
        UPDATE po_lines
        SET qty_received = qty_received - ${line.qty_received},
            updated_at = NOW()
        WHERE tenant_id = ${ctx.tenant.id} AND id = ${line.po_line_id}
      `;
    }
    await tsql`
      UPDATE purchase_orders
      SET status = ${po.status},
          qty_received_total = (
            SELECT COALESCE(SUM(qty_received), 0)
            FROM po_lines
            WHERE tenant_id = ${ctx.tenant.id} AND po_id = ${input.po_id}
          )
      WHERE tenant_id = ${ctx.tenant.id} AND id = ${input.po_id}
    `;
    await tsql`
      DELETE FROM inventory_movements
      WHERE tenant_id = ${ctx.tenant.id}
        AND source_type = 'item_receipt'
        AND source_id = ${receiptId}
    `;
    await tsql`DELETE FROM item_receipts WHERE tenant_id = ${ctx.tenant.id} AND id = ${receiptId}`;

    if (err instanceof GlPostingError) {
      throw new ItemReceiptError(err.message, 412);
    }
    throw err;
  }

  // 17. Link JE to receipt
  await tsql`
    UPDATE item_receipts
    SET journal_entry_id = ${postedEntry.id}
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${receiptId}
  `;

  return {
    id: receiptId,
    receipt_number: receiptNumber,
    journal_entry_id: postedEntry.id,
    journal_entry_number: postedEntry.entry_number,
    po_status: newStatus,
    warnings: allocationResult.warnings,
    total_item_cost: totalItemCost,
    total_landed_cost: totalLandedCost,
    total_inventory_cost: totalInventoryCost,
  };
}

// ────────────────────────────────────────────────────────────────────
// voidItemReceipt
// ────────────────────────────────────────────────────────────────────
//
// Item receipts are immutable once posted — "edit" is done by voiding
// the original and creating a correction receipt. A void:
//   1. Verifies the receipt is 'posted'.
//   2. Blocks if any receipt_lines or receipt_landed_costs have been
//      consumed by a non-voided vendor bill (the bill must be voided
//      first so the downstream JEs can reverse).
//   3. Posts a reversing JE (same accounts, debits and credits flipped).
//   4. Links original JE ↔ reversing JE via reversed_by_id / is_reversing.
//   5. Decrements po_lines.qty_received and recomputes PO status.
//   6. Marks the receipt voided with reason + actor + reversing JE id.

export interface VoidItemReceiptInput {
  id: number;
  reason: string;
  /** Actor string stamped on voided_by. Defaults to ctx.userId. */
  voided_by?: string;
}

export interface VoidItemReceiptResult {
  id: number;
  receipt_number: string;
  status: 'voided';
  void_journal_entry_id: number;
  void_journal_entry_number: string;
  po_id: number | null;
  po_status: string | null;
}

export async function voidItemReceipt(
  input: VoidItemReceiptInput,
  ctx: TenantContext,
  tsql: Tsql
): Promise<VoidItemReceiptResult> {
  if (!Number.isInteger(input.id) || input.id <= 0) {
    throw new ItemReceiptError('id is required');
  }
  const reason = (input.reason ?? '').trim();
  if (!reason) {
    throw new ItemReceiptError('reason is required');
  }
  const voidedBy = input.voided_by ?? ctx.userId.toString();

  // 1. Load the receipt + verify voidable
  const receiptRows = await tsql<{
    id: number;
    receipt_number: string;
    po_id: number | null;
    receipt_date: string;
    status: string;
    journal_entry_id: number | null;
  }>`
    SELECT id, receipt_number, po_id, receipt_date, status, journal_entry_id
    FROM item_receipts
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${input.id}
    LIMIT 1
  `;
  if (receiptRows.length === 0) {
    throw new ItemReceiptError(`Item receipt ${input.id} not found`, 404);
  }
  const receipt = receiptRows[0];
  if (receipt.status === 'voided') {
    throw new ItemReceiptError(
      `Receipt ${receipt.receipt_number} is already voided`,
      409
    );
  }
  if (receipt.status !== 'posted') {
    throw new ItemReceiptError(
      `Receipt ${receipt.receipt_number} has status '${receipt.status}'. Only 'posted' receipts can be voided.`,
      409
    );
  }
  if (receipt.journal_entry_id == null) {
    throw new ItemReceiptError(
      `Receipt ${receipt.receipt_number} has no linked journal entry — cannot void.`,
      412
    );
  }

  // 2a. Block if receipt_lines have been billed (non-voided bill).
  const conflictingBillLines = await tsql<{
    bill_id: number;
    internal_number: string;
  }>`
    SELECT DISTINCT bl.bill_id, vb.internal_number
    FROM bill_lines bl
    JOIN vendor_bills vb ON vb.id = bl.bill_id AND vb.tenant_id = bl.tenant_id
    JOIN receipt_lines rl ON rl.id = bl.receipt_line_id AND rl.tenant_id = bl.tenant_id
    WHERE bl.tenant_id = ${ctx.tenant.id}
      AND rl.receipt_id = ${input.id}
      AND vb.status != 'voided'
    LIMIT 5
  `;
  if (conflictingBillLines.length > 0) {
    const bills = conflictingBillLines.map((r) => r.internal_number).join(', ');
    throw new ItemReceiptError(
      `Cannot void receipt ${receipt.receipt_number}: its lines have been billed on ${bills}. Void the bill(s) first.`,
      409
    );
  }

  // 2b. Block if any receipt_landed_costs on this receipt have been billed.
  const billedLandedCosts = await tsql<{ internal_number: string }>`
    SELECT DISTINCT vb.internal_number
    FROM receipt_landed_costs rlc
    JOIN vendor_bills vb ON vb.id = rlc.bill_id AND vb.tenant_id = rlc.tenant_id
    WHERE rlc.tenant_id = ${ctx.tenant.id}
      AND rlc.receipt_id = ${input.id}
      AND rlc.bill_id IS NOT NULL
      AND vb.status != 'voided'
    LIMIT 5
  `;
  if (billedLandedCosts.length > 0) {
    const bills = billedLandedCosts.map((r) => r.internal_number).join(', ');
    throw new ItemReceiptError(
      `Cannot void receipt ${receipt.receipt_number}: its landed costs have been billed on ${bills}. Void the bill(s) first.`,
      409
    );
  }

  // 3. Load original JE lines so we can flip them
  const origLines = await tsql<{
    account_id: number;
    debit: number;
    credit: number;
    memo: string | null;
  }>`
    SELECT account_id, debit, credit, memo
    FROM journal_entry_lines
    WHERE tenant_id = ${ctx.tenant.id}
      AND journal_entry_id = ${receipt.journal_entry_id}
    ORDER BY line_number
  `;
  if (origLines.length < 2) {
    throw new ItemReceiptError(
      `Original JE for receipt ${receipt.receipt_number} has fewer than 2 lines — cannot safely reverse.`,
      412
    );
  }

  const reversingLines: JournalLineInput[] = origLines.map((l) => ({
    account_id: l.account_id,
    debit: Number(l.credit) || 0,
    credit: Number(l.debit) || 0,
    memo: `Void ${receipt.receipt_number}: ${l.memo ?? ''}`.trim(),
    entity_type: 'item_receipt',
    entity_id: receipt.id,
  }));

  // 4. Post reversing JE (dated today so the reversal lands in the current period)
  let reversingJE;
  try {
    reversingJE = await postJournalEntry(ctx, tsql, {
      entry_date: new Date().toISOString().slice(0, 10),
      memo: `Void item receipt ${receipt.receipt_number}: ${reason}`,
      source: 'erp',
      source_type: 'item_receipt_void',
      source_id: String(receipt.id),
      lines: reversingLines,
    });
  } catch (err) {
    if (err instanceof GlPostingError) {
      throw new ItemReceiptError(err.message, 412);
    }
    throw err;
  }

  // 5. Link the two JEs
  await tsql`
    UPDATE journal_entries
    SET is_reversing = true, updated_at = NOW()
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${reversingJE.id}
  `;
  await tsql`
    UPDATE journal_entries
    SET reversed_by_id = ${reversingJE.id}, updated_at = NOW()
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${receipt.journal_entry_id}
  `;

  // 6. Reverse po_lines.qty_received
  const receiptLinesToUnwind = await tsql<{
    po_line_id: number | null;
    qty_received: number;
  }>`
    SELECT po_line_id, qty_received
    FROM receipt_lines
    WHERE tenant_id = ${ctx.tenant.id} AND receipt_id = ${input.id}
  `;
  for (const rl of receiptLinesToUnwind) {
    if (rl.po_line_id != null) {
      await tsql`
        UPDATE po_lines
        SET qty_received = qty_received - ${rl.qty_received},
            updated_at = NOW()
        WHERE tenant_id = ${ctx.tenant.id} AND id = ${rl.po_line_id}
      `;
    }
  }

  // 7. Recompute PO status + totals
  let newPoStatus: string | null = null;
  if (receipt.po_id != null) {
    const poLineState = await tsql<{ qty_ordered: number; qty_received: number }>`
      SELECT qty_ordered, qty_received
      FROM po_lines
      WHERE tenant_id = ${ctx.tenant.id} AND po_id = ${receipt.po_id}
    `;
    const allFully = poLineState.every(
      (l) => Number(l.qty_received) >= Number(l.qty_ordered)
    );
    const anyReceived = poLineState.some((l) => Number(l.qty_received) > 0);
    newPoStatus = allFully
      ? 'received'
      : anyReceived
        ? 'partially_received'
        : 'approved';
    const totalReceived = poLineState.reduce(
      (s, l) => s + Number(l.qty_received),
      0
    );
    await tsql`
      UPDATE purchase_orders
      SET status = ${newPoStatus},
          qty_received_total = ${totalReceived},
          updated_at = NOW()
      WHERE tenant_id = ${ctx.tenant.id} AND id = ${receipt.po_id}
    `;
  }

  // 8. Emit reversing inventory movements (one per original, negated).
  //    Different source_type so the unique index (tenant, source_type,
  //    source_line_id) allows both rows to coexist.
  const todayIso = new Date().toISOString().slice(0, 10);
  await tsql`
    INSERT INTO inventory_movements (
      tenant_id, item_id, location_id, movement_date, movement_type,
      source_type, source_id, source_line_id,
      qty, unit_cost, extended_cost, memo, created_by
    )
    SELECT
      tenant_id, item_id, location_id,
      ${todayIso}::date,
      'receipt_void',
      'item_receipt_void',
      ${receipt.id},
      source_line_id,
      -qty,
      unit_cost,
      -extended_cost,
      ${`Void of ${receipt.receipt_number}`},
      ${voidedBy}
    FROM inventory_movements
    WHERE tenant_id = ${ctx.tenant.id}
      AND source_type = 'item_receipt'
      AND source_id = ${receipt.id}
  `;

  // 9. Mark the receipt voided
  await tsql`
    UPDATE item_receipts
    SET status = 'voided',
        voided_at = NOW(),
        voided_by = ${voidedBy},
        void_reason = ${reason},
        void_journal_entry_id = ${reversingJE.id},
        updated_at = NOW()
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${input.id}
  `;

  return {
    id: receipt.id,
    receipt_number: receipt.receipt_number,
    status: 'voided',
    void_journal_entry_id: reversingJE.id,
    void_journal_entry_number: reversingJE.entry_number,
    po_id: receipt.po_id,
    po_status: newPoStatus,
  };
}
