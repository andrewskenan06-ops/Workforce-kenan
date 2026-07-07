// Void item receipt.
//
// POST /api/erp/item-receipts/:id/void  { reason: string }
//
// Thin wrapper around lib/erp/item-receipts.voidItemReceipt. Posts a
// reversing JE, unwinds po_lines.qty_received, and marks the receipt
// voided with the reason and reversing JE id. Blocks if receipt lines
// or landed costs have been consumed by a non-voided vendor bill.
//
// Module gating: 'receiving'.

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';
import { voidItemReceipt, ItemReceiptError } from '@/lib/erp/item-receipts';

export const runtime = 'nodejs';

function getIdParam(req: Request): number {
  const url = new URL(req.url);
  const segments = url.pathname.split('/').filter(Boolean);
  // /api/erp/item-receipts/:id/void → the id is the second-to-last segment
  const idSegment = segments[segments.length - 2];
  return parseInt(idSegment, 10);
}

export const POST = withTenant('receiving', async (req, { ctx, tsql }) => {
  const id = getIdParam(req);
  if (!Number.isFinite(id)) {
    return NextResponse.json({ error: 'invalid id' }, { status: 400 });
  }

  const body = await req.json().catch(() => ({}));
  const reason = typeof body.reason === 'string' ? body.reason : '';

  try {
    const result = await voidItemReceipt({ id, reason }, ctx, tsql);
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof ItemReceiptError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
});
