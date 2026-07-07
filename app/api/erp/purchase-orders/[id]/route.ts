// Single Purchase Order — get, update (draft only), approve/cancel.
//
// GET    /api/erp/purchase-orders/:id     — full PO with lines (stays in route)
// PUT    /api/erp/purchase-orders/:id     — thin wrapper around updatePurchaseOrder
// PATCH  /api/erp/purchase-orders/:id     — thin wrapper around transitionPurchaseOrderStatus

import { NextResponse } from 'next/server';
import { withTenant, validate } from '@/lib/api/erp';
import {
  updatePurchaseOrder,
  transitionPurchaseOrderStatus,
  PurchaseOrderError,
  type PoStatusAction,
} from '@/lib/erp/purchase-orders';

export const runtime = 'nodejs';

interface POHeader {
  id: number;
  po_number: string;
  vendor_id: number;
  vendor_name_snap: string | null;
  vendor_address_line1: string | null;
  vendor_address_line2: string | null;
  vendor_city: string | null;
  vendor_state: string | null;
  vendor_postal_code: string | null;
  ship_to_location_id: number | null;
  ship_to_location_name: string | null;
  vendor_name: string | null;
  order_date: string;
  expected_date: string | null;
  status: string;
  payment_terms: string | null;
  currency: string;
  subtotal: number;
  freight_estimate: number;
  tax_total: number;
  total: number;
  qty_received_total: number;
  qty_billed_total: number;
  memo: string | null;
  internal_notes: string | null;
  created_by: string | null;
  approved_by: string | null;
  approved_at: string | null;
  closed_at: string | null;
  cancelled_at: string | null;
  cancelled_reason: string | null;
  netsuite_id: string | null;
  created_at: string;
  updated_at: string;
}

interface POLineRow {
  id: number;
  line_number: number;
  item_id: number | null;
  item_number: string | null;
  item_name: string | null;
  description: string | null;
  qty_ordered: number;
  qty_received: number;
  qty_billed: number;
  unit_cost: number;
  extended: number;
  required_by_date: string | null;
  memo: string | null;
}

function getIdParam(req: Request): number {
  const url = new URL(req.url);
  const segments = url.pathname.split('/').filter(Boolean);
  const id = parseInt(segments[segments.length - 1], 10);
  return Number.isFinite(id) ? id : NaN;
}

export const GET = withTenant('ap', async (req, { ctx, tsql }) => {
  const id = getIdParam(req);
  validate(Number.isFinite(id), 'invalid id');

  const headers = await tsql<POHeader>`
    SELECT po.*,
           v.name AS vendor_name,
           l.name AS ship_to_location_name
    FROM purchase_orders po
    LEFT JOIN vendors v   ON v.id = po.vendor_id          AND v.tenant_id = po.tenant_id
    LEFT JOIN locations l ON l.id = po.ship_to_location_id AND l.tenant_id = po.tenant_id
    WHERE po.tenant_id = ${ctx.tenant.id} AND po.id = ${id}
    LIMIT 1
  `;

  if (headers.length === 0) {
    return NextResponse.json({ error: 'Purchase order not found' }, { status: 404 });
  }

  const lines = await tsql<POLineRow>`
    SELECT pl.id, pl.line_number, pl.item_id,
           i.item_number, i.name AS item_name,
           pl.description, pl.qty_ordered, pl.qty_received, pl.qty_billed,
           pl.unit_cost, pl.extended, pl.required_by_date, pl.memo
    FROM po_lines pl
    LEFT JOIN items i ON i.id = pl.item_id AND i.tenant_id = pl.tenant_id
    WHERE pl.tenant_id = ${ctx.tenant.id} AND pl.po_id = ${id}
    ORDER BY pl.line_number
  `;

  return NextResponse.json({ purchase_order: headers[0], lines });
});

export const PUT = withTenant('ap', async (req, { ctx, tsql }) => {
  const id = getIdParam(req);
  validate(Number.isFinite(id), 'invalid id');

  const body = await req.json();
  try {
    await updatePurchaseOrder(id, body, ctx, tsql);
    return NextResponse.json({ id });
  } catch (err) {
    if (err instanceof PurchaseOrderError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
});

export const PATCH = withTenant('ap', async (req, { ctx, tsql }) => {
  const id = getIdParam(req);
  validate(Number.isFinite(id), 'invalid id');

  const body = await req.json();
  const action = body.action as PoStatusAction | undefined;
  if (action !== 'approve' && action !== 'cancel') {
    return NextResponse.json({ error: 'action must be approve or cancel' }, { status: 400 });
  }

  try {
    const result = await transitionPurchaseOrderStatus(
      id,
      action,
      body.reason ?? null,
      ctx,
      tsql
    );
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof PurchaseOrderError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
});
