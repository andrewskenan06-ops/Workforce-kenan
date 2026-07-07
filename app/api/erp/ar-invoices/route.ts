// AR Invoices — list + create from sales order.
//
// GET  /api/erp/ar-invoices                    - list (filterable by status, customer, date)
// POST /api/erp/ar-invoices                    - create from sales order
//   body: { sales_order_id, invoice_date?, due_date?, document_type?, memo? }

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';
import { createArInvoiceFromSalesOrder, ArInvoiceError } from '@/lib/erp/ar-invoices';

export const runtime = 'nodejs';

interface InvoiceListRow {
  id: number;
  invoice_number: string;
  document_type: string;
  sales_order_id: number | null;
  ecommerce_order_id: number | null;
  customer_id: number | null;
  customer_name_snap: string | null;
  invoice_date: string;
  due_date: string | null;
  status: string;
  subtotal: number;
  tax_total: number;
  shipping_total: number;
  total: number;
  paid_amount: number;
  balance: number;
  total_cogs: number;
  journal_entry_id: number | null;
  journal_entry_number: string | null;
  posted_at: string | null;
  created_at: string;
}

const ALLOWED_STATUSES = new Set(['draft', 'open', 'partial', 'paid', 'voided']);

export const GET = withTenant('ar', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const status = url.searchParams.get('status');
  const customerId = url.searchParams.get('customer_id');
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  const search = url.searchParams.get('q')?.trim() ?? '';
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '200', 10) || 200, 1000);

  const statusFilter = status && ALLOWED_STATUSES.has(status) ? status : null;
  const customerFilter = customerId ? parseInt(customerId, 10) : null;
  const pattern = `%${search}%`;

  const rows = await tsql<InvoiceListRow>`
    SELECT inv.id, inv.invoice_number, inv.document_type,
           inv.sales_order_id, inv.ecommerce_order_id,
           inv.customer_id, inv.customer_name_snap,
           inv.invoice_date, inv.due_date, inv.status,
           inv.subtotal, inv.tax_total, inv.shipping_total, inv.total,
           inv.paid_amount, inv.balance, inv.total_cogs,
           inv.journal_entry_id, je.entry_number AS journal_entry_number,
           inv.posted_at, inv.created_at
    FROM ar_invoices inv
    LEFT JOIN journal_entries je ON je.id = inv.journal_entry_id AND je.tenant_id = inv.tenant_id
    WHERE inv.tenant_id = ${ctx.tenant.id}
      AND (${statusFilter}::text IS NULL OR inv.status = ${statusFilter})
      AND (${customerFilter}::int IS NULL OR inv.customer_id = ${customerFilter})
      AND (${from}::date IS NULL OR inv.invoice_date >= ${from}::date)
      AND (${to}::date IS NULL OR inv.invoice_date <= ${to}::date)
      AND (${search === ''}
           OR inv.invoice_number ILIKE ${pattern}
           OR inv.customer_name_snap ILIKE ${pattern})
    ORDER BY inv.invoice_date DESC, inv.id DESC
    LIMIT ${limit}
  `;

  return NextResponse.json({ ar_invoices: rows, count: rows.length });
});

export const POST = withTenant('ar', async (req, { ctx, tsql }) => {
  const body = await req.json();
  try {
    const result = await createArInvoiceFromSalesOrder(
      { ...body, created_by: ctx.userId.toString() },
      ctx,
      tsql
    );
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    if (err instanceof ArInvoiceError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
});
