// Sales Tax Liability — generate period liability report.
//
// GET /api/erp/sales-tax/liability?state=GA&from=2026-04-01&to=2026-04-30
//   → JSON report with per-jurisdiction breakdown + use tax + totals + unmapped flag
//
// GET /api/erp/sales-tax/liability?...&format=csv
//   → CSV download (per-jurisdiction rows + totals)
//
// GET /api/erp/sales-tax/liability?...&format=xml
//   → ST-3 XML for upload to GA Tax Center. Requires tenant settings:
//       sales_tax.stn, sales_tax.name, sales_tax.address1, sales_tax.notification_email
//       sales_tax.payment.routing_number, .account_number, .account_type ('C'|'S'), .payment_date
//     Schema of record: docs/ga-st3-spec/ST3_FileSchemaV2018.xsd

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';
import {
  generateLiabilityReport,
  exportLiabilityCsv,
  exportLiabilityST3Xml,
  type ST3FilingMeta,
} from '@/lib/erp/sales-tax-report';

export const runtime = 'nodejs';

export const GET = withTenant('ar', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const state = (url.searchParams.get('state') ?? 'GA').trim().toUpperCase();
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  const format = url.searchParams.get('format') ?? 'json';

  if (!from || !to) {
    return NextResponse.json({ error: 'from and to are required (YYYY-MM-DD)' }, { status: 400 });
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    return NextResponse.json({ error: 'from/to must be YYYY-MM-DD' }, { status: 400 });
  }

  const report = await generateLiabilityReport(ctx, tsql, {
    state,
    period_start: from,
    period_end: to,
  });

  if (format === 'csv') {
    const csv = exportLiabilityCsv(report);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="sales-tax-${state}-${from}_to_${to}.csv"`,
      },
    });
  }

  if (format === 'xml') {
    const settings = (ctx.tenant.settings ?? {}) as Record<string, unknown>;
    const st = (settings.sales_tax ?? {}) as Record<string, unknown>;
    const payment = (st.payment ?? {}) as Record<string, unknown>;

    const meta: ST3FilingMeta = {
      stn: String(st.stn ?? st.sales_tax_number ?? ''),
      name: String(st.name ?? st.business_name ?? ctx.tenant.name),
      address1: String(st.address1 ?? ''),
      address2: st.address2 ? String(st.address2) : undefined,
      is_master: Boolean(st.is_master),
      is_amended: Boolean(st.is_amended),
      no_sales: report.totals.invoice_count === 0 && report.totals.total_use_tax === 0,
      notification_email: String(st.notification_email ?? ''),
      payment: {
        routing_number: String(payment.routing_number ?? ''),
        account_number: String(payment.account_number ?? ''),
        account_type: (payment.account_type === 'S' ? 'S' : 'C'),
        payment_date: String(payment.payment_date ?? to),
      },
      software_vendor: st.software_vendor ? String(st.software_vendor) : undefined,
      software_product: st.software_product ? String(st.software_product) : undefined,
      pre_paid_local_sumf: numOrZero(st.pre_paid_local_sumf),
      excess_tax: numOrZero(st.excess_tax),
      total_vendors_comp: numOrZero(st.total_vendors_comp),
      previous_pre_paid: numOrZero(st.previous_pre_paid),
      current_pre_paid: numOrZero(st.current_pre_paid),
    };

    const missing = [
      !meta.stn && 'sales_tax.stn',
      !meta.name && 'sales_tax.name',
      !meta.address1 && 'sales_tax.address1',
      !meta.notification_email && 'sales_tax.notification_email',
      !meta.payment.routing_number && 'sales_tax.payment.routing_number',
      !meta.payment.account_number && 'sales_tax.payment.account_number',
    ].filter(Boolean);
    if (missing.length > 0) {
      return NextResponse.json(
        { error: `Cannot generate ST-3 XML: missing required tenant settings: ${missing.join(', ')}` },
        { status: 412 }
      );
    }

    const xml = exportLiabilityST3Xml(report, meta);
    return new NextResponse(xml, {
      status: 200,
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Content-Disposition': `attachment; filename="ST3-${state}-${from}_to_${to}.xml"`,
      },
    });
  }

  return NextResponse.json(report);
});

function numOrZero(v: unknown): number {
  const n = typeof v === 'string' ? parseFloat(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) ? n : 0;
}
