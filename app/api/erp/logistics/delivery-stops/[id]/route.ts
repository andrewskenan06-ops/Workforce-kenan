// Single delivery stop — full detail.

import { NextResponse } from 'next/server';
import { withTenant, validate } from '@/lib/api/erp';

export const runtime = 'nodejs';

function getIdParam(req: Request): number {
  const url = new URL(req.url);
  const segments = url.pathname.split('/').filter(Boolean);
  return parseInt(segments[segments.length - 1], 10);
}

export const GET = withTenant('inventory', async (req, { ctx, tsql }) => {
  const id = getIdParam(req);
  validate(Number.isFinite(id), 'invalid id');

  const rows = await tsql<Record<string, unknown>>`
    SELECT ds.*,
           so.so_number, so.status AS so_status,
           r.route_number,
           tr.truck_number, tr.name AS truck_name,
           tt.code AS truck_type_code, tt.name AS truck_type_name,
           z.zone, z.single_axle_rate, z.tandem_axle_rate, z.flatbed_rate,
           inv.invoice_number
    FROM delivery_stops ds
    LEFT JOIN erp_sales_orders so ON so.id = ds.sales_order_id AND so.tenant_id = ds.tenant_id
    LEFT JOIN routes r            ON r.id  = ds.route_id       AND r.tenant_id  = ds.tenant_id
    LEFT JOIN trucks tr           ON tr.id = ds.truck_id       AND tr.tenant_id = ds.tenant_id
    LEFT JOIN truck_types tt      ON tt.id = tr.truck_type_id  AND tt.tenant_id = ds.tenant_id
    LEFT JOIN shipping_zones z    ON z.id  = ds.zone_id        AND z.tenant_id  = ds.tenant_id
    LEFT JOIN ar_invoices inv     ON inv.id = ds.invoice_id    AND inv.tenant_id = ds.tenant_id
    WHERE ds.tenant_id = ${ctx.tenant.id} AND ds.id = ${id}
    LIMIT 1
  `;
  if (rows.length === 0) {
    return NextResponse.json({ error: 'Delivery stop not found' }, { status: 404 });
  }
  return NextResponse.json({ delivery_stop: rows[0] });
});
