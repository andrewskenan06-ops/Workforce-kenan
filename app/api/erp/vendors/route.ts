// Vendors master CRUD.
//
// GET    /api/erp/vendors  — list vendors for the active tenant
// POST   /api/erp/vendors  — create a vendor
// PUT    /api/erp/vendors  — update a vendor by id
//
// Tenant + module gating: 'ap' (vendors are AP-side masters).

import { NextResponse } from 'next/server';
import { withTenant, validate } from '@/lib/api/erp';

export const runtime = 'nodejs';

interface VendorRow {
  id: number;
  vendor_number: string;
  name: string;
  legal_name: string | null;
  vendor_type: string | null;
  email: string | null;
  phone: string | null;
  tax_id: string | null;
  is_1099: boolean;
  w9_on_file: boolean;
  insurance_on_file: boolean;
  payment_terms: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  default_expense_account_id: number | null;
  default_freight_account_id: number | null;
  default_ap_account_id: number | null;
  is_active: boolean;
  netsuite_id: string | null;
  created_at: string;
  updated_at: string;
}

const ALLOWED_VENDOR_TYPES = new Set([
  'item_vendor',
  'freight_carrier',
  'service_provider',
  'subcontractor',
  'utility',
  'other',
]);

export const GET = withTenant('ap', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const search = url.searchParams.get('q')?.trim() ?? '';
  const includeInactive = url.searchParams.get('include_inactive') === '1';
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '500', 10) || 500, 2000);

  const pattern = `%${search}%`;

  const rows = (await tsql<VendorRow>`
    SELECT id, vendor_number, name, legal_name, vendor_type,
           email, phone, tax_id, is_1099, w9_on_file, insurance_on_file,
           payment_terms, address_line1, address_line2, city, state, postal_code,
           default_expense_account_id, default_freight_account_id, default_ap_account_id,
           is_active, netsuite_id, created_at, updated_at
    FROM vendors
    WHERE tenant_id = ${ctx.tenant.id}
      AND (${includeInactive} OR is_active = true)
      AND (${search === ''} OR vendor_number ILIKE ${pattern} OR name ILIKE ${pattern})
    ORDER BY name
    LIMIT ${limit}
  `);

  return NextResponse.json({ vendors: rows, count: rows.length });
});

export const POST = withTenant('ap', async (req, { ctx, tsql }) => {
  const body = await req.json();

  validate(body.vendor_number && typeof body.vendor_number === 'string', 'vendor_number is required');
  validate(body.name && typeof body.name === 'string', 'name is required');
  const vendorType = body.vendor_type ?? 'item_vendor';
  validate(
    ALLOWED_VENDOR_TYPES.has(vendorType),
    `vendor_type must be one of ${[...ALLOWED_VENDOR_TYPES].join(', ')}`
  );

  const rows = (await tsql<{ id: number }>`
    INSERT INTO vendors (
      tenant_id, vendor_number, name, legal_name, vendor_type,
      email, phone, tax_id, is_1099, w9_on_file, insurance_on_file,
      payment_terms, address_line1, address_line2, city, state, postal_code, country,
      default_expense_account_id, default_freight_account_id, default_ap_account_id,
      notes, is_active, sync_source
    ) VALUES (
      ${ctx.tenant.id},
      ${body.vendor_number.trim()},
      ${body.name.trim()},
      ${body.legal_name ?? null},
      ${vendorType},
      ${body.email ?? null},
      ${body.phone ?? null},
      ${body.tax_id ?? null},
      ${body.is_1099 ?? false},
      ${body.w9_on_file ?? false},
      ${body.insurance_on_file ?? false},
      ${body.payment_terms ?? 'net30'},
      ${body.address_line1 ?? null},
      ${body.address_line2 ?? null},
      ${body.city ?? null},
      ${body.state ?? null},
      ${body.postal_code ?? null},
      ${body.country ?? 'US'},
      ${body.default_expense_account_id ?? null},
      ${body.default_freight_account_id ?? null},
      ${body.default_ap_account_id ?? null},
      ${body.notes ?? null},
      ${body.is_active ?? true},
      'manual'
    )
    RETURNING id
  `);

  return NextResponse.json({ id: rows[0].id }, { status: 201 });
});

export const PUT = withTenant('ap', async (req, { ctx, tsql }) => {
  const body = await req.json();
  validate(body.id && typeof body.id === 'number', 'id is required');

  if (body.vendor_type !== undefined) {
    validate(
      ALLOWED_VENDOR_TYPES.has(body.vendor_type),
      `vendor_type must be one of ${[...ALLOWED_VENDOR_TYPES].join(', ')}`
    );
  }

  const rows = (await tsql<{ id: number }>`
    UPDATE vendors SET
      vendor_number              = COALESCE(${body.vendor_number ?? null}, vendor_number),
      name                       = COALESCE(${body.name ?? null}, name),
      legal_name                 = COALESCE(${body.legal_name ?? null}, legal_name),
      vendor_type                = COALESCE(${body.vendor_type ?? null}, vendor_type),
      email                      = COALESCE(${body.email ?? null}, email),
      phone                      = COALESCE(${body.phone ?? null}, phone),
      tax_id                     = COALESCE(${body.tax_id ?? null}, tax_id),
      is_1099                    = COALESCE(${body.is_1099 ?? null}, is_1099),
      w9_on_file                 = COALESCE(${body.w9_on_file ?? null}, w9_on_file),
      insurance_on_file          = COALESCE(${body.insurance_on_file ?? null}, insurance_on_file),
      payment_terms              = COALESCE(${body.payment_terms ?? null}, payment_terms),
      address_line1              = COALESCE(${body.address_line1 ?? null}, address_line1),
      address_line2              = COALESCE(${body.address_line2 ?? null}, address_line2),
      city                       = COALESCE(${body.city ?? null}, city),
      state                      = COALESCE(${body.state ?? null}, state),
      postal_code                = COALESCE(${body.postal_code ?? null}, postal_code),
      default_expense_account_id = COALESCE(${body.default_expense_account_id ?? null}, default_expense_account_id),
      default_freight_account_id = COALESCE(${body.default_freight_account_id ?? null}, default_freight_account_id),
      default_ap_account_id      = COALESCE(${body.default_ap_account_id ?? null}, default_ap_account_id),
      notes                      = COALESCE(${body.notes ?? null}, notes),
      is_active                  = COALESCE(${body.is_active ?? null}, is_active),
      updated_at                 = NOW()
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${body.id}
    RETURNING id
  `);

  if (rows.length === 0) {
    return NextResponse.json({ error: 'Vendor not found' }, { status: 404 });
  }
  return NextResponse.json({ id: rows[0].id });
});
