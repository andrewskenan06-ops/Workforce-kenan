// Single Inventory Transfer — header + lines.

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

  const headers = await tsql<Record<string, unknown>>`
    SELECT x.*,
           fl.name AS from_location_name,
           fl.code AS from_location_code,
           tl.name AS to_location_name,
           tl.code AS to_location_code
    FROM inventory_transfers x
    LEFT JOIN locations fl ON fl.id = x.from_location_id AND fl.tenant_id = x.tenant_id
    LEFT JOIN locations tl ON tl.id = x.to_location_id   AND tl.tenant_id = x.tenant_id
    WHERE x.tenant_id = ${ctx.tenant.id} AND x.id = ${id}
    LIMIT 1
  `;
  if (headers.length === 0) {
    return NextResponse.json({ error: 'Inventory transfer not found' }, { status: 404 });
  }

  const lines = await tsql<Record<string, unknown>>`
    SELECT xl.id, xl.line_number, xl.item_id,
           i.item_number, i.name AS item_name,
           xl.item_number_snap, xl.item_name_snap,
           xl.qty, xl.unit_cost, xl.extended_cost, xl.memo
    FROM inventory_transfer_lines xl
    LEFT JOIN items i ON i.id = xl.item_id AND i.tenant_id = xl.tenant_id
    WHERE xl.tenant_id = ${ctx.tenant.id} AND xl.transfer_id = ${id}
    ORDER BY xl.line_number
  `;

  return NextResponse.json({
    transfer: headers[0],
    lines,
  });
});
