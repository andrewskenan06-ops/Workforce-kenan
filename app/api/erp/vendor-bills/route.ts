// Vendor Bills — list + create + post.
//
// GET   /api/erp/vendor-bills   — list (filterable by status, vendor)
// POST  /api/erp/vendor-bills   — create + post in one step
//
// Business logic lives in lib/erp/vendor-bills.ts so the CAO agent's
// create_vendor_bill tool can share the same code path. This route is
// a thin wrapper that parses the request, calls createVendorBill, and
// maps VendorBillError to an HTTP status.
//
// Module gating: 'ap'.

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';
import { createVendorBill, VendorBillError } from '@/lib/erp/vendor-bills';

export const runtime = 'nodejs';

interface BillListRow {
  id: number;
  internal_number: string;
  vendor_bill_number: string | null;
  vendor_id: number;
  vendor_name: string | null;
  bill_date: string;
  due_date: string | null;
  status: string;
  bill_type: string;
  subtotal: number;
  tax_total: number;
  freight_total: number;
  total: number;
  paid_amount: number;
  balance: number;
  posted_at: string | null;
  journal_entry_id: number | null;
  journal_entry_number: string | null;
  created_at: string;
}

export const GET = withTenant('ap', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const status = url.searchParams.get('status');
  const vendorId = url.searchParams.get('vendor_id');
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '200', 10) || 200, 1000);

  const statusFilter =
    status && ['draft', 'pending_approval', 'open', 'partial', 'paid', 'voided'].includes(status)
      ? status
      : null;
  const vendorFilter = vendorId ? parseInt(vendorId, 10) : null;

  const rows = await tsql<BillListRow>`
    SELECT vb.id, vb.internal_number, vb.vendor_bill_number,
           vb.vendor_id, v.name AS vendor_name,
           vb.bill_date, vb.due_date,
           vb.status, vb.bill_type,
           vb.subtotal, vb.tax_total, vb.freight_total, vb.total,
           vb.paid_amount, vb.balance,
           vb.posted_at, vb.journal_entry_id,
           je.entry_number AS journal_entry_number,
           vb.created_at
    FROM vendor_bills vb
    LEFT JOIN vendors v          ON v.id = vb.vendor_id          AND v.tenant_id = vb.tenant_id
    LEFT JOIN journal_entries je ON je.id = vb.journal_entry_id  AND je.tenant_id = vb.tenant_id
    WHERE vb.tenant_id = ${ctx.tenant.id}
      AND (${statusFilter}::text IS NULL OR vb.status = ${statusFilter})
      AND (${vendorFilter}::int  IS NULL OR vb.vendor_id = ${vendorFilter})
    ORDER BY vb.bill_date DESC, vb.id DESC
    LIMIT ${limit}
  `;

  return NextResponse.json({ vendor_bills: rows, count: rows.length });
});

export const POST = withTenant('ap', async (req, { ctx, tsql }) => {
  const body = await req.json();
  try {
    const result = await createVendorBill(
      { ...body, created_by: ctx.userId.toString() },
      ctx,
      tsql
    );
    return NextResponse.json(
      {
        id: result.id,
        internal_number: result.internal_number,
        journal_entry_id: result.journal_entry_id,
        journal_entry_number: result.journal_entry_number,
        total: result.total,
        variance_total: result.variance_total,
      },
      { status: 201 }
    );
  } catch (err) {
    if (err instanceof VendorBillError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
});
