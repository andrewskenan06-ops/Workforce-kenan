// Trigger a pull from the ecommerce DB into the ERP sales_orders table.
//
// POST /api/erp/bridge/ecommerce/pull
//   body: { since?: ISO-timestamp, limit?: number }
//
// Thin wrapper around lib/erp/ecommerce-bridge.ts#pullEcommerceOrders.
// Module gating: 'ar' (bridge feeds sales orders which are AR-side).

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';
import { pullEcommerceOrders } from '@/lib/erp/ecommerce-bridge';

export const runtime = 'nodejs';
// This route can run longer than default (upsert loop over many orders)
export const maxDuration = 60;

export const POST = withTenant('ar', async (req, { ctx, tsql }) => {
  let body: { since?: string; limit?: number } = {};
  try {
    body = await req.json();
  } catch {
    // empty body is fine
  }

  try {
    const result = await pullEcommerceOrders(ctx, tsql, {
      since: body.since ?? null,
      limit: body.limit,
      triggered_by: ctx.userId.toString(),
    });
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Pull failed';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
});
