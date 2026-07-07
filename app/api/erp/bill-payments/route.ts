// Bill Payments — list + create.
//
// GET  /api/erp/bill-payments   — filterable list
// POST /api/erp/bill-payments   — thin wrapper around createBillPayment
//
// Business logic lives in lib/erp/bill-payments.ts.

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';
import { createBillPayment, BillPaymentError } from '@/lib/erp/bill-payments';

export const runtime = 'nodejs';

interface PaymentListRow {
  id: number;
  payment_number: string;
  vendor_id: number;
  vendor_name: string | null;
  payment_date: string;
  payment_method: string;
  amount: number;
  status: string;
  reference_number: string | null;
  bank_account_id: number | null;
  bank_account_name: string | null;
  posted_at: string | null;
  journal_entry_id: number | null;
  journal_entry_number: string | null;
  created_at: string;
}

export const GET = withTenant('ap', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const status = url.searchParams.get('status');
  const vendorId = url.searchParams.get('vendor_id');
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '200', 10) || 200, 1000);

  const statusFilter = status && ['draft', 'cleared', 'voided'].includes(status) ? status : null;
  const vendorFilter = vendorId ? parseInt(vendorId, 10) : null;

  const rows = await tsql<PaymentListRow>`
    SELECT bp.id, bp.payment_number,
           bp.vendor_id, v.name AS vendor_name,
           bp.payment_date, bp.payment_method, bp.amount, bp.status,
           bp.reference_number,
           bp.bank_account_id, ba.name AS bank_account_name,
           bp.posted_at, bp.journal_entry_id,
           je.entry_number AS journal_entry_number,
           bp.created_at
    FROM bill_payments bp
    LEFT JOIN vendors v          ON v.id = bp.vendor_id          AND v.tenant_id = bp.tenant_id
    LEFT JOIN gl_accounts ba     ON ba.id = bp.bank_account_id   AND ba.tenant_id = bp.tenant_id
    LEFT JOIN journal_entries je ON je.id = bp.journal_entry_id  AND je.tenant_id = bp.tenant_id
    WHERE bp.tenant_id = ${ctx.tenant.id}
      AND (${statusFilter}::text IS NULL OR bp.status = ${statusFilter})
      AND (${vendorFilter}::int  IS NULL OR bp.vendor_id = ${vendorFilter})
      AND (${from}::date         IS NULL OR bp.payment_date >= ${from}::date)
      AND (${to}::date           IS NULL OR bp.payment_date <= ${to}::date)
    ORDER BY bp.payment_date DESC, bp.id DESC
    LIMIT ${limit}
  `;

  return NextResponse.json({ bill_payments: rows, count: rows.length });
});

export const POST = withTenant('ap', async (req, { ctx, tsql }) => {
  const body = await req.json();
  try {
    const result = await createBillPayment(
      { ...body, created_by: ctx.userId.toString() },
      ctx,
      tsql
    );
    return NextResponse.json(
      {
        id: result.id,
        payment_number: result.payment_number,
        total_amount: result.total_amount,
        journal_entry_id: result.journal_entry_id,
        journal_entry_number: result.journal_entry_number,
        applied_bills: result.applied_bills,
      },
      { status: 201 }
    );
  } catch (err) {
    if (err instanceof BillPaymentError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
});
