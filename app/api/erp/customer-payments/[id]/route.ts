// Single Customer Payment — header + applications.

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
    SELECT cp.*,
           c.name          AS customer_name,
           ba.name         AS bank_account_name,
           ar.name         AS ar_account_name,
           je.entry_number AS journal_entry_number
    FROM customer_payments cp
    LEFT JOIN customers c         ON c.id = cp.customer_id         AND c.tenant_id = cp.tenant_id
    LEFT JOIN gl_accounts ba      ON ba.id = cp.bank_account_id    AND ba.tenant_id = cp.tenant_id
    LEFT JOIN gl_accounts ar      ON ar.id = cp.ar_account_id      AND ar.tenant_id = cp.tenant_id
    LEFT JOIN journal_entries je  ON je.id = cp.journal_entry_id   AND je.tenant_id = cp.tenant_id
    WHERE cp.tenant_id = ${ctx.tenant.id} AND cp.id = ${id}
    LIMIT 1
  `;
  if (headers.length === 0) {
    return NextResponse.json({ error: 'Customer payment not found' }, { status: 404 });
  }

  const applications = await tsql<Record<string, unknown>>`
    SELECT cpa.id, cpa.invoice_id,
           inv.invoice_number, inv.invoice_date,
           cpa.amount_applied, cpa.discount_taken
    FROM customer_payment_applications cpa
    LEFT JOIN ar_invoices inv ON inv.id = cpa.invoice_id AND inv.tenant_id = cpa.tenant_id
    WHERE cpa.tenant_id = ${ctx.tenant.id} AND cpa.payment_id = ${id}
    ORDER BY cpa.id
  `;

  return NextResponse.json({
    customer_payment: headers[0],
    applications,
  });
});
