// Inventory transfer business logic — move stock between two locations.
//
// Transfers are cost-neutral: inventory stays on the books at the same
// weighted-average unit cost, just physically relocated. No GL impact
// under the single-inventory-account model.
//
// Each transfer line writes TWO inventory_movements rows:
//   - qty- at from_location, source_type='inventory_transfer_out'
//   - qty+ at to_location,   source_type='inventory_transfer_in'
//
// Both movements carry the same unit_cost (weighted-average at the
// from_location's side, resolved at post time).

import type { TenantContext } from '@/lib/tenant';
import type { tquery } from '@/lib/db/tenant-query';

type Tsql = ReturnType<typeof tquery>;

// ────────────────────────────────────────────────────────────────────
// Types
// ────────────────────────────────────────────────────────────────────

export interface TransferLineInput {
  item_id: number;
  qty: number;
  memo?: string | null;
}

export interface CreateInventoryTransferInput {
  transfer_date?: string;
  from_location_id: number;
  to_location_id: number;
  memo?: string | null;
  reference_number?: string | null;
  lines: TransferLineInput[];
  transfer_number?: string;
  created_by?: string;
}

export interface CreateInventoryTransferResult {
  id: number;
  transfer_number: string;
  from_location_id: number;
  to_location_id: number;
  line_count: number;
  total_cost: number;
  lines: Array<{
    item_id: number;
    qty: number;
    unit_cost: number;
    extended_cost: number;
  }>;
}

export class InventoryTransferError extends Error {
  constructor(message: string, public readonly status: number = 400) {
    super(message);
    this.name = 'InventoryTransferError';
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const round4 = (n: number) => Math.round(n * 10000) / 10000;

// ────────────────────────────────────────────────────────────────────
// Cost + on-hand lookups (item-scoped wavg, loc-scoped on-hand)
// ────────────────────────────────────────────────────────────────────

async function getWeightedAvgCost(
  ctx: TenantContext,
  tsql: Tsql,
  itemId: number
): Promise<number> {
  const rows = await tsql<{ wavg: number | null }>`
    SELECT
      CASE WHEN COALESCE(SUM(qty), 0) > 0
           THEN SUM(extended_cost) / SUM(qty)
           ELSE 0
      END::numeric AS wavg
    FROM inventory_movements
    WHERE tenant_id = ${ctx.tenant.id} AND item_id = ${itemId}
  `;
  return Number(rows[0]?.wavg ?? 0);
}

async function getOnHandQty(
  ctx: TenantContext,
  tsql: Tsql,
  itemId: number,
  locationId: number
): Promise<number> {
  const rows = await tsql<{ qty: number | null }>`
    SELECT COALESCE(SUM(qty), 0)::numeric AS qty
    FROM inventory_movements
    WHERE tenant_id = ${ctx.tenant.id}
      AND item_id = ${itemId}
      AND location_id = ${locationId}
  `;
  return Number(rows[0]?.qty ?? 0);
}

// ────────────────────────────────────────────────────────────────────
// createInventoryTransfer
// ────────────────────────────────────────────────────────────────────

export async function createInventoryTransfer(
  input: CreateInventoryTransferInput,
  ctx: TenantContext,
  tsql: Tsql
): Promise<CreateInventoryTransferResult> {
  // 1. Validation
  if (!Number.isInteger(input.from_location_id) || input.from_location_id <= 0) {
    throw new InventoryTransferError('from_location_id is required');
  }
  if (!Number.isInteger(input.to_location_id) || input.to_location_id <= 0) {
    throw new InventoryTransferError('to_location_id is required');
  }
  if (input.from_location_id === input.to_location_id) {
    throw new InventoryTransferError('from_location_id and to_location_id must differ');
  }
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    throw new InventoryTransferError('at least one line is required');
  }
  for (const [i, line] of input.lines.entries()) {
    if (!Number.isInteger(line.item_id) || line.item_id <= 0) {
      throw new InventoryTransferError(`line ${i + 1}: item_id is required`);
    }
    if (typeof line.qty !== 'number' || line.qty <= 0) {
      throw new InventoryTransferError(`line ${i + 1}: qty must be > 0`);
    }
  }

  const createdBy = input.created_by ?? ctx.userId.toString();
  const xferDate = input.transfer_date ?? new Date().toISOString().slice(0, 10);

  // 2. Verify both locations exist
  const locRows = await tsql<{ id: number; name: string }>`
    SELECT id, name FROM locations
    WHERE tenant_id = ${ctx.tenant.id}
      AND id = ANY(${[input.from_location_id, input.to_location_id]})
  `;
  if (locRows.length !== 2) {
    throw new InventoryTransferError('One or both locations not found', 404);
  }

  // 3. Load items
  const itemIds = [...new Set(input.lines.map((l) => l.item_id))];
  const itemRows = await tsql<{
    id: number;
    item_number: string;
    name: string;
  }>`
    SELECT id, item_number, name
    FROM items
    WHERE tenant_id = ${ctx.tenant.id} AND id = ANY(${itemIds})
  `;
  const itemById = new Map(itemRows.map((r) => [r.id, r]));
  for (const id of itemIds) {
    if (!itemById.has(id)) {
      throw new InventoryTransferError(`Item ${id} not found`, 404);
    }
  }

  // 4. Resolve per-line cost + on-hand guards
  interface ResolvedLine {
    item_id: number;
    item_number: string;
    item_name: string;
    qty: number;
    unit_cost: number;
    extended_cost: number;
    memo: string | null;
  }
  const resolvedLines: ResolvedLine[] = [];
  for (const [i, line] of input.lines.entries()) {
    const item = itemById.get(line.item_id)!;
    const unitCost = await getWeightedAvgCost(ctx, tsql, line.item_id);
    if (unitCost <= 0) {
      throw new InventoryTransferError(
        `line ${i + 1}: ${item.item_number} has no cost history — cannot transfer`,
        412
      );
    }
    const onHand = await getOnHandQty(ctx, tsql, line.item_id, input.from_location_id);
    if (onHand - line.qty < -0.0001) {
      throw new InventoryTransferError(
        `line ${i + 1}: insufficient stock at source — ${item.item_number} on-hand ${round4(onHand)}, requested ${line.qty}`
      );
    }
    resolvedLines.push({
      item_id: line.item_id,
      item_number: item.item_number,
      item_name: item.name,
      qty: round4(line.qty),
      unit_cost: round4(unitCost),
      extended_cost: round2(unitCost * line.qty),
      memo: line.memo ?? null,
    });
  }

  const totalCost = round2(
    resolvedLines.reduce((sum, l) => sum + l.extended_cost, 0)
  );

  // 5. Generate transfer number
  const seqRows = await tsql<{ next_num: number }>`
    SELECT COALESCE(
      MAX(NULLIF(SUBSTRING(transfer_number FROM 'XFER-([0-9]+)$'), '')::int),
      0
    ) + 1 AS next_num
    FROM inventory_transfers
    WHERE tenant_id = ${ctx.tenant.id}
  `;
  const nextNum = seqRows[0]?.next_num ?? 1;
  const transferNumber =
    input.transfer_number?.trim() || `XFER-${String(nextNum).padStart(5, '0')}`;

  // 6. Insert header
  const headerRows = await tsql<{ id: number }>`
    INSERT INTO inventory_transfers (
      tenant_id, transfer_number, transfer_date,
      from_location_id, to_location_id,
      memo, reference_number,
      line_count, total_cost,
      status, created_by, posted_at, posted_by
    ) VALUES (
      ${ctx.tenant.id},
      ${transferNumber},
      ${xferDate},
      ${input.from_location_id},
      ${input.to_location_id},
      ${input.memo ?? null},
      ${input.reference_number ?? null},
      ${resolvedLines.length},
      ${totalCost},
      'posted',
      ${createdBy},
      NOW(),
      ${createdBy}
    )
    RETURNING id
  `;
  const transferId = headerRows[0].id;

  // 7. Insert lines + paired movements
  for (const [i, line] of resolvedLines.entries()) {
    await tsql`
      INSERT INTO inventory_transfer_lines (
        tenant_id, transfer_id, line_number,
        item_id, item_number_snap, item_name_snap,
        qty, unit_cost, extended_cost, memo
      ) VALUES (
        ${ctx.tenant.id},
        ${transferId},
        ${i + 1},
        ${line.item_id},
        ${line.item_number},
        ${line.item_name},
        ${line.qty},
        ${line.unit_cost},
        ${line.extended_cost},
        ${line.memo}
      )
    `;

    // qty- at source
    await tsql`
      INSERT INTO inventory_movements (
        tenant_id, item_id, location_id, movement_date,
        movement_type, source_type, source_id, source_line_id,
        qty, unit_cost, extended_cost, memo, created_by
      ) VALUES (
        ${ctx.tenant.id},
        ${line.item_id},
        ${input.from_location_id},
        ${xferDate},
        'transfer_out',
        'inventory_transfer_out',
        ${transferId},
        ${null},
        ${-line.qty},
        ${line.unit_cost},
        ${-line.extended_cost},
        ${`Transfer ${transferNumber} out`},
        ${createdBy}
      )
    `;
    // qty+ at destination
    await tsql`
      INSERT INTO inventory_movements (
        tenant_id, item_id, location_id, movement_date,
        movement_type, source_type, source_id, source_line_id,
        qty, unit_cost, extended_cost, memo, created_by
      ) VALUES (
        ${ctx.tenant.id},
        ${line.item_id},
        ${input.to_location_id},
        ${xferDate},
        'transfer_in',
        'inventory_transfer_in',
        ${transferId},
        ${null},
        ${line.qty},
        ${line.unit_cost},
        ${line.extended_cost},
        ${`Transfer ${transferNumber} in`},
        ${createdBy}
      )
    `;
  }

  return {
    id: transferId,
    transfer_number: transferNumber,
    from_location_id: input.from_location_id,
    to_location_id: input.to_location_id,
    line_count: resolvedLines.length,
    total_cost: totalCost,
    lines: resolvedLines.map((l) => ({
      item_id: l.item_id,
      qty: l.qty,
      unit_cost: l.unit_cost,
      extended_cost: l.extended_cost,
    })),
  };
}
