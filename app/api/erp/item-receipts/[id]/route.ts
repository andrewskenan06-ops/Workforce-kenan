// Single Item Receipt — full view (header + lines + landed costs + allocations + JE).
//
// GET /api/erp/item-receipts/:id
//
// Posted receipts are immutable; there's no PUT here. To reverse a
// receipt, post a void receipt or use the (future) void action that
// posts a reversing JE.

import { NextResponse } from 'next/server';
import { withTenant, validate } from '@/lib/api/erp';

export const runtime = 'nodejs';

interface ReceiptHeader {
  id: number;
  receipt_number: string;
  po_id: number | null;
  po_number: string | null;
  vendor_id: number | null;
  vendor_name: string | null;
  location_id: number | null;
  location_name: string | null;
  receipt_date: string;
  status: string;
  total_item_cost: number;
  total_landed_cost: number;
  total_inventory_cost: number;
  total_weight: number;
  posted_at: string | null;
  posted_by: string | null;
  journal_entry_id: number | null;
  journal_entry_number: string | null;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
  memo: string | null;
  created_by: string | null;
  netsuite_id: string | null;
  created_at: string;
}

interface ReceiptLine {
  id: number;
  line_number: number;
  po_line_id: number | null;
  item_id: number;
  item_number: string | null;
  item_name: string | null;
  qty_received: number;
  unit_cost: number;
  extended_cost: number;
  weight_per_unit: number | null;
  extended_weight: number;
  allocated_landed_cost: number;
  total_inventory_cost: number;
  inventory_account_id: number | null;
  inventory_account_name: string | null;
  gr_ir_account_id: number | null;
  gr_ir_account_name: string | null;
}

interface LandedCostRow {
  id: number;
  cost_type: string;
  truck_type: string | null;
  vendor_id: number | null;
  vendor_name: string | null;
  amount: number;
  allocation_method: string;
  accrual_account_id: number | null;
  accrual_account_name: string | null;
  description: string | null;
}

interface AllocationRow {
  id: number;
  receipt_landed_cost_id: number;
  receipt_line_id: number;
  amount: number;
  basis: number | null;
}

function getIdParam(req: Request): number {
  const url = new URL(req.url);
  const segments = url.pathname.split('/').filter(Boolean);
  return parseInt(segments[segments.length - 1], 10);
}

export const GET = withTenant('receiving', async (req, { ctx, tsql }) => {
  const id = getIdParam(req);
  validate(Number.isFinite(id), 'invalid id');

  const headers = (await tsql<ReceiptHeader>`
    SELECT r.*,
           po.po_number,
           v.name AS vendor_name,
           l.name AS location_name,
           je.entry_number AS journal_entry_number
    FROM item_receipts r
    LEFT JOIN purchase_orders po ON po.id = r.po_id            AND po.tenant_id = r.tenant_id
    LEFT JOIN vendors v          ON v.id = r.vendor_id         AND v.tenant_id = r.tenant_id
    LEFT JOIN locations l        ON l.id = r.location_id       AND l.tenant_id = r.tenant_id
    LEFT JOIN journal_entries je ON je.id = r.journal_entry_id AND je.tenant_id = r.tenant_id
    WHERE r.tenant_id = ${ctx.tenant.id} AND r.id = ${id}
    LIMIT 1
  `);
  if (headers.length === 0) {
    return NextResponse.json({ error: 'Item receipt not found' }, { status: 404 });
  }

  const lines = (await tsql<ReceiptLine>`
    SELECT rl.id, rl.line_number, rl.po_line_id, rl.item_id,
           i.item_number, i.name AS item_name,
           rl.qty_received, rl.unit_cost, rl.extended_cost,
           rl.weight_per_unit, rl.extended_weight,
           rl.allocated_landed_cost, rl.total_inventory_cost,
           rl.inventory_account_id,
           inv.name AS inventory_account_name,
           rl.gr_ir_account_id,
           gr.name AS gr_ir_account_name
    FROM receipt_lines rl
    LEFT JOIN items i        ON i.id = rl.item_id              AND i.tenant_id = rl.tenant_id
    LEFT JOIN gl_accounts inv ON inv.id = rl.inventory_account_id AND inv.tenant_id = rl.tenant_id
    LEFT JOIN gl_accounts gr  ON gr.id = rl.gr_ir_account_id    AND gr.tenant_id = rl.tenant_id
    WHERE rl.tenant_id = ${ctx.tenant.id} AND rl.receipt_id = ${id}
    ORDER BY rl.line_number
  `);

  const landedCosts = (await tsql<LandedCostRow>`
    SELECT rlc.id, rlc.cost_type, rlc.truck_type,
           rlc.vendor_id, v.name AS vendor_name,
           rlc.amount, rlc.allocation_method,
           rlc.accrual_account_id, ac.name AS accrual_account_name,
           rlc.description
    FROM receipt_landed_costs rlc
    LEFT JOIN vendors v        ON v.id = rlc.vendor_id           AND v.tenant_id = rlc.tenant_id
    LEFT JOIN gl_accounts ac   ON ac.id = rlc.accrual_account_id AND ac.tenant_id = rlc.tenant_id
    WHERE rlc.tenant_id = ${ctx.tenant.id} AND rlc.receipt_id = ${id}
    ORDER BY rlc.id
  `);

  const allocations = (await tsql<AllocationRow>`
    SELECT a.id, a.receipt_landed_cost_id, a.receipt_line_id, a.amount, a.basis
    FROM receipt_landed_cost_allocations a
    JOIN receipt_landed_costs rlc ON rlc.id = a.receipt_landed_cost_id AND rlc.tenant_id = a.tenant_id
    WHERE a.tenant_id = ${ctx.tenant.id} AND rlc.receipt_id = ${id}
  `);

  return NextResponse.json({
    item_receipt: headers[0],
    lines,
    landed_costs: landedCosts,
    allocations,
  });
});
