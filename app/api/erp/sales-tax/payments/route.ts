// Sales tax payments — CRUD for payments to GA DOR.
//
// POST /api/erp/sales-tax/payments   body = TaxPaymentInput (+ post_to_gl)
// GET  /api/erp/sales-tax/payments?state=GA&from=&to=&type=
// DELETE /api/erp/sales-tax/payments?id=123
//   — only if journal_entry_id IS NULL (posted payments need a reversing JE first)

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';
import { recordTaxPayment, type TaxPaymentInput } from '@/lib/erp/sales-tax-management';
import { GlPostingError } from '@/lib/erp/gl-posting';

export const runtime = 'nodejs';

export const GET = withTenant('ar', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const state = (url.searchParams.get('state') ?? 'GA').toUpperCase();
  const from = url.searchParams.get('from') ?? '0001-01-01';
  const to = url.searchParams.get('to') ?? '9999-12-31';
  const type = url.searchParams.get('type');

  const rows = await tsql`
    SELECT id, payment_date::text, amount::float8 AS amount, payment_type,
           filing_period_id, payment_plan_id, method, confirmation_number,
           bank_account_last4, journal_entry_id, description,
           created_by, created_at
    FROM tax_payments
    WHERE tenant_id=${ctx.tenant.id} AND state=${state}
      AND payment_date BETWEEN ${from}::date AND ${to}::date
      AND (${type}::text IS NULL OR payment_type = ${type})
    ORDER BY payment_date DESC, id DESC
    LIMIT 500
  `;
  return NextResponse.json({ payments: rows, count: rows.length });
});

export const POST = withTenant('ar', async (req, { ctx, tsql }) => {
  const body = (await req.json()) as TaxPaymentInput;
  try {
    const result = await recordTaxPayment(ctx, tsql, body);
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
    SELECT id, journal_entry_id FROM tax_payments WHERE id=${id} AND tenant_id=${ctx.tenant.id}
  `;
  if (!row) return NextResponse.json({ error: 'not found' }, { status: 404 });
  if (row.journal_entry_id) {
    return NextResponse.json(
      { error: 'Payment has a posted JE. Reverse the JE first or amend the payment, then delete.' },
      { status: 409 }
    );
  }
  await tsql`DELETE FROM tax_payments WHERE id=${id} AND tenant_id=${ctx.tenant.id}`;
  return NextResponse.json({ ok: true });
});
