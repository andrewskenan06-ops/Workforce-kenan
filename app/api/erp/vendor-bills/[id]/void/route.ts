// Void vendor bill.
//
// POST /api/erp/vendor-bills/:id/void  { reason: string }
//
// Thin wrapper around lib/erp/vendor-bills.voidVendorBill. Posts a
// reversing JE, unwinds po_lines.qty_billed, unlinks receipt_landed_costs
// so they're billable again, and marks the bill voided. Blocks if any
// non-voided bill_payments have been applied.
//
// Module gating: 'ap'.

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';
import { voidVendorBill, VendorBillError } from '@/lib/erp/vendor-bills';

export const runtime = 'nodejs';

function getIdParam(req: Request): number {
  const url = new URL(req.url);
  const segments = url.pathname.split('/').filter(Boolean);
  // /api/erp/vendor-bills/:id/void → the id is the second-to-last segment
  const idSegment = segments[segments.length - 2];
  return parseInt(idSegment, 10);
}

export const POST = withTenant('ap', async (req, { ctx, tsql }) => {
  const id = getIdParam(req);
  if (!Number.isFinite(id)) {
    return NextResponse.json({ error: 'invalid id' }, { status: 400 });
  }

  const body = await req.json().catch(() => ({}));
  const reason = typeof body.reason === 'string' ? body.reason : '';

  try {
    const result = await voidVendorBill({ id, reason }, ctx, tsql);
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof VendorBillError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
});
