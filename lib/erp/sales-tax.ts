// Sales tax calculation — the resolver used at invoice post time.
//
// Responsibilities:
//   - Look up the applicable tax_code for a (state, zip, invoice_date) tuple
//     via shipping_zones (zip → county) then tax_codes (county + effective dates).
//   - Check whether the customer has an active exemption certificate for
//     the invoice's state on invoice_date.
//   - For a set of invoice lines, return per-line tax_amount + the tax_code
//     that was used (for traceability on the invoice header/lines).
//
// Design notes:
//   - Rate-at-time-of-sale: resolveTaxCode filters by invoice_date BETWEEN
//     effective_date AND effective_until (NULL = still in force).
//   - Per-item taxability: items.is_taxable=false means that line is $0
//     regardless of customer/jurisdiction (e.g. labor-only items).
//   - Shipping: tax_code.shipping_taxable controls whether shipping_total
//     is taxed. GA says yes when the underlying goods are taxable.
//   - No tax_code found (e.g. zip not in shipping_zones) → returns null
//     tax_code + $0 tax + a warning. Caller decides how to surface it.

import type { TenantContext } from '@/lib/tenant';
import type { tquery } from '@/lib/db/tenant-query';

type Tsql = ReturnType<typeof tquery>;

export interface TaxCodeRow {
  id: number;
  name: string;
  short_code: string;
  state: string;
  county: string | null;
  jurisdiction_code: string | null;
  state_rate: number;
  local_rate: number;
  total_rate: number;
  shipping_taxable: boolean;
}

export interface ExemptionCertRow {
  id: number;
  certificate_number: string;
  certificate_type: string;
  state: string;
  expires_at: string | null;
}

export interface ResolveTaxCodeInput {
  state: string | null;
  postalCode: string | null;
  invoiceDate: string;  // 'YYYY-MM-DD'
}

/**
 * Look up the tax_code that applies to a delivery address on a given date.
 * Returns null if no match (unknown ZIP, no rate in force, etc.).
 */
export async function resolveTaxCode(
  ctx: TenantContext,
  tsql: Tsql,
  input: ResolveTaxCodeInput
): Promise<TaxCodeRow | null> {
  if (!input.state || !input.postalCode) return null;
  const state = input.state.trim().toUpperCase();
  if (state.length !== 2) return null;

  // ZIP → county via shipping_zones. Strip ZIP+4 tail.
  const zip = input.postalCode.trim().split('-')[0];
  if (!zip) return null;

  const zoneRows = await tsql<{ county: string | null; state: string | null }>`
    SELECT county, state
    FROM shipping_zones
    WHERE tenant_id = ${ctx.tenant.id} AND zipcode = ${zip}
    LIMIT 1
  `;

  // Prefer shipping_zones; fall back to the state passed in if ZIP isn't in the table
  const county = zoneRows[0]?.county ?? null;
  const resolvedState = zoneRows[0]?.state?.toUpperCase() ?? state;

  // Look up the tax_code effective on invoice_date for this (state, county).
  // If county matches, use it. If not, try state-only (county IS NULL) as fallback.
  const rows = await tsql<TaxCodeRow>`
    SELECT id, name, short_code, state, county, jurisdiction_code,
           state_rate::float8 AS state_rate,
           local_rate::float8 AS local_rate,
           total_rate::float8 AS total_rate,
           shipping_taxable
    FROM tax_codes
    WHERE tenant_id = ${ctx.tenant.id}
      AND is_active = true
      AND state = ${resolvedState}
      AND (
        (${county}::text IS NOT NULL AND county ILIKE ${county})
        OR (${county}::text IS NULL AND county IS NULL)
      )
      AND effective_date <= ${input.invoiceDate}::date
      AND (effective_until IS NULL OR effective_until >= ${input.invoiceDate}::date)
    ORDER BY (county IS NOT NULL) DESC, effective_date DESC
    LIMIT 1
  `;

  return rows[0] ?? null;
}

/**
 * Is the customer exempt from sales tax on this invoice's state on invoice_date?
 * Honors the customers.is_taxable flag as a hard override (false = always exempt).
 */
export async function getActiveExemption(
  ctx: TenantContext,
  tsql: Tsql,
  input: { customerId: number | null; state: string | null; invoiceDate: string }
): Promise<ExemptionCertRow | null> {
  if (input.customerId == null || !input.state) return null;
  const state = input.state.trim().toUpperCase();

  // Short-circuit: customer.is_taxable=false means always exempt.
  const cust = await tsql<{ is_taxable: boolean }>`
    SELECT is_taxable FROM customers
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${input.customerId}
    LIMIT 1
  `;
  if (cust[0]?.is_taxable === false) {
    // Synthetic cert entry so callers can record "exempt by customer flag".
    return {
      id: 0,
      certificate_number: 'CUSTOMER_FLAG',
      certificate_type: 'customer_is_taxable_false',
      state,
      expires_at: null,
    };
  }

  const rows = await tsql<ExemptionCertRow>`
    SELECT id, certificate_number, certificate_type, state,
           TO_CHAR(expires_at, 'YYYY-MM-DD') AS expires_at
    FROM tax_exemption_certificates
    WHERE tenant_id = ${ctx.tenant.id}
      AND customer_id = ${input.customerId}
      AND is_active = true
      AND state = ${state}
      AND issued_date <= ${input.invoiceDate}::date
      AND (expires_at IS NULL OR expires_at >= ${input.invoiceDate}::date)
    ORDER BY issued_date DESC
    LIMIT 1
  `;
  return rows[0] ?? null;
}

// ────────────────────────────────────────────────────────────────────────
// Per-invoice calculation
// ────────────────────────────────────────────────────────────────────────

export interface CalculateInvoiceTaxLineInput {
  /** Stable id the caller uses to match the output back to their line. */
  key: string | number;
  extended: number;           // pre-tax, pre-discount line total (qty * unit_price rounded)
  discount_amount?: number;   // subtracted from extended before tax
  item_id?: number | null;    // used to look up items.is_taxable
  is_taxable_override?: boolean | null; // caller can force taxability (skips item lookup)
}

export interface CalculateInvoiceTaxInput {
  customer_id: number | null;
  ship_to_state: string | null;
  ship_to_postal_code: string | null;
  invoice_date: string;       // 'YYYY-MM-DD'
  lines: CalculateInvoiceTaxLineInput[];
  shipping_total?: number;
}

export interface InvoiceTaxLineResult {
  key: string | number;
  taxable: boolean;
  taxable_base: number;       // amount the rate was applied to
  tax_amount: number;
}

export interface CalculateInvoiceTaxResult {
  tax_code: TaxCodeRow | null;
  exemption: ExemptionCertRow | null;
  lines: InvoiceTaxLineResult[];
  shipping_tax: number;
  tax_total: number;
  warnings: string[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export async function calculateInvoiceTax(
  ctx: TenantContext,
  tsql: Tsql,
  input: CalculateInvoiceTaxInput
): Promise<CalculateInvoiceTaxResult> {
  const warnings: string[] = [];

  const exemption = await getActiveExemption(ctx, tsql, {
    customerId: input.customer_id,
    state: input.ship_to_state,
    invoiceDate: input.invoice_date,
  });

  const taxCode = await resolveTaxCode(ctx, tsql, {
    state: input.ship_to_state,
    postalCode: input.ship_to_postal_code,
    invoiceDate: input.invoice_date,
  });

  // No tax code? Emit a warning so the UI can flag it. Still returns
  // per-line zeros so the invoice posts cleanly.
  if (!taxCode && !exemption) {
    warnings.push(
      `No tax code found for ship-to ${input.ship_to_state ?? '?'} ${input.ship_to_postal_code ?? '?'} on ${input.invoice_date}. Invoice will post with $0 tax — add a tax_code or exemption cert and re-run.`
    );
  }

  // Resolve item taxability in one shot
  const itemIds = Array.from(
    new Set(
      input.lines
        .filter((l) => l.is_taxable_override == null && l.item_id != null)
        .map((l) => l.item_id as number)
    )
  );
  const itemRows =
    itemIds.length > 0
      ? await tsql<{ id: number; is_taxable: boolean }>`
          SELECT id, is_taxable FROM items
          WHERE tenant_id = ${ctx.tenant.id} AND id = ANY(${itemIds})
        `
      : [];
  const itemTaxable = new Map(itemRows.map((i) => [i.id, i.is_taxable]));

  const rate = exemption ? 0 : (taxCode?.total_rate ?? 0);
  const lineResults: InvoiceTaxLineResult[] = [];

  for (const l of input.lines) {
    const itemTaxableFlag =
      l.is_taxable_override != null
        ? l.is_taxable_override
        : l.item_id != null
        ? itemTaxable.get(l.item_id) ?? true
        : true;

    const base = round2((l.extended ?? 0) - (l.discount_amount ?? 0));
    const taxable = itemTaxableFlag && !exemption && !!taxCode && base > 0;
    const tax = taxable ? round2(base * rate) : 0;

    lineResults.push({
      key: l.key,
      taxable,
      taxable_base: taxable ? base : 0,
      tax_amount: tax,
    });
  }

  // Shipping tax: GA default is taxable when underlying goods are taxable.
  const shippingTotal = input.shipping_total ?? 0;
  const anyTaxableLine = lineResults.some((l) => l.taxable);
  const shippingTax =
    shippingTotal > 0 && anyTaxableLine && !exemption && taxCode?.shipping_taxable
      ? round2(shippingTotal * rate)
      : 0;

  const taxTotal = round2(
    lineResults.reduce((s, l) => s + l.tax_amount, 0) + shippingTax
  );

  return {
    tax_code: taxCode,
    exemption,
    lines: lineResults,
    shipping_tax: shippingTax,
    tax_total: taxTotal,
    warnings,
  };
}
