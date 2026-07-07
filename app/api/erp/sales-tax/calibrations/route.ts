// Sales-tax period calibrations — reconcile CAO's computed liability against
// the official NetSuite Sales Tax Liability report for the same period. When
// a calibration row exists, the ST-3 XML export uses these values instead of
// the computed ones, guaranteeing the filed return matches NetSuite exactly.
//
// GET    /api/erp/sales-tax/calibrations?state=GA&from=2026-04-01&to=2026-04-30
//          → row for the period (or 404)
// PUT    /api/erp/sales-tax/calibrations
//          body = { state, period_start, period_end, total_sales, exempt_sales,
//                   taxable_sales, total_tax, source?, notes? }
//          → upserts (one row per tenant+state+period)
// DELETE /api/erp/sales-tax/calibrations?state=GA&from=...&to=...
//          → removes the override; report falls back to computed

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';

export const runtime = 'nodejs';

interface CalibrationBody {
  state?: string;
  period_start?: string;
  period_end?: string;
  total_sales?: number;
  exempt_sales?: number;
  taxable_sales?: number;
  total_tax?: number;
  source?: string;
  notes?: string;
}

function isIsoDate(s: unknown): s is string {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

export const GET = withTenant('ar', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const state = (url.searchParams.get('state') ?? 'GA').toUpperCase();
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  if (!isIsoDate(from) || !isIsoDate(to)) {
    return NextResponse.json({ error: 'from/to required (YYYY-MM-DD)' }, { status: 400 });
  }

  const rows = await tsql<{
    id: number;
    total_sales: number;
    exempt_sales: number;
    taxable_sales: number;
    total_tax: number;
    source: string;
    notes: string | null;
    entered_by: string | null;
    entered_at: string;
    updated_at: string;
  }>`
    SELECT id,
           total_sales::float8 AS total_sales,
           exempt_sales::float8 AS exempt_sales,
           taxable_sales::float8 AS taxable_sales,
           total_tax::float8 AS total_tax,
           source, notes, entered_by,
           entered_at::text, updated_at::text
    FROM sales_tax_period_calibrations
    WHERE tenant_id = ${ctx.tenant.id}
      AND state = ${state}
      AND period_start = ${from}::date
      AND period_end = ${to}::date
  `;
  if (rows.length === 0) return NextResponse.json({ calibration: null });
  return NextResponse.json({ calibration: rows[0] });
});

export const PUT = withTenant('ar', async (req, { ctx, tsql }) => {
  const body = (await req.json()) as CalibrationBody;
  const state = (body.state ?? 'GA').toUpperCase();
  if (!isIsoDate(body.period_start) || !isIsoDate(body.period_end)) {
    return NextResponse.json({ error: 'period_start/period_end required (YYYY-MM-DD)' }, { status: 400 });
  }
  for (const k of ['total_sales','exempt_sales','taxable_sales','total_tax'] as const) {
    if (typeof body[k] !== 'number' || !Number.isFinite(body[k])) {
      return NextResponse.json({ error: `${k} must be a number` }, { status: 400 });
    }
  }

  const enteredBy = String(ctx.userId);
  const source = body.source?.trim() || 'netsuite_report';
  const notes = body.notes?.trim() || null;

  await tsql`
    INSERT INTO sales_tax_period_calibrations
      (tenant_id, state, period_start, period_end,
       total_sales, exempt_sales, taxable_sales, total_tax,
       source, notes, entered_by)
    VALUES
      (${ctx.tenant.id}, ${state}, ${body.period_start}::date, ${body.period_end}::date,
       ${body.total_sales}, ${body.exempt_sales}, ${body.taxable_sales}, ${body.total_tax},
       ${source}, ${notes}, ${enteredBy})
    ON CONFLICT (tenant_id, state, period_start, period_end) DO UPDATE SET
      total_sales = EXCLUDED.total_sales,
      exempt_sales = EXCLUDED.exempt_sales,
      taxable_sales = EXCLUDED.taxable_sales,
      total_tax = EXCLUDED.total_tax,
      source = EXCLUDED.source,
      notes = EXCLUDED.notes,
      entered_by = EXCLUDED.entered_by,
      updated_at = NOW()
  `;
  return NextResponse.json({ ok: true });
});

export const DELETE = withTenant('ar', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const state = (url.searchParams.get('state') ?? 'GA').toUpperCase();
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  if (!isIsoDate(from) || !isIsoDate(to)) {
    return NextResponse.json({ error: 'from/to required (YYYY-MM-DD)' }, { status: 400 });
  }
  await tsql`
    DELETE FROM sales_tax_period_calibrations
    WHERE tenant_id = ${ctx.tenant.id}
      AND state = ${state}
      AND period_start = ${from}::date
      AND period_end = ${to}::date
  `;
  return NextResponse.json({ ok: true });
});
