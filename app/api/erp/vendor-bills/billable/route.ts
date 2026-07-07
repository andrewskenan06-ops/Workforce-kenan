// Billable lookup endpoint — finds open receipt lines and landed cost
// rows that haven't been billed yet, scoped to a vendor.
//
// GET /api/erp/vendor-bills/billable?vendor_id=N
//
// Returns two arrays:
//   - item_lines: receipt_lines whose extended_cost is greater than the
//     sum of bill_lines posted against them. Used for "item bills" — the
//     classic 3-way match (PO ← Receipt ← Bill clears GR/IR Clearing).
//   - landed_costs: receipt_landed_costs whose `bill_id` is null AND
//     whose `vendor_id` matches the queried vendor (carriers are often
//     different vendors than the item supplier). Used for "freight bills"
//     that clear the Landed Cost Accrual.
//
// Module gating: 'ap'.

import { NextResponse } from 'next/server';
import { withTenant, validate } from '@/lib/api/erp';

export const runtime = 'nodejs';

interface BillableItemLine {
  receipt_line_id: number;
  receipt_id: number;
  receipt_number: string;
  receipt_date: string;
  po_id: number | null;
  po_number: string | null;
  po_line_id: number | null;
  item_id: number;
  item_number: string | null;
  item_name: string | null;
  qty_received: number;
  unit_cost: number;
  extended_cost: number;
  billed_amount: number;
  billable_amount: number;
  gr_ir_account_id: number | null;
  inventory_account_id: number | null;
  po_unit_cost: number | null;
}

interface BillableLandedCost {
  receipt_landed_cost_id: number;
  receipt_id: number;
  receipt_number: string;
  receipt_date: string;
  cost_type: string;
  truck_type: string | null;
  amount: number;
  description: string | null;
  accrual_account_id: number | null;
  accrual_account_name: string | null;
}

export const GET = withTenant('ap', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const vendorIdStr = url.searchParams.get('vendor_id');
  validate(vendorIdStr && Number.isFinite(parseInt(vendorIdStr, 10)), 'vendor_id is required');
  const vendorId = parseInt(vendorIdStr!, 10);

  // 1. Item lines that still have billable amount remaining.
  // Filters to receipts where the receipt's vendor matches (so item-vendor
  // bills only show their own items).
  const itemLines = (await tsql<BillableItemLine>`
    SELECT
      rl.id                                             AS receipt_line_id,
      r.id                                              AS receipt_id,
      r.receipt_number,
      r.receipt_date,
      r.po_id,
      po.po_number,
      rl.po_line_id,
      rl.item_id,
      i.item_number,
      i.name                                            AS item_name,
      rl.qty_received,
      rl.unit_cost,
      rl.extended_cost,
      COALESCE(SUM(bl.extended), 0)                     AS billed_amount,
      rl.extended_cost - COALESCE(SUM(bl.extended), 0)  AS billable_amount,
      rl.gr_ir_account_id,
      rl.inventory_account_id,
      pl.unit_cost                                      AS po_unit_cost
    FROM receipt_lines rl
    JOIN item_receipts r        ON r.id = rl.receipt_id            AND r.tenant_id = rl.tenant_id
    LEFT JOIN purchase_orders po ON po.id = r.po_id                AND po.tenant_id = r.tenant_id
    LEFT JOIN po_lines pl       ON pl.id = rl.po_line_id           AND pl.tenant_id = rl.tenant_id
    LEFT JOIN items i           ON i.id = rl.item_id               AND i.tenant_id = rl.tenant_id
    LEFT JOIN bill_lines bl     ON bl.receipt_line_id = rl.id      AND bl.tenant_id = rl.tenant_id
    LEFT JOIN vendor_bills vb   ON vb.id = bl.bill_id              AND vb.tenant_id = bl.tenant_id AND vb.status != 'voided'
    WHERE rl.tenant_id = ${ctx.tenant.id}
      AND r.status = 'posted'
      AND r.vendor_id = ${vendorId}
    GROUP BY rl.id, r.id, r.receipt_number, r.receipt_date, r.po_id, po.po_number,
             rl.po_line_id, rl.item_id, i.item_number, i.name, rl.qty_received,
             rl.unit_cost, rl.extended_cost, rl.gr_ir_account_id, rl.inventory_account_id, pl.unit_cost
    HAVING rl.extended_cost - COALESCE(SUM(bl.extended), 0) > 0.001
    ORDER BY r.receipt_date DESC, rl.id
  `);

  // 2. Landed cost rows for this vendor (carriers) that aren't yet linked
  // to a bill. The bill_id column on receipt_landed_costs is what tracks
  // "this freight has been billed".
  const landedCosts = (await tsql<BillableLandedCost>`
    SELECT
      rlc.id                AS receipt_landed_cost_id,
      r.id                  AS receipt_id,
      r.receipt_number,
      r.receipt_date,
      rlc.cost_type,
      rlc.truck_type,
      rlc.amount,
      rlc.description,
      rlc.accrual_account_id,
      ac.name               AS accrual_account_name
    FROM receipt_landed_costs rlc
    JOIN item_receipts r       ON r.id = rlc.receipt_id            AND r.tenant_id = rlc.tenant_id
    LEFT JOIN gl_accounts ac   ON ac.id = rlc.accrual_account_id   AND ac.tenant_id = rlc.tenant_id
    WHERE rlc.tenant_id = ${ctx.tenant.id}
      AND rlc.vendor_id = ${vendorId}
      AND rlc.bill_id IS NULL
      AND r.status = 'posted'
    ORDER BY r.receipt_date DESC, rlc.id
  `);

  return NextResponse.json({
    item_lines: itemLines,
    landed_costs: landedCosts,
  });
});
