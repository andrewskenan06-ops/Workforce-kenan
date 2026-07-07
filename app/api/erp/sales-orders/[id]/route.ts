// Single Sales Order — header + lines (read-only for now).

import { NextResponse } from 'next/server';
import { withTenant, validate } from '@/lib/api/erp';

export const runtime = 'nodejs';

interface SoHeader {
  id: number;
  so_number: string;
  source: string;
  source_display: string | null;
  ecommerce_order_id: number | null;
  ecommerce_order_number: string | null;
  netsuite_id: string | null;
  netsuite_order_number: string | null;
  customer_id: number | null;
  customer_name_snap: string | null;
  customer_email_snap: string | null;
  customer_phone_snap: string | null;
  ecommerce_customer_id: number | null;
  ship_to_name: string | null;
  ship_to_address_line1: string | null;
  ship_to_address_line2: string | null;
  ship_to_city: string | null;
  ship_to_state: string | null;
  ship_to_postal_code: string | null;
  ship_to_delivery_notes: string | null;
  zone_location: string | null;
  bill_to_address_line1: string | null;
  bill_to_city: string | null;
  bill_to_state: string | null;
  bill_to_postal_code: string | null;
  order_date: string;
  requested_date: string | null;
  target_delivery_date: string | null;
  delivery_window_start: string | null;
  delivery_window_end: string | null;
  status: string;
  payment_status: string | null;
  fulfillment_status: string | null;
  subtotal: number;
  tax_total: number;
  shipping_total: number;
  discount_total: number;
  total: number;
  truck_type: string | null;
  pallet_count: number | null;
  total_tsv: number | null;
  memo: string | null;
  dispatch_notes: string | null;
  created_at: string;
}

interface SoLine {
  id: number;
  line_number: number;
  item_id: number | null;
  item_number: string | null;
  item_name: string | null;
  item_name_snap: string | null;
  item_netsuite_id_snap: string | null;
  description: string | null;
  qty_ordered: number;
  qty_fulfilled: number;
  qty_invoiced: number;
  uom_name: string | null;
  unit_price: number;
  extended: number;
  image_url: string | null;
}

function getIdParam(req: Request): number {
  const url = new URL(req.url);
  const segments = url.pathname.split('/').filter(Boolean);
  return parseInt(segments[segments.length - 1], 10);
}

export const GET = withTenant('ar', async (req, { ctx, tsql }) => {
  const id = getIdParam(req);
  validate(Number.isFinite(id), 'invalid id');

  const headers = await tsql<SoHeader>`
    SELECT * FROM erp_sales_orders
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${id}
    LIMIT 1
  `;
  if (headers.length === 0) {
    return NextResponse.json({ error: 'Sales order not found' }, { status: 404 });
  }

  const lines = await tsql<SoLine>`
    SELECT sol.id, sol.line_number, sol.item_id,
           i.item_number, i.name AS item_name,
           sol.item_name_snap, sol.item_netsuite_id_snap, sol.description,
           sol.qty_ordered, sol.qty_fulfilled, sol.qty_invoiced,
           sol.uom_name, sol.unit_price, sol.extended, sol.image_url
    FROM erp_so_lines sol
    LEFT JOIN items i ON i.id = sol.item_id AND i.tenant_id = sol.tenant_id
    WHERE sol.tenant_id = ${ctx.tenant.id} AND sol.so_id = ${id}
    ORDER BY sol.line_number
  `;

  return NextResponse.json({ sales_order: headers[0], lines });
});
