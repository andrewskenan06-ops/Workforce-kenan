// Use-tax accruals — CRUD for self-assessed use tax.
//
// GET  /api/erp/sales-tax/use-tax?state=GA&from=2026-04-01&to=2026-04-30
// POST /api/erp/sales-tax/use-tax
//   {
//     accrual_date, state, jurisdiction_code, reason_code ('01'|'02'|'03'|'04'),
//     taxable_base, tax_rate, tax_amount,
//     location_id?, source_type?, source_id?, description?
//   }
// DELETE /api/erp/sales-tax/use-tax?id=123
//   Rejects delete once rolled into a filed period.

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';

export const runtime = 'nodejs';

interface UseTaxRow {
  id: number;
  accrual_date: string;
  state: string;
  jurisdiction_code: string;
  reason_code: '01' | '02' | '03' | '04';
  location_id: number | null;
  location_stn: string | null;
  taxable_base: number;
  tax_rate: number;
  tax_amount: number;
  source_type: string | null;
  source_id: number | null;
  description: string | null;
  filing_period_id: number | null;
  created_by: string | null;
  created_at: string;
}

export const GET = withTenant('ar', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const state = (url.searchParams.get('state') ?? 'GA').trim().toUpperCase();
  const from = url.searchParams.get('from') ?? '0001-01-01';
  const to = url.searchParams.get('to') ?? '9999-12-31';
  const unfiledOnly = url.searchParams.get('unfiled') === 'true';

  const rows = await tsql<UseTaxRow>`
    SELECT uta.id, uta.accrual_date, uta.state, uta.jurisdiction_code, uta.reason_code,
           uta.location_id, cl.location_stn, uta.taxable_base::float8 AS taxable_base,
           uta.tax_rate::float8 AS tax_rate, uta.tax_amount::float8 AS tax_amount,
           uta.source_type, uta.source_id, uta.description,
           uta.filing_period_id, uta.created_by, uta.created_at
    FROM use_tax_accruals uta
    LEFT JOIN company_locations cl ON cl.id = uta.location_id AND cl.tenant_id = ${ctx.tenant.id}
    WHERE uta.tenant_id = ${ctx.tenant.id}
      AND uta.state = ${state}
      AND uta.accrual_date BETWEEN ${from}::date AND ${to}::date
      AND (NOT ${unfiledOnly}::boolean OR uta.filing_period_id IS NULL)
    ORDER BY uta.accrual_date DESC, uta.id DESC
    LIMIT 500
  `;
  return NextResponse.json({ accruals: rows, count: rows.length });
});

export const POST = withTenant('ar', async (req, { ctx, tsql }) => {
  const body = await req.json();

  const accrualDate = String(body.accrual_date ?? '');
  const state = String(body.state ?? 'GA').toUpperCase();
  const jurisdictionCode = String(body.jurisdiction_code ?? '').toUpperCase();
  const reasonCode = String(body.reason_code ?? '') as '01' | '02' | '03' | '04';
  const taxableBase = Number(body.taxable_base);
  const taxRate = Number(body.tax_rate);
  const taxAmount = Number(body.tax_amount);
  const locationId = body.location_id ? Number(body.location_id) : null;
  const sourceType = body.source_type ? String(body.source_type) : null;
  const sourceId = body.source_id ? Number(body.source_id) : null;
  const description = body.description ? String(body.description) : null;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(accrualDate)) {
    return NextResponse.json({ error: 'accrual_date must be YYYY-MM-DD' }, { status: 400 });
  }
  if (!['01', '02', '03', '04'].includes(reasonCode)) {
    return NextResponse.json({ error: 'reason_code must be 01, 02, 03, or 04' }, { status: 400 });
  }
  if (reasonCode === '03' && jurisdictionCode !== '000') {
    return NextResponse.json({ error: 'Reason 03 (Import-Use state) requires jurisdiction 000' }, { status: 400 });
  }
  if (!Number.isFinite(taxableBase) || !Number.isFinite(taxAmount) || !Number.isFinite(taxRate)) {
    return NextResponse.json({ error: 'taxable_base, tax_rate, tax_amount must be numeric' }, { status: 400 });
  }

  const [row] = await tsql<{ id: number }>`
    INSERT INTO use_tax_accruals (
      tenant_id, accrual_date, state, jurisdiction_code, reason_code,
      location_id, taxable_base, tax_rate, tax_amount,
      source_type, source_id, description, created_by
    ) VALUES (
      ${ctx.tenant.id}, ${accrualDate}::date, ${state}, ${jurisdictionCode}, ${reasonCode},
      ${locationId}, ${taxableBase}, ${taxRate}, ${taxAmount},
      ${sourceType}, ${sourceId}, ${description}, ${String(ctx.userId)}
    )
    RETURNING id
  `;
  return NextResponse.json({ id: row.id, ok: true });
});

export const DELETE = withTenant('ar', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const id = Number(url.searchParams.get('id'));
  if (!Number.isFinite(id)) {
    return NextResponse.json({ error: 'id is required' }, { status: 400 });
  }
  const [existing] = await tsql<{ id: number; filing_period_id: number | null }>`
    SELECT id, filing_period_id FROM use_tax_accruals
    WHERE id = ${id} AND tenant_id = ${ctx.tenant.id}
  `;
  if (!existing) {
    return NextResponse.json({ error: 'not found' }, { status: 404 });
  }
  if (existing.filing_period_id) {
    return NextResponse.json(
      { error: 'Accrual is already rolled into a filed period and cannot be deleted. File an amended return instead.' },
      { status: 409 }
    );
  }
  await tsql`DELETE FROM use_tax_accruals WHERE id = ${id} AND tenant_id = ${ctx.tenant.id}`;
  return NextResponse.json({ ok: true });
});
