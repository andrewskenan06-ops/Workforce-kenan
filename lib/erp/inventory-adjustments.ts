// Inventory adjustment business logic — correct on-hand qty + value.
//
// An adjustment is a single-location write-up or write-down of stock.
// Used for shrinkage, found inventory, damage, write-offs, and cycle
// count variances.
//
// Flow:
//   1. Validate header + lines (every line has item, qty_delta != 0)
//   2. Resolve inventory + variance GL accounts
//   3. For each line:
//      - Negative delta: unit_cost = weighted-avg at post time
//      - Positive delta: user-supplied or items.default_cost
//   4. Insert header + lines, write inventory_movements rows
//   5. Post balanced JE:
//        Positive delta lines: Dr Inventory  / Cr Variance
//        Negative delta lines: Dr Variance   / Cr Inventory
//   6. Rollback on JE failure

import type { TenantContext } from '@/lib/tenant';
import type { tquery } from '@/lib/db/tenant-query';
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

export type AdjustmentReason =
  | 'shrinkage'
  | 'found'
  | 'write_off'
  | 'count_variance'
  | 'damage'
  | 'other';

export interface AdjustmentLineInput {
  item_id: number;
  /** Positive = add to on-hand. Negative = subtract. */
  qty_delta: number;
  /** Override unit cost; required when qty_delta > 0 and item has no default_cost. */
  unit_cost?: number;
  memo?: string | null;
}

export interface CreateInventoryAdjustmentInput {
  adjustment_date?: string;
  location_id: number;
  reason?: AdjustmentReason;
  memo?: string | null;
  lines: AdjustmentLineInput[];
  adjustment_number?: string;
  inventory_account_id?: number | null;
  variance_account_id?: number | null;
  created_by?: string;
}

export interface CreateInventoryAdjustmentResult {
  id: number;
  adjustment_number: string;
  location_id: number;
  line_count: number;
  total_cost_impact: number;
  journal_entry_id: number;
  journal_entry_number: string;
  lines: Array<{
    item_id: number;
    qty_delta: number;
    unit_cost: number;
    extended_cost: number;
  }>;
}

export class InventoryAdjustmentError extends Error {
  constructor(message: string, public readonly status: number = 400) {
    super(message);
    this.name = 'InventoryAdjustmentError';
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const round4 = (n: number) => Math.round(n * 10000) / 10000;

// ────────────────────────────────────────────────────────────────────
// Weighted-average cost lookup (item-scoped, same as ar-invoices)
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
// createInventoryAdjustment
// ────────────────────────────────────────────────────────────────────

const ALLOWED_REASONS = new Set<AdjustmentReason>([
  'shrinkage', 'found', 'write_off', 'count_variance', 'damage', 'other',
]);

export async function createInventoryAdjustment(
  input: CreateInventoryAdjustmentInput,
  ctx: TenantContext,
  tsql: Tsql
): Promise<CreateInventoryAdjustmentResult> {
  // 1. Validation
  if (!Number.isInteger(input.location_id) || input.location_id <= 0) {
    throw new InventoryAdjustmentError('location_id is required');
  }
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    throw new InventoryAdjustmentError('at least one line is required');
  }
  const reason = input.reason ?? 'count_variance';
  if (!ALLOWED_REASONS.has(reason)) {
    throw new InventoryAdjustmentError(
      `reason must be one of ${[...ALLOWED_REASONS].join(', ')}`
    );
  }
  for (const [i, line] of input.lines.entries()) {
    if (!Number.isInteger(line.item_id) || line.item_id <= 0) {
      throw new InventoryAdjustmentError(`line ${i + 1}: item_id is required`);
    }
    if (typeof line.qty_delta !== 'number' || line.qty_delta === 0) {
      throw new InventoryAdjustmentError(`line ${i + 1}: qty_delta must be non-zero`);
    }
  }

  const createdBy = input.created_by ?? ctx.userId.toString();
  const adjDate = input.adjustment_date ?? new Date().toISOString().slice(0, 10);

  // 2. Verify location exists
  const locRows = await tsql<{ id: number; name: string }>`
    SELECT id, name FROM locations
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${input.location_id}
    LIMIT 1
  `;
  if (locRows.length === 0) {
    throw new InventoryAdjustmentError(`Location ${input.location_id} not found`, 404);
  }

  // 3. Load all items in one query
  const itemIds = [...new Set(input.lines.map((l) => l.item_id))];
  const itemRows = await tsql<{
    id: number;
    item_number: string;
    name: string;
    default_cost: number | null;
    default_inventory_account_id: number | null;
  }>`
    SELECT id, item_number, name, default_cost, default_inventory_account_id
    FROM items
    WHERE tenant_id = ${ctx.tenant.id} AND id = ANY(${itemIds})
  `;
  const itemById = new Map(itemRows.map((r) => [r.id, r]));
  for (const id of itemIds) {
    if (!itemById.has(id)) {
      throw new InventoryAdjustmentError(`Item ${id} not found`, 404);
    }
  }

  // 4. Resolve GL accounts
  let inventoryAccountId = input.inventory_account_id ?? null;
  if (inventoryAccountId == null) {
    // Try first line's item default, else name pattern, else 1400
    const firstItemDefault = itemById.get(input.lines[0].item_id)?.default_inventory_account_id ?? null;
    if (firstItemDefault) {
      inventoryAccountId = firstItemDefault;
    } else {
      const acct =
        (await findAccountByNamePatterns(ctx, tsql, ['%Inventory%Asset%', '%Inventory%'])) ??
        (await findAccountByNumber(ctx, tsql, '1400').catch(() => null));
      if (!acct) {
        throw new InventoryAdjustmentError(
          'No inventory account resolved. Pass inventory_account_id or set default_inventory_account_id on items.',
          412
        );
      }
      inventoryAccountId = acct.id;
    }
  }

  let varianceAccountId = input.variance_account_id ?? null;
  if (varianceAccountId == null) {
    const acct =
      (await findAccountByNamePatterns(ctx, tsql, [
        '%Inventory%Variance%',
        '%Inventory%Adjust%',
        '%Shrink%',
        '%COGS%',
      ])) ??
      (await findAccountByNumber(ctx, tsql, '5900').catch(() => null)) ??
      (await findAccountByNumber(ctx, tsql, '5000').catch(() => null));
    if (!acct) {
      throw new InventoryAdjustmentError(
        'No inventory variance account resolved. Pass variance_account_id or create a GL account named "Inventory Variance".',
        412
      );
    }
    varianceAccountId = acct.id;
  }

  // 5. Resolve unit cost for each line
  interface ResolvedLine {
    item_id: number;
    item_number: string;
    item_name: string;
    qty_delta: number;
    unit_cost: number;
    extended_cost: number;
    memo: string | null;
  }
  const resolvedLines: ResolvedLine[] = [];
  for (const [i, line] of input.lines.entries()) {
    const item = itemById.get(line.item_id)!;
    let unitCost: number;
    if (line.qty_delta < 0) {
      // Outgoing — use weighted-average cost
      unitCost = await getWeightedAvgCost(ctx, tsql, line.item_id);
      if (unitCost <= 0) {
        // Fall back to default_cost if we have no history yet
        unitCost = Number(item.default_cost ?? 0);
      }
      if (unitCost <= 0) {
        throw new InventoryAdjustmentError(
          `line ${i + 1}: cannot value negative adjustment for ${item.item_number} — item has no cost history and no default_cost`,
          412
        );
      }
      // Guard against over-adjusting below zero
      const onHand = await getOnHandQty(ctx, tsql, line.item_id, input.location_id);
      if (onHand + line.qty_delta < -0.0001) {
        throw new InventoryAdjustmentError(
          `line ${i + 1}: adjustment would drive ${item.item_number} below zero at this location (on-hand ${round4(onHand)}, delta ${line.qty_delta})`
        );
      }
    } else {
      // Incoming — user override > default_cost
      unitCost = Number(line.unit_cost ?? item.default_cost ?? 0);
      if (unitCost <= 0) {
        throw new InventoryAdjustmentError(
          `line ${i + 1}: positive adjustment requires unit_cost (item ${item.item_number} has no default_cost)`
        );
      }
    }

    const extendedCost = round2(unitCost * line.qty_delta);
    resolvedLines.push({
      item_id: line.item_id,
      item_number: item.item_number,
      item_name: item.name,
      qty_delta: round4(line.qty_delta),
      unit_cost: round4(unitCost),
      extended_cost: extendedCost,
      memo: line.memo ?? null,
    });
  }

  const totalCostImpact = round2(
    resolvedLines.reduce((sum, l) => sum + l.extended_cost, 0)
  );

  // 6. Generate adjustment number
  const seqRows = await tsql<{ next_num: number }>`
    SELECT COALESCE(
      MAX(NULLIF(SUBSTRING(adjustment_number FROM 'ADJ-([0-9]+)$'), '')::int),
      0
    ) + 1 AS next_num
    FROM inventory_adjustments
    WHERE tenant_id = ${ctx.tenant.id}
  `;
  const nextNum = seqRows[0]?.next_num ?? 1;
  const adjustmentNumber =
    input.adjustment_number?.trim() || `ADJ-${String(nextNum).padStart(5, '0')}`;

  // 7. Insert header
  const headerRows = await tsql<{ id: number }>`
    INSERT INTO inventory_adjustments (
      tenant_id, adjustment_number, adjustment_date, location_id,
      reason, memo,
      line_count, total_cost_impact,
      inventory_account_id, variance_account_id,
      status, created_by, posted_at, posted_by
    ) VALUES (
      ${ctx.tenant.id},
      ${adjustmentNumber},
      ${adjDate},
      ${input.location_id},
      ${reason},
      ${input.memo ?? null},
      ${resolvedLines.length},
      ${totalCostImpact},
      ${inventoryAccountId},
      ${varianceAccountId},
      'posted',
      ${createdBy},
      NOW(),
      ${createdBy}
    )
    RETURNING id
  `;
  const adjustmentId = headerRows[0].id;

  // 8. Insert lines + movements
  const movementIds: number[] = [];
  for (const [i, line] of resolvedLines.entries()) {
    await tsql`
      INSERT INTO inventory_adjustment_lines (
        tenant_id, adjustment_id, line_number,
        item_id, item_number_snap, item_name_snap,
        qty_delta, unit_cost, extended_cost, memo
      ) VALUES (
        ${ctx.tenant.id},
        ${adjustmentId},
        ${i + 1},
        ${line.item_id},
        ${line.item_number},
        ${line.item_name},
        ${line.qty_delta},
        ${line.unit_cost},
        ${line.extended_cost},
        ${line.memo}
      )
    `;

    const movRows = await tsql<{ id: number }>`
      INSERT INTO inventory_movements (
        tenant_id, item_id, location_id, movement_date,
        movement_type, source_type, source_id, source_line_id,
        qty, unit_cost, extended_cost, memo, created_by
      ) VALUES (
        ${ctx.tenant.id},
        ${line.item_id},
        ${input.location_id},
        ${adjDate},
        'adjustment',
        'inventory_adjustment',
        ${adjustmentId},
        ${null},
        ${line.qty_delta},
        ${line.unit_cost},
        ${line.extended_cost},
        ${`Adj ${adjustmentNumber}${line.memo ? ` — ${line.memo}` : ''}`},
        ${createdBy}
      )
      RETURNING id
    `;
    movementIds.push(movRows[0].id);
  }

  // 9. Build JE
  // positive delta → Dr Inventory / Cr Variance
  // negative delta → Dr Variance / Cr Inventory
  let drInventory = 0;
  let crInventory = 0;
  for (const line of resolvedLines) {
    if (line.extended_cost > 0) drInventory = round2(drInventory + line.extended_cost);
    else crInventory = round2(crInventory + Math.abs(line.extended_cost));
  }

  const jeLines: JournalLineInput[] = [];
  if (drInventory > 0) {
    jeLines.push({
      account_id: inventoryAccountId,
      debit: drInventory,
      memo: `Adj ${adjustmentNumber} — additions`,
      entity_type: 'inventory_adjustment',
      entity_id: adjustmentId,
    });
    jeLines.push({
      account_id: varianceAccountId,
      credit: drInventory,
      memo: `Adj ${adjustmentNumber} — offset`,
      entity_type: 'inventory_adjustment',
      entity_id: adjustmentId,
    });
  }
  if (crInventory > 0) {
    jeLines.push({
      account_id: varianceAccountId,
      debit: crInventory,
      memo: `Adj ${adjustmentNumber} — writedown`,
      entity_type: 'inventory_adjustment',
      entity_id: adjustmentId,
    });
    jeLines.push({
      account_id: inventoryAccountId,
      credit: crInventory,
      memo: `Adj ${adjustmentNumber} — writedown offset`,
      entity_type: 'inventory_adjustment',
      entity_id: adjustmentId,
    });
  }

  let postedEntry;
  try {
    postedEntry = await postJournalEntry(ctx, tsql, {
      entry_date: adjDate,
      memo: `Inventory adjustment ${adjustmentNumber} — ${reason}`,
      source: 'erp',
      source_type: 'inventory_adjustment',
      source_id: String(adjustmentId),
      lines: jeLines,
    });
  } catch (err) {
    // Rollback: delete movements, lines, header
    if (movementIds.length > 0) {
      await tsql`
        DELETE FROM inventory_movements
        WHERE tenant_id = ${ctx.tenant.id} AND id = ANY(${movementIds})
      `;
    }
    await tsql`DELETE FROM inventory_adjustments WHERE tenant_id = ${ctx.tenant.id} AND id = ${adjustmentId}`;
    if (err instanceof GlPostingError) {
      throw new InventoryAdjustmentError(err.message, 412);
    }
    throw err;
  }

  // 10. Link JE to header
  await tsql`
    UPDATE inventory_adjustments
    SET journal_entry_id = ${postedEntry.id}
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${adjustmentId}
  `;

  return {
    id: adjustmentId,
    adjustment_number: adjustmentNumber,
    location_id: input.location_id,
    line_count: resolvedLines.length,
    total_cost_impact: totalCostImpact,
    journal_entry_id: postedEntry.id,
    journal_entry_number: postedEntry.entry_number,
    lines: resolvedLines.map((l) => ({
      item_id: l.item_id,
      qty_delta: l.qty_delta,
      unit_cost: l.unit_cost,
      extended_cost: l.extended_cost,
    })),
  };
}
