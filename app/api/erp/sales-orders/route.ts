// Sales Orders — list + create (native, not ecommerce bridge).
//
// GET  /api/erp/sales-orders    — filterable list
// POST /api/erp/sales-orders    — thin wrapper around createSalesOrder
//
// Business logic lives in lib/erp/sales-orders.ts.

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';
import { createSalesOrder, SalesOrderError } from '@/lib/erp/sales-orders';

export const runtime = 'nodejs';

interface SOListRow {
  id: number;
  so_number: string;
  source: string;
  source_display: string | null;
  ecommerce_order_id: number | null;
  ecommerce_order_number: string | null;
  netsuite_order_number: string | null;
  customer_name_snap: string | null;
  ship_to_city: string | null;
  ship_to_state: string | null;
  order_date: string;
  status: string;
  payment_status: string | null;
  fulfillment_status: string | null;
  subtotal: number;
  shipping_total: number;
  total: number;
  truck_type: string | null;
  created_at: string;
}

const ALLOWED_STATUSES = new Set([
  'draft',
  'approved',
  'released',
  'partial',
  'fulfilled',
  'invoiced',
  'closed',
  'cancelled',
]);

const ALLOWED_SOURCES = new Set([
  'manual',
  'website',
  'phone',
  'in_store',
  'self_checkout',
  'agent',
  'netsuite',
  'ecommerce_bridge',
]);

export const GET = withTenant('ar', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const status = url.searchParams.get('status');
  const source = url.searchParams.get('source');
  const search = url.searchParams.get('q')?.trim() ?? '';
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '200', 10) || 200, 1000);

  const statusFilter = status && ALLOWED_STATUSES.has(status) ? status : null;
  const sourceFilter = source && ALLOWED_SOURCES.has(source) ? source : null;
  const pattern = `%${search}%`;

  const rows = await tsql<SOListRow>`
    SELECT id, so_number, source, source_display,
           ecommerce_order_id, ecommerce_order_number, netsuite_order_number,
           customer_name_snap, ship_to_city, ship_to_state,
           order_date, status, payment_status, fulfillment_status,
           subtotal, shipping_total, total,
           truck_type, created_at
    FROM erp_sales_orders
    WHERE tenant_id = ${ctx.tenant.id}
      AND (${statusFilter}::text IS NULL OR status = ${statusFilter})
      AND (${sourceFilter}::text IS NULL OR source = ${sourceFilter})
      AND (${search === ''}
           OR so_number ILIKE ${pattern}
           OR customer_name_snap ILIKE ${pattern}
           OR ecommerce_order_number ILIKE ${pattern}
           OR netsuite_order_number ILIKE ${pattern})
    ORDER BY order_date DESC, id DESC
    LIMIT ${limit}
  `;

  return NextResponse.json({ sales_orders: rows, count: rows.length });
});

export const POST = withTenant('ar', async (req, { ctx, tsql }) => {
  const body = await req.json();
  try {
    const result = await createSalesOrder(
      { ...body, created_by: ctx.userId.toString() },
      ctx,
      tsql
    );
    return NextResponse.json(
      { id: result.id, so_number: result.so_number },
      { status: 201 }
    );
  } catch (err) {
    if (err instanceof SalesOrderError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
});
