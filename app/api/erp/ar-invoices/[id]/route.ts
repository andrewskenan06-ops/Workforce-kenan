// Single AR Invoice — full detail with lines.

import { NextResponse } from 'next/server';
import { withTenant, validate } from '@/lib/api/erp';

export const runtime = 'nodejs';

function getIdParam(req: Request): number {
  const url = new URL(req.url);
  const segments = url.pathname.split('/').filter(Boolean);
  return parseInt(segments[segments.length - 1], 10);
}

export const GET = withTenant('ar', async (req, { ctx, tsql }) => {
  const id = getIdParam(req);
  validate(Number.isFinite(id), 'invalid id');

  const headers = await tsql<Record<string, unknown>>`
    SELECT inv.*,
           je.entry_number AS journal_entry_number,
           ar.name         AS ar_account_name,
           so.so_number    AS sales_order_number
    FROM ar_invoices inv
    LEFT JOIN journal_entries je  ON je.id = inv.journal_entry_id AND je.tenant_id = inv.tenant_id
    LEFT JOIN gl_accounts ar      ON ar.id = inv.ar_account_id    AND ar.tenant_id = inv.tenant_id
    LEFT JOIN erp_sales_orders so ON so.id = inv.sales_order_id   AND so.tenant_id = inv.tenant_id
    WHERE inv.tenant_id = ${ctx.tenant.id} AND inv.id = ${id}
    LIMIT 1
  `;
  if (headers.length === 0) {
    return NextResponse.json({ error: 'AR invoice not found' }, { status: 404 });
  }

  const lines = await tsql<Record<string, unknown>>`
    SELECT ail.id, ail.line_number, ail.item_id,
           i.item_number, i.name AS item_name,
           ail.item_name_snap, ail.item_netsuite_id_snap, ail.description,
           ail.qty, ail.uom_name,
           ail.unit_price, ail.extended, ail.tax_amount, ail.discount_amount,
           ail.unit_cost, ail.extended_cost,
           rev.name AS revenue_account_name,
           cogs.name AS cogs_account_name
    FROM ar_invoice_lines ail
    LEFT JOIN items i             ON i.id = ail.item_id                AND i.tenant_id = ail.tenant_id
    LEFT JOIN gl_accounts rev     ON rev.id = ail.revenue_account_id   AND rev.tenant_id = ail.tenant_id
    LEFT JOIN gl_accounts cogs    ON cogs.id = ail.cogs_account_id     AND cogs.tenant_id = ail.tenant_id
    WHERE ail.tenant_id = ${ctx.tenant.id} AND ail.invoice_id = ${id}
    ORDER BY ail.line_number
  `;

  const payments = await tsql<Record<string, unknown>>`
    SELECT cpa.amount_applied, cpa.discount_taken,
           cp.id AS payment_id, cp.payment_number, cp.payment_date, cp.payment_method
    FROM customer_payment_applications cpa
    JOIN customer_payments cp ON cp.id = cpa.payment_id AND cp.tenant_id = cpa.tenant_id
    WHERE cpa.tenant_id = ${ctx.tenant.id} AND cpa.invoice_id = ${id}
    ORDER BY cp.payment_date DESC
  `;

  return NextResponse.json({
    ar_invoice: headers[0],
    lines,
    payments,
  });
});
