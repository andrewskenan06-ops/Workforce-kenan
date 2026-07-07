// Inventory movements — raw audit trail for a given item (or everything).
//
// GET /api/erp/inventory/movements
//   ?item_id=N          — recommended, scopes the result set
//   ?location_id=N      — optional filter
//   ?source_type=X      — 'item_receipt', 'item_receipt_void', etc.
//   ?from_date=YYYY-MM-DD
//   ?to_date=YYYY-MM-DD
//   ?limit=N            — default 200, max 2000
//
// Use this to answer "why is this item's on-hand X" — the sum of the
// returned rows' qty = the filtered on-hand.
//
// Module gating: 'inventory'.

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';

export const runtime = 'nodejs';

interface MovementRow {
  id: number;
  item_id: number;
  item_number: string | null;
  item_name: string | null;
  location_id: number | null;
  location_code: string | null;
  movement_date: string;
  movement_type: string;
  source_type: string | null;
  source_id: number | null;
  source_line_id: number | null;
  qty: number;
  unit_cost: number | null;
  extended_cost: number | null;
  memo: string | null;
  created_by: string | null;
  created_at: string;
}

export const GET = withTenant('inventory', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const itemIdStr = url.searchParams.get('item_id');
  const locationIdStr = url.searchParams.get('location_id');
  const sourceType = url.searchParams.get('source_type');
  const fromDate = url.searchParams.get('from_date');
  const toDate = url.searchParams.get('to_date');
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '200', 10) || 200, 2000);

  const itemFilter = itemIdStr ? parseInt(itemIdStr, 10) : null;
  const locationFilter = locationIdStr ? parseInt(locationIdStr, 10) : null;

  const rows = await tsql<MovementRow>`
    SELECT
      im.id, im.item_id, i.item_number, i.name AS item_name,
      im.location_id, l.code AS location_code,
      im.movement_date, im.movement_type,
      im.source_type, im.source_id, im.source_line_id,
      im.qty, im.unit_cost, im.extended_cost,
      im.memo, im.created_by, im.created_at
    FROM inventory_movements im
    LEFT JOIN items     i ON i.id = im.item_id     AND i.tenant_id = im.tenant_id
    LEFT JOIN locations l ON l.id = im.location_id AND l.tenant_id = im.tenant_id
    WHERE im.tenant_id = ${ctx.tenant.id}
      AND (${itemFilter}::int    IS NULL OR im.item_id     = ${itemFilter})
      AND (${locationFilter}::int IS NULL OR im.location_id = ${locationFilter})
      AND (${sourceType}::text   IS NULL OR im.source_type = ${sourceType})
      AND (${fromDate}::date     IS NULL OR im.movement_date >= ${fromDate}::date)
      AND (${toDate}::date       IS NULL OR im.movement_date <= ${toDate}::date)
    ORDER BY im.movement_date DESC, im.id DESC
    LIMIT ${limit}
  `;

  return NextResponse.json({ movements: rows, count: rows.length });
});
