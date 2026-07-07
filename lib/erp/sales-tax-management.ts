// Sales Tax Management — payments, adjustments, payment plans, ledger.
//
// Business rules:
//   - Every tax_payments row can auto-post a balanced JE:
//       return/prepayment/payment_plan/amendment:  Dr Sales Tax Payable / Cr Cash
//       interest/late_fee:                         Dr Tax Expense       / Cr Cash
//   - Every tax_adjustments row can auto-post:
//       amount > 0 (increases liability):  Dr Prior Period Adj / Cr Sales Tax Payable
//       amount < 0 (decreases liability):  Dr Sales Tax Payable / Cr Prior Period Adj
//   - Auto-posting is opt-in per call via post_to_gl flag. If false, the row
//     is stored with journal_entry_id=NULL for later manual posting.
//
// Ledger view (computeLedger):
//   Opening balance (from prior period) + new liability (from ar_invoices +
//   use_tax_accruals + adjustments) - payments = closing balance.
//   Computed on-demand per state + period, not materialized.

import type { TenantContext } from '@/lib/tenant';
import type { tquery } from '@/lib/db/tenant-query';
import { postJournalEntry, findAccountByNamePatterns, findAccountByNumber, GlPostingError } from './gl-posting';

type Tsql = ReturnType<typeof tquery>;

export interface TaxPaymentInput {
  state?: string;
  payment_date: string;
  amount: number;
  payment_type: 'return' | 'prepayment' | 'payment_plan' | 'interest' | 'late_fee' | 'amendment' | 'adjustment';
  filing_period_id?: number | null;
  payment_plan_id?: number | null;
  method?: 'ach_debit' | 'ach_credit' | 'check' | 'wire' | 'credit_card' | 'other';
  confirmation_number?: string;
  bank_account_last4?: string;
  description?: string;
  post_to_gl?: boolean;
}

export interface TaxAdjustmentInput {
  state?: string;
  adjustment_date: string;
  amount: number;                            // signed
  adjustment_type: 'amendment' | 'rate_correction' | 'reclassification' | 'writeoff' | 'credit' | 'other';
  jurisdiction_code?: string;
  filing_period_id?: number | null;
  reason: string;
  description?: string;
  post_to_gl?: boolean;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

async function resolveTaxPayableAccountId(ctx: TenantContext, tsql: Tsql): Promise<number> {
  const acc =
    (await findAccountByNamePatterns(ctx, tsql, ['%Sales Tax Payable%', '%Tax Payable%'])) ??
    (await findAccountByNumber(ctx, tsql, '2200').catch(() => null));
  if (!acc) {
    throw new GlPostingError(
      'No "Sales Tax Payable" account. Create one or set account_number 2200 before posting tax payments.'
    );
  }
  return acc.id;
}

async function resolveCashAccountId(ctx: TenantContext, tsql: Tsql): Promise<number> {
  const acc =
    (await findAccountByNamePatterns(ctx, tsql, ['%Operating%Cash%', '%Cash%Operating%', '%Checking%', '%Cash%'])) ??
    (await findAccountByNumber(ctx, tsql, '1000').catch(() => null));
  if (!acc) {
    throw new GlPostingError('No cash account (1000 or "Operating Cash"). Cannot post payment.');
  }
  return acc.id;
}

// ────────────────────────────────────────────────────────────────────────
// Create
// ────────────────────────────────────────────────────────────────────────

export async function recordTaxPayment(
  ctx: TenantContext,
  tsql: Tsql,
  input: TaxPaymentInput
): Promise<{ id: number; journal_entry_id: number | null }> {
  const state = (input.state ?? 'GA').toUpperCase();
  const amount = round2(input.amount);
  if (!(amount > 0)) throw new GlPostingError('Payment amount must be positive.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.payment_date)) throw new GlPostingError('payment_date must be YYYY-MM-DD.');

  let journalEntryId: number | null = null;

  if (input.post_to_gl) {
    const taxAccountId = await resolveTaxPayableAccountId(ctx, tsql);
    const cashAccountId = await resolveCashAccountId(ctx, tsql);

    // Interest + late fees hit an expense account, not the tax-payable liability.
    const debitAccountId =
      input.payment_type === 'interest' || input.payment_type === 'late_fee'
        ? (await findAccountByNamePatterns(ctx, tsql, [
            '%Tax Expense%',
            '%Tax Penalty%',
            '%Penalties%',
            '%Interest Expense%',
          ]))?.id ?? taxAccountId
        : taxAccountId;

    const je = await postJournalEntry(ctx, tsql, {
      entry_date: input.payment_date,
      memo: `Sales tax ${input.payment_type} — ${state}${input.confirmation_number ? ` · conf ${input.confirmation_number}` : ''}`,
      source: 'erp',
      source_type: 'tax_payment',
      source_id: '',   // set after insert
      lines: [
        { account_id: debitAccountId, debit: amount, memo: `${input.payment_type} ${state}` },
        { account_id: cashAccountId, credit: amount, memo: `ACH to GA DOR` },
      ],
    });
    journalEntryId = je.id;
  }

  const [row] = await tsql<{ id: number }>`
    INSERT INTO tax_payments (
      tenant_id, state, payment_date, amount, payment_type,
      filing_period_id, payment_plan_id, method, confirmation_number,
      bank_account_last4, journal_entry_id, description, created_by
    ) VALUES (
      ${ctx.tenant.id}, ${state}, ${input.payment_date}, ${amount}, ${input.payment_type},
      ${input.filing_period_id ?? null}, ${input.payment_plan_id ?? null},
      ${input.method ?? 'ach_debit'}, ${input.confirmation_number ?? null},
      ${input.bank_account_last4 ?? null}, ${journalEntryId},
      ${input.description ?? null}, ${String(ctx.userId)}
    )
    RETURNING id
  `;

  // Backfill source_id on the journal entry now that we have the payment id
  if (journalEntryId) {
    await tsql`
      UPDATE journal_entries SET source_id = ${String(row.id)}
      WHERE id = ${journalEntryId} AND tenant_id = ${ctx.tenant.id}
    `;
  }

  return { id: row.id, journal_entry_id: journalEntryId };
}

export async function recordTaxAdjustment(
  ctx: TenantContext,
  tsql: Tsql,
  input: TaxAdjustmentInput
): Promise<{ id: number; journal_entry_id: number | null }> {
  const state = (input.state ?? 'GA').toUpperCase();
  const amount = round2(input.amount);
  if (amount === 0) throw new GlPostingError('Adjustment amount cannot be zero.');
  if (!input.reason?.trim()) throw new GlPostingError('reason is required on every adjustment.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.adjustment_date)) throw new GlPostingError('adjustment_date must be YYYY-MM-DD.');

  let journalEntryId: number | null = null;

  if (input.post_to_gl) {
    const taxAccountId = await resolveTaxPayableAccountId(ctx, tsql);
    // Prior period adjustments go to an equity/retained earnings account or a
    // dedicated "Prior Period Adjustments" income account. We prefer the explicit
    // account; if not found, fall back to Tax Expense.
    const offsetAccountId =
      (await findAccountByNamePatterns(ctx, tsql, [
        '%Prior Period%Adjustment%',
        '%Tax Adjustments%',
        '%Tax Expense%',
      ]))?.id ?? taxAccountId;

    const abs = Math.abs(amount);
    const lines = amount > 0
      // + increases liability: Dr offset / Cr tax payable
      ? [
          { account_id: offsetAccountId, debit: abs, memo: `Sales tax adj (${input.adjustment_type}) ${state}` },
          { account_id: taxAccountId, credit: abs, memo: input.reason },
        ]
      // - decreases liability: Dr tax payable / Cr offset
      : [
          { account_id: taxAccountId, debit: abs, memo: input.reason },
          { account_id: offsetAccountId, credit: abs, memo: `Sales tax adj (${input.adjustment_type}) ${state}` },
        ];

    const je = await postJournalEntry(ctx, tsql, {
      entry_date: input.adjustment_date,
      memo: `Sales tax adjustment — ${input.adjustment_type} — ${state}`,
      source: 'erp',
      source_type: 'tax_adjustment',
      source_id: '',
      lines,
    });
    journalEntryId = je.id;
  }

  const [row] = await tsql<{ id: number }>`
    INSERT INTO tax_adjustments (
      tenant_id, state, adjustment_date, amount, adjustment_type,
      jurisdiction_code, filing_period_id, reason, description,
      journal_entry_id, created_by
    ) VALUES (
      ${ctx.tenant.id}, ${state}, ${input.adjustment_date}, ${amount}, ${input.adjustment_type},
      ${input.jurisdiction_code ?? null}, ${input.filing_period_id ?? null},
      ${input.reason}, ${input.description ?? null},
      ${journalEntryId}, ${String(ctx.userId)}
    )
    RETURNING id
  `;

  if (journalEntryId) {
    await tsql`
      UPDATE journal_entries SET source_id = ${String(row.id)}
      WHERE id = ${journalEntryId} AND tenant_id = ${ctx.tenant.id}
    `;
  }

  return { id: row.id, journal_entry_id: journalEntryId };
}

// ────────────────────────────────────────────────────────────────────────
// Ledger
// ────────────────────────────────────────────────────────────────────────

export interface LedgerRow {
  date: string;
  type: 'invoice_tax' | 'use_tax' | 'adjustment' | 'payment' | 'prepayment' | 'fee' | 'interest';
  description: string;
  ref_id: number | null;
  /** Signed — positive = increases amount owed to DOR; negative = decreases. */
  delta: number;
  /** Running balance after this row. */
  balance: number;
}

export interface LedgerSummary {
  state: string;
  period_start: string;
  period_end: string;
  opening_balance: number;
  total_assessed: number;      // new liability (invoice tax + use tax + +adjustments)
  total_paid: number;           // payments that reduce liability
  total_fees_and_interest: number;
  closing_balance: number;
  payment_plan: {
    plan_id: number;
    original_balance: number;
    total_paid_to_date: number;
    remaining_balance: number;
    status: string;
  } | null;
  rows: LedgerRow[];
}

export async function computeLedger(
  ctx: TenantContext,
  tsql: Tsql,
  input: { state: string; period_start: string; period_end: string }
): Promise<LedgerSummary> {
  const state = input.state.toUpperCase();

  // Opening balance = tax assessed before period_start - payments before period_start
  const [openingRow] = await tsql<{ opening: number }>`
    WITH assessed AS (
      SELECT COALESCE(SUM(tax_total), 0)::numeric AS v
      FROM ar_invoices
      WHERE tenant_id = ${ctx.tenant.id} AND ship_to_state = ${state}
        AND voided_at IS NULL AND invoice_date < ${input.period_start}::date
    ),
    histassessed AS (
      SELECT COALESCE(SUM(tax_amount), 0)::numeric AS v
      FROM historical_sales_tax_lines
      WHERE tenant_id = ${ctx.tenant.id}
        AND voided = false AND is_taxline = false
        AND invoice_date < ${input.period_start}::date
    ),
    usetax AS (
      SELECT COALESCE(SUM(tax_amount), 0)::numeric AS v
      FROM use_tax_accruals
      WHERE tenant_id = ${ctx.tenant.id} AND state = ${state}
        AND accrual_date < ${input.period_start}::date
    ),
    adj AS (
      SELECT COALESCE(SUM(amount), 0)::numeric AS v
      FROM tax_adjustments
      WHERE tenant_id = ${ctx.tenant.id} AND state = ${state}
        AND adjustment_date < ${input.period_start}::date
    ),
    pay AS (
      SELECT COALESCE(SUM(amount), 0)::numeric AS v
      FROM tax_payments
      WHERE tenant_id = ${ctx.tenant.id} AND state = ${state}
        AND payment_type IN ('return','prepayment','payment_plan','amendment','adjustment')
        AND payment_date < ${input.period_start}::date
    )
    SELECT (assessed.v + histassessed.v + usetax.v + adj.v - pay.v)::float8 AS opening
    FROM assessed, histassessed, usetax, adj, pay
  `;
  const openingBalance = round2(Number(openingRow?.opening ?? 0));

  // Period activity
  const invoiceRows = await tsql<{ d: string; id: number | null; amount: number; memo: string }>`
    SELECT invoice_date::text AS d, id, tax_total::float8 AS amount,
           ('Invoice ' || COALESCE(invoice_number, id::text))::text AS memo
    FROM ar_invoices
    WHERE tenant_id=${ctx.tenant.id} AND ship_to_state=${state}
      AND voided_at IS NULL AND tax_total <> 0
      AND invoice_date BETWEEN ${input.period_start}::date AND ${input.period_end}::date
    ORDER BY invoice_date, id
  `;
  const [histTotal] = await tsql<{ d: string | null; amount: number }>`
    SELECT TO_CHAR(MAX(invoice_date),'YYYY-MM-DD') AS d,
           COALESCE(SUM(tax_amount),0)::float8 AS amount
    FROM historical_sales_tax_lines
    WHERE tenant_id=${ctx.tenant.id} AND voided=false AND is_taxline=false
      AND invoice_date BETWEEN ${input.period_start}::date AND ${input.period_end}::date
  `;
  const useTaxRows = await tsql<{ d: string; id: number; amount: number; memo: string }>`
    SELECT accrual_date::text AS d, id, tax_amount::float8 AS amount,
           ('Use tax ' || reason_code || ' — ' || jurisdiction_code)::text AS memo
    FROM use_tax_accruals
    WHERE tenant_id=${ctx.tenant.id} AND state=${state}
      AND accrual_date BETWEEN ${input.period_start}::date AND ${input.period_end}::date
    ORDER BY accrual_date, id
  `;
  const adjRows = await tsql<{ d: string; id: number; amount: number; memo: string; t: string }>`
    SELECT adjustment_date::text AS d, id, amount::float8 AS amount, reason AS memo, adjustment_type AS t
    FROM tax_adjustments
    WHERE tenant_id=${ctx.tenant.id} AND state=${state}
      AND adjustment_date BETWEEN ${input.period_start}::date AND ${input.period_end}::date
    ORDER BY adjustment_date, id
  `;
  const payRows = await tsql<{ d: string; id: number; amount: number; memo: string; t: string }>`
    SELECT payment_date::text AS d, id, amount::float8 AS amount,
           COALESCE(description, payment_type || ' payment')::text AS memo, payment_type AS t
    FROM tax_payments
    WHERE tenant_id=${ctx.tenant.id} AND state=${state}
      AND payment_date BETWEEN ${input.period_start}::date AND ${input.period_end}::date
    ORDER BY payment_date, id
  `;

  // Merge into one chronological timeline
  const timeline: LedgerRow[] = [];
  for (const r of invoiceRows) {
    timeline.push({
      date: r.d, type: 'invoice_tax', description: r.memo, ref_id: r.id, delta: round2(r.amount), balance: 0,
    });
  }
  if (histTotal?.amount) {
    timeline.push({
      date: histTotal.d ?? input.period_end, type: 'invoice_tax',
      description: 'NetSuite historical tax (period roll-up)',
      ref_id: null, delta: round2(histTotal.amount), balance: 0,
    });
  }
  for (const r of useTaxRows) timeline.push({ date: r.d, type: 'use_tax', description: r.memo, ref_id: r.id, delta: round2(r.amount), balance: 0 });
  for (const r of adjRows) timeline.push({ date: r.d, type: 'adjustment', description: `${r.t}: ${r.memo}`, ref_id: r.id, delta: round2(r.amount), balance: 0 });
  for (const r of payRows) {
    const isFee = r.t === 'interest' || r.t === 'late_fee';
    timeline.push({
      date: r.d,
      type: r.t === 'prepayment' ? 'prepayment' : isFee ? (r.t === 'interest' ? 'interest' : 'fee') : 'payment',
      description: r.memo, ref_id: r.id,
      // Payments reduce balance; fees don't touch the sales-tax-payable ledger (they hit expense)
      delta: isFee ? 0 : -round2(r.amount),
      balance: 0,
    });
  }

  timeline.sort((a, b) => a.date.localeCompare(b.date));

  let balance = openingBalance;
  let totalAssessed = 0;
  let totalPaid = 0;
  let totalFees = 0;
  for (const r of timeline) {
    balance = round2(balance + r.delta);
    r.balance = balance;
    if (r.delta > 0) totalAssessed += r.delta;
    else if (r.delta < 0) totalPaid += -r.delta;
    if (r.type === 'fee' || r.type === 'interest') totalFees += round2(Number(payRows.find(p => p.id === r.ref_id)?.amount ?? 0));
  }

  // Payment plan status (active only)
  const [plan] = await tsql<{ id: number; original_balance: number; status: string; paid_to_date: number }>`
    SELECT p.id,
           p.original_balance::float8 AS original_balance,
           p.status,
           COALESCE((SELECT SUM(amount) FROM tax_payments tp
                     WHERE tp.tenant_id=${ctx.tenant.id} AND tp.payment_plan_id=p.id),0)::float8 AS paid_to_date
    FROM tax_payment_plans p
    WHERE p.tenant_id=${ctx.tenant.id} AND p.state=${state} AND p.status='active'
    ORDER BY p.start_date DESC LIMIT 1
  `;

  return {
    state,
    period_start: input.period_start,
    period_end: input.period_end,
    opening_balance: openingBalance,
    total_assessed: round2(totalAssessed),
    total_paid: round2(totalPaid),
    total_fees_and_interest: round2(totalFees),
    closing_balance: round2(balance),
    payment_plan: plan
      ? {
          plan_id: plan.id,
          original_balance: round2(Number(plan.original_balance)),
          total_paid_to_date: round2(Number(plan.paid_to_date)),
          remaining_balance: round2(Number(plan.original_balance) - Number(plan.paid_to_date)),
          status: plan.status,
        }
      : null,
    rows: timeline,
  };
}
