// Inventory Transfers — list + create.
//
// GET  /api/erp/inventory/transfers  - list
// POST /api/erp/inventory/transfers  - thin wrapper around createInventoryTransfer

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';
import { createInventoryTransfer, InventoryTransferError } from '@/lib/erp/inventory-transfers';

export const runtime = 'nodejs';

interface TransferListRow {
  id: number;
  transfer_number: string;
  transfer_date: string;
  from_location_id: number;
  from_location_name: string | null;
  to_location_id: number;
  to_location_name: string | null;
  line_count: number;
  total_cost: number;
  status: string;
  reference_number: string | null;
  created_by: string | null;
  created_at: string;
}

export const GET = withTenant('inventory', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  const fromLoc = url.searchParams.get('from_location_id');
  const toLoc = url.searchParams.get('to_location_id');
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '200', 10) || 200, 1000);

  const fromLocFilter = fromLoc ? parseInt(fromLoc, 10) : null;
  const toLocFilter = toLoc ? parseInt(toLoc, 10) : null;

  const rows = await tsql<TransferListRow>`
    SELECT x.id, x.transfer_number, x.transfer_date,
           x.from_location_id, fl.name AS from_location_name,
           x.to_location_id,   tl.name AS to_location_name,
           x.line_count, x.total_cost, x.status,
           x.reference_number, x.created_by, x.created_at
    FROM inventory_transfers x
    LEFT JOIN locations fl ON fl.id = x.from_location_id AND fl.tenant_id = x.tenant_id
    LEFT JOIN locations tl ON tl.id = x.to_location_id   AND tl.tenant_id = x.tenant_id
    WHERE x.tenant_id = ${ctx.tenant.id}
      AND (${from}::date IS NULL OR x.transfer_date >= ${from}::date)
      AND (${to}::date   IS NULL OR x.transfer_date <= ${to}::date)
      AND (${fromLocFilter}::int IS NULL OR x.from_location_id = ${fromLocFilter})
      AND (${toLocFilter}::int IS NULL OR x.to_location_id = ${toLocFilter})
    ORDER BY x.transfer_date DESC, x.id DESC
    LIMIT ${limit}
  `;

  return NextResponse.json({ transfers: rows, count: rows.length });
});

export const POST = withTenant('inventory', async (req, { ctx, tsql }) => {
  const body = await req.json();
  try {
    const result = await createInventoryTransfer(
      { ...body, created_by: ctx.userId.toString() },
      ctx,
      tsql
    );
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    if (err instanceof InventoryTransferError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
});
