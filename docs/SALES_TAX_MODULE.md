# Sales Tax Module

**Module ID:** `sales_tax`
**Version:** 0.3.0
**Status:** XML exporter validated against real GA DOR XSD. Use-tax capture + admin UI shipped. Headless GTC filing stubbed, needs sandbox creds.

The endgame is **zero-touch filing**: press one button, the return shows up filed and paid on GTC. This doc is the map from where we are to that.

---

## What Ships Today

1. **Rate resolution at invoice time** ([lib/erp/sales-tax.ts](../lib/erp/sales-tax.ts))
   - ZIP → county via `shipping_zones`, county + date → rate via `tax_codes`.
   - Honors customer exemption certificates and per-item `is_taxable`.
   - Snapshots `tax_rate_snapshot` onto each invoice line so historical returns recompute correctly after a rate change.
2. **Period liability report** ([lib/erp/sales-tax-report.ts](../lib/erp/sales-tax-report.ts))
   - Rolls up `ar_invoices` + `ar_invoice_lines` by jurisdiction.
   - Aggregates `use_tax_accruals` into the Part A Line 5 total + per-jurisdiction use-tax distributions.
   - Merges `historical_sales_tax_lines` (NetSuite backfill) so periods spanning the cutover balance.
   - Flags "unmapped" invoices (no `tax_code_id`) that need manual jurisdiction review before filing.
3. **Exports**
   - CSV (audit binder / manual GTC entry).
   - **ST-3 XML validated against [docs/ga-st3-spec/ST3_FileSchemaV2018.xsd](ga-st3-spec/ST3_FileSchemaV2018.xsd)**. Emits all of Part A, Part B state totals, SalesDistributions, UseTaxDistributions, and the payment block.
4. **Admin UIs**
   - [/admin/sales-tax-liability](../app/(dashboard)/admin/sales-tax-liability/page.tsx) — period report + exports + use-tax summary.
   - [/admin/use-tax](../app/(dashboard)/admin/use-tax/page.tsx) — enter self-assessed use-tax accruals with reason codes 01–04.
5. **GTC filer skeleton** ([lib/erp/sales-tax-gtc-filer.ts](../lib/erp/sales-tax-gtc-filer.ts)) — Playwright outline + XML preflight validator. Not wired to real GTC yet; requires sandbox creds.

---

## The ST-3 XML Format

Source: [docs/ga-st3-spec/ST3_FileSchemaV2018.xsd](ga-st3-spec/ST3_FileSchemaV2018.xsd), downloaded from dor.georgia.gov on 2026-04-20. Released 2018-04-01; still current.

Top-level shape (see the XSD for the authoritative element order):

```
<ST3ReturnFile>
  <Returns>
    <Return>
      <!-- header: STN, FilingPeriod, flags, name/address -->
      <!-- Part A lines 1-14: totals + remittance calc -->
      <!-- Part B state totals + Part D vendor comp + Part E bad debt (optional) -->
      <SalesDistributions>   <!-- per-jurisdiction sales + tax -->
      <MasterSalesDistributions>   <!-- only when Master=true -->
      <UseTaxDistributions>  <!-- per-jurisdiction + reason code -->
      <!-- MFTables / MFOffRoadTables (motor fuel addendum; empty for non-fuel tenants) -->
      <!-- payment block: email, routing, account, type, amount, date -->
    </Return>
  </Returns>
  <SoftwareVendor>TAINDOS</SoftwareVendor>
  <SoftwareProduct>Chief Analytics Officer</SoftwareProduct>
  <SoftwareErrorMessage></SoftwareErrorMessage>
</ST3ReturnFile>
```

**Gotchas baked into the exporter:**
- `Pre-PaidLocalSUMF` contains a literal hyphen in the tag name. Handled in [exportLiabilityST3Xml](../lib/erp/sales-tax-report.ts).
- Each `<SalesDistribution>` carries `<SalesRateEndDate>` — the rate's `effective_until` date (or `9999-12-31` sentinel if still in force), not the filing period end.
- Jurisdiction codes emit with indicator suffixes (`060A`, `044F`, `148TE1`, etc.) built from `tax_codes.indicator` + `tax_codes.atlanta_city`.
- Element order is strict; reordering breaks GTC import.

---

## GA Filing Reference (ST-3)

Source: GA DOR "Tips for Completing the Sales and Use Tax Return" for sales on/after 2018-04-01.

### Jurisdiction codes
- 3-digit per jurisdiction. State = `000`. Appling County = `001`.
- City of Atlanta inside DeKalb → `044A`; inside Fulton → `060A`.
- Indicator suffixes (`indicator` column in `tax_codes`):

  | Indicator | When |
  |-----------|------|
  | `E` | Energy sold to manufacturers |
  | `F` | Exempt food in DeKalb outside Atlanta (only with `044`) |
  | `JF` / `JT` | Jet fuel — `JF` with state `000`, `JT` with locals |
  | `R` | Motor vehicles in special-exemption jurisdictions (`031`, `044A`, `060A`, `106`) |
  | `RTE` | TSPLOST-exempt motor vehicles, only with `106`, > $5,000/sale |
  | `TE` | Exempt from all TSPLOSTs |
  | `TE1` | Exempt from TSPLOST 1 only (only with `148`) |

### Use-tax reason codes
| Code | Meaning |
|------|---------|
| `01` | Georgia Use (local only — bought tax-paid in GA, used in a higher-rate county) |
| `02` | Withdrawal from Inventory (local only) |
| `03` | Import-Use (state only — must use jurisdiction `000`) |
| `04` | Import-Use (local only) |

Enforced at DB level: reason `03` requires jurisdiction `000` (CHECK constraint in [029_sales_tax_st3_extensions.sql](../lib/db/migrations/029_sales_tax_st3_extensions.sql)).

### Consolidated returns
- 4+ locations → file under a master sales tax number. Per-location STNs live in `company_locations`.
- `tax_codes.location_id` links a rate row to a location when the tenant files Master=true.
- `tax_filing_periods.is_master = true` drives emission of `<MasterSalesDistributions>` in the XML.

---

## Filing Paths

GTC accepts two file formats. Ranked by how close they get us to zero-touch:

### Path A — XML import (preferred, shipped)
- **Shipped**: [exportLiabilityST3Xml](../lib/erp/sales-tax-report.ts) emits XSD-compliant XML.
- **To use**: `GET /api/erp/sales-tax/liability?state=GA&from=...&to=...&format=xml`
- **Requires** in `tenants.settings.sales_tax`:
  - `stn` — Sales & Use number
  - `name` — legal business name
  - `address1` (+ optional `address2`)
  - `notification_email`
  - `payment.routing_number`, `payment.account_number`, `payment.account_type` ('C'|'S'), `payment.payment_date`
  - optional: `is_master`, `pre_paid_local_sumf`, `excess_tax`, `total_vendors_comp`, `previous_pre_paid`, `current_pre_paid`

### Path B — Excel template import (skipped for v1)
- DOR publishes a **per-quarter versioned** Excel workbook (Q2 2026 = `version12q260xls`).
- Skipped because: cells/sheets shift between quarterly versions, the file is 4 MB, and XML is the canonical format.
- If we need it later (some tenant preference, or manual review workflow): use `exceljs` to fill the template's named ranges; the current quarter's template URL is in [docs/ga-st3-spec/README.md](ga-st3-spec/README.md).

### Path C — Headless browser filing (stubbed)
- GTC has **no public API**. Playwright skeleton lives at [lib/erp/sales-tax-gtc-filer.ts](../lib/erp/sales-tax-gtc-filer.ts).
- Throws until we install Playwright + get a GTC sandbox account to confirm the selectors.
- Credentials will live in `tenant_integrations` under `integration_key = 'ga_gtc'` (encrypted per [027_tenant_integrations.sql](../lib/db/migrations/027_tenant_integrations.sql)).

---

## Schema Anchors

| Table | Purpose |
|-------|---------|
| `tax_codes` | Jurisdiction rate cards + `indicator`, `location_id`, `atlanta_city`, `effective_until`. |
| `shipping_zones` | ZIP → county mapping. |
| `ar_invoices` / `ar_invoice_lines` | Posted sales; `tax_code_id`, `tax_amount`, `tax_rate_snapshot`. Invoices carry optional `location_id` for master filers. |
| `use_tax_accruals` | Per-jurisdiction self-assessed use tax. CHECK enforces reason-03 ↔ jurisdiction-000. |
| `company_locations` | Per-location STNs for master-number filers. |
| `tax_filing_periods` | Record of what was filed. Now carries full Part A breakdown + payment block snapshot + filing flags. |
| `historical_sales_tax_lines` | NetSuite backfill for pre-cutover periods. |
| `tenant_integrations` | Will hold GTC creds + location ID mapping when Path C ships. |

---

## Roadmap to Zero-Touch

| Phase | Deliverable | Status |
|-------|-------------|--------|
| 1 | Per-jurisdiction liability report | ✅ |
| 2 | CSV export for audit binder | ✅ |
| 3 | ST-3 XML v1 (unvalidated) | ✅ |
| 4 | `tax_codes.indicator` + `location_id` + `atlanta_city` | ✅ |
| 5 | `use_tax_accruals` table + API + admin UI | ✅ |
| 6 | XML rewritten against real 2018 XSD + preflight validator | ✅ |
| 7 | `tax_filing_periods` extended with full Part A + payment block | ✅ |
| 8 | Playwright GTC filer — real selectors, live account | ⬜ (needs sandbox creds) |
| 9 | "Save filing" action that freezes accruals into `tax_filing_periods` and stores the XML | ⬜ |
| 10 | Payment automation via Mercury ACH per remittance total | ⬜ |
| 11 | Monthly cron: close period → generate XML → preflight → Path C file → pay → audit | ⬜ |
| 12 | Additional state exporters (FL/NC/SC for Finally Wine) | ⬜ |

---

## Multi-Tenant Notes

- Every `tax_codes` row is tenant-scoped; the resolver + report enforce `WHERE tenant_id = ctx.tenant.id` via [tquery](../lib/db/tenant-query.ts).
- Each state has its own filing portal and format. GTC is GA-specific; other states need their own Path A/B/C implementations. Keep the exporter interface generic (`exportLiability<STATE>Xml`) so states don't contaminate each other.
- Filing metadata (FEIN, STN, payment bank info) lives on `tenants.settings.sales_tax`. For Path C, migrate creds to `tenant_integrations` where they belong.

---

## Related

- [docs/ga-st3-spec/](ga-st3-spec/) — real GA DOR XSD + format notes.
- [docs/NETSUITE_CONTRACTS.md](NETSUITE_CONTRACTS.md) — where `historical_sales_tax_lines` comes from.
- [C:/Users/justi/playbook/integrations/ga-gtc.md](C:/Users/justi/playbook/integrations/ga-gtc.md) — add this file when Path C ships.
