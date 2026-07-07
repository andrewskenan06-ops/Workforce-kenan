// Customers master CRUD.
//
// GET    /api/erp/customers  — list
// POST   /api/erp/customers  — create
// PUT    /api/erp/customers  — update by id
//
// Tenant + module gating: 'ar' (customers are AR-side masters).

import { NextResponse } from 'next/server';
import { withTenant, validate } from '@/lib/api/erp';

export const runtime = 'nodejs';

interface CustomerRow {
  id: number;
  customer_number: string;
  name: string;
  legal_name: string | null;
  customer_type: string | null;
  email: string | null;
  phone: string | null;
  alt_phone: string | null;
  payment_terms: string | null;
  credit_limit: number | null;
  is_taxable: boolean;
  tax_exempt_certificate: string | null;
  bill_to_line1: string | null;
  bill_to_city: string | null;
  bill_to_state: string | null;
  bill_to_postal_code: string | null;
  is_active: boolean;
  netsuite_id: string | null;
  created_at: string;
  updated_at: string;
}

const ALLOWED_TYPES = new Set(['business', 'individual', 'government', 'tax_exempt']);

export const GET = withTenant('ar', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const search = url.searchParams.get('q')?.trim() ?? '';
  const includeInactive = url.searchParams.get('include_inactive') === '1';
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '500', 10) || 500, 2000);

  const pattern = `%${search}%`;

  const rows = (await tsql<CustomerRow>`
    SELECT id, customer_number, name, legal_name, customer_type,
           email, phone, alt_phone, payment_terms, credit_limit,
           is_taxable, tax_exempt_certificate,
           bill_to_line1, bill_to_city, bill_to_state, bill_to_postal_code,
           is_active, netsuite_id, created_at, updated_at
    FROM customers
    WHERE tenant_id = ${ctx.tenant.id}
      AND (${includeInactive} OR is_active = true)
      AND (${search === ''} OR customer_number ILIKE ${pattern} OR name ILIKE ${pattern})
    ORDER BY name
    LIMIT ${limit}
  `);

  return NextResponse.json({ customers: rows, count: rows.length });
});

export const POST = withTenant('ar', async (req, { ctx, tsql }) => {
  const body = await req.json();

  validate(body.customer_number && typeof body.customer_number === 'string', 'customer_number is required');
  validate(body.name && typeof body.name === 'string', 'name is required');
  const customerType = body.customer_type ?? 'business';
  validate(
    ALLOWED_TYPES.has(customerType),
    `customer_type must be one of ${[...ALLOWED_TYPES].join(', ')}`
  );

  const rows = (await tsql<{ id: number }>`
    INSERT INTO customers (
      tenant_id, customer_number, name, legal_name, customer_type,
      email, phone, alt_phone, payment_terms, credit_limit,
      is_taxable, tax_exempt_certificate,
      bill_to_line1, bill_to_line2, bill_to_city, bill_to_state, bill_to_postal_code, bill_to_country,
      notes, is_active, sync_source
    ) VALUES (
      ${ctx.tenant.id},
      ${body.customer_number.trim()},
      ${body.name.trim()},
      ${body.legal_name ?? null},
      ${customerType},
      ${body.email ?? null},
      ${body.phone ?? null},
      ${body.alt_phone ?? null},
      ${body.payment_terms ?? 'net30'},
      ${body.credit_limit ?? null},
      ${body.is_taxable ?? true},
      ${body.tax_exempt_certificate ?? null},
      ${body.bill_to_line1 ?? null},
      ${body.bill_to_line2 ?? null},
      ${body.bill_to_city ?? null},
      ${body.bill_to_state ?? null},
      ${body.bill_to_postal_code ?? null},
      ${body.bill_to_country ?? 'US'},
      ${body.notes ?? null},
      ${body.is_active ?? true},
      'manual'
    )
    RETURNING id
  `);

  return NextResponse.json({ id: rows[0].id }, { status: 201 });
});

export const PUT = withTenant('ar', async (req, { ctx, tsql }) => {
  const body = await req.json();
  validate(body.id && typeof body.id === 'number', 'id is required');

  if (body.customer_type !== undefined) {
    validate(ALLOWED_TYPES.has(body.customer_type), `customer_type must be one of ${[...ALLOWED_TYPES].join(', ')}`);
  }

  const rows = (await tsql<{ id: number }>`
    UPDATE customers SET
      customer_number        = COALESCE(${body.customer_number ?? null}, customer_number),
      name                   = COALESCE(${body.name ?? null}, name),
      legal_name             = COALESCE(${body.legal_name ?? null}, legal_name),
      customer_type          = COALESCE(${body.customer_type ?? null}, customer_type),
      email                  = COALESCE(${body.email ?? null}, email),
      phone                  = COALESCE(${body.phone ?? null}, phone),
      alt_phone              = COALESCE(${body.alt_phone ?? null}, alt_phone),
      payment_terms          = COALESCE(${body.payment_terms ?? null}, payment_terms),
      credit_limit           = COALESCE(${body.credit_limit ?? null}, credit_limit),
      is_taxable             = COALESCE(${body.is_taxable ?? null}, is_taxable),
      tax_exempt_certificate = COALESCE(${body.tax_exempt_certificate ?? null}, tax_exempt_certificate),
      bill_to_line1          = COALESCE(${body.bill_to_line1 ?? null}, bill_to_line1),
      bill_to_line2          = COALESCE(${body.bill_to_line2 ?? null}, bill_to_line2),
      bill_to_city           = COALESCE(${body.bill_to_city ?? null}, bill_to_city),
      bill_to_state          = COALESCE(${body.bill_to_state ?? null}, bill_to_state),
      bill_to_postal_code    = COALESCE(${body.bill_to_postal_code ?? null}, bill_to_postal_code),
      notes                  = COALESCE(${body.notes ?? null}, notes),
      is_active              = COALESCE(${body.is_active ?? null}, is_active),
      updated_at             = NOW()
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${body.id}
    RETURNING id
  `);

  if (rows.length === 0) {
    return NextResponse.json({ error: 'Customer not found' }, { status: 404 });
  }
  return NextResponse.json({ id: rows[0].id });
});
