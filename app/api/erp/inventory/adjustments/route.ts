// Inventory Adjustments — list + create.
//
// GET  /api/erp/inventory/adjustments  - list
// POST /api/erp/inventory/adjustments  - thin wrapper around createInventoryAdjustment

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';
import { createInventoryAdjustment, InventoryAdjustmentError } from '@/lib/erp/inventory-adjustments';

export const runtime = 'nodejs';

interface AdjustmentListRow {
  id: number;
  adjustment_number: string;
  adjustment_date: string;
  location_id: number;
  location_name: string | null;
  reason: string;
  line_count: number;
  total_cost_impact: number;
  status: string;
  journal_entry_id: number | null;
  journal_entry_number: string | null;
  created_by: string | null;
  created_at: string;
}

export const GET = withTenant('inventory', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  const locationId = url.searchParams.get('location_id');
  const reason = url.searchParams.get('reason');
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '200', 10) || 200, 1000);

  const locFilter = locationId ? parseInt(locationId, 10) : null;

  const rows = await tsql<AdjustmentListRow>`
    SELECT adj.id, adj.adjustment_number, adj.adjustment_date,
           adj.location_id, loc.name AS location_name,
           adj.reason, adj.line_count, adj.total_cost_impact, adj.status,
           adj.journal_entry_id, je.entry_number AS journal_entry_number,
           adj.created_by, adj.created_at
    FROM inventory_adjustments adj
    LEFT JOIN locations loc       ON loc.id = adj.location_id       AND loc.tenant_id = adj.tenant_id
    LEFT JOIN journal_entries je  ON je.id = adj.journal_entry_id   AND je.tenant_id = adj.tenant_id
    WHERE adj.tenant_id = ${ctx.tenant.id}
      AND (${from}::date IS NULL OR adj.adjustment_date >= ${from}::date)
      AND (${to}::date   IS NULL OR adj.adjustment_date <= ${to}::date)
      AND (${locFilter}::int IS NULL OR adj.location_id = ${locFilter})
      AND (${reason}::text IS NULL OR adj.reason = ${reason})
    ORDER BY adj.adjustment_date DESC, adj.id DESC
    LIMIT ${limit}
  `;

  return NextResponse.json({ adjustments: rows, count: rows.length });
});

export const POST = withTenant('inventory', async (req, { ctx, tsql }) => {
  const body = await req.json();
  try {
    const result = await createInventoryAdjustment(
      { ...body, created_by: ctx.userId.toString() },
      ctx,
      tsql
    );
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    if (err instanceof InventoryAdjustmentError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
});
