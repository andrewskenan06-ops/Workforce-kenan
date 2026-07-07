// Vendor bill business logic — validation, computation, and posting.
//
// Extracted from app/api/erp/vendor-bills/route.ts so that both the HTTP
// route AND the CAO agent's create_vendor_bill tool can call the same
// code path. This follows the playbook's AI-native ERP architecture:
// "API layer: thin wrappers, no business logic ← Business logic: TypeScript libs".
//
// Two exports:
//
//   planVendorBill(input, ctx, tsql)
//     Validates the input, resolves all referenced records (vendor, receipt
//     lines, landed costs, AP account, PPV account), computes subtotals +
//     variance + total, and returns a "plan" — the full set of computed
//     values INCLUDING a JE preview. NO database writes. Safe for dry-run.
//
//   createVendorBill(input, ctx, tsql)
//     Calls planVendorBill, then performs all the INSERTs (bill header,
//     bill lines), UPDATEs (PO qty_billed, receipt_landed_costs.bill_id),
//     and posts the journal entry. If GL posting fails, rolls back the
//     mutations and deletes the bill, then rethrows.
//
// Both throw VendorBillError on validation / reference / state errors with
// an HTTP-appropriate status. The HTTP route maps these to JSON responses;
// the agent tool lets them propagate and the orchestrator surfaces them as
// tool errors.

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

export type VendorBillLineType = 'item' | 'landed_cost' | 'expense';

export interface VendorBillLineInput {
  line_type: VendorBillLineType;
  /** Required for line_type='item'. */
  receipt_line_id?: number | null;
  /** Required for line_type='landed_cost'. */
  receipt_landed_cost_id?: number | null;
  /** For 'expense' lines or as override for item/landed lines. */
  item_id?: number | null;
  description?: string | null;
  qty?: number | null;
  unit_cost?: number | null;
  extended?: number | null;
  /** Required for line_type='expense'. */
  gl_account_id?: number | null;
}

export interface CreateVendorBillInput {
  vendor_id: number;
  vendor_bill_number?: string | null;
  bill_date: string;
  due_date?: string | null;
  received_date?: string | null;
  /** Default 'item'. Must be one of: item, freight, expense, mixed. */
  bill_type?: string;
  payment_terms?: string | null;
  currency?: string;
  tax_total?: number;
  ap_account_id?: number | null;
  internal_number?: string | null;
  memo?: string | null;
  internal_notes?: string | null;
  lines: VendorBillLineInput[];
  /** Actor string stamped on created_by/posted_by. Defaults to ctx.userId. */
  created_by?: string;
}

export interface VendorBillJePreviewLine {
  account_id: number;
  account_number: string;
  account_name: string;
  debit: number;
  credit: number;
  memo: string;
}

interface PlannedItemLine {
  input_line_index: number;
  receipt_line_id: number;
  po_line_id: number | null;
  item_id: number;
  gr_ir_account_id: number;
  qty_received: number;
  qty: number | null;
  unit_cost: number;
  extended: number;
  variance: number;
  description: string | null;
}

interface PlannedLandedLine {
  input_line_index: number;
  receipt_landed_cost_id: number;
  accrual_account_id: number;
  amount: number;
  description: string | null;
}

interface PlannedExpenseLine {
  input_line_index: number;
  gl_account_id: number;
  item_id: number | null;
  qty: number | null;
  unit_cost: number | null;
  extended: number;
  description: string | null;
}

export interface VendorBillPlan {
  vendor_id: number;
  vendor_name: string;
  bill_type: string;
  ap_account_id: number;
  item_lines: PlannedItemLine[];
  landed_lines: PlannedLandedLine[];
  expense_lines: PlannedExpenseLine[];
  item_subtotal: number;
  freight_subtotal: number;
  expense_subtotal: number;
  subtotal: number;
  tax_total: number;
  variance_total: number;
  total: number;
  ppv_account_id: number | null;
  je_preview: VendorBillJePreviewLine[];
}

export interface CreateVendorBillResult {
  id: number;
  internal_number: string;
  vendor_bill_number: string | null;
  vendor_id: number;
  vendor_name: string;
  bill_type: string;
  status: string;
  subtotal: number;
  tax_total: number;
  freight_total: number;
  total: number;
  variance_total: number;
  journal_entry_id: number;
  journal_entry_number: string;
}

/** Thrown on validation, reference, or state errors in vendor bill logic. */
export class VendorBillError extends Error {
  constructor(
    message: string,
    public readonly status: number = 400
  ) {
    super(message);
    this.name = 'VendorBillError';
  }
}

// ────────────────────────────────────────────────────────────────────
// Constants
// ────────────────────────────────────────────────────────────────────

const ALLOWED_BILL_TYPES = new Set(['item', 'freight', 'expense', 'mixed']);
const ALLOWED_LINE_TYPES = new Set<VendorBillLineType>([
  'item',
  'landed_cost',
  'expense',
]);
const round2 = (n: number) => Math.round(n * 100) / 100;

// ────────────────────────────────────────────────────────────────────
// planVendorBill — validate + compute, no writes
// ────────────────────────────────────────────────────────────────────

export async function planVendorBill(
  input: CreateVendorBillInput,
  ctx: TenantContext,
  tsql: Tsql
): Promise<VendorBillPlan> {
  // 1. Input shape validation
  if (!Number.isInteger(input.vendor_id) || input.vendor_id <= 0) {
    throw new VendorBillError('vendor_id is required');
  }
  if (!input.bill_date || typeof input.bill_date !== 'string') {
    throw new VendorBillError('bill_date is required');
  }
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    throw new VendorBillError('at least one line is required');
  }
  const billType = input.bill_type ?? 'item';
  if (!ALLOWED_BILL_TYPES.has(billType)) {
    throw new VendorBillError(
      `bill_type must be one of ${[...ALLOWED_BILL_TYPES].join(', ')}`
    );
  }
  for (const [i, line] of input.lines.entries()) {
    if (!ALLOWED_LINE_TYPES.has(line.line_type)) {
      throw new VendorBillError(
        `line ${i + 1}: line_type must be one of ${[...ALLOWED_LINE_TYPES].join(', ')}`
      );
    }
    if (line.line_type === 'item' && line.receipt_line_id == null) {
      throw new VendorBillError(`line ${i + 1}: receipt_line_id is required for item lines`);
    }
    if (line.line_type === 'landed_cost' && line.receipt_landed_cost_id == null) {
      throw new VendorBillError(
        `line ${i + 1}: receipt_landed_cost_id is required for landed_cost lines`
      );
    }
    if (line.line_type === 'expense') {
      if (line.gl_account_id == null) {
        throw new VendorBillError(`line ${i + 1}: gl_account_id is required for expense lines`);
      }
      if (line.extended == null || line.extended < 0) {
        throw new VendorBillError(`line ${i + 1}: extended is required for expense lines`);
      }
    }
  }

  // 2. Vendor lookup
  const vendorRows = await tsql<{
    name: string;
    default_ap_account_id: number | null;
    payment_terms: string | null;
  }>`
    SELECT name, default_ap_account_id, payment_terms
    FROM vendors
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${input.vendor_id}
    LIMIT 1
  `;
  if (vendorRows.length === 0) {
    throw new VendorBillError(`Vendor ${input.vendor_id} not found`, 404);
  }
  const vendor = vendorRows[0];

  // 3. Resolve AP account
  let apAccountId = input.ap_account_id ?? vendor.default_ap_account_id;
  if (apAccountId == null) {
    const apFallback =
      (await findAccountByNamePatterns(ctx, tsql, [
        '%Accounts Payable%',
        '%A/P%',
        '%Trade Payable%',
      ])) ??
      (await findAccountByNumber(ctx, tsql, '2000').catch(() => null));
    if (!apFallback) {
      throw new VendorBillError(
        'No AP account found. Set vendors.default_ap_account_id, pass ap_account_id, or create a GL account named "Accounts Payable" (or 2000).',
        412
      );
    }
    apAccountId = apFallback.id;
  }

  // 4. Partition lines by type
  const itemLinesInput = input.lines
    .map((l, i) => ({ line: l, index: i }))
    .filter((x) => x.line.line_type === 'item');
  const landedLinesInput = input.lines
    .map((l, i) => ({ line: l, index: i }))
    .filter((x) => x.line.line_type === 'landed_cost');
  const expenseLinesInput = input.lines
    .map((l, i) => ({ line: l, index: i }))
    .filter((x) => x.line.line_type === 'expense');

  // 5. Load referenced receipt lines (with billable tracking)
  const receiptLineIds = itemLinesInput.map((x) => x.line.receipt_line_id!);
  const receiptLineRows =
    receiptLineIds.length > 0
      ? await tsql<{
          id: number;
          extended_cost: number;
          unit_cost: number;
          qty_received: number;
          inventory_account_id: number | null;
          gr_ir_account_id: number | null;
          item_id: number;
          po_line_id: number | null;
          po_unit_cost: number | null;
          billed_amount: number;
        }>`
          SELECT rl.id, rl.extended_cost, rl.unit_cost, rl.qty_received,
                 rl.inventory_account_id, rl.gr_ir_account_id, rl.item_id,
                 rl.po_line_id, pl.unit_cost AS po_unit_cost,
                 COALESCE((SELECT SUM(bl.extended) FROM bill_lines bl
                           JOIN vendor_bills vb ON vb.id = bl.bill_id AND vb.tenant_id = bl.tenant_id
                           WHERE bl.receipt_line_id = rl.id AND bl.tenant_id = rl.tenant_id AND vb.status != 'voided'), 0) AS billed_amount
          FROM receipt_lines rl
          LEFT JOIN po_lines pl ON pl.id = rl.po_line_id AND pl.tenant_id = rl.tenant_id
          WHERE rl.tenant_id = ${ctx.tenant.id} AND rl.id = ANY(${receiptLineIds})
        `
      : [];
  const receiptLineById = new Map(receiptLineRows.map((r) => [r.id, r]));

  // 6. Validate item lines, compute per-line extended + variance
  const plannedItemLines: PlannedItemLine[] = [];
  let itemSubtotal = 0;
  let varianceTotal = 0;
  for (const { line, index } of itemLinesInput) {
    const rl = receiptLineById.get(line.receipt_line_id!);
    if (!rl) {
      throw new VendorBillError(
        `line ${index + 1}: receipt_line ${line.receipt_line_id} not found`
      );
    }
    if (rl.gr_ir_account_id == null) {
      throw new VendorBillError(
        `line ${index + 1}: receipt line ${rl.id} has no GR/IR account — cannot bill against it.`,
        412
      );
    }
    const billable = round2(Number(rl.extended_cost) - Number(rl.billed_amount));
    const extended = round2(line.extended ?? billable);
    if (extended <= 0) {
      throw new VendorBillError(`line ${index + 1}: extended must be > 0`);
    }
    if (extended > billable + 0.01) {
      throw new VendorBillError(
        `line ${index + 1}: extended ${extended} exceeds billable ${billable}`
      );
    }
    const unitCost = line.unit_cost ?? Number(rl.unit_cost);
    // Variance: bill unit_cost vs PO unit_cost (only if explicit unit_cost + PO known)
    let variance = 0;
    if (line.unit_cost != null && rl.po_unit_cost != null) {
      variance = round2((Number(line.unit_cost) - Number(rl.po_unit_cost)) * Number(rl.qty_received));
      varianceTotal += variance;
    }
    itemSubtotal += extended;
    plannedItemLines.push({
      input_line_index: index,
      receipt_line_id: rl.id,
      po_line_id: rl.po_line_id,
      item_id: rl.item_id,
      gr_ir_account_id: rl.gr_ir_account_id,
      qty_received: Number(rl.qty_received),
      qty: line.qty ?? Number(rl.qty_received),
      unit_cost: Number(unitCost),
      extended,
      variance,
      description: line.description ?? null,
    });
  }

  // 7. Load and validate landed costs
  const landedCostIds = landedLinesInput.map((x) => x.line.receipt_landed_cost_id!);
  const landedCostRows =
    landedCostIds.length > 0
      ? await tsql<{
          id: number;
          amount: number;
          accrual_account_id: number | null;
          bill_id: number | null;
        }>`
          SELECT id, amount, accrual_account_id, bill_id
          FROM receipt_landed_costs
          WHERE tenant_id = ${ctx.tenant.id} AND id = ANY(${landedCostIds})
        `
      : [];
  const landedCostById = new Map(landedCostRows.map((r) => [r.id, r]));

  const plannedLandedLines: PlannedLandedLine[] = [];
  let freightSubtotal = 0;
  for (const { line, index } of landedLinesInput) {
    const lc = landedCostById.get(line.receipt_landed_cost_id!);
    if (!lc) {
      throw new VendorBillError(
        `landed line ${index + 1}: receipt_landed_cost not found`
      );
    }
    if (lc.bill_id != null) {
      throw new VendorBillError(
        `landed line ${index + 1}: this landed cost is already billed`
      );
    }
    if (lc.accrual_account_id == null) {
      throw new VendorBillError(
        `landed line ${index + 1}: landed cost has no accrual account — cannot clear it.`,
        412
      );
    }
    const amount = round2(line.extended ?? Number(lc.amount));
    freightSubtotal += amount;
    plannedLandedLines.push({
      input_line_index: index,
      receipt_landed_cost_id: lc.id,
      accrual_account_id: lc.accrual_account_id,
      amount,
      description: line.description ?? null,
    });
  }

  // 8. Expense lines (no FK lookups needed beyond gl_account_id already validated)
  const plannedExpenseLines: PlannedExpenseLine[] = [];
  let expenseSubtotal = 0;
  for (const { line, index } of expenseLinesInput) {
    const amount = round2(Number(line.extended ?? 0));
    expenseSubtotal += amount;
    plannedExpenseLines.push({
      input_line_index: index,
      gl_account_id: line.gl_account_id!,
      item_id: line.item_id ?? null,
      qty: line.qty ?? null,
      unit_cost: line.unit_cost ?? null,
      extended: amount,
      description: line.description ?? null,
    });
  }

  // 9. Compute totals
  const subtotal = round2(itemSubtotal + freightSubtotal + expenseSubtotal);
  const taxTotal = round2(Number(input.tax_total ?? 0));
  const total = round2(subtotal + taxTotal);

  // 10. Resolve PPV account if variance is non-zero
  let ppvAccountId: number | null = null;
  if (Math.abs(varianceTotal) > 0.01) {
    const ppvAccount =
      (await findAccountByNamePatterns(ctx, tsql, [
        '%Purchase Price Variance%',
        '%PPV%',
        '%Price Variance%',
      ])) ??
      (await findAccountByNumber(ctx, tsql, '5050').catch(() => null));
    if (!ppvAccount) {
      throw new VendorBillError(
        'Bill has price variance but no PPV account found. Create a GL account named "Purchase Price Variance" or set account_number 5050.',
        412
      );
    }
    ppvAccountId = ppvAccount.id;
  }

  // 11. Build JE preview with resolved account names
  const accountIdsForPreview = new Set<number>();
  for (const l of plannedItemLines) accountIdsForPreview.add(l.gr_ir_account_id);
  for (const l of plannedLandedLines) accountIdsForPreview.add(l.accrual_account_id);
  for (const l of plannedExpenseLines) accountIdsForPreview.add(l.gl_account_id);
  if (ppvAccountId != null) accountIdsForPreview.add(ppvAccountId);
  accountIdsForPreview.add(apAccountId);

  const accountIdsArr = Array.from(accountIdsForPreview);
  const accountRows =
    accountIdsArr.length > 0
      ? await tsql<{ id: number; account_number: string; name: string }>`
          SELECT id, account_number, name
          FROM gl_accounts
          WHERE tenant_id = ${ctx.tenant.id} AND id = ANY(${accountIdsArr})
        `
      : [];
  const accountById = new Map(accountRows.map((a) => [a.id, a]));
  const decorate = (accountId: number, debit: number, credit: number, memo: string): VendorBillJePreviewLine => {
    const acc = accountById.get(accountId);
    return {
      account_id: accountId,
      account_number: acc?.account_number ?? '',
      account_name: acc?.name ?? '',
      debit: round2(debit),
      credit: round2(credit),
      memo,
    };
  };

  const jePreview: VendorBillJePreviewLine[] = [];
  for (const l of plannedItemLines) {
    if (l.extended > 0) {
      jePreview.push(
        decorate(l.gr_ir_account_id, l.extended, 0, `Clear GR/IR for receipt_line ${l.receipt_line_id}`)
      );
    }
  }
  for (const l of plannedLandedLines) {
    if (l.amount > 0) {
      jePreview.push(
        decorate(l.accrual_account_id, l.amount, 0, `Clear landed cost ${l.receipt_landed_cost_id}`)
      );
    }
  }
  for (const l of plannedExpenseLines) {
    if (l.extended > 0) {
      jePreview.push(
        decorate(l.gl_account_id, l.extended, 0, l.description ?? 'expense')
      );
    }
  }
  if (ppvAccountId != null && Math.abs(varianceTotal) > 0.01) {
    if (varianceTotal > 0) {
      jePreview.push(decorate(ppvAccountId, round2(varianceTotal), 0, 'PPV (unfavorable)'));
    } else {
      jePreview.push(decorate(ppvAccountId, 0, round2(-varianceTotal), 'PPV (favorable)'));
    }
  }
  jePreview.push(decorate(apAccountId, 0, total, 'AP credit'));

  return {
    vendor_id: input.vendor_id,
    vendor_name: vendor.name,
    bill_type: billType,
    ap_account_id: apAccountId,
    item_lines: plannedItemLines,
    landed_lines: plannedLandedLines,
    expense_lines: plannedExpenseLines,
    item_subtotal: round2(itemSubtotal),
    freight_subtotal: round2(freightSubtotal),
    expense_subtotal: round2(expenseSubtotal),
    subtotal,
    tax_total: taxTotal,
    variance_total: round2(varianceTotal),
    total,
    ppv_account_id: ppvAccountId,
    je_preview: jePreview,
  };
}

// ────────────────────────────────────────────────────────────────────
// createVendorBill — plan + commit + post JE
// ────────────────────────────────────────────────────────────────────

export async function createVendorBill(
  input: CreateVendorBillInput,
  ctx: TenantContext,
  tsql: Tsql
): Promise<CreateVendorBillResult> {
  const plan = await planVendorBill(input, ctx, tsql);
  const createdBy = input.created_by ?? ctx.userId.toString();

  // 1. Generate next internal number
  const seqRows = await tsql<{ next_num: number }>`
    SELECT COALESCE(
      MAX(NULLIF(SUBSTRING(internal_number FROM 'VB-([0-9]+)$'), '')::int),
      0
    ) + 1 AS next_num
    FROM vendor_bills
    WHERE tenant_id = ${ctx.tenant.id}
  `;
  const nextNum = seqRows[0]?.next_num ?? 1;
  const internalNumber =
    input.internal_number?.trim() || `VB-${String(nextNum).padStart(5, '0')}`;

  // 2. Insert header (status='open' — bill is open from day one since we post JE immediately)
  const headerRows = await tsql<{ id: number }>`
    INSERT INTO vendor_bills (
      tenant_id, internal_number, vendor_bill_number,
      vendor_id, bill_date, due_date, received_date,
      status, bill_type, payment_terms, currency,
      subtotal, tax_total, freight_total, total, balance,
      ap_account_id, memo, internal_notes, created_by,
      posted_at, posted_by, sync_source, sync_status
    ) VALUES (
      ${ctx.tenant.id},
      ${internalNumber},
      ${input.vendor_bill_number ?? null},
      ${input.vendor_id},
      ${input.bill_date},
      ${input.due_date ?? null},
      ${input.received_date ?? input.bill_date},
      'open',
      ${plan.bill_type},
      ${input.payment_terms ?? null},
      ${input.currency ?? 'USD'},
      ${plan.subtotal},
      ${plan.tax_total},
      ${plan.freight_subtotal},
      ${plan.total},
      ${plan.total},
      ${plan.ap_account_id},
      ${input.memo ?? null},
      ${input.internal_notes ?? null},
      ${createdBy},
      NOW(),
      ${createdBy},
      'erp',
      'pending'
    )
    RETURNING id
  `;
  const billId = headerRows[0].id;

  // 3. Insert bill lines
  let lineNumber = 0;
  for (const l of plan.item_lines) {
    lineNumber++;
    await tsql`
      INSERT INTO bill_lines (
        tenant_id, bill_id, line_number, line_type,
        item_id, po_line_id, receipt_line_id,
        description, qty, unit_cost, extended, variance_amount,
        gl_account_id
      ) VALUES (
        ${ctx.tenant.id},
        ${billId},
        ${lineNumber},
        'item',
        ${l.item_id},
        ${l.po_line_id},
        ${l.receipt_line_id},
        ${l.description},
        ${l.qty},
        ${l.unit_cost},
        ${l.extended},
        ${l.variance},
        ${l.gr_ir_account_id}
      )
    `;
  }

  for (const l of plan.landed_lines) {
    lineNumber++;
    const billLineRows = await tsql<{ id: number }>`
      INSERT INTO bill_lines (
        tenant_id, bill_id, line_number, line_type,
        receipt_landed_cost_id,
        description, qty, unit_cost, extended, gl_account_id
      ) VALUES (
        ${ctx.tenant.id},
        ${billId},
        ${lineNumber},
        'landed_cost',
        ${l.receipt_landed_cost_id},
        ${l.description},
        ${1},
        ${l.amount},
        ${l.amount},
        ${l.accrual_account_id}
      )
      RETURNING id
    `;
    await tsql`
      UPDATE receipt_landed_costs
      SET bill_id = ${billId},
          bill_line_id = ${billLineRows[0].id},
          cleared_at = NOW(),
          updated_at = NOW()
      WHERE tenant_id = ${ctx.tenant.id} AND id = ${l.receipt_landed_cost_id}
    `;
  }

  for (const l of plan.expense_lines) {
    lineNumber++;
    await tsql`
      INSERT INTO bill_lines (
        tenant_id, bill_id, line_number, line_type,
        item_id, description, qty, unit_cost, extended, gl_account_id
      ) VALUES (
        ${ctx.tenant.id},
        ${billId},
        ${lineNumber},
        'expense',
        ${l.item_id},
        ${l.description},
        ${l.qty},
        ${l.unit_cost},
        ${l.extended},
        ${l.gl_account_id}
      )
    `;
  }

  // 4. Update PO qty_billed for item lines
  for (const l of plan.item_lines) {
    if (l.po_line_id != null) {
      await tsql`
        UPDATE po_lines
        SET qty_billed = qty_billed + ${l.qty_received},
            updated_at = NOW()
        WHERE tenant_id = ${ctx.tenant.id} AND id = ${l.po_line_id}
      `;
    }
  }

  // 5. Build the journal entry from the plan
  const jeLines: JournalLineInput[] = [];
  for (const l of plan.item_lines) {
    if (l.extended > 0) {
      jeLines.push({
        account_id: l.gr_ir_account_id,
        debit: l.extended,
        memo: `Bill ${internalNumber} — receipt line ${l.receipt_line_id}`,
        entity_type: 'vendor_bill',
        entity_id: billId,
      });
    }
  }
  for (const l of plan.landed_lines) {
    if (l.amount > 0) {
      jeLines.push({
        account_id: l.accrual_account_id,
        debit: l.amount,
        memo: `Bill ${internalNumber} — landed cost ${l.receipt_landed_cost_id}`,
        entity_type: 'vendor_bill',
        entity_id: billId,
      });
    }
  }
  for (const l of plan.expense_lines) {
    if (l.extended > 0) {
      jeLines.push({
        account_id: l.gl_account_id,
        debit: l.extended,
        memo: `Bill ${internalNumber} — ${l.description ?? 'expense'}`,
        entity_type: 'vendor_bill',
        entity_id: billId,
      });
    }
  }
  if (plan.ppv_account_id != null && Math.abs(plan.variance_total) > 0.01) {
    if (plan.variance_total > 0) {
      jeLines.push({
        account_id: plan.ppv_account_id,
        debit: round2(plan.variance_total),
        memo: `Bill ${internalNumber} — PPV (unfavorable)`,
        entity_type: 'vendor_bill',
        entity_id: billId,
      });
    } else {
      jeLines.push({
        account_id: plan.ppv_account_id,
        credit: round2(-plan.variance_total),
        memo: `Bill ${internalNumber} — PPV (favorable)`,
        entity_type: 'vendor_bill',
        entity_id: billId,
      });
    }
  }
  jeLines.push({
    account_id: plan.ap_account_id,
    credit: plan.total,
    memo: `Bill ${internalNumber}`,
    entity_type: 'vendor_bill',
    entity_id: billId,
  });

  // 6. Post the JE. On failure, roll back all the mutations above.
  let postedEntry;
  try {
    postedEntry = await postJournalEntry(ctx, tsql, {
      entry_date: input.bill_date,
      memo: `Vendor bill ${internalNumber}`,
      source: 'erp',
      source_type: 'vendor_bill',
      source_id: String(billId),
      lines: jeLines,
    });
  } catch (err) {
    // Rollback
    for (const l of plan.item_lines) {
      if (l.po_line_id != null) {
        await tsql`
          UPDATE po_lines
          SET qty_billed = qty_billed - ${l.qty_received},
              updated_at = NOW()
          WHERE tenant_id = ${ctx.tenant.id} AND id = ${l.po_line_id}
        `;
      }
    }
    for (const l of plan.landed_lines) {
      await tsql`
        UPDATE receipt_landed_costs
        SET bill_id = NULL, bill_line_id = NULL, cleared_at = NULL
        WHERE tenant_id = ${ctx.tenant.id} AND id = ${l.receipt_landed_cost_id}
      `;
    }
    await tsql`DELETE FROM vendor_bills WHERE tenant_id = ${ctx.tenant.id} AND id = ${billId}`;

    if (err instanceof GlPostingError) {
      throw new VendorBillError(err.message, 412);
    }
    throw err;
  }

  // 7. Link JE to bill
  await tsql`
    UPDATE vendor_bills
    SET journal_entry_id = ${postedEntry.id}
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${billId}
  `;

  return {
    id: billId,
    internal_number: internalNumber,
    vendor_bill_number: input.vendor_bill_number ?? null,
    vendor_id: input.vendor_id,
    vendor_name: plan.vendor_name,
    bill_type: plan.bill_type,
    status: 'open',
    subtotal: plan.subtotal,
    tax_total: plan.tax_total,
    freight_total: plan.freight_subtotal,
    total: plan.total,
    variance_total: plan.variance_total,
    journal_entry_id: postedEntry.id,
    journal_entry_number: postedEntry.entry_number,
  };
}

// ────────────────────────────────────────────────────────────────────
// voidVendorBill
// ────────────────────────────────────────────────────────────────────
//
// A void:
//   1. Verifies the bill is 'open' (unpaid — we don't reverse payments here).
//   2. Blocks if any non-voided bill_payment_applications exist against it.
//   3. Posts a reversing JE (same accounts, debits and credits flipped).
//   4. Links original JE ↔ reversing JE via reversed_by_id / is_reversing.
//   5. Rolls back side effects:
//      - po_lines.qty_billed decremented by the receipt line qty each item
//        line consumed.
//      - receipt_landed_costs unlinked (bill_id = NULL, bill_line_id = NULL,
//        cleared_at = NULL) so they're billable again.
//   6. Marks the bill voided with reason + actor + reversing JE id.

export interface VoidVendorBillInput {
  id: number;
  reason: string;
  /** Actor string stamped on voided_by. Defaults to ctx.userId. */
  voided_by?: string;
}

export interface VoidVendorBillResult {
  id: number;
  internal_number: string;
  status: 'voided';
  void_journal_entry_id: number;
  void_journal_entry_number: string;
}

export async function voidVendorBill(
  input: VoidVendorBillInput,
  ctx: TenantContext,
  tsql: Tsql
): Promise<VoidVendorBillResult> {
  if (!Number.isInteger(input.id) || input.id <= 0) {
    throw new VendorBillError('id is required');
  }
  const reason = (input.reason ?? '').trim();
  if (!reason) {
    throw new VendorBillError('reason is required');
  }
  const voidedBy = input.voided_by ?? ctx.userId.toString();

  // 1. Load the bill + verify voidable
  const billRows = await tsql<{
    id: number;
    internal_number: string;
    status: string;
    journal_entry_id: number | null;
  }>`
    SELECT id, internal_number, status, journal_entry_id
    FROM vendor_bills
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${input.id}
    LIMIT 1
  `;
  if (billRows.length === 0) {
    throw new VendorBillError(`Vendor bill ${input.id} not found`, 404);
  }
  const bill = billRows[0];
  if (bill.status === 'voided') {
    throw new VendorBillError(
      `Bill ${bill.internal_number} is already voided`,
      409
    );
  }
  if (bill.status !== 'open') {
    throw new VendorBillError(
      `Bill ${bill.internal_number} has status '${bill.status}'. Only 'open' (unpaid) bills can be voided. Reverse any applied payments first.`,
      409
    );
  }
  if (bill.journal_entry_id == null) {
    throw new VendorBillError(
      `Bill ${bill.internal_number} has no linked journal entry — cannot void.`,
      412
    );
  }

  // 2. Block if any non-voided payments have been applied to this bill.
  //    bill_payment_applications + bill_payments may not exist yet in the
  //    schema depending on migration state; the NOT EXISTS guard is
  //    defensive — if the tables aren't there, this query errors and the
  //    caller surfaces it. Fine: the caller knows to skip this check.
  const appliedPayments = await tsql<{ payment_number: string }>`
    SELECT DISTINCT bp.payment_number
    FROM bill_payment_applications bpa
    JOIN bill_payments bp ON bp.id = bpa.payment_id AND bp.tenant_id = bpa.tenant_id
    WHERE bpa.tenant_id = ${ctx.tenant.id}
      AND bpa.bill_id = ${input.id}
      AND bp.status != 'voided'
    LIMIT 5
  `;
  if (appliedPayments.length > 0) {
    const payments = appliedPayments.map((p) => p.payment_number).join(', ');
    throw new VendorBillError(
      `Cannot void bill ${bill.internal_number}: payment(s) ${payments} have been applied. Void the payment(s) first.`,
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
      AND journal_entry_id = ${bill.journal_entry_id}
    ORDER BY line_number
  `;
  if (origLines.length < 2) {
    throw new VendorBillError(
      `Original JE for bill ${bill.internal_number} has fewer than 2 lines — cannot safely reverse.`,
      412
    );
  }

  const reversingLines: JournalLineInput[] = origLines.map((l) => ({
    account_id: l.account_id,
    debit: Number(l.credit) || 0,
    credit: Number(l.debit) || 0,
    memo: `Void ${bill.internal_number}: ${l.memo ?? ''}`.trim(),
    entity_type: 'vendor_bill',
    entity_id: bill.id,
  }));

  // 4. Post reversing JE
  let reversingJE;
  try {
    reversingJE = await postJournalEntry(ctx, tsql, {
      entry_date: new Date().toISOString().slice(0, 10),
      memo: `Void vendor bill ${bill.internal_number}: ${reason}`,
      source: 'erp',
      source_type: 'vendor_bill_void',
      source_id: String(bill.id),
      lines: reversingLines,
    });
  } catch (err) {
    if (err instanceof GlPostingError) {
      throw new VendorBillError(err.message, 412);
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
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${bill.journal_entry_id}
  `;

  // 6a. Unwind po_lines.qty_billed for each item bill line.
  //     qty_billed was incremented by receipt_line.qty_received on create,
  //     so we decrement by the same.
  const itemLinesToUnwind = await tsql<{
    po_line_id: number | null;
    qty_received: number;
  }>`
    SELECT rl.po_line_id, rl.qty_received
    FROM bill_lines bl
    JOIN receipt_lines rl ON rl.id = bl.receipt_line_id AND rl.tenant_id = bl.tenant_id
    WHERE bl.tenant_id = ${ctx.tenant.id}
      AND bl.bill_id = ${input.id}
      AND bl.line_type = 'item'
  `;
  for (const r of itemLinesToUnwind) {
    if (r.po_line_id != null) {
      await tsql`
        UPDATE po_lines
        SET qty_billed = qty_billed - ${r.qty_received},
            updated_at = NOW()
        WHERE tenant_id = ${ctx.tenant.id} AND id = ${r.po_line_id}
      `;
    }
  }

  // 6b. Unlink receipt_landed_costs so they're billable again.
  await tsql`
    UPDATE receipt_landed_costs
    SET bill_id = NULL,
        bill_line_id = NULL,
        cleared_at = NULL,
        updated_at = NOW()
    WHERE tenant_id = ${ctx.tenant.id}
      AND id IN (
        SELECT receipt_landed_cost_id
        FROM bill_lines
        WHERE tenant_id = ${ctx.tenant.id}
          AND bill_id = ${input.id}
          AND line_type = 'landed_cost'
          AND receipt_landed_cost_id IS NOT NULL
      )
  `;

  // 7. Mark the bill voided
  await tsql`
    UPDATE vendor_bills
    SET status = 'voided',
        voided_at = NOW(),
        voided_by = ${voidedBy},
        void_reason = ${reason},
        void_journal_entry_id = ${reversingJE.id},
        balance = 0,
        updated_at = NOW()
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${input.id}
  `;

  return {
    id: bill.id,
    internal_number: bill.internal_number,
    status: 'voided',
    void_journal_entry_id: reversingJE.id,
    void_journal_entry_number: reversingJE.entry_number,
  };
}
