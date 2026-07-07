// Bill payment business logic — pay one or many vendor bills.
//
// Matches the lib/erp/vendor-bills.ts pattern: createBillPayment does
// validation, persistence, and GL posting in one call. On GL posting
// failure everything rolls back.
//
// Flow:
//   1. Validate header + applications (bill_id + amount pairs)
//   2. Lookup vendor + AP account
//   3. Verify every bill belongs to the same vendor, is not voided,
//      and has enough open balance
//   4. Verify bank_account_id exists (or resolve a default)
//   5. Insert payment header + applications
//   6. Update each bill: paid_amount += applied, balance -= applied,
//      status transitions to 'partial' or 'paid'
//   7. Post JE: Dr AP (per bill's AP account, grouped) / Cr Bank
//   8. Rollback on JE failure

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

export type BillPaymentMethod = 'check' | 'ach' | 'wire' | 'credit_card' | 'cash';

export interface BillPaymentApplicationInput {
  bill_id: number;
  amount_applied: number;
  discount_taken?: number;
}

export interface CreateBillPaymentInput {
  vendor_id: number;
  payment_date: string;
  payment_method: BillPaymentMethod;
  bank_account_id?: number | null;
  reference_number?: string | null;
  external_id?: string | null;
  memo?: string | null;
  applications: BillPaymentApplicationInput[];
  /** Optional explicit payment number; otherwise auto-generated. */
  payment_number?: string;
  /** Actor string stamped on created_by. Defaults to ctx.userId. */
  created_by?: string;
}

export interface CreateBillPaymentResult {
  id: number;
  payment_number: string;
  vendor_id: number;
  vendor_name: string;
  payment_method: BillPaymentMethod;
  total_amount: number;
  journal_entry_id: number;
  journal_entry_number: string;
  applied_bills: Array<{
    bill_id: number;
    internal_number: string;
    amount_applied: number;
    new_balance: number;
    new_status: string;
  }>;
}

/** Thrown on validation, reference, or state errors in bill payment logic. */
export class BillPaymentError extends Error {
  constructor(
    message: string,
    public readonly status: number = 400
  ) {
    super(message);
    this.name = 'BillPaymentError';
  }
}

const ALLOWED_METHODS = new Set<BillPaymentMethod>(['check', 'ach', 'wire', 'credit_card', 'cash']);
const round2 = (n: number) => Math.round(n * 100) / 100;

// ────────────────────────────────────────────────────────────────────
// createBillPayment
// ────────────────────────────────────────────────────────────────────

export async function createBillPayment(
  input: CreateBillPaymentInput,
  ctx: TenantContext,
  tsql: Tsql
): Promise<CreateBillPaymentResult> {
  // 1. Input validation
  if (!Number.isInteger(input.vendor_id) || input.vendor_id <= 0) {
    throw new BillPaymentError('vendor_id is required');
  }
  if (!input.payment_date || typeof input.payment_date !== 'string') {
    throw new BillPaymentError('payment_date is required');
  }
  if (!ALLOWED_METHODS.has(input.payment_method)) {
    throw new BillPaymentError(
      `payment_method must be one of ${[...ALLOWED_METHODS].join(', ')}`
    );
  }
  if (!Array.isArray(input.applications) || input.applications.length === 0) {
    throw new BillPaymentError('at least one bill application is required');
  }
  for (const [i, app] of input.applications.entries()) {
    if (!Number.isInteger(app.bill_id) || app.bill_id <= 0) {
      throw new BillPaymentError(`application ${i + 1}: bill_id is required`);
    }
    if (typeof app.amount_applied !== 'number' || app.amount_applied <= 0) {
      throw new BillPaymentError(`application ${i + 1}: amount_applied must be > 0`);
    }
  }

  const createdBy = input.created_by ?? ctx.userId.toString();

  // 2. Vendor lookup
  const vendorRows = await tsql<{
    name: string;
    default_ap_account_id: number | null;
  }>`
    SELECT name, default_ap_account_id
    FROM vendors
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${input.vendor_id}
    LIMIT 1
  `;
  if (vendorRows.length === 0) {
    throw new BillPaymentError(`Vendor ${input.vendor_id} not found`, 404);
  }
  const vendor = vendorRows[0];

  // 3. Resolve bank account
  let bankAccountId = input.bank_account_id;
  if (bankAccountId == null) {
    // Try to find a default cash account by name/number
    const cashAccount =
      (await findAccountByNamePatterns(ctx, tsql, [
        '%Operating Cash%',
        '%Checking%',
        '%Bank%',
      ])) ??
      (await findAccountByNumber(ctx, tsql, '1010').catch(() => null)) ??
      (await findAccountByNumber(ctx, tsql, '1000').catch(() => null));
    if (!cashAccount) {
      throw new BillPaymentError(
        'No bank account specified and no default found. Pass bank_account_id or create a GL account named "Operating Cash" / "Checking" (or account number 1010).',
        412
      );
    }
    bankAccountId = cashAccount.id;
  }

  // 4. Load every referenced bill + verify vendor + open balance
  const billIds = input.applications.map((a) => a.bill_id);
  const billRows = await tsql<{
    id: number;
    internal_number: string;
    vendor_id: number;
    status: string;
    total: number;
    paid_amount: number;
    balance: number;
    ap_account_id: number | null;
  }>`
    SELECT id, internal_number, vendor_id, status, total, paid_amount, balance, ap_account_id
    FROM vendor_bills
    WHERE tenant_id = ${ctx.tenant.id} AND id = ANY(${billIds})
  `;
  const billById = new Map(billRows.map((b) => [b.id, b]));

  // Group total by AP account for JE building
  const apDebits = new Map<number, number>();
  let totalAmount = 0;

  for (const [i, app] of input.applications.entries()) {
    const bill = billById.get(app.bill_id);
    if (!bill) {
      throw new BillPaymentError(
        `application ${i + 1}: bill ${app.bill_id} not found`,
        404
      );
    }
    if (bill.vendor_id !== input.vendor_id) {
      throw new BillPaymentError(
        `application ${i + 1}: bill ${bill.internal_number} belongs to a different vendor`
      );
    }
    if (bill.status === 'voided') {
      throw new BillPaymentError(
        `application ${i + 1}: bill ${bill.internal_number} is voided`
      );
    }
    if (bill.status === 'paid') {
      throw new BillPaymentError(
        `application ${i + 1}: bill ${bill.internal_number} is already paid`
      );
    }
    const amount = round2(app.amount_applied);
    const balance = round2(Number(bill.balance));
    if (amount > balance + 0.01) {
      throw new BillPaymentError(
        `application ${i + 1}: amount_applied ${amount} exceeds bill balance ${balance}`
      );
    }
    if (bill.ap_account_id == null) {
      throw new BillPaymentError(
        `application ${i + 1}: bill ${bill.internal_number} has no AP account`,
        412
      );
    }
    apDebits.set(bill.ap_account_id, round2((apDebits.get(bill.ap_account_id) ?? 0) + amount));
    totalAmount = round2(totalAmount + amount);
  }

  if (totalAmount <= 0) {
    throw new BillPaymentError('total payment amount must be > 0');
  }

  // 5. Generate payment number
  const seqRows = await tsql<{ next_num: number }>`
    SELECT COALESCE(
      MAX(NULLIF(SUBSTRING(payment_number FROM 'BP-([0-9]+)$'), '')::int),
      0
    ) + 1 AS next_num
    FROM bill_payments
    WHERE tenant_id = ${ctx.tenant.id}
  `;
  const nextNum = seqRows[0]?.next_num ?? 1;
  const paymentNumber =
    input.payment_number?.trim() || `BP-${String(nextNum).padStart(5, '0')}`;

  // 6. Insert payment header
  const headerRows = await tsql<{ id: number }>`
    INSERT INTO bill_payments (
      tenant_id, payment_number, vendor_id, payment_date, payment_method,
      bank_account_id, ap_account_id, amount, reference_number, external_id,
      status, memo, created_by, posted_at, posted_by, sync_source, sync_status
    ) VALUES (
      ${ctx.tenant.id},
      ${paymentNumber},
      ${input.vendor_id},
      ${input.payment_date},
      ${input.payment_method},
      ${bankAccountId},
      ${vendor.default_ap_account_id ?? null},
      ${totalAmount},
      ${input.reference_number ?? null},
      ${input.external_id ?? null},
      'cleared',
      ${input.memo ?? null},
      ${createdBy},
      NOW(),
      ${createdBy},
      'erp',
      'pending'
    )
    RETURNING id
  `;
  const paymentId = headerRows[0].id;

  // 7. Insert applications + update bill balances
  const appliedBills: CreateBillPaymentResult['applied_bills'] = [];
  for (const app of input.applications) {
    const bill = billById.get(app.bill_id)!;
    const amount = round2(app.amount_applied);
    await tsql`
      INSERT INTO bill_payment_applications (
        tenant_id, payment_id, bill_id, amount_applied, discount_taken
      ) VALUES (
        ${ctx.tenant.id},
        ${paymentId},
        ${bill.id},
        ${amount},
        ${round2(app.discount_taken ?? 0)}
      )
    `;

    const newPaid = round2(Number(bill.paid_amount) + amount);
    const newBalance = round2(Number(bill.total) - newPaid);
    const newStatus = newBalance <= 0.01 ? 'paid' : 'partial';

    await tsql`
      UPDATE vendor_bills
      SET paid_amount = ${newPaid},
          balance     = ${newBalance},
          status      = ${newStatus},
          updated_at  = NOW()
      WHERE tenant_id = ${ctx.tenant.id} AND id = ${bill.id}
    `;

    appliedBills.push({
      bill_id: bill.id,
      internal_number: bill.internal_number,
      amount_applied: amount,
      new_balance: newBalance,
      new_status: newStatus,
    });
  }

  // 8. Build + post JE
  const jeLines: JournalLineInput[] = [];
  for (const [accountId, amount] of apDebits.entries()) {
    if (amount > 0) {
      jeLines.push({
        account_id: accountId,
        debit: amount,
        memo: `Payment ${paymentNumber}`,
        entity_type: 'bill_payment',
        entity_id: paymentId,
      });
    }
  }
  jeLines.push({
    account_id: bankAccountId,
    credit: totalAmount,
    memo: `Payment ${paymentNumber} — ${vendor.name}`,
    entity_type: 'bill_payment',
    entity_id: paymentId,
  });

  let postedEntry;
  try {
    postedEntry = await postJournalEntry(ctx, tsql, {
      entry_date: input.payment_date,
      memo: `Bill payment ${paymentNumber} — ${vendor.name}`,
      source: 'erp',
      source_type: 'bill_payment',
      source_id: String(paymentId),
      lines: jeLines,
    });
  } catch (err) {
    // Rollback: undo bill updates, delete applications + payment
    for (const app of input.applications) {
      const bill = billById.get(app.bill_id)!;
      const revertPaid = round2(Number(bill.paid_amount));
      const revertBalance = round2(Number(bill.balance));
      await tsql`
        UPDATE vendor_bills
        SET paid_amount = ${revertPaid},
            balance     = ${revertBalance},
            status      = ${bill.status},
            updated_at  = NOW()
        WHERE tenant_id = ${ctx.tenant.id} AND id = ${bill.id}
      `;
    }
    await tsql`DELETE FROM bill_payments WHERE tenant_id = ${ctx.tenant.id} AND id = ${paymentId}`;

    if (err instanceof GlPostingError) {
      throw new BillPaymentError(err.message, 412);
    }
    throw err;
  }

  // 9. Link JE to payment
  await tsql`
    UPDATE bill_payments
    SET journal_entry_id = ${postedEntry.id}
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${paymentId}
  `;

  return {
    id: paymentId,
    payment_number: paymentNumber,
    vendor_id: input.vendor_id,
    vendor_name: vendor.name,
    payment_method: input.payment_method,
    total_amount: totalAmount,
    journal_entry_id: postedEntry.id,
    journal_entry_number: postedEntry.entry_number,
    applied_bills: appliedBills,
  };
}
