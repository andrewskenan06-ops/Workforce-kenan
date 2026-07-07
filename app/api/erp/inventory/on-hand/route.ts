// Inventory on-hand — sums inventory_movements by (item, location).
//
// GET /api/erp/inventory/on-hand
//   ?item_id=N    — filter to one item
//   ?location_id=N — filter to one location
//   ?q=text       — fuzzy match item_number or name
//   ?include_zero=1 — include lines where on-hand rolls to zero
//   ?limit=N      — default 500, max 2000
//
// Returns one row per (item_id, location_id) with the sum of qty and
// extended_cost across all inventory_movements rows. Zero-sum rows are
// omitted by default so on-hand reports only show live inventory.
//
// Module gating: 'inventory'.

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';

export const runtime = 'nodejs';

interface OnHandRow {
  item_id: number;
  item_number: string | null;
  item_name: string | null;
  location_id: number | null;
  location_code: string | null;
  location_name: string | null;
  on_hand_qty: number;
  on_hand_value: number;
  avg_unit_cost: number;
  movement_count: number;
  last_movement_at: string | null;
}

export const GET = withTenant('inventory', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const itemIdStr = url.searchParams.get('item_id');
  const locationIdStr = url.searchParams.get('location_id');
  const search = url.searchParams.get('q')?.trim() ?? '';
  const includeZero = url.searchParams.get('include_zero') === '1';
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '500', 10) || 500, 2000);

  const itemFilter = itemIdStr ? parseInt(itemIdStr, 10) : null;
  const locationFilter = locationIdStr ? parseInt(locationIdStr, 10) : null;
  const pattern = `%${search}%`;

  const rows = await tsql<OnHandRow>`
    SELECT
      im.item_id,
      i.item_number,
      i.name                                      AS item_name,
      im.location_id,
      l.code                                      AS location_code,
      l.name                                      AS location_name,
      SUM(im.qty)::numeric                        AS on_hand_qty,
      SUM(im.extended_cost)::numeric              AS on_hand_value,
      CASE WHEN SUM(im.qty) > 0
           THEN SUM(im.extended_cost) / SUM(im.qty)
           ELSE 0
      END                                         AS avg_unit_cost,
      COUNT(*)::int                               AS movement_count,
      MAX(im.created_at)                          AS last_movement_at
    FROM inventory_movements im
    LEFT JOIN items     i ON i.id = im.item_id     AND i.tenant_id = im.tenant_id
    LEFT JOIN locations l ON l.id = im.location_id AND l.tenant_id = im.tenant_id
    WHERE im.tenant_id = ${ctx.tenant.id}
      AND (${itemFilter}::int    IS NULL OR im.item_id     = ${itemFilter})
      AND (${locationFilter}::int IS NULL OR im.location_id = ${locationFilter})
      AND (${search === ''} OR i.item_number ILIKE ${pattern} OR i.name ILIKE ${pattern})
    GROUP BY im.item_id, i.item_number, i.name, im.location_id, l.code, l.name
    HAVING ${includeZero} OR SUM(im.qty) <> 0
    ORDER BY i.item_number NULLS LAST, l.code NULLS LAST
    LIMIT ${limit}
  `;

  // Roll up totals for the response header
  const totalValue = rows.reduce((s, r) => s + Number(r.on_hand_value ?? 0), 0);

  return NextResponse.json({
    on_hand: rows,
    count: rows.length,
    total_value: Math.round(totalValue * 100) / 100,
  });
});
