-- Sales-tax period calibrations.
--
-- Lets the user reconcile the CAO's computed liability against the official
-- NetSuite Sales Tax Liability report figures for the same period. Stored
-- per (tenant, state, period). When present, the ST-3 XML export uses
-- these calibrated values instead of the computed ones — guarantees the
-- filed return matches NetSuite to the penny during the cutover window.
--
-- Why we need this: NetSuite's native report rolls up from internal
-- tax-detail subtables (TransactionTaxDetail / SalesTaxItem) that are
-- not exposed via SuiteQL, so the CAO can't reproduce the exact totals
-- from SuiteQL alone. See docs/SALES_TAX_MODULE.md.

CREATE TABLE IF NOT EXISTS sales_tax_period_calibrations (
  id              BIGSERIAL PRIMARY KEY,
  tenant_id       UUID    NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  state           TEXT    NOT NULL,
  period_start    DATE    NOT NULL,
  period_end      DATE    NOT NULL,
  -- Authoritative figures pulled from NetSuite (or another source of truth)
  total_sales     NUMERIC(14,2) NOT NULL,
  exempt_sales    NUMERIC(14,2) NOT NULL,
  taxable_sales   NUMERIC(14,2) NOT NULL,
  total_tax       NUMERIC(14,2) NOT NULL,
  source          TEXT    NOT NULL DEFAULT 'netsuite_report',
  notes           TEXT,
  entered_by      TEXT,
  entered_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, state, period_start, period_end)
);

CREATE INDEX IF NOT EXISTS idx_sales_tax_calib_tenant_period
  ON sales_tax_period_calibrations (tenant_id, state, period_start, period_end);
