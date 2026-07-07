// Single Vendor Bill — read-only view (header + lines + JE link).
//
// GET /api/erp/vendor-bills/:id

import { NextResponse } from 'next/server';
import { withTenant, validate } from '@/lib/api/erp';

export const runtime = 'nodejs';

interface BillHeader {
  id: number;
  internal_number: string;
  vendor_bill_number: string | null;
  vendor_id: number;
  vendor_name: string | null;
  bill_date: string;
  due_date: string | null;
  received_date: string | null;
  status: string;
  bill_type: string;
  payment_terms: string | null;
  currency: string;
  subtotal: number;
  tax_total: number;
  freight_total: number;
  total: number;
  paid_amount: number;
  balance: number;
  ap_account_id: number | null;
  ap_account_name: string | null;
  memo: string | null;
  internal_notes: string | null;
  created_by: string | null;
  approved_by: string | null;
  approved_at: string | null;
  posted_at: string | null;
  posted_by: string | null;
  journal_entry_id: number | null;
  journal_entry_number: string | null;
  created_at: string;
}

interface BillLine {
  id: number;
  line_number: number;
  line_type: string;
  item_id: number | null;
  item_number: string | null;
  item_name: string | null;
  po_line_id: number | null;
  po_id: number | null;
  po_number: string | null;
  receipt_line_id: number | null;
  receipt_id: number | null;
  receipt_number: string | null;
  receipt_landed_cost_id: number | null;
  description: string | null;
  qty: number | null;
  unit_cost: number | null;
  extended: number;
  variance_amount: number;
  gl_account_id: number | null;
  gl_account_name: string | null;
}

function getIdParam(req: Request): number {
  const url = new URL(req.url);
  const segments = url.pathname.split('/').filter(Boolean);
  return parseInt(segments[segments.length - 1], 10);
}

export const GET = withTenant('ap', async (req, { ctx, tsql }) => {
  const id = getIdParam(req);
  validate(Number.isFinite(id), 'invalid id');

  const headers = (await tsql<BillHeader>`
    SELECT vb.*,
           v.name           AS vendor_name,
           ap.name          AS ap_account_name,
           je.entry_number  AS journal_entry_number
    FROM vendor_bills vb
    LEFT JOIN vendors v          ON v.id = vb.vendor_id          AND v.tenant_id = vb.tenant_id
    LEFT JOIN gl_accounts ap     ON ap.id = vb.ap_account_id     AND ap.tenant_id = vb.tenant_id
    LEFT JOIN journal_entries je ON je.id = vb.journal_entry_id  AND je.tenant_id = vb.tenant_id
    WHERE vb.tenant_id = ${ctx.tenant.id} AND vb.id = ${id}
    LIMIT 1
  `);
  if (headers.length === 0) {
    return NextResponse.json({ error: 'Vendor bill not found' }, { status: 404 });
  }

  const lines = (await tsql<BillLine>`
    SELECT bl.id, bl.line_number, bl.line_type,
           bl.item_id, i.item_number, i.name AS item_name,
           bl.po_line_id, pl.po_id, po.po_number,
           bl.receipt_line_id, rl.receipt_id, r.receipt_number,
           bl.receipt_landed_cost_id,
           bl.description, bl.qty, bl.unit_cost, bl.extended, bl.variance_amount,
           bl.gl_account_id, ga.name AS gl_account_name
    FROM bill_lines bl
    LEFT JOIN items i             ON i.id = bl.item_id           AND i.tenant_id = bl.tenant_id
    LEFT JOIN po_lines pl         ON pl.id = bl.po_line_id       AND pl.tenant_id = bl.tenant_id
    LEFT JOIN purchase_orders po  ON po.id = pl.po_id            AND po.tenant_id = pl.tenant_id
    LEFT JOIN receipt_lines rl    ON rl.id = bl.receipt_line_id  AND rl.tenant_id = bl.tenant_id
    LEFT JOIN item_receipts r     ON r.id = rl.receipt_id        AND r.tenant_id = rl.tenant_id
    LEFT JOIN gl_accounts ga      ON ga.id = bl.gl_account_id    AND ga.tenant_id = bl.tenant_id
    WHERE bl.tenant_id = ${ctx.tenant.id} AND bl.bill_id = ${id}
    ORDER BY bl.line_number
  `);

  return NextResponse.json({
    vendor_bill: headers[0],
    lines,
  });
});
