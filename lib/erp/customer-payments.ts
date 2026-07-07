// Customer payment business logic — apply payment to one or many invoices.
//
// Mirror of lib/erp/bill-payments.ts for the AR side.
// Posts JE: Dr Bank / Cr AR (grouped by AP→AR account per invoice).
//
// Flow:
//   1. Validate header + applications
//   2. Load customer + AR account
//   3. Verify each bill belongs to the same customer, is open, has
//      enough balance
//   4. Resolve bank account
//   5. Insert payment + applications
//   6. Update each invoice: paid_amount += applied, balance -= applied,
//      status → 'paid' if fully paid
//   7. Post JE: Dr Bank / Cr AR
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

export type CustomerPaymentMethod = 'check' | 'ach' | 'wire' | 'credit_card' | 'cash';

export interface CustomerPaymentApplicationInput {
  invoice_id: number;
  amount_applied: number;
  discount_taken?: number;
}

export interface CreateCustomerPaymentInput {
  customer_id: number;
  payment_date: string;
  payment_method: CustomerPaymentMethod;
  bank_account_id?: number | null;
  reference_number?: string | null;
  external_id?: string | null;
  memo?: string | null;
  applications: CustomerPaymentApplicationInput[];
  payment_number?: string;
  created_by?: string;
}

export interface CreateCustomerPaymentResult {
  id: number;
  payment_number: string;
  customer_id: number;
  customer_name: string;
  payment_method: CustomerPaymentMethod;
  total_amount: number;
  journal_entry_id: number;
  journal_entry_number: string;
  applied_invoices: Array<{
    invoice_id: number;
    invoice_number: string;
    amount_applied: number;
    new_balance: number;
    new_status: string;
  }>;
}

export class CustomerPaymentError extends Error {
  constructor(
    message: string,
    public readonly status: number = 400
  ) {
    super(message);
    this.name = 'CustomerPaymentError';
  }
}

const ALLOWED_METHODS = new Set<CustomerPaymentMethod>([
  'check', 'ach', 'wire', 'credit_card', 'cash',
]);
const round2 = (n: number) => Math.round(n * 100) / 100;

// ────────────────────────────────────────────────────────────────────
// createCustomerPayment
// ────────────────────────────────────────────────────────────────────

export async function createCustomerPayment(
  input: CreateCustomerPaymentInput,
  ctx: TenantContext,
  tsql: Tsql
): Promise<CreateCustomerPaymentResult> {
  // 1. Input validation
  if (!Number.isInteger(input.customer_id) || input.customer_id <= 0) {
    throw new CustomerPaymentError('customer_id is required');
  }
  if (!input.payment_date || typeof input.payment_date !== 'string') {
    throw new CustomerPaymentError('payment_date is required');
  }
  if (!ALLOWED_METHODS.has(input.payment_method)) {
    throw new CustomerPaymentError(
      `payment_method must be one of ${[...ALLOWED_METHODS].join(', ')}`
    );
  }
  if (!Array.isArray(input.applications) || input.applications.length === 0) {
    throw new CustomerPaymentError('at least one invoice application is required');
  }
  for (const [i, app] of input.applications.entries()) {
    if (!Number.isInteger(app.invoice_id) || app.invoice_id <= 0) {
      throw new CustomerPaymentError(`application ${i + 1}: invoice_id is required`);
    }
    if (typeof app.amount_applied !== 'number' || app.amount_applied <= 0) {
      throw new CustomerPaymentError(`application ${i + 1}: amount_applied must be > 0`);
    }
  }

  const createdBy = input.created_by ?? ctx.userId.toString();

  // 2. Customer lookup
  const custRows = await tsql<{
    name: string;
    default_ar_account_id: number | null;
  }>`
    SELECT name, default_ar_account_id
    FROM customers
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${input.customer_id}
    LIMIT 1
  `;
  if (custRows.length === 0) {
    throw new CustomerPaymentError(`Customer ${input.customer_id} not found`, 404);
  }
  const customer = custRows[0];

  // 3. Resolve bank account
  let bankAccountId = input.bank_account_id ?? null;
  if (bankAccountId == null) {
    const cashAccount =
      (await findAccountByNamePatterns(ctx, tsql, [
        '%Operating Cash%',
        '%Checking%',
        '%Bank%',
      ])) ??
      (await findAccountByNumber(ctx, tsql, '1010').catch(() => null)) ??
      (await findAccountByNumber(ctx, tsql, '1000').catch(() => null));
    if (!cashAccount) {
      throw new CustomerPaymentError(
        'No bank account specified and no default found. Pass bank_account_id or create a GL account named "Operating Cash" / "Checking" (or account number 1010).',
        412
      );
    }
    bankAccountId = cashAccount.id;
  }

  // 4. Load each invoice + validate
  const invoiceIds = input.applications.map((a) => a.invoice_id);
  const invoiceRows = await tsql<{
    id: number;
    invoice_number: string;
    customer_id: number;
    status: string;
    total: number;
    paid_amount: number;
    balance: number;
    ar_account_id: number | null;
  }>`
    SELECT id, invoice_number, customer_id, status, total, paid_amount, balance, ar_account_id
    FROM ar_invoices
    WHERE tenant_id = ${ctx.tenant.id} AND id = ANY(${invoiceIds})
  `;
  const invoiceById = new Map(invoiceRows.map((v) => [v.id, v]));

  const arDebits = new Map<number, number>();
  let totalAmount = 0;

  for (const [i, app] of input.applications.entries()) {
    const inv = invoiceById.get(app.invoice_id);
    if (!inv) {
      throw new CustomerPaymentError(
        `application ${i + 1}: invoice ${app.invoice_id} not found`,
        404
      );
    }
    if (inv.customer_id !== input.customer_id) {
      throw new CustomerPaymentError(
        `application ${i + 1}: invoice ${inv.invoice_number} belongs to a different customer`
      );
    }
    if (inv.status === 'voided') {
      throw new CustomerPaymentError(
        `application ${i + 1}: invoice ${inv.invoice_number} is voided`
      );
    }
    if (inv.status === 'paid') {
      throw new CustomerPaymentError(
        `application ${i + 1}: invoice ${inv.invoice_number} is already paid`
      );
    }
    const amount = round2(app.amount_applied);
    const balance = round2(Number(inv.balance));
    if (amount > balance + 0.01) {
      throw new CustomerPaymentError(
        `application ${i + 1}: amount_applied ${amount} exceeds invoice balance ${balance}`
      );
    }
    if (inv.ar_account_id == null) {
      throw new CustomerPaymentError(
        `application ${i + 1}: invoice ${inv.invoice_number} has no AR account`,
        412
      );
    }
    arDebits.set(inv.ar_account_id, round2((arDebits.get(inv.ar_account_id) ?? 0) + amount));
    totalAmount = round2(totalAmount + amount);
  }

  if (totalAmount <= 0) {
    throw new CustomerPaymentError('total payment amount must be > 0');
  }

  // 5. Generate payment number
  const seqRows = await tsql<{ next_num: number }>`
    SELECT COALESCE(
      MAX(NULLIF(SUBSTRING(payment_number FROM 'CP-([0-9]+)$'), '')::int),
      0
    ) + 1 AS next_num
    FROM customer_payments
    WHERE tenant_id = ${ctx.tenant.id}
  `;
  const nextNum = seqRows[0]?.next_num ?? 1;
  const paymentNumber =
    input.payment_number?.trim() || `CP-${String(nextNum).padStart(5, '0')}`;

  // 6. Insert payment header
  const headerRows = await tsql<{ id: number }>`
    INSERT INTO customer_payments (
      tenant_id, payment_number, customer_id, customer_name_snap,
      payment_date, payment_method,
      bank_account_id, ar_account_id, amount,
      reference_number, external_id,
      status, memo, created_by,
      posted_at, posted_by, sync_source, sync_status
    ) VALUES (
      ${ctx.tenant.id},
      ${paymentNumber},
      ${input.customer_id},
      ${customer.name},
      ${input.payment_date},
      ${input.payment_method},
      ${bankAccountId},
      ${customer.default_ar_account_id ?? null},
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

  // 7. Insert applications + update invoice balances
  const appliedInvoices: CreateCustomerPaymentResult['applied_invoices'] = [];
  for (const app of input.applications) {
    const inv = invoiceById.get(app.invoice_id)!;
    const amount = round2(app.amount_applied);
    await tsql`
      INSERT INTO customer_payment_applications (
        tenant_id, payment_id, invoice_id, amount_applied, discount_taken
      ) VALUES (
        ${ctx.tenant.id},
        ${paymentId},
        ${inv.id},
        ${amount},
        ${round2(app.discount_taken ?? 0)}
      )
    `;

    const newPaid = round2(Number(inv.paid_amount) + amount);
    const newBalance = round2(Number(inv.total) - newPaid);
    const newStatus = newBalance <= 0.01 ? 'paid' : 'open';

    await tsql`
      UPDATE ar_invoices
      SET paid_amount = ${newPaid},
          balance     = ${newBalance},
          status      = ${newStatus},
          updated_at  = NOW()
      WHERE tenant_id = ${ctx.tenant.id} AND id = ${inv.id}
    `;

    appliedInvoices.push({
      invoice_id: inv.id,
      invoice_number: inv.invoice_number,
      amount_applied: amount,
      new_balance: newBalance,
      new_status: newStatus,
    });
  }

  // 8. Build + post JE (Dr Bank / Cr AR grouped by AR account)
  const jeLines: JournalLineInput[] = [];
  jeLines.push({
    account_id: bankAccountId,
    debit: totalAmount,
    memo: `Payment ${paymentNumber} — ${customer.name}`,
    entity_type: 'customer_payment',
    entity_id: paymentId,
  });
  for (const [accountId, amount] of arDebits.entries()) {
    if (amount > 0) {
      jeLines.push({
        account_id: accountId,
        credit: amount,
        memo: `Payment ${paymentNumber}`,
        entity_type: 'customer_payment',
        entity_id: paymentId,
      });
    }
  }

  let postedEntry;
  try {
    postedEntry = await postJournalEntry(ctx, tsql, {
      entry_date: input.payment_date,
      memo: `Customer payment ${paymentNumber} — ${customer.name}`,
      source: 'erp',
      source_type: 'customer_payment',
      source_id: String(paymentId),
      lines: jeLines,
    });
  } catch (err) {
    // Rollback: undo invoice updates, delete applications + payment
    for (const app of input.applications) {
      const inv = invoiceById.get(app.invoice_id)!;
      await tsql`
        UPDATE ar_invoices
        SET paid_amount = ${round2(Number(inv.paid_amount))},
            balance     = ${round2(Number(inv.balance))},
            status      = ${inv.status},
            updated_at  = NOW()
        WHERE tenant_id = ${ctx.tenant.id} AND id = ${inv.id}
      `;
    }
    await tsql`DELETE FROM customer_payments WHERE tenant_id = ${ctx.tenant.id} AND id = ${paymentId}`;
    if (err instanceof GlPostingError) {
      throw new CustomerPaymentError(err.message, 412);
    }
    throw err;
  }

  // 9. Link JE to payment
  await tsql`
    UPDATE customer_payments
    SET journal_entry_id = ${postedEntry.id}
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${paymentId}
  `;

  return {
    id: paymentId,
    payment_number: paymentNumber,
    customer_id: input.customer_id,
    customer_name: customer.name,
    payment_method: input.payment_method,
    total_amount: totalAmount,
    journal_entry_id: postedEntry.id,
    journal_entry_number: postedEntry.entry_number,
    applied_invoices: appliedInvoices,
  };
}
