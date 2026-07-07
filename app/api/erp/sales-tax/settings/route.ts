// Sales tax filing settings — per-tenant identity, address, and ACH block
// that feed the ST-3 XML header + payment section.
//
// GET  /api/erp/sales-tax/settings  -> current tenants.settings.sales_tax
// PUT  /api/erp/sales-tax/settings  -> merge new values
//
// Stored in plaintext on tenants.settings because GTC receives the routing +
// account numbers in plaintext XML anyway. When we migrate to encrypted
// tenant_integrations (integration_key='ga_gtc'), swap the read/write here.

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';
import { sql } from '@/lib/db';

export const runtime = 'nodejs';

interface SalesTaxSettings {
  stn?: string;
  name?: string;
  address1?: string;
  address2?: string;
  notification_email?: string;
  is_master?: boolean;
  is_amended?: boolean;
  pre_paid_local_sumf?: number;
  excess_tax?: number;
  total_vendors_comp?: number;
  previous_pre_paid?: number;
  current_pre_paid?: number;
  software_vendor?: string;
  software_product?: string;
  payment?: {
    routing_number?: string;
    account_number?: string;
    account_type?: 'C' | 'S';
    payment_date?: string;
  };
}

export const GET = withTenant('ar', async (_req, { ctx }) => {
  const settings = (ctx.tenant.settings ?? {}) as Record<string, unknown>;
  const st = (settings.sales_tax ?? {}) as SalesTaxSettings;
  return NextResponse.json(st);
});

export const PUT = withTenant('ar', async (req, { ctx }) => {
  const body = (await req.json()) as SalesTaxSettings;

  const clean: SalesTaxSettings = {};
  if (body.stn !== undefined) clean.stn = String(body.stn).trim();
  if (body.name !== undefined) clean.name = String(body.name).trim();
  if (body.address1 !== undefined) clean.address1 = String(body.address1).trim();
  if (body.address2 !== undefined) clean.address2 = String(body.address2).trim();
  if (body.notification_email !== undefined) clean.notification_email = String(body.notification_email).trim();
  if (body.is_master !== undefined) clean.is_master = Boolean(body.is_master);
  if (body.is_amended !== undefined) clean.is_amended = Boolean(body.is_amended);
  if (body.software_vendor !== undefined) clean.software_vendor = String(body.software_vendor).trim();
  if (body.software_product !== undefined) clean.software_product = String(body.software_product).trim();

  for (const key of ['pre_paid_local_sumf','excess_tax','total_vendors_comp','previous_pre_paid','current_pre_paid'] as const) {
    if (body[key] !== undefined) {
      const n = Number(body[key]);
      if (Number.isFinite(n)) clean[key] = n;
    }
  }

  if (body.payment) {
    clean.payment = {};
    if (body.payment.routing_number !== undefined) clean.payment.routing_number = String(body.payment.routing_number).replace(/\D/g, '');
    if (body.payment.account_number !== undefined) clean.payment.account_number = String(body.payment.account_number).replace(/\D/g, '');
    if (body.payment.account_type !== undefined) {
      clean.payment.account_type = body.payment.account_type === 'S' ? 'S' : 'C';
    }
    if (body.payment.payment_date !== undefined) {
      const d = String(body.payment.payment_date);
      if (/^\d{4}-\d{2}-\d{2}$/.test(d)) clean.payment.payment_date = d;
    }
  }

  if (clean.payment?.routing_number && !/^\d{9}$/.test(clean.payment.routing_number)) {
    return NextResponse.json({ error: 'payment.routing_number must be 9 digits' }, { status: 400 });
  }

  // SAFETY: tenants is a tenant-agnostic table (keyed by id = ctx.tenant.id);
  // use the raw sql tag because tquery's tenant_id check doesn't apply here.
  await sql`
    UPDATE tenants
    SET settings = COALESCE(settings, '{}'::jsonb) || jsonb_build_object('sales_tax', (COALESCE(settings->'sales_tax', '{}'::jsonb) || ${JSON.stringify(clean)}::jsonb))
    WHERE id = ${ctx.tenant.id}
  `;

  return NextResponse.json({ ok: true });
});
