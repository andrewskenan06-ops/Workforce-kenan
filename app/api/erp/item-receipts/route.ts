// Item Receipts — list + create.
//
// GET  /api/erp/item-receipts    — filterable list (stays in route)
// POST /api/erp/item-receipts    — thin wrapper around createItemReceipt
//
// Business logic lives in lib/erp/item-receipts.ts so the CAO agent's
// create_item_receipt tool can share the same code path.

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';
import { createItemReceipt, ItemReceiptError } from '@/lib/erp/item-receipts';

export const runtime = 'nodejs';

interface ReceiptListRow {
  id: number;
  receipt_number: string;
  po_id: number | null;
  po_number: string | null;
  vendor_id: number | null;
  vendor_name: string | null;
  location_id: number | null;
  location_name: string | null;
  receipt_date: string;
  status: string;
  total_item_cost: number;
  total_landed_cost: number;
  total_inventory_cost: number;
  total_weight: number;
  posted_at: string | null;
  created_by: string | null;
  created_at: string;
}

const ALLOWED_LIST_STATUSES = new Set(['draft', 'posted', 'voided']);

export const GET = withTenant('receiving', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const status = url.searchParams.get('status');
  const poId = url.searchParams.get('po_id');
  const vendorId = url.searchParams.get('vendor_id');
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '200', 10) || 200, 1000);

  const statusFilter = status && ALLOWED_LIST_STATUSES.has(status) ? status : null;
  const poFilter = poId ? parseInt(poId, 10) : null;
  const vendorFilter = vendorId ? parseInt(vendorId, 10) : null;

  const rows = await tsql<ReceiptListRow>`
    SELECT r.id, r.receipt_number, r.po_id,
           po.po_number,
           r.vendor_id, v.name AS vendor_name,
           r.location_id, l.name AS location_name,
           r.receipt_date, r.status,
           r.total_item_cost, r.total_landed_cost, r.total_inventory_cost, r.total_weight,
           r.posted_at, r.created_by, r.created_at
    FROM item_receipts r
    LEFT JOIN purchase_orders po ON po.id = r.po_id      AND po.tenant_id = r.tenant_id
    LEFT JOIN vendors v          ON v.id = r.vendor_id   AND v.tenant_id = r.tenant_id
    LEFT JOIN locations l        ON l.id = r.location_id AND l.tenant_id = r.tenant_id
    WHERE r.tenant_id = ${ctx.tenant.id}
      AND (${statusFilter}::text IS NULL OR r.status = ${statusFilter})
      AND (${poFilter}::int      IS NULL OR r.po_id = ${poFilter})
      AND (${vendorFilter}::int  IS NULL OR r.vendor_id = ${vendorFilter})
    ORDER BY r.receipt_date DESC, r.id DESC
    LIMIT ${limit}
  `;

  return NextResponse.json({ item_receipts: rows, count: rows.length });
});

export const POST = withTenant('receiving', async (req, { ctx, tsql }) => {
  const body = await req.json();
  try {
    const result = await createItemReceipt(
      { ...body, created_by: ctx.userId.toString() },
      ctx,
      tsql
    );
    return NextResponse.json(
      {
        id: result.id,
        receipt_number: result.receipt_number,
        journal_entry_id: result.journal_entry_id,
        journal_entry_number: result.journal_entry_number,
        po_status: result.po_status,
        warnings: result.warnings,
      },
      { status: 201 }
    );
  } catch (err) {
    if (err instanceof ItemReceiptError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
});
