// Purchase Orders — list + create.
//
// GET  /api/erp/purchase-orders    — filterable list (stays in route)
// POST /api/erp/purchase-orders    — thin wrapper around createPurchaseOrder
//
// Business logic lives in lib/erp/purchase-orders.ts so the CAO agent's
// create_purchase_order tool can share the same code path.

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';
import { createPurchaseOrder, PurchaseOrderError } from '@/lib/erp/purchase-orders';

export const runtime = 'nodejs';

interface POListRow {
  id: number;
  po_number: string;
  vendor_id: number;
  vendor_name: string | null;
  ship_to_location_id: number | null;
  ship_to_location_name: string | null;
  order_date: string;
  expected_date: string | null;
  status: string;
  subtotal: number;
  freight_estimate: number;
  total: number;
  qty_received_total: number;
  qty_billed_total: number;
  created_by: string | null;
  created_at: string;
}

const ALLOWED_LIST_STATUSES = new Set([
  'draft',
  'pending_approval',
  'approved',
  'partially_received',
  'received',
  'closed',
  'cancelled',
]);

export const GET = withTenant('ap', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const status = url.searchParams.get('status');
  const vendorId = url.searchParams.get('vendor_id');
  const fromDate = url.searchParams.get('from');
  const toDate = url.searchParams.get('to');
  const search = url.searchParams.get('q')?.trim() ?? '';
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '200', 10) || 200, 1000);

  const statusFilter = status && ALLOWED_LIST_STATUSES.has(status) ? status : null;
  const vendorFilter = vendorId ? parseInt(vendorId, 10) : null;
  const pattern = `%${search}%`;

  const rows = await tsql<POListRow>`
    SELECT po.id, po.po_number, po.vendor_id,
           v.name AS vendor_name,
           po.ship_to_location_id,
           l.name AS ship_to_location_name,
           po.order_date, po.expected_date, po.status,
           po.subtotal, po.freight_estimate, po.total,
           po.qty_received_total, po.qty_billed_total,
           po.created_by, po.created_at
    FROM purchase_orders po
    LEFT JOIN vendors v   ON v.id = po.vendor_id   AND v.tenant_id = po.tenant_id
    LEFT JOIN locations l ON l.id = po.ship_to_location_id AND l.tenant_id = po.tenant_id
    WHERE po.tenant_id = ${ctx.tenant.id}
      AND (${statusFilter}::text IS NULL OR po.status = ${statusFilter})
      AND (${vendorFilter}::int  IS NULL OR po.vendor_id = ${vendorFilter})
      AND (${fromDate}::date     IS NULL OR po.order_date >= ${fromDate}::date)
      AND (${toDate}::date       IS NULL OR po.order_date <= ${toDate}::date)
      AND (${search === ''}      OR po.po_number ILIKE ${pattern} OR v.name ILIKE ${pattern})
    ORDER BY po.order_date DESC, po.id DESC
    LIMIT ${limit}
  `;

  return NextResponse.json({ purchase_orders: rows, count: rows.length });
});

export const POST = withTenant('ap', async (req, { ctx, tsql }) => {
  const body = await req.json();
  try {
    const result = await createPurchaseOrder(
      { ...body, created_by: ctx.userId.toString() },
      ctx,
      tsql
    );
    return NextResponse.json(
      { id: result.id, po_number: result.po_number },
      { status: 201 }
    );
  } catch (err) {
    if (err instanceof PurchaseOrderError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
});
