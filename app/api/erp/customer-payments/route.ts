// Customer Payments — list + create.
//
// GET  /api/erp/customer-payments   - list
// POST /api/erp/customer-payments   - thin wrapper around createCustomerPayment

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';
import { createCustomerPayment, CustomerPaymentError } from '@/lib/erp/customer-payments';

export const runtime = 'nodejs';

interface PaymentListRow {
  id: number;
  payment_number: string;
  customer_id: number;
  customer_name_snap: string | null;
  payment_date: string;
  payment_method: string;
  amount: number;
  status: string;
  reference_number: string | null;
  bank_account_id: number | null;
  bank_account_name: string | null;
  journal_entry_id: number | null;
  journal_entry_number: string | null;
  created_at: string;
}

export const GET = withTenant('ar', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const status = url.searchParams.get('status');
  const customerId = url.searchParams.get('customer_id');
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '200', 10) || 200, 1000);

  const statusFilter = status && ['draft', 'cleared', 'voided'].includes(status) ? status : null;
  const customerFilter = customerId ? parseInt(customerId, 10) : null;

  const rows = await tsql<PaymentListRow>`
    SELECT cp.id, cp.payment_number,
           cp.customer_id, cp.customer_name_snap,
           cp.payment_date, cp.payment_method, cp.amount, cp.status,
           cp.reference_number,
           cp.bank_account_id, ba.name AS bank_account_name,
           cp.journal_entry_id, je.entry_number AS journal_entry_number,
           cp.created_at
    FROM customer_payments cp
    LEFT JOIN gl_accounts ba     ON ba.id = cp.bank_account_id   AND ba.tenant_id = cp.tenant_id
    LEFT JOIN journal_entries je ON je.id = cp.journal_entry_id  AND je.tenant_id = cp.tenant_id
    WHERE cp.tenant_id = ${ctx.tenant.id}
      AND (${statusFilter}::text IS NULL OR cp.status = ${statusFilter})
      AND (${customerFilter}::int IS NULL OR cp.customer_id = ${customerFilter})
    ORDER BY cp.payment_date DESC, cp.id DESC
    LIMIT ${limit}
  `;

  return NextResponse.json({ customer_payments: rows, count: rows.length });
});

export const POST = withTenant('ar', async (req, { ctx, tsql }) => {
  const body = await req.json();
  try {
    const result = await createCustomerPayment(
      { ...body, created_by: ctx.userId.toString() },
      ctx,
      tsql
    );
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    if (err instanceof CustomerPaymentError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
});
