// AR Invoice business logic — invoice from a sales order + post COGS.
//
// Matches the lib/erp/vendor-bills.ts and lib/erp/item-receipts.ts
// patterns: validation + plan + create (with rollback on GL failure).
//
// Single entrypoint that covers the main Cummin flow: ecommerce order
// arrives, SO gets created by the bridge, material gets delivered,
// and we invoice the SO. The invoice:
//   1. Copies header + lines from the sales order
//   2. Computes weighted-average COGS per line from inventory_movements
//      (SUM(extended_cost) / SUM(qty) per item + optional location)
//   3. Writes a negative inventory_movements row per line (qty out,
//      unit_cost = wavg, extended_cost = wavg * qty)
//   4. Inserts the invoice header + lines
//   5. Updates the sales order: qty_invoiced += qty, status → invoiced
//      when all lines are fully invoiced
//   6. Posts a balanced JE:
//      Dr  AR                             total
//      Cr  Revenue                        subtotal
//      Cr  Sales Tax Payable              tax_total    (if any)
//      Dr  COGS                           sum(cogs)
//      Cr  Inventory                      sum(cogs)
//   7. Rolls back everything on JE failure
//
// AR account resolution: customers.default_ar_account_id → name pattern
// '%Accounts Receivable%' / '%A/R%' → account_number '1200' → error.
// Revenue / COGS / Inventory resolution: items.default_*_account_id →
// name pattern fallback → error.

import type { TenantContext } from '@/lib/tenant';
import type { tquery } from '@/lib/db/tenant-query';
import {
  postJournalEntry,
  findAccountByNamePatterns,
  findAccountByNumber,
  GlPostingError,
  type JournalLineInput,
} from '@/lib/erp/gl-posting';
import { calculateInvoiceTax } from '@/lib/erp/sales-tax';

type Tsql = ReturnType<typeof tquery>;

// ────────────────────────────────────────────────────────────────────
// Types
// ────────────────────────────────────────────────────────────────────

export interface CreateArInvoiceFromSalesOrderInput {
  sales_order_id: number;
  invoice_date?: string;
  due_date?: string | null;
  /** Optional override; otherwise auto-generated INV-NNNNNN. */
  invoice_number?: string;
  /** 'invoice' (terms) or 'sales_receipt' (paid-on-creation). */
  document_type?: 'invoice' | 'sales_receipt';
  memo?: string | null;
  internal_notes?: string | null;
  /** Actor string; defaults to ctx.userId. */
  created_by?: string;
}

export interface CreateArInvoiceResult {
  id: number;
  invoice_number: string;
  sales_order_id: number;
  customer_id: number | null;
  customer_name: string;
  subtotal: number;
  tax_total: number;
  shipping_total: number;
  total: number;
  total_cogs: number;
  gross_margin: number;
  journal_entry_id: number;
  journal_entry_number: string;
  so_status: string;
}

/** Thrown on validation, reference, or state errors. */
export class ArInvoiceError extends Error {
  constructor(
    message: string,
    public readonly status: number = 400
  ) {
    super(message);
    this.name = 'ArInvoiceError';
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const round4 = (n: number) => Math.round(n * 10000) / 10000;

// ────────────────────────────────────────────────────────────────────
// Weighted-average cost lookup
// ────────────────────────────────────────────────────────────────────

/**
 * Compute the current weighted-average unit cost for an item from
 * inventory_movements. Returns 0 if no movements exist.
 */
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

// ────────────────────────────────────────────────────────────────────
// createArInvoiceFromSalesOrder — main entrypoint
// ────────────────────────────────────────────────────────────────────

export async function createArInvoiceFromSalesOrder(
  input: CreateArInvoiceFromSalesOrderInput,
  ctx: TenantContext,
  tsql: Tsql
): Promise<CreateArInvoiceResult> {
  if (!Number.isInteger(input.sales_order_id) || input.sales_order_id <= 0) {
    throw new ArInvoiceError('sales_order_id is required');
  }

  const createdBy = input.created_by ?? ctx.userId.toString();
  const invoiceDate = input.invoice_date ?? new Date().toISOString().slice(0, 10);
  const documentType = input.document_type ?? 'invoice';

  // 1. Load the sales order + lines
  const soRows = await tsql<{
    id: number;
    so_number: string;
    status: string;
    source: string;
    customer_id: number | null;
    customer_name_snap: string | null;
    customer_email_snap: string | null;
    customer_phone_snap: string | null;
    ship_to_name: string | null;
    ship_to_address_line1: string | null;
    ship_to_city: string | null;
    ship_to_state: string | null;
    ship_to_postal_code: string | null;
    bill_to_address_line1: string | null;
    bill_to_city: string | null;
    bill_to_state: string | null;
    bill_to_postal_code: string | null;
    subtotal: number;
    tax_total: number;
    shipping_total: number;
    discount_total: number;
    total: number;
    ecommerce_order_id: number | null;
    netsuite_id: string | null;
    netsuite_order_number: string | null;
  }>`
    SELECT id, so_number, status, source, customer_id,
           customer_name_snap, customer_email_snap, customer_phone_snap,
           ship_to_name, ship_to_address_line1, ship_to_city, ship_to_state, ship_to_postal_code,
           bill_to_address_line1, bill_to_city, bill_to_state, bill_to_postal_code,
           subtotal, tax_total, shipping_total, discount_total, total,
           ecommerce_order_id, netsuite_id, netsuite_order_number
    FROM erp_sales_orders
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${input.sales_order_id}
    LIMIT 1
  `;
  if (soRows.length === 0) {
    throw new ArInvoiceError('Sales order not found', 404);
  }
  const so = soRows[0];

  if (so.status === 'cancelled') {
    throw new ArInvoiceError(`Cannot invoice a cancelled sales order`, 409);
  }
  if (so.status === 'invoiced' || so.status === 'closed') {
    throw new ArInvoiceError(
      `Sales order ${so.so_number} is already fully invoiced`,
      409
    );
  }

  const soLines = await tsql<{
    id: number;
    line_number: number;
    item_id: number | null;
    item_number_snap: string | null;
    item_name_snap: string | null;
    item_netsuite_id_snap: string | null;
    description: string | null;
    qty_ordered: number;
    qty_invoiced: number;
    uom_name: string | null;
    unit_price: number;
    extended: number;
    tax_amount: number;
    discount_amount: number;
  }>`
    SELECT id, line_number, item_id, item_number_snap, item_name_snap,
           item_netsuite_id_snap, description, qty_ordered, qty_invoiced,
           uom_name, unit_price, extended, tax_amount, discount_amount
    FROM erp_so_lines
    WHERE tenant_id = ${ctx.tenant.id} AND so_id = ${input.sales_order_id}
    ORDER BY line_number
  `;

  // Filter to lines with qty remaining to invoice
  const linesToInvoice = soLines.filter(
    (l) => Number(l.qty_ordered) - Number(l.qty_invoiced) > 0.0001
  );
  if (linesToInvoice.length === 0) {
    throw new ArInvoiceError(
      `Sales order ${so.so_number} has no uninvoiced lines`,
      409
    );
  }

  // 2. Resolve AR account
  let arAccountId: number | null = null;
  if (so.customer_id) {
    const cust = await tsql<{ default_ar_account_id: number | null; payment_terms: string | null; name: string }>`
      SELECT default_ar_account_id, payment_terms, name
      FROM customers
      WHERE tenant_id = ${ctx.tenant.id} AND id = ${so.customer_id}
      LIMIT 1
    `;
    if (cust.length > 0) {
      arAccountId = cust[0].default_ar_account_id;
    }
  }
  if (arAccountId == null) {
    const fallback =
      (await findAccountByNamePatterns(ctx, tsql, [
        '%Accounts Receivable%',
        '%A/R%',
        '%Trade Receivable%',
      ])) ??
      (await findAccountByNumber(ctx, tsql, '1200').catch(() => null)) ??
      (await findAccountByNumber(ctx, tsql, '1100').catch(() => null));
    if (!fallback) {
      throw new ArInvoiceError(
        'No AR account found. Set customers.default_ar_account_id, or create a GL account named "Accounts Receivable" (or 1200).',
        412
      );
    }
    arAccountId = fallback.id;
  }

  // 3. Load items to resolve GL accounts + weighted-avg cost
  const itemIds = Array.from(
    new Set(linesToInvoice.filter((l) => l.item_id != null).map((l) => l.item_id as number))
  );
  const itemRows =
    itemIds.length > 0
      ? await tsql<{
          id: number;
          name: string;
          default_revenue_account_id: number | null;
          default_cogs_account_id: number | null;
          default_inventory_account_id: number | null;
          item_type: string;
        }>`
          SELECT id, name, default_revenue_account_id, default_cogs_account_id,
                 default_inventory_account_id, item_type
          FROM items
          WHERE tenant_id = ${ctx.tenant.id} AND id = ANY(${itemIds})
        `
      : [];
  const itemById = new Map(itemRows.map((i) => [i.id, i]));

  // Resolve fallback revenue account (used for items without a default)
  const fallbackRevenueAccount =
    (await findAccountByNamePatterns(ctx, tsql, [
      '%Sales%',
      '%Revenue%',
      '%Sales Income%',
    ])) ??
    (await findAccountByNumber(ctx, tsql, '4000').catch(() => null));

  // Tax payable account — resolved after the tax calculation below so we only
  // bomb out when there's actual tax to post.
  let salesTaxAccountId: number | null = null;

  // 4. Compute per-line COGS from weighted average
  interface PlannedLine {
    so_line_id: number;
    item_id: number | null;
    item_number_snap: string | null;
    item_name_snap: string | null;
    item_netsuite_id_snap: string | null;
    description: string | null;
    qty: number;
    uom_name: string | null;
    unit_price: number;
    extended: number;
    tax_amount: number;
    discount_amount: number;
    unit_cost: number;
    extended_cost: number;
    revenue_account_id: number | null;
    cogs_account_id: number | null;
    inventory_account_id: number | null;
    is_inventory: boolean;
    tax_rate_snapshot: number;
  }

  const plannedLines: PlannedLine[] = [];
  const warnings: string[] = [];

  for (const l of linesToInvoice) {
    const qty = Number(l.qty_ordered) - Number(l.qty_invoiced);
    const unitPrice = Number(l.unit_price);
    const extended = round2(qty * unitPrice);

    const item = l.item_id ? itemById.get(l.item_id) : null;
    const isInventory = item?.item_type === 'inventory';

    let unitCost = 0;
    let extendedCost = 0;
    if (isInventory && l.item_id != null) {
      unitCost = round4(await getWeightedAvgCost(ctx, tsql, l.item_id));
      extendedCost = round2(qty * unitCost);
      if (unitCost === 0) {
        warnings.push(
          `Line ${l.line_number}: no cost history for item ${item?.name ?? l.item_id} — COGS will be $0.`
        );
      }
    }

    const revenueAccountId =
      item?.default_revenue_account_id ?? fallbackRevenueAccount?.id ?? null;
    const cogsAccountId = item?.default_cogs_account_id ?? null;
    const inventoryAccountId = item?.default_inventory_account_id ?? null;

    if (isInventory) {
      if (cogsAccountId == null) {
        throw new ArInvoiceError(
          `Item ${item?.name ?? l.item_id} has no default_cogs_account_id set. Edit the item and pick a COGS account.`,
          412
        );
      }
      if (inventoryAccountId == null) {
        throw new ArInvoiceError(
          `Item ${item?.name ?? l.item_id} has no default_inventory_account_id set. Edit the item and pick an Inventory account.`,
          412
        );
      }
    }
    if (revenueAccountId == null) {
      throw new ArInvoiceError(
        `Line ${l.line_number}: no revenue account (item default missing and no fallback "Sales" account exists). Set items.default_revenue_account_id or create a "Sales" GL account.`,
        412
      );
    }

    plannedLines.push({
      so_line_id: l.id,
      item_id: l.item_id,
      item_number_snap: l.item_number_snap,
      item_name_snap: l.item_name_snap,
      item_netsuite_id_snap: l.item_netsuite_id_snap,
      description: l.description,
      qty,
      uom_name: l.uom_name,
      unit_price: unitPrice,
      extended,
      tax_amount: 0, // filled by calculateInvoiceTax below
      discount_amount: round2(Number(l.discount_amount) || 0),
      unit_cost: unitCost,
      extended_cost: extendedCost,
      revenue_account_id: revenueAccountId,
      cogs_account_id: cogsAccountId,
      inventory_account_id: inventoryAccountId,
      is_inventory: isInventory,
      tax_rate_snapshot: 0,
    });
  }

  // 4.5. Compute sales tax per line using the resolver. This supersedes any
  // tax_total that was carried on the sales order — invoices are authoritative
  // for the tax actually owed (rate-at-time-of-sale).
  const shippingTotal = round2(Number(so.shipping_total) || 0);
  const taxCalc = await calculateInvoiceTax(ctx, tsql, {
    customer_id: so.customer_id,
    ship_to_state: so.ship_to_state,
    ship_to_postal_code: so.ship_to_postal_code,
    invoice_date: invoiceDate,
    shipping_total: shippingTotal,
    lines: plannedLines.map((l, i) => ({
      key: i,
      extended: l.extended,
      discount_amount: l.discount_amount,
      item_id: l.item_id,
    })),
  });
  const taxCodeId = taxCalc.tax_code?.id ?? null;
  const taxRate = taxCalc.tax_code?.total_rate ?? 0;
  const exemptionId = taxCalc.exemption?.id && taxCalc.exemption.id > 0
    ? taxCalc.exemption.id
    : null;
  for (const lr of taxCalc.lines) {
    const idx = lr.key as number;
    plannedLines[idx].tax_amount = lr.tax_amount;
    plannedLines[idx].tax_rate_snapshot = lr.taxable ? taxRate : 0;
  }
  warnings.push(...taxCalc.warnings);

  // 5. Roll up totals
  const subtotal = round2(plannedLines.reduce((s, l) => s + l.extended, 0));
  const taxTotal = taxCalc.tax_total;
  const discountTotal = round2(Number(so.discount_total) || 0);
  const total = round2(subtotal + taxTotal + shippingTotal - discountTotal);
  const totalCogs = round2(plannedLines.reduce((s, l) => s + l.extended_cost, 0));

  // Resolve tax payable account now that we know the actual owed amount
  if (taxTotal > 0) {
    const taxAccount =
      (await findAccountByNamePatterns(ctx, tsql, [
        '%Sales Tax Payable%',
        '%Tax Payable%',
      ])) ??
      (await findAccountByNumber(ctx, tsql, '2200').catch(() => null));
    if (!taxAccount) {
      throw new ArInvoiceError(
        `Invoice would owe ${taxTotal.toFixed(2)} in sales tax but no "Sales Tax Payable" account exists. Create one or set account_number 2200.`,
        412
      );
    }
    salesTaxAccountId = taxAccount.id;
  }

  // 6. Generate invoice number
  const seqRows = await tsql<{ next_num: number }>`
    SELECT COALESCE(
      MAX(NULLIF(SUBSTRING(invoice_number FROM 'INV-([0-9]+)$'), '')::int),
      0
    ) + 1 AS next_num
    FROM ar_invoices
    WHERE tenant_id = ${ctx.tenant.id}
  `;
  const nextNum = seqRows[0]?.next_num ?? 1;
  const invoiceNumber =
    input.invoice_number?.trim() || `INV-${String(nextNum).padStart(6, '0')}`;

  // 7. Insert invoice header
  const headerRows = await tsql<{ id: number }>`
    INSERT INTO ar_invoices (
      tenant_id, invoice_number, document_type,
      sales_order_id, ecommerce_order_id, netsuite_id, netsuite_number,
      customer_id, customer_name_snap, customer_email_snap, customer_phone_snap,
      ship_to_name, ship_to_address_line1, ship_to_city, ship_to_state, ship_to_postal_code,
      bill_to_address_line1, bill_to_city, bill_to_state, bill_to_postal_code,
      invoice_date, due_date,
      status, currency,
      subtotal, shipping_total, tax_total, discount_total, total,
      paid_amount, balance, ar_account_id, total_cogs,
      tax_code_id, tax_exemption_certificate_id,
      posted_at, posted_by, memo, internal_notes, created_by,
      sync_source, sync_status
    ) VALUES (
      ${ctx.tenant.id},
      ${invoiceNumber},
      ${documentType},
      ${so.id},
      ${so.ecommerce_order_id},
      ${so.netsuite_id},
      ${so.netsuite_order_number},
      ${so.customer_id},
      ${so.customer_name_snap},
      ${so.customer_email_snap},
      ${so.customer_phone_snap},
      ${so.ship_to_name},
      ${so.ship_to_address_line1},
      ${so.ship_to_city},
      ${so.ship_to_state},
      ${so.ship_to_postal_code},
      ${so.bill_to_address_line1},
      ${so.bill_to_city},
      ${so.bill_to_state},
      ${so.bill_to_postal_code},
      ${invoiceDate},
      ${input.due_date ?? null},
      ${'open'},
      ${'USD'},
      ${subtotal},
      ${shippingTotal},
      ${taxTotal},
      ${discountTotal},
      ${total},
      ${0},
      ${total},
      ${arAccountId},
      ${totalCogs},
      ${taxCodeId},
      ${exemptionId},
      NOW(),
      ${createdBy},
      ${input.memo ?? null},
      ${input.internal_notes ?? null},
      ${createdBy},
      'erp',
      'pending'
    )
    RETURNING id
  `;
  const invoiceId = headerRows[0].id;

  // 8. Insert invoice lines + inventory movements
  const createdMovementIds: number[] = [];
  for (let i = 0; i < plannedLines.length; i++) {
    const l = plannedLines[i];

    // 8a. Inventory movement (if inventoried + has cost)
    let movementId: number | null = null;
    if (l.is_inventory && l.item_id != null && l.qty > 0) {
      const movRows = await tsql<{ id: number }>`
        INSERT INTO inventory_movements (
          tenant_id, item_id, location_id, movement_date, movement_type,
          source_type, source_id, source_line_id,
          qty, unit_cost, extended_cost, memo, created_by
        ) VALUES (
          ${ctx.tenant.id},
          ${l.item_id},
          ${null},
          ${invoiceDate},
          'fulfillment',
          'ar_invoice',
          ${invoiceId},
          ${l.so_line_id},
          ${-l.qty},
          ${l.unit_cost},
          ${-l.extended_cost},
          ${`Invoice ${invoiceNumber}`},
          ${createdBy}
        )
        RETURNING id
      `;
      movementId = movRows[0].id;
      createdMovementIds.push(movementId);
    }

    // 8b. Invoice line
    await tsql`
      INSERT INTO ar_invoice_lines (
        tenant_id, invoice_id, line_number, line_type,
        so_line_id, item_id, item_number_snap, item_name_snap, item_netsuite_id_snap,
        description, qty, uom_name,
        unit_price, extended, tax_amount, discount_amount,
        unit_cost, extended_cost,
        revenue_account_id, cogs_account_id, inventory_account_id,
        inventory_movement_id, tax_code_id, tax_rate_snapshot
      ) VALUES (
        ${ctx.tenant.id},
        ${invoiceId},
        ${i + 1},
        ${'item'},
        ${l.so_line_id},
        ${l.item_id},
        ${l.item_number_snap},
        ${l.item_name_snap},
        ${l.item_netsuite_id_snap},
        ${l.description},
        ${l.qty},
        ${l.uom_name},
        ${l.unit_price},
        ${l.extended},
        ${l.tax_amount},
        ${l.discount_amount},
        ${l.unit_cost},
        ${l.extended_cost},
        ${l.revenue_account_id},
        ${l.cogs_account_id},
        ${l.inventory_account_id},
        ${movementId},
        ${l.tax_rate_snapshot > 0 ? taxCodeId : null},
        ${l.tax_rate_snapshot}
      )
    `;

    // 8c. Update SO line qty_invoiced
    await tsql`
      UPDATE erp_so_lines
      SET qty_invoiced = qty_invoiced + ${l.qty},
          updated_at = NOW()
      WHERE tenant_id = ${ctx.tenant.id} AND id = ${l.so_line_id}
    `;
  }

  // 9. Update SO status
  const stateRows = await tsql<{ remaining: number }>`
    SELECT SUM(qty_ordered - qty_invoiced)::numeric AS remaining
    FROM erp_so_lines
    WHERE tenant_id = ${ctx.tenant.id} AND so_id = ${so.id}
  `;
  const remaining = Number(stateRows[0]?.remaining ?? 0);
  const newStatus = remaining <= 0.0001 ? 'invoiced' : 'partial';
  await tsql`
    UPDATE erp_sales_orders
    SET status = ${newStatus}, updated_at = NOW()
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${so.id}
  `;

  // 10. Build JE
  // Debits: AR (total) + COGS per account (grouped)
  // Credits: Revenue per account (grouped) + Tax + Inventory per account (grouped)

  const revenueByAccount = new Map<number, number>();
  const cogsByAccount = new Map<number, number>();
  const inventoryByAccount = new Map<number, number>();

  for (const l of plannedLines) {
    const revAcct = l.revenue_account_id!;
    revenueByAccount.set(revAcct, round2((revenueByAccount.get(revAcct) ?? 0) + l.extended));
    if (l.is_inventory && l.extended_cost > 0) {
      const cogsAcct = l.cogs_account_id!;
      const invAcct = l.inventory_account_id!;
      cogsByAccount.set(cogsAcct, round2((cogsByAccount.get(cogsAcct) ?? 0) + l.extended_cost));
      inventoryByAccount.set(invAcct, round2((inventoryByAccount.get(invAcct) ?? 0) + l.extended_cost));
    }
  }

  const jeLines: JournalLineInput[] = [];
  // Dr AR
  jeLines.push({
    account_id: arAccountId,
    debit: total,
    memo: `Invoice ${invoiceNumber}`,
    entity_type: 'ar_invoice',
    entity_id: invoiceId,
  });
  // Cr Revenue (grouped)
  for (const [accountId, amount] of revenueByAccount.entries()) {
    if (amount > 0) {
      jeLines.push({
        account_id: accountId,
        credit: amount,
        memo: `Invoice ${invoiceNumber}`,
        entity_type: 'ar_invoice',
        entity_id: invoiceId,
      });
    }
  }
  // Cr Shipping revenue (bundled into first revenue account if no separate shipping account resolved)
  if (shippingTotal > 0) {
    const firstRevAcct = revenueByAccount.keys().next().value ?? fallbackRevenueAccount?.id;
    if (firstRevAcct) {
      jeLines.push({
        account_id: firstRevAcct,
        credit: shippingTotal,
        memo: `Invoice ${invoiceNumber} — shipping`,
        entity_type: 'ar_invoice',
        entity_id: invoiceId,
      });
    }
  }
  // Cr Tax payable
  if (taxTotal > 0 && salesTaxAccountId != null) {
    jeLines.push({
      account_id: salesTaxAccountId,
      credit: taxTotal,
      memo: `Invoice ${invoiceNumber} — sales tax`,
      entity_type: 'ar_invoice',
      entity_id: invoiceId,
    });
  }
  // Dr COGS (grouped)
  for (const [accountId, amount] of cogsByAccount.entries()) {
    if (amount > 0) {
      jeLines.push({
        account_id: accountId,
        debit: amount,
        memo: `Invoice ${invoiceNumber} — COGS`,
        entity_type: 'ar_invoice',
        entity_id: invoiceId,
      });
    }
  }
  // Cr Inventory (grouped)
  for (const [accountId, amount] of inventoryByAccount.entries()) {
    if (amount > 0) {
      jeLines.push({
        account_id: accountId,
        credit: amount,
        memo: `Invoice ${invoiceNumber} — inventory out`,
        entity_type: 'ar_invoice',
        entity_id: invoiceId,
      });
    }
  }

  // 11. Post JE (rollback everything on failure)
  let postedEntry;
  try {
    postedEntry = await postJournalEntry(ctx, tsql, {
      entry_date: invoiceDate,
      memo: `AR invoice ${invoiceNumber}`,
      source: 'erp',
      source_type: 'ar_invoice',
      source_id: String(invoiceId),
      lines: jeLines,
    });
  } catch (err) {
    // Rollback: SO line qty_invoiced, SO status, inventory_movements, invoice
    for (const l of plannedLines) {
      await tsql`
        UPDATE erp_so_lines
        SET qty_invoiced = qty_invoiced - ${l.qty},
            updated_at = NOW()
        WHERE tenant_id = ${ctx.tenant.id} AND id = ${l.so_line_id}
      `;
    }
    await tsql`
      UPDATE erp_sales_orders
      SET status = ${so.status}, updated_at = NOW()
      WHERE tenant_id = ${ctx.tenant.id} AND id = ${so.id}
    `;
    if (createdMovementIds.length > 0) {
      await tsql`
        DELETE FROM inventory_movements
        WHERE tenant_id = ${ctx.tenant.id} AND id = ANY(${createdMovementIds})
      `;
    }
    await tsql`
      DELETE FROM ar_invoices
      WHERE tenant_id = ${ctx.tenant.id} AND id = ${invoiceId}
    `;
    if (err instanceof GlPostingError) {
      throw new ArInvoiceError(err.message, 412);
    }
    throw err;
  }

  // 12. Link JE to invoice
  await tsql`
    UPDATE ar_invoices
    SET journal_entry_id = ${postedEntry.id}
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${invoiceId}
  `;

  return {
    id: invoiceId,
    invoice_number: invoiceNumber,
    sales_order_id: so.id,
    customer_id: so.customer_id,
    customer_name: so.customer_name_snap ?? '',
    subtotal,
    tax_total: taxTotal,
    shipping_total: shippingTotal,
    total,
    total_cogs: totalCogs,
    gross_margin: round2(subtotal - totalCogs),
    journal_entry_id: postedEntry.id,
    journal_entry_number: postedEntry.entry_number,
    so_status: newStatus,
  };
}
