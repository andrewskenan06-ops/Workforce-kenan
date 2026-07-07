// NetSuite → ERP tax backfill.
//
// Pulls line-level sales + tax data from NetSuite via SuiteQL for a date
// range and upserts into historical_sales_tax_lines. Used to:
//   1. Reconstruct historical sales-tax liability for ST-3 filings
//      (including back-tax amended returns).
//   2. Reconcile our new ar_invoices.tax_total against what NetSuite
//      actually collected during the cutover transition.
//
// Design:
//   - Legacy Tax framework confirmed on this account (see probe-tax-schema-v2).
//   - Tax data inline on TransactionLine: taxcode, taxamount, taxrate1.
//   - Revenue lines store NEGATIVE netamount (NetSuite Cr Revenue convention);
//     we flip sign to "sales-positive" on the way in.
//   - Tax code master not queryable — we resolve the display name via
//     BUILTIN.DF(taxcode) in the query itself.
//   - Idempotent: upsert keyed on (tenant_id, netsuite_uniquekey).
//
// Usage:
//   const result = await pullTaxHistory(ctx, tsql, {
//     period_start: '2025-01-01',
//     period_end:   '2026-03-31',
//     triggered_by: 'justin@cumminls.com',
//   });

import type { TenantContext } from '@/lib/tenant';
import type { tquery } from '@/lib/db/tenant-query';
import { runSuiteQLAll } from '@/lib/po-verification/netsuite-suiteql';

type Tsql = ReturnType<typeof tquery>;

// Mirror of what SuiteQL returns — string-typed because NetSuite returns
// numerics as strings in the REST response. We coerce on insert.
interface NetSuiteTaxLineRow {
  transaction_id: string;
  uniquekey: string;
  linesequencenumber: string | null;
  tranid: string | null;
  tran_number: string | null;
  tran_type: string;
  tran_date: string;          // "4/17/2026" (NetSuite MM/DD/YYYY)
  voided: string;             // 'T' | 'F'
  customer_id: string | null;
  customer_name: string | null;
  item_id: string | null;
  item_name: string | null;
  taxcode_id: string | null;
  tax_code_name: string | null;
  qty: string | null;
  netamount: string | null;
  grossamt: string | null;
  taxrate1: string | null;
  taxamount: string | null;
  taxline: string;
  mainline: string;
  nexus: string | null;
}

export interface PullTaxHistoryInput {
  period_start: string;       // YYYY-MM-DD
  period_end: string;         // YYYY-MM-DD (inclusive)
  triggered_by?: string;
}

export interface PullTaxHistoryResult {
  run_id: number;
  rows_fetched: number;
  rows_upserted: number;
  rows_skipped: number;
  total_tax_collected: number;
  total_taxable_sales: number;
  duration_ms: number;
}

const num = (v: string | null | undefined): number =>
  v == null || v === '' ? 0 : Number(v);

// Convert NetSuite MM/DD/YYYY to ISO YYYY-MM-DD
function normalizeDate(d: string | null): string | null {
  if (!d) return null;
  const m = d.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return d;           // already ISO, probably
  const [, mo, da, yr] = m;
  return `${yr}-${mo.padStart(2, '0')}-${da.padStart(2, '0')}`;
}

export async function pullTaxHistory(
  ctx: TenantContext,
  tsql: Tsql,
  input: PullTaxHistoryInput
): Promise<PullTaxHistoryResult> {
  const t0 = Date.now();

  // 1. Open a run row for observability
  const runRows = await tsql<{ id: number }>`
    INSERT INTO historical_sales_tax_runs (
      tenant_id, period_start, period_end, status, triggered_by
    ) VALUES (
      ${ctx.tenant.id},
      ${input.period_start}::date,
      ${input.period_end}::date,
      'running',
      ${input.triggered_by ?? null}
    )
    RETURNING id
  `;
  const runId = runRows[0].id;

  try {
    // 2. Pull line-level rows from NetSuite. We include ALL lines (item,
    //    shipping, and explicit tax lines) so the extract is complete. The
    //    liability report chooses which to sum.
    const query = `
      SELECT
        tl.transaction                              AS transaction_id,
        tl.uniquekey                                AS uniquekey,
        tl.linesequencenumber                       AS linesequencenumber,
        t.tranid                                    AS tranid,
        t.transactionnumber                         AS tran_number,
        t.type                                      AS tran_type,
        t.trandate                                  AS tran_date,
        t.voided                                    AS voided,
        t.entity                                    AS customer_id,
        BUILTIN.DF(t.entity)                        AS customer_name,
        tl.item                                     AS item_id,
        BUILTIN.DF(tl.item)                         AS item_name,
        tl.taxcode                                  AS taxcode_id,
        BUILTIN.DF(tl.taxcode)                      AS tax_code_name,
        tl.quantity                                 AS qty,
        tl.netamount                                AS netamount,
        tl.foreignamount                            AS grossamt,
        tl.taxrate1                                 AS taxrate1,
        tl.taxamount                                AS taxamount,
        tl.taxline                                  AS taxline,
        tl.mainline                                 AS mainline,
        t.nexus                                     AS nexus
      FROM TransactionLine tl
      JOIN Transaction t ON t.id = tl.transaction
      WHERE t.type IN ('CustInvc', 'CashSale', 'CustCred', 'CashRefund')
        AND t.trandate BETWEEN TO_DATE('${input.period_start}','YYYY-MM-DD')
                           AND TO_DATE('${input.period_end}','YYYY-MM-DD')
        AND t.posting = 'T'
        AND tl.mainline = 'F'
    `;

    const rawRows = await runSuiteQLAll<NetSuiteTaxLineRow>(query, {
      pageSize: 1000,
      maxPages: 500,       // cap at 500k rows per backfill run
    });

    // 3. Upsert in batches
    let upserted = 0;
    let skipped = 0;
    let taxCollected = 0;
    let taxableSales = 0;

    const BATCH = 200;
    for (let i = 0; i < rawRows.length; i += BATCH) {
      const batch = rawRows.slice(i, i + BATCH);
      for (const r of batch) {
        if (!r.uniquekey) { skipped++; continue; }

        // Sign correction: NetSuite stores revenue netamount negative
        // (accounting Cr convention). We want sales-positive, so flip item
        // lines. Tax-only lines (taxline='T') already carry their posting
        // sign; leave unflipped.
        //
        // taxamount on item lines is stored POSITIVE (the tax owed by the
        // customer on that line) — no flip needed. Verified against probe
        // v2 P4: SUM(taxamount) for March 2026 = +$53,210.06, which matches
        // the NetSuite "Sales Tax Liability" report to within 1.3%.
        const isTaxline = r.taxline === 'T';
        const rawNet = num(r.netamount);
        const netAmount = isTaxline ? rawNet : -rawNet;
        const taxAmount = num(r.taxamount);

        // Accumulators (only real item lines, not explicit tax lines)
        if (!isTaxline) {
          if (taxAmount > 0) taxableSales += netAmount;
          taxCollected += taxAmount;
        }

        await tsql`
          INSERT INTO historical_sales_tax_lines (
            tenant_id, netsuite_transaction_id, netsuite_uniquekey, netsuite_linesequence,
            netsuite_tran_id, netsuite_tran_number, transaction_type, invoice_date,
            voided, netsuite_customer_id, customer_name, netsuite_item_id, item_name,
            netsuite_taxcode_id, tax_code_name,
            qty, gross_amount, net_amount, tax_rate, tax_amount,
            is_taxline, mainline, netsuite_nexus_id, raw_row
          ) VALUES (
            ${ctx.tenant.id},
            ${Number(r.transaction_id)},
            ${Number(r.uniquekey)},
            ${r.linesequencenumber ? Number(r.linesequencenumber) : null},
            ${r.tranid},
            ${r.tran_number},
            ${r.tran_type},
            ${normalizeDate(r.tran_date)},
            ${r.voided === 'T'},
            ${r.customer_id ? Number(r.customer_id) : null},
            ${r.customer_name},
            ${r.item_id ? Number(r.item_id) : null},
            ${r.item_name},
            ${r.taxcode_id ? Number(r.taxcode_id) : null},
            ${r.tax_code_name},
            ${num(r.qty)},
            ${-num(r.grossamt)},
            ${netAmount},
            ${num(r.taxrate1) / 100},
            ${taxAmount},
            ${isTaxline},
            ${r.mainline === 'T'},
            ${r.nexus ? Number(r.nexus) : null},
            ${JSON.stringify(r)}::jsonb
          )
          ON CONFLICT (tenant_id, netsuite_uniquekey) DO UPDATE SET
            invoice_date  = EXCLUDED.invoice_date,
            voided        = EXCLUDED.voided,
            net_amount    = EXCLUDED.net_amount,
            tax_amount    = EXCLUDED.tax_amount,
            tax_rate      = EXCLUDED.tax_rate,
            tax_code_name = EXCLUDED.tax_code_name,
            raw_row       = EXCLUDED.raw_row,
            synced_at     = NOW()
        `;
        upserted++;
      }
    }

    // 4. Close run row with totals (for reconciliation)
    await tsql`
      UPDATE historical_sales_tax_runs
      SET status = 'complete',
          rows_fetched = ${rawRows.length},
          rows_upserted = ${upserted},
          rows_skipped = ${skipped},
          total_tax_collected = ${taxCollected},
          total_taxable_sales = ${taxableSales},
          completed_at = NOW()
      WHERE tenant_id = ${ctx.tenant.id} AND id = ${runId}
    `;

    return {
      run_id: runId,
      rows_fetched: rawRows.length,
      rows_upserted: upserted,
      rows_skipped: skipped,
      total_tax_collected: Math.round(taxCollected * 100) / 100,
      total_taxable_sales: Math.round(taxableSales * 100) / 100,
      duration_ms: Date.now() - t0,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await tsql`
      UPDATE historical_sales_tax_runs
      SET status = 'failed',
          error_message = ${msg},
          completed_at = NOW()
      WHERE tenant_id = ${ctx.tenant.id} AND id = ${runId}
    `;
    throw err;
  }
}

// ────────────────────────────────────────────────────────────────────
// Reporting off historical data
// ────────────────────────────────────────────────────────────────────

export interface HistoricalLiabilityRow {
  tax_code_name: string;
  tran_count: number;
  total_sales: number;
  non_taxable_sales: number;
  taxable_sales: number;
  tax_collected: number;
}

export async function getHistoricalLiabilityByTaxCode(
  ctx: TenantContext,
  tsql: Tsql,
  input: { period_start: string; period_end: string }
): Promise<{ rows: HistoricalLiabilityRow[]; total_collected: number; total_taxable: number }> {
  const rows = await tsql<{
    tax_code_name: string | null;
    tran_count: number;
    total_sales: number;
    non_taxable_sales: number;
    taxable_sales: number;
    tax_collected: number;
  }>`
    SELECT
      COALESCE(tax_code_name, '(none)') AS tax_code_name,
      COUNT(DISTINCT netsuite_transaction_id)::int AS tran_count,
      SUM(net_amount)::float8 AS total_sales,
      SUM(CASE WHEN tax_rate = 0 THEN net_amount ELSE 0 END)::float8 AS non_taxable_sales,
      SUM(CASE WHEN tax_rate > 0 THEN net_amount ELSE 0 END)::float8 AS taxable_sales,
      SUM(tax_amount)::float8 AS tax_collected
    FROM historical_sales_tax_lines
    WHERE tenant_id = ${ctx.tenant.id}
      AND invoice_date BETWEEN ${input.period_start}::date AND ${input.period_end}::date
      AND voided = false
      AND is_taxline = false
    GROUP BY tax_code_name
    ORDER BY SUM(tax_amount) DESC NULLS LAST
  `;

  const mapped = rows.map((r) => ({
    tax_code_name: r.tax_code_name ?? '(none)',
    tran_count: Number(r.tran_count),
    total_sales: Math.round(Number(r.total_sales || 0) * 100) / 100,
    non_taxable_sales: Math.round(Number(r.non_taxable_sales || 0) * 100) / 100,
    taxable_sales: Math.round(Number(r.taxable_sales || 0) * 100) / 100,
    tax_collected: Math.round(Number(r.tax_collected || 0) * 100) / 100,
  }));

  const total_collected = Math.round(mapped.reduce((s, r) => s + r.tax_collected, 0) * 100) / 100;
  const total_taxable = Math.round(mapped.reduce((s, r) => s + r.taxable_sales, 0) * 100) / 100;

  return { rows: mapped, total_collected, total_taxable };
}
