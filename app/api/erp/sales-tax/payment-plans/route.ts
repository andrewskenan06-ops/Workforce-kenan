// Sales tax payment plans — DOR-negotiated back-tax installment plans.
//
// POST /api/erp/sales-tax/payment-plans  { state, start_date, original_balance, monthly_installment, expected_end_date?, plan_number?, notes? }
// GET  /api/erp/sales-tax/payment-plans?state=GA
// PUT  /api/erp/sales-tax/payment-plans?id=  body = partial update

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';

export const runtime = 'nodejs';

export const GET = withTenant('ar', async (req, { ctx, tsql }) => {
  const state = (new URL(req.url).searchParams.get('state') ?? 'GA').toUpperCase();
  const rows = await tsql`
    SELECT p.id, p.plan_number, p.state, p.start_date::text, p.expected_end_date::text,
           p.original_balance::float8 AS original_balance,
           p.monthly_installment::float8 AS monthly_installment,
           p.status, p.source_return, p.notes,
           COALESCE((SELECT SUM(amount) FROM tax_payments tp
                     WHERE tp.tenant_id=${ctx.tenant.id} AND tp.payment_plan_id=p.id),0)::float8 AS total_paid,
           (p.original_balance - COALESCE((SELECT SUM(amount) FROM tax_payments tp
                                            WHERE tp.tenant_id=${ctx.tenant.id} AND tp.payment_plan_id=p.id),0))::float8 AS remaining_balance,
           p.created_at
    FROM tax_payment_plans p
    WHERE p.tenant_id=${ctx.tenant.id} AND p.state=${state}
    ORDER BY p.start_date DESC, p.id DESC
  `;
  return NextResponse.json({ plans: rows });
});

export const POST = withTenant('ar', async (req, { ctx, tsql }) => {
  const body = await req.json();
  const state = String(body.state ?? 'GA').toUpperCase();
  const startDate = String(body.start_date ?? '');
  const original = Number(body.original_balance);
  const monthly = body.monthly_installment != null ? Number(body.monthly_installment) : null;
  const end = body.expected_end_date ? String(body.expected_end_date) : null;
  const planNumber = body.plan_number ? String(body.plan_number) : null;
  const source = body.source_return ? String(body.source_return) : null;
  const notes = body.notes ? String(body.notes) : null;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
    return NextResponse.json({ error: 'start_date must be YYYY-MM-DD' }, { status: 400 });
  }
  if (!Number.isFinite(original) || original <= 0) {
    return NextResponse.json({ error: 'original_balance must be > 0' }, { status: 400 });
  }

  const [row] = await tsql<{ id: number }>`
    INSERT INTO tax_payment_plans (
      tenant_id, state, plan_number, start_date, expected_end_date,
      original_balance, monthly_installment, status, source_return, notes, created_by
    ) VALUES (
      ${ctx.tenant.id}, ${state}, ${planNumber}, ${startDate}::date, ${end ? `${end}::date` : null}::date,
      ${original}, ${monthly}, 'active', ${source}, ${notes}, ${String(ctx.userId)}
    )
    RETURNING id
  `;
  return NextResponse.json({ id: row.id, ok: true });
});

export const PUT = withTenant('ar', async (req, { ctx, tsql }) => {
  const id = Number(new URL(req.url).searchParams.get('id'));
  const body = await req.json();
  if (!Number.isFinite(id)) return NextResponse.json({ error: 'id required' }, { status: 400 });

  // Only allow specific fields to mutate
  const status = body.status ? String(body.status) : null;
  const notes = body.notes !== undefined ? (body.notes == null ? null : String(body.notes)) : undefined;
  const end = body.expected_end_date !== undefined ? String(body.expected_end_date) : undefined;
  const monthly = body.monthly_installment !== undefined ? Number(body.monthly_installment) : undefined;

  await tsql`
    UPDATE tax_payment_plans SET
      status              = COALESCE(${status}, status),
      expected_end_date   = COALESCE(${end}::date, expected_end_date),
      monthly_installment = COALESCE(${monthly}, monthly_installment),
      notes               = CASE WHEN ${notes ?? null}::text IS NOT NULL THEN ${notes ?? null} ELSE notes END,
      updated_at          = NOW()
    WHERE id=${id} AND tenant_id=${ctx.tenant.id}
  `;
  return NextResponse.json({ ok: true });
});
