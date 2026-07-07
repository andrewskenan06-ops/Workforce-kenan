// Single Inventory Adjustment — header + lines.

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
    SELECT adj.*,
           loc.name          AS location_name,
           loc.code          AS location_code,
           inv.name          AS inventory_account_name,
           vari.name         AS variance_account_name,
           je.entry_number   AS journal_entry_number
    FROM inventory_adjustments adj
    LEFT JOIN locations loc        ON loc.id = adj.location_id             AND loc.tenant_id = adj.tenant_id
    LEFT JOIN gl_accounts inv      ON inv.id = adj.inventory_account_id    AND inv.tenant_id = adj.tenant_id
    LEFT JOIN gl_accounts vari     ON vari.id = adj.variance_account_id    AND vari.tenant_id = adj.tenant_id
    LEFT JOIN journal_entries je   ON je.id = adj.journal_entry_id         AND je.tenant_id = adj.tenant_id
    WHERE adj.tenant_id = ${ctx.tenant.id} AND adj.id = ${id}
    LIMIT 1
  `;
  if (headers.length === 0) {
    return NextResponse.json({ error: 'Inventory adjustment not found' }, { status: 404 });
  }

  const lines = await tsql<Record<string, unknown>>`
    SELECT al.id, al.line_number, al.item_id,
           i.item_number, i.name AS item_name,
           al.item_number_snap, al.item_name_snap,
           al.qty_delta, al.unit_cost, al.extended_cost, al.memo
    FROM inventory_adjustment_lines al
    LEFT JOIN items i ON i.id = al.item_id AND i.tenant_id = al.tenant_id
    WHERE al.tenant_id = ${ctx.tenant.id} AND al.adjustment_id = ${id}
    ORDER BY al.line_number
  `;

  return NextResponse.json({
    adjustment: headers[0],
    lines,
  });
});
