// Sales tax adjustments — manual corrections to liability.
//
// POST   /api/erp/sales-tax/adjustments  body = TaxAdjustmentInput
// GET    /api/erp/sales-tax/adjustments?state=&from=&to=
// DELETE /api/erp/sales-tax/adjustments?id=  (only if no JE posted)

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';
import { recordTaxAdjustment, type TaxAdjustmentInput } from '@/lib/erp/sales-tax-management';
import { GlPostingError } from '@/lib/erp/gl-posting';

export const runtime = 'nodejs';

export const GET = withTenant('ar', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const state = (url.searchParams.get('state') ?? 'GA').toUpperCase();
  const from = url.searchParams.get('from') ?? '0001-01-01';
  const to = url.searchParams.get('to') ?? '9999-12-31';

  const rows = await tsql`
    SELECT id, adjustment_date::text, amount::float8 AS amount, adjustment_type,
           jurisdiction_code, filing_period_id, reason, description,
           journal_entry_id, created_by, created_at
    FROM tax_adjustments
    WHERE tenant_id=${ctx.tenant.id} AND state=${state}
      AND adjustment_date BETWEEN ${from}::date AND ${to}::date
    ORDER BY adjustment_date DESC, id DESC
    LIMIT 500
  `;
  return NextResponse.json({ adjustments: rows, count: rows.length });
});

export const POST = withTenant('ar', async (req, { ctx, tsql }) => {
  const body = (await req.json()) as TaxAdjustmentInput;
  try {
    const result = await recordTaxAdjustment(ctx, tsql, body);
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof GlPostingError) {
      return NextResponse.json({ error: e.message }, { status: 400 });
    }
    throw e;
  }
});

export const DELETE = withTenant('ar', async (req, { ctx, tsql }) => {
  const id = Number(new URL(req.url).searchParams.get('id'));
  if (!Number.isFinite(id)) return NextResponse.json({ error: 'id required' }, { status: 400 });
  const [row] = await tsql<{ id: number; journal_entry_id: number | null }>`
    SELECT id, journal_entry_id FROM tax_adjustments WHERE id=${id} AND tenant_id=${ctx.tenant.id}
  `;
  if (!row) return NextResponse.json({ error: 'not found' }, { status: 404 });
  if (row.journal_entry_id) {
    return NextResponse.json({ error: 'Adjustment has a posted JE — reverse first.' }, { status: 409 });
  }
  await tsql`DELETE FROM tax_adjustments WHERE id=${id} AND tenant_id=${ctx.tenant.id}`;
  return NextResponse.json({ ok: true });
});
