// Sales Tax Liability — period aggregation + ST-3 XML export.
//
// Schema of record: docs/ga-st3-spec/ST3_FileSchemaV2018.xsd
// Field-name guide: docs/ga-st3-spec/README.md
//
// Report shape (per jurisdiction):
//   gross_sales      subtotal + shipping (before exemptions, before tax)
//   exempt_sales     lines with tax_amount=0 due to exemption/non-taxable item
//   taxable_sales    lines with tax_amount > 0, base only (tax not included)
//   state_tax        taxable_sales * state_rate
//   local_tax        taxable_sales * local_rate
//   total_tax_owed   sum of collected tax_amount in the period
//
// Sources:
//   ar_invoices          header totals (gross, tax_total, tax_code_id, location_id)
//   ar_invoice_lines     per-line tax_amount (for taxable base reverse-calc)
//   tax_codes            jurisdiction_code + rate split + indicator + atlanta_city
//   use_tax_accruals     self-assessed use tax per jurisdiction + reason code
//   historical_sales_tax_lines   NetSuite backfill (pre-cutover periods)

import type { TenantContext } from '@/lib/tenant';
import type { tquery } from '@/lib/db/tenant-query';

type Tsql = ReturnType<typeof tquery>;

// ────────────────────────────────────────────────────────────────────────
// Types
// ────────────────────────────────────────────────────────────────────────

export interface LiabilityJurisdiction {
  tax_code_id: number | null;
  jurisdiction_code: string | null;         // already suffixed (e.g. '060A', '044F', '148TE1')
  jurisdiction_name: string;
  state: string;
  county: string | null;
  indicator: string | null;
  atlanta_city: boolean;
  state_rate: number;
  local_rate: number;
  rate_end_date: string;                     // ISO yyyy-mm-dd; '9999-12-31' if still in force
  gross_sales: number;
  exempt_sales: number;
  taxable_sales: number;
  state_tax: number;
  local_tax: number;
  total_tax: number;
  invoice_count: number;
}

export interface LiabilityUseTaxEntry {
  jurisdiction_code: string;
  reason_code: '01' | '02' | '03' | '04';
  location_stn: string | null;
  rate_end_date: string;
  taxable_base: number;
  tax_rate: number;
  tax_amount: number;
}

export interface LiabilityMasterLocationBreakdown {
  location_stn: string;
  location_name: string;
  jurisdictions: LiabilityJurisdiction[];
}

export interface LiabilityCalibration {
  // Authoritative period figures (typically pasted from NetSuite's native
  // Sales Tax Liability report) that override the computed totals when
  // generating the ST-3 XML. Tracked so the audit binder can show what
  // we filed vs. what we computed.
  total_sales: number;
  exempt_sales: number;
  taxable_sales: number;
  total_tax: number;
  source: string;
  notes: string | null;
  entered_by: string | null;
  entered_at: string;
  updated_at: string;
  // Computed vs entered — useful for the UI banner and audit trail.
  variance: {
    total_sales: number;
    taxable_sales: number;
    total_tax: number;
  };
}

export interface LiabilityReport {
  state: string;
  period_start: string;
  period_end: string;
  totals: {
    gross_sales: number;
    exempt_sales: number;
    taxable_sales: number;
    state_tax: number;
    local_tax: number;
    total_tax_owed: number;
    total_use_tax: number;
    invoice_count: number;
  };
  jurisdictions: LiabilityJurisdiction[];
  use_tax: LiabilityUseTaxEntry[];
  master_breakdown: LiabilityMasterLocationBreakdown[];
  unmapped: {
    invoice_count: number;
    gross_sales: number;
    tax_collected: number;
  };
  calibration: LiabilityCalibration | null;
}

// Metadata the XML exporter needs from tenant settings
export interface ST3FilingMeta {
  stn: string;                         // sales & use number
  name: string;                        // legal business name
  address1: string;
  address2?: string;
  is_master?: boolean;
  is_amended?: boolean;
  no_sales?: boolean;
  notification_email: string;
  payment: {
    routing_number: string;
    account_number: string;
    account_type: 'C' | 'S';
    payment_date: string;              // ISO yyyy-mm-dd
    payment_amount?: number;            // defaults to total_remittance_due
  };
  // XSD requires these three — fill with TAINDOS defaults unless overridden
  software_vendor?: string;
  software_product?: string;
  // Part A line 6 & optional credits (defaults to 0)
  pre_paid_local_sumf?: number;
  excess_tax?: number;
  total_vendors_comp?: number;
  previous_pre_paid?: number;
  current_pre_paid?: number;
  bad_debt_credit?: number;
  bad_debt_collected?: number;
  // Motor-fuel vendor compensation (Part D) — CLS doesn't sell fuel so defaults 0
  vc_non_mf_first3000_tax?: number;
  vc_non_mf_after3000_tax?: number;
  vc_onroad_mf_tax?: number;
  vc_offroad_mf_tax?: number;
  vc_non_mf_first3000?: number;
  vc_non_mf_after3000?: number;
  vc_onroad_mf?: number;
  vc_offroad_mf?: number;
}

// ────────────────────────────────────────────────────────────────────────
// Helpers
// ────────────────────────────────────────────────────────────────────────

const round2 = (n: number) => Math.round(n * 100) / 100;

const FAR_FUTURE = '9999-12-31';

/**
 * Build the ST-3 jurisdiction code string by combining the base code with
 * the indicator suffix (and the Atlanta 'A' where applicable). The GA DOR
 * is strict about these — see docs/ga-st3-spec/README.md.
 */
function buildJurisdictionCode(base: string | null, indicator: string | null, atlantaCity: boolean): string | null {
  if (!base) return null;
  let code = base;
  // Atlanta suffix goes on 044 (DeKalb) and 060 (Fulton) when the sale is inside city limits.
  if (atlantaCity && (base === '044' || base === '060')) {
    code = base + 'A';
  }
  if (indicator) code += indicator;
  return code;
}

// ────────────────────────────────────────────────────────────────────────
// Liability report
// ────────────────────────────────────────────────────────────────────────

export async function generateLiabilityReport(
  ctx: TenantContext,
  tsql: Tsql,
  input: { state: string; period_start: string; period_end: string }
): Promise<LiabilityReport> {
  const state = input.state.trim().toUpperCase();

  // Historical (NetSuite backfill) jurisdictions — merged into the report
  // output so periods spanning the cutover show both sources. We JOIN the
  // netsuite_tax_code_map to resolve NetSuite-style codes (GA_CLAYTON,
  // GA_FULTON__ATLANTA, etc.) into real GA DOR jurisdiction codes + indicator
  // + atlanta_city. Rows with no mapping fall through as "unmapped".
  const historicalRows = await tsql<{
    tax_code_name: string | null;
    jurisdiction_code: string | null;
    indicator: string | null;
    atlanta_city: boolean | null;
    is_exempt: boolean | null;
    display_name: string | null;
    tran_count: number;
    total_sales: number;
    taxable_sales: number;
    tax_collected: number;
  }>`
    SELECT
      COALESCE(h.tax_code_name, '(none)')              AS tax_code_name,
      m.jurisdiction_code                              AS jurisdiction_code,
      m.indicator                                      AS indicator,
      m.atlanta_city                                   AS atlanta_city,
      m.is_exempt                                      AS is_exempt,
      m.display_name                                   AS display_name,
      COUNT(DISTINCT h.netsuite_transaction_id)::int   AS tran_count,
      SUM(h.net_amount)::float8                        AS total_sales,
      SUM(CASE WHEN h.tax_rate > 0 THEN h.net_amount ELSE 0 END)::float8 AS taxable_sales,
      SUM(h.tax_amount)::float8                        AS tax_collected
    FROM historical_sales_tax_lines h
    LEFT JOIN netsuite_tax_code_map m
      ON m.tenant_id = ${ctx.tenant.id}
     AND m.netsuite_name = h.tax_code_name
    WHERE h.tenant_id = ${ctx.tenant.id}
      AND h.invoice_date BETWEEN ${input.period_start}::date AND ${input.period_end}::date
      AND h.voided = false
      AND h.is_taxline = false
    GROUP BY h.tax_code_name, m.jurisdiction_code, m.indicator, m.atlanta_city, m.is_exempt, m.display_name
  `;

  // Per-jurisdiction rollup from our native invoices.
  const rows = await tsql<{
    tax_code_id: number | null;
    jurisdiction_code: string | null;
    indicator: string | null;
    atlanta_city: boolean | null;
    jurisdiction_name: string | null;
    county: string | null;
    state_rate: number | null;
    local_rate: number | null;
    effective_until: string | null;
    gross_sales: number;
    tax_collected: number;
    taxable_sales: number;
    exempt_sales: number;
    invoice_count: number;
  }>`
    WITH invoice_roll AS (
      SELECT
        inv.id,
        inv.tax_code_id,
        inv.subtotal,
        inv.shipping_total,
        inv.tax_total,
        (inv.tax_exemption_certificate_id IS NOT NULL) AS is_exempt
      FROM ar_invoices inv
      WHERE inv.tenant_id = ${ctx.tenant.id}
        AND inv.invoice_date BETWEEN ${input.period_start}::date AND ${input.period_end}::date
        AND inv.voided_at IS NULL
        AND inv.ship_to_state = ${state}
    ),
    line_roll AS (
      SELECT
        l.invoice_id,
        SUM(CASE WHEN l.tax_amount > 0 THEN (l.extended - COALESCE(l.discount_amount, 0)) ELSE 0 END)::numeric AS taxable_base
      FROM ar_invoice_lines l
      WHERE l.tenant_id = ${ctx.tenant.id}
        AND l.invoice_id IN (SELECT id FROM invoice_roll)
      GROUP BY l.invoice_id
    )
    SELECT
      ir.tax_code_id,
      tc.jurisdiction_code,
      tc.indicator,
      tc.atlanta_city,
      tc.name                                              AS jurisdiction_name,
      tc.county,
      tc.state_rate::float8                                AS state_rate,
      tc.local_rate::float8                                AS local_rate,
      to_char(tc.effective_until, 'YYYY-MM-DD')            AS effective_until,
      COALESCE(SUM(ir.subtotal + ir.shipping_total), 0)::float8 AS gross_sales,
      COALESCE(SUM(ir.tax_total), 0)::float8                    AS tax_collected,
      COALESCE(SUM(lr.taxable_base), 0)::float8                 AS taxable_sales,
      COALESCE(SUM(CASE WHEN ir.is_exempt OR ir.tax_total = 0
                        THEN ir.subtotal + ir.shipping_total
                        ELSE 0 END), 0)::float8              AS exempt_sales,
      COUNT(*)::int                                        AS invoice_count
    FROM invoice_roll ir
    LEFT JOIN line_roll lr ON lr.invoice_id = ir.id
    LEFT JOIN tax_codes tc ON tc.id = ir.tax_code_id AND tc.tenant_id = ${ctx.tenant.id}
    GROUP BY ir.tax_code_id, tc.jurisdiction_code, tc.indicator, tc.atlanta_city, tc.name, tc.county, tc.state_rate, tc.local_rate, tc.effective_until
    ORDER BY tc.name NULLS LAST
  `;

  // Use-tax accruals in this period
  const useTaxRows = await tsql<{
    jurisdiction_code: string;
    reason_code: '01' | '02' | '03' | '04';
    location_stn: string | null;
    effective_until: string | null;
    taxable_base: number;
    tax_rate: number;
    tax_amount: number;
  }>`
    SELECT
      uta.jurisdiction_code,
      uta.reason_code,
      cl.location_stn                                      AS location_stn,
      to_char(tc.effective_until, 'YYYY-MM-DD')            AS effective_until,
      SUM(uta.taxable_base)::float8                        AS taxable_base,
      MAX(uta.tax_rate)::float8                            AS tax_rate,
      SUM(uta.tax_amount)::float8                          AS tax_amount
    FROM use_tax_accruals uta
    LEFT JOIN company_locations cl
      ON cl.id = uta.location_id AND cl.tenant_id = ${ctx.tenant.id}
    LEFT JOIN LATERAL (
      SELECT effective_until FROM tax_codes
      WHERE tenant_id = ${ctx.tenant.id}
        AND state = uta.state
        AND jurisdiction_code = REGEXP_REPLACE(uta.jurisdiction_code, '[A-Z]+$', '')
        AND uta.accrual_date BETWEEN effective_date AND COALESCE(effective_until, DATE '9999-12-31')
      ORDER BY effective_date DESC LIMIT 1
    ) tc ON TRUE
    WHERE uta.tenant_id = ${ctx.tenant.id}
      AND uta.state = ${state}
      AND uta.accrual_date BETWEEN ${input.period_start}::date AND ${input.period_end}::date
      AND uta.filing_period_id IS NULL
    GROUP BY uta.jurisdiction_code, uta.reason_code, cl.location_stn, tc.effective_until
    ORDER BY uta.jurisdiction_code, uta.reason_code
  `;

  const jurisdictions: LiabilityJurisdiction[] = [];
  let unmappedCount = 0;
  let unmappedGross = 0;
  let unmappedTax = 0;

  const totals = {
    gross_sales: 0,
    exempt_sales: 0,
    taxable_sales: 0,
    state_tax: 0,
    local_tax: 0,
    total_tax_owed: 0,
    total_use_tax: 0,
    invoice_count: 0,
  };

  for (const r of rows) {
    const taxableSales = round2(Number(r.taxable_sales) || 0);
    const stateRate = Number(r.state_rate) || 0;
    const localRate = Number(r.local_rate) || 0;
    const totalTax = round2(Number(r.tax_collected) || 0);

    const rateSum = stateRate + localRate;
    const stateTax = rateSum > 0 ? round2(totalTax * (stateRate / rateSum)) : 0;
    const localTax = round2(totalTax - stateTax);

    const grossSales = round2(Number(r.gross_sales) || 0);
    const exemptSales = round2(Number(r.exempt_sales) || 0);
    const invoiceCount = Number(r.invoice_count) || 0;

    if (r.tax_code_id == null) {
      unmappedCount += invoiceCount;
      unmappedGross += grossSales;
      unmappedTax += totalTax;
    } else {
      jurisdictions.push({
        tax_code_id: r.tax_code_id,
        jurisdiction_code: buildJurisdictionCode(r.jurisdiction_code, r.indicator, Boolean(r.atlanta_city)),
        jurisdiction_name: r.jurisdiction_name ?? 'Unknown',
        state,
        county: r.county,
        indicator: r.indicator,
        atlanta_city: Boolean(r.atlanta_city),
        state_rate: stateRate,
        local_rate: localRate,
        rate_end_date: r.effective_until ?? FAR_FUTURE,
        gross_sales: grossSales,
        exempt_sales: exemptSales,
        taxable_sales: taxableSales,
        state_tax: stateTax,
        local_tax: localTax,
        total_tax: totalTax,
        invoice_count: invoiceCount,
      });
    }

    totals.gross_sales += grossSales;
    totals.exempt_sales += exemptSales;
    totals.taxable_sales += taxableSales;
    totals.state_tax += stateTax;
    totals.local_tax += localTax;
    totals.total_tax_owed += totalTax;
    totals.invoice_count += invoiceCount;
  }

  // Merge historical (NetSuite) rows. When a netsuite_tax_code_map row
  // resolves the code into a real GA DOR jurisdiction, emit it as a
  // first-class jurisdiction (populates <SalesDistributions> in the XML).
  // Without a mapping, keep the legacy "[NetSuite historical]" fallback
  // so nothing disappears silently — the [unmapped] total visibly flags it.
  for (const h of historicalRows) {
    const name = h.tax_code_name ?? '(none)';
    const taxable = round2(Number(h.taxable_sales || 0));
    const gross = round2(Number(h.total_sales || 0));
    const collected = round2(Number(h.tax_collected || 0));
    const count = Number(h.tran_count) || 0;

    if (h.is_exempt) {
      // Exempt NetSuite codes (-Not Taxable-, etc.) — fold into exempt total, no distribution.
      totals.gross_sales += gross;
      totals.exempt_sales += gross;
      totals.invoice_count += count;
      continue;
    }

    const resolvedCode = h.jurisdiction_code
      ? buildJurisdictionCode(h.jurisdiction_code, h.indicator, Boolean(h.atlanta_city))
      : null;

    jurisdictions.push({
      tax_code_id: null,
      jurisdiction_code: resolvedCode,
      jurisdiction_name: h.display_name
        ?? (resolvedCode ? `${name} (${resolvedCode})` : `${name} [NetSuite unmapped]`),
      state,
      county: null,
      indicator: h.indicator ?? null,
      atlanta_city: Boolean(h.atlanta_city),
      // We don't have the rate split on historical rows; back-of-envelope
      // it as state 4% + remainder local so the report summary lines up
      // with how GA breaks it out. XML emits the full collected amount on
      // the SalesDistribution line regardless.
      state_rate: 0.04,
      local_rate: taxable > 0 ? Math.max(0, (collected - taxable * 0.04) / taxable) : 0,
      rate_end_date: FAR_FUTURE,
      gross_sales: gross,
      exempt_sales: 0,
      taxable_sales: taxable,
      state_tax: round2(taxable * 0.04),
      local_tax: round2(collected - taxable * 0.04),
      total_tax: collected,
      invoice_count: count,
    });
    totals.gross_sales += gross;
    totals.taxable_sales += taxable;
    totals.state_tax += round2(taxable * 0.04);
    totals.local_tax += round2(collected - taxable * 0.04);
    totals.total_tax_owed += collected;
    totals.invoice_count += count;
  }

  const useTax: LiabilityUseTaxEntry[] = useTaxRows.map((r) => ({
    jurisdiction_code: r.jurisdiction_code,
    reason_code: r.reason_code,
    location_stn: r.location_stn,
    rate_end_date: r.effective_until ?? FAR_FUTURE,
    taxable_base: round2(Number(r.taxable_base) || 0),
    tax_rate: Number(r.tax_rate) || 0,
    tax_amount: round2(Number(r.tax_amount) || 0),
  }));
  totals.total_use_tax = round2(useTax.reduce((s, u) => s + u.tax_amount, 0));

  // Period calibration — when the user has reconciled against the official
  // NetSuite Sales Tax Liability report, attach those figures here so the
  // ST-3 XML exporter can prefer them over our computed totals.
  const calibRows = await tsql<{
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
    SELECT total_sales::float8 AS total_sales,
           exempt_sales::float8 AS exempt_sales,
           taxable_sales::float8 AS taxable_sales,
           total_tax::float8 AS total_tax,
           source, notes, entered_by,
           entered_at::text, updated_at::text
    FROM sales_tax_period_calibrations
    WHERE tenant_id = ${ctx.tenant.id}
      AND state = ${state}
      AND period_start = ${input.period_start}::date
      AND period_end = ${input.period_end}::date
  `;
  const computedTotalSales = round2(totals.gross_sales);
  const computedTaxableSales = round2(totals.taxable_sales);
  const computedTotalTax = round2(totals.total_tax_owed);
  const calibration: LiabilityCalibration | null = calibRows[0]
    ? {
        total_sales: Number(calibRows[0].total_sales),
        exempt_sales: Number(calibRows[0].exempt_sales),
        taxable_sales: Number(calibRows[0].taxable_sales),
        total_tax: Number(calibRows[0].total_tax),
        source: calibRows[0].source,
        notes: calibRows[0].notes,
        entered_by: calibRows[0].entered_by,
        entered_at: calibRows[0].entered_at,
        updated_at: calibRows[0].updated_at,
        variance: {
          total_sales: round2(computedTotalSales - Number(calibRows[0].total_sales)),
          taxable_sales: round2(computedTaxableSales - Number(calibRows[0].taxable_sales)),
          total_tax: round2(computedTotalTax - Number(calibRows[0].total_tax)),
        },
      }
    : null;

  return {
    state,
    period_start: input.period_start,
    period_end: input.period_end,
    totals: {
      gross_sales: computedTotalSales,
      exempt_sales: round2(totals.exempt_sales),
      taxable_sales: computedTaxableSales,
      state_tax: round2(totals.state_tax),
      local_tax: round2(totals.local_tax),
      total_tax_owed: computedTotalTax,
      total_use_tax: round2(totals.total_use_tax),
      invoice_count: totals.invoice_count,
    },
    jurisdictions,
    use_tax: useTax,
    master_breakdown: [], // TODO (phase 2): per-location rollup when is_master
    unmapped: {
      invoice_count: unmappedCount,
      gross_sales: round2(unmappedGross),
      tax_collected: round2(unmappedTax),
    },
    calibration,
  };
}

// ────────────────────────────────────────────────────────────────────────
// Exporters
// ────────────────────────────────────────────────────────────────────────

/**
 * CSV export — one row per jurisdiction, plus a totals row. Safe for audit
 * binder or manual cross-check against GTC entry.
 */
export function exportLiabilityCsv(report: LiabilityReport): string {
  const esc = (v: unknown) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };

  const header = [
    'jurisdiction_code',
    'jurisdiction',
    'county',
    'state_rate',
    'local_rate',
    'gross_sales',
    'exempt_sales',
    'taxable_sales',
    'state_tax',
    'local_tax',
    'total_tax',
    'invoice_count',
  ].join(',');

  const body = report.jurisdictions.map((j) =>
    [
      j.jurisdiction_code ?? '',
      j.jurisdiction_name,
      j.county ?? '',
      j.state_rate,
      j.local_rate,
      j.gross_sales.toFixed(2),
      j.exempt_sales.toFixed(2),
      j.taxable_sales.toFixed(2),
      j.state_tax.toFixed(2),
      j.local_tax.toFixed(2),
      j.total_tax.toFixed(2),
      j.invoice_count,
    ].map(esc).join(',')
  );

  const useTaxRows = report.use_tax.map((u) =>
    ['', `USE TAX ${u.jurisdiction_code} reason ${u.reason_code}`, '', '', u.tax_rate, '', '', u.taxable_base.toFixed(2), '', u.tax_amount.toFixed(2), u.tax_amount.toFixed(2), '']
      .map(esc).join(',')
  );

  const totals = [
    '',
    'TOTAL',
    '',
    '',
    '',
    report.totals.gross_sales.toFixed(2),
    report.totals.exempt_sales.toFixed(2),
    report.totals.taxable_sales.toFixed(2),
    report.totals.state_tax.toFixed(2),
    report.totals.local_tax.toFixed(2),
    (report.totals.total_tax_owed + report.totals.total_use_tax).toFixed(2),
    report.totals.invoice_count,
  ].map(esc).join(',');

  return [header, ...body, ...useTaxRows, totals].join('\n') + '\n';
}

/**
 * ST-3 XML — conforms to docs/ga-st3-spec/ST3_FileSchemaV2018.xsd.
 *
 * Element ordering in the XSD is strict; GTC rejects out-of-order uploads.
 * If a field doesn't apply to the tenant (motor fuel, Atlanta, master
 * breakdown), emit it with a zero value rather than omitting — the XSD
 * marks most of Part A / D as required.
 *
 * Current gaps (tracked in docs/SALES_TAX_MODULE.md roadmap):
 *   - MFTables / MFOffRoadTables: motor fuel addendum, empty for now.
 *     CLS doesn't sell fuel; only trips when we onboard a fuel-selling tenant.
 *   - MasterSalesDistributions: populated only when meta.is_master=true AND
 *     the caller supplies report.master_breakdown (phase-2 work).
 */
export function exportLiabilityST3Xml(report: LiabilityReport, meta: ST3FilingMeta): string {
  const zero = 0;
  const isMaster = !!meta.is_master;
  const isAmended = !!meta.is_amended;
  const noSales = !!meta.no_sales;

  // Part A totals — prefer calibration (authoritative NetSuite report
  // figures) over our computed totals when present. This ensures the
  // ST-3 we file matches the source-of-truth report to the penny while
  // the cutover is still in progress.
  const totalSales = report.calibration?.total_sales ?? report.totals.gross_sales;
  const exemptSales = report.calibration?.exempt_sales ?? report.totals.exempt_sales;
  const taxableSales = report.calibration?.taxable_sales ?? report.totals.taxable_sales;
  const totalSalesTax = report.calibration?.total_tax ?? report.totals.total_tax_owed;
  const totalUseTax = report.totals.total_use_tax;
  const prePaidLocalSUMF = meta.pre_paid_local_sumf ?? 0;
  const totalTaxCollected = totalSalesTax;
  const totalSalesAndUseTax = round2(totalSalesTax + totalUseTax + prePaidLocalSUMF);
  const excessTax = meta.excess_tax ?? 0;
  const totalVendorsComp = meta.total_vendors_comp ?? 0;
  const previousPrePaid = meta.previous_pre_paid ?? 0;
  const currentPrePaid = meta.current_pre_paid ?? 0;
  const totalRemittanceDue = round2(
    totalSalesAndUseTax + excessTax - totalVendorsComp - previousPrePaid + currentPrePaid
  );

  const paymentAmount = meta.payment.payment_amount ?? totalRemittanceDue;

  // Part B Line 1 — StateTaxableSales (all sales at the state rate)
  const stateTaxableSales = taxableSales;
  const stateTaxableJetFuelSales = 0;
  const stateTaxableEnergySales = 0;

  // SalesDistributions — GTC rejects duplicate jurisdiction codes, so we
  // consolidate here. Multiple source rows can map to the same GA DOR code
  // (e.g. GA_FULTON + GA_FULTON_EAST POINT + GA_FULTON_COLLEGE PARK all
  // resolve to 060; GA_CLAYTON + GA_CLAYTON CO both resolve to 031).
  // The report UI keeps the granular rows for debugging; the XML emits one
  // <SalesDistribution> per final jurisdiction_code with summed dollars.
  const consolidatedSales = new Map<string, { taxable: number; tax: number; rateEnd: string }>();
  for (const j of report.jurisdictions) {
    if (!j.jurisdiction_code) continue;
    const cur = consolidatedSales.get(j.jurisdiction_code);
    if (cur) {
      cur.taxable += j.taxable_sales;
      cur.tax += j.total_tax;
      // Use the earliest rate_end_date among merged rows (most conservative).
      if (j.rate_end_date < cur.rateEnd) cur.rateEnd = j.rate_end_date;
    } else {
      consolidatedSales.set(j.jurisdiction_code, {
        taxable: j.taxable_sales,
        tax: j.total_tax,
        rateEnd: j.rate_end_date,
      });
    }
  }
  // When a calibration is in effect, scale each jurisdiction's taxable +
  // tax proportionally so the SalesDistributions sum matches the
  // (calibrated) header totals. GTC cross-validates the sum, so leaving
  // raw per-jurisdiction numbers under calibrated headers would reject.
  // The variance absorbs into the largest jurisdiction as a last-line
  // adjustment to ensure exact summation despite per-row rounding.
  const computedTaxableSum = Array.from(consolidatedSales.values()).reduce((s, v) => s + v.taxable, 0);
  const computedTaxSum = Array.from(consolidatedSales.values()).reduce((s, v) => s + v.tax, 0);
  const scaleTaxable = report.calibration && computedTaxableSum > 0
    ? report.calibration.taxable_sales / computedTaxableSum
    : 1;
  const scaleTax = report.calibration && computedTaxSum > 0
    ? report.calibration.total_tax / computedTaxSum
    : 1;
  const scaledEntries = Array.from(consolidatedSales.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([code, agg]) => ({
      code,
      taxable: round2(agg.taxable * scaleTaxable),
      tax: round2(agg.tax * scaleTax),
      rateEnd: agg.rateEnd,
    }));
  if (report.calibration && scaledEntries.length > 0) {
    const sumTaxable = scaledEntries.reduce((s, e) => s + e.taxable, 0);
    const sumTax = scaledEntries.reduce((s, e) => s + e.tax, 0);
    // Drop residual pennies into the largest jurisdiction so the file balances.
    const biggest = scaledEntries.reduce((max, e) => e.taxable > max.taxable ? e : max, scaledEntries[0]);
    biggest.taxable = round2(biggest.taxable + (report.calibration.taxable_sales - sumTaxable));
    biggest.tax = round2(biggest.tax + (report.calibration.total_tax - sumTax));
  }
  const salesDistributions = scaledEntries
    .map(
      (e) => `
      <SalesDistribution>
        <SalesJurisdictionCode>${xml(e.code)}</SalesJurisdictionCode>
        <SalesTaxableSales>${money(e.taxable)}</SalesTaxableSales>
        <SalesRateEndDate>${e.rateEnd}</SalesRateEndDate>
        <SalesTaxAmount>${money(e.tax)}</SalesTaxAmount>
      </SalesDistribution>`
    )
    .join('');

  // MasterSalesDistributions — populated only when is_master
  const masterSalesDistributions = isMaster && report.master_breakdown.length > 0
    ? report.master_breakdown.flatMap((loc) =>
        loc.jurisdictions
          .filter((j) => j.jurisdiction_code)
          .map(
            (j) => `
      <MasterSalesDistribution>
        <MasterSalesLocationSTN>${xml(loc.location_stn)}</MasterSalesLocationSTN>
        <MasterSalesJurisdictionCode>${xml(j.jurisdiction_code!)}</MasterSalesJurisdictionCode>
        <MasterSalesTaxableSales>${money(j.taxable_sales)}</MasterSalesTaxableSales>
        <MasterSalesTaxCollected>${money(j.total_tax)}</MasterSalesTaxCollected>
        <MasterSalesRateEndDate>${j.rate_end_date}</MasterSalesRateEndDate>
        <MasterSalesTaxAmount>${money(j.total_tax)}</MasterSalesTaxAmount>
      </MasterSalesDistribution>`
          )
      ).join('')
    : '';

  // UseTaxDistributions — consolidated by (jurisdiction, reason, location)
  // since GTC also rejects duplicate use-tax rows with the same triple.
  const consolidatedUse = new Map<string, typeof report.use_tax[number]>();
  for (const u of report.use_tax) {
    const key = `${u.jurisdiction_code}|${u.reason_code}|${u.location_stn ?? ''}`;
    const cur = consolidatedUse.get(key);
    if (cur) {
      cur.tax_amount = round2(cur.tax_amount + u.tax_amount);
      cur.taxable_base = round2(cur.taxable_base + u.taxable_base);
    } else {
      consolidatedUse.set(key, { ...u });
    }
  }
  const useTaxDistributions = Array.from(consolidatedUse.values())
    .sort((a, b) => (a.jurisdiction_code + a.reason_code).localeCompare(b.jurisdiction_code + b.reason_code))
    .map(
      (u) => `
      <UseTaxDistribution>
        <UseJurisdictionCode>${xml(u.jurisdiction_code)}</UseJurisdictionCode>
        <UseTaxReasonCode>${u.reason_code}</UseTaxReasonCode>
        <UseRateEndDate>${u.rate_end_date}</UseRateEndDate>
        <UseTaxAmount>${money(u.tax_amount)}</UseTaxAmount>
        <UseLocationSTN>${xml(u.location_stn ?? '')}</UseLocationSTN>
      </UseTaxDistribution>`
    )
    .join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<ST3ReturnFile>
  <Returns>
    <Return>
      <STN>${xml(meta.stn)}</STN>
      <FilingPeriod>${report.period_end}</FilingPeriod>
      <Amended>${isAmended}</Amended>
      <Master>${isMaster}</Master>
      <NoSales>${noSales}</NoSales>
      <Name>${xml(meta.name)}</Name>
      <Address1>${xml(meta.address1)}</Address1>
      <Address2>${xml(meta.address2 ?? '')}</Address2>
      <TotalSales>${money(totalSales)}</TotalSales>
      <ExemptSales>${money(exemptSales)}</ExemptSales>
      <TaxableSales>${money(taxableSales)}</TaxableSales>
      <TotalSalesTax>${money(totalSalesTax)}</TotalSalesTax>
      <TotalUseTax>${money(totalUseTax)}</TotalUseTax>
      <Pre-PaidLocalSUMF>${money(prePaidLocalSUMF)}</Pre-PaidLocalSUMF>
      <TotalTaxCollected>${money(totalTaxCollected)}</TotalTaxCollected>
      <TotalSalesAndUseTax>${money(totalSalesAndUseTax)}</TotalSalesAndUseTax>
      <ExcessTax>${money(excessTax)}</ExcessTax>
      <TotalVendorsComp>${money(totalVendorsComp)}</TotalVendorsComp>
      <PreviousPrePaid>${money(previousPrePaid)}</PreviousPrePaid>
      <CurrentPrePaid>${money(currentPrePaid)}</CurrentPrePaid>
      <TotalRemittanceDue>${money(totalRemittanceDue)}</TotalRemittanceDue>
      <StateTaxableSales>${money(stateTaxableSales)}</StateTaxableSales>
      <StateTaxableJetFuelSales>${money(stateTaxableJetFuelSales)}</StateTaxableJetFuelSales>
      <StateTaxableEnergySales>${money(stateTaxableEnergySales)}</StateTaxableEnergySales>
      <VCNonMFFirst3000TAX>${money(meta.vc_non_mf_first3000_tax ?? zero)}</VCNonMFFirst3000TAX>
      <VCNonMFAfter3000TAX>${money(meta.vc_non_mf_after3000_tax ?? zero)}</VCNonMFAfter3000TAX>
      <VCOnroadMFTAX>${money(meta.vc_onroad_mf_tax ?? zero)}</VCOnroadMFTAX>
      <VCOffroadMFTAX>${money(meta.vc_offroad_mf_tax ?? zero)}</VCOffroadMFTAX>
      <VCNonMFFirst3000>${money(meta.vc_non_mf_first3000 ?? zero)}</VCNonMFFirst3000>
      <VCNonMFAfter3000>${money(meta.vc_non_mf_after3000 ?? zero)}</VCNonMFAfter3000>
      <VCOnroadMF>${money(meta.vc_onroad_mf ?? zero)}</VCOnroadMF>
      <VCOffroadMF>${money(meta.vc_offroad_mf ?? zero)}</VCOffroadMF>${
        meta.bad_debt_credit != null
          ? `
      <BadDebtCredit>${money(meta.bad_debt_credit)}</BadDebtCredit>`
          : ''
      }${
        meta.bad_debt_collected != null
          ? `
      <BadDebtCollected>${money(meta.bad_debt_collected)}</BadDebtCollected>`
          : ''
      }
      <SalesDistributions>${salesDistributions}
      </SalesDistributions>${
        masterSalesDistributions
          ? `
      <MasterSalesDistributions>${masterSalesDistributions}
      </MasterSalesDistributions>`
          : ''
      }${
        useTaxDistributions
          ? `
      <UseTaxDistributions>${useTaxDistributions}
      </UseTaxDistributions>`
          : ''
      }
      <NotificationEmail>${xml(meta.notification_email)}</NotificationEmail>
      <RoutingNumber>${xml(meta.payment.routing_number)}</RoutingNumber>
      <AccountNumber>${xml(meta.payment.account_number)}</AccountNumber>
      <AccountType>${meta.payment.account_type}</AccountType>
      <PaymentAmount>${money(paymentAmount)}</PaymentAmount>
      <PaymentDate>${meta.payment.payment_date}</PaymentDate>
    </Return>
  </Returns>
  <SoftwareVendor>${xml(meta.software_vendor ?? 'TAINDOS')}</SoftwareVendor>
  <SoftwareProduct>${xml(meta.software_product ?? 'Chief Analytics Officer')}</SoftwareProduct>
  <SoftwareErrorMessage></SoftwareErrorMessage>
</ST3ReturnFile>
`;
}

function money(n: number): string {
  return (Math.round(n * 100) / 100).toFixed(2);
}

function xml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
