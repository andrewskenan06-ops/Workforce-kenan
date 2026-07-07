-- Historical Sales Tax — per-line tax data pulled from NetSuite for back-tax
-- reconciliation and ST-3 filing prior to ERP cutover.
--
-- Fills the gap until ar_invoices becomes source-of-truth: NetSuite has the
-- real historical transactions, we mirror the tax-relevant columns here so
-- the liability report can union ar_invoices (new) with this table (legacy)
-- and produce one consistent ST-3 per period.
--
-- Load: tools/netsuite/pull-tax-history.mjs (or admin API) runs a SuiteQL
-- query against Transaction + TransactionLine and upserts into this table.
-- Idempotent: (tenant_id, netsuite_uniquekey) is the key — rerunning the
-- same period replaces existing rows rather than duplicating.
--
-- Report: SELECT ... FROM historical_sales_tax_lines WHERE invoice_date ...
-- groups by tax_code_name and SUMs taxable_sales / tax_collected, joined
-- in with ar_invoices-derived numbers for periods that straddle cutover.

CREATE TABLE IF NOT EXISTS historical_sales_tax_lines (
  id                        BIGSERIAL PRIMARY KEY,
  tenant_id                 UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,

  -- NetSuite identifiers
  netsuite_transaction_id   BIGINT       NOT NULL,
  netsuite_uniquekey        BIGINT       NOT NULL,      -- TransactionLine.uniquekey
  netsuite_linesequence     INTEGER,
  netsuite_tran_id          VARCHAR(40),                -- human-readable "23793"
  netsuite_tran_number      VARCHAR(40),                -- "CUSTINVC23793"

  -- Transaction type + status
  transaction_type          VARCHAR(20)  NOT NULL,      -- CustInvc | CashSale | CustCred | CashRefund
  invoice_date              DATE         NOT NULL,
  posting                   BOOLEAN      NOT NULL DEFAULT true,
  voided                    BOOLEAN      NOT NULL DEFAULT false,

  -- Customer (NetSuite ids — we don't FK into customers because legacy
  -- rows may reference customers we never imported)
  netsuite_customer_id      BIGINT,
  customer_name             VARCHAR(255),

  -- Item
  netsuite_item_id          BIGINT,
  item_name                 VARCHAR(255),

  -- Tax code (NetSuite internal id + resolved display name via BUILTIN.DF)
  netsuite_taxcode_id       BIGINT,
  tax_code_name             VARCHAR(100),               -- "GA_CLAYTON", "GA_FULTON__ATLANTA", etc.

  -- Quantities and amounts — stored with sign corrected to natural
  -- "sales-positive" convention (NetSuite stores revenue lines negative).
  qty                       NUMERIC(14,4),
  gross_amount              NUMERIC(14,2),              -- line extended, sign-corrected
  net_amount                NUMERIC(14,2),              -- net of line-level discount
  tax_rate                  NUMERIC(8,5),               -- decimal e.g. 0.04
  tax_amount                NUMERIC(14,2),              -- sign-corrected

  -- Whether this line is a "tax line" (NetSuite legacy tax surfaces the tax
  -- itself as a separate TransactionLine with taxline='T'). Only one side
  -- should be summed in reports — we flag both so the report can decide.
  is_taxline                BOOLEAN NOT NULL DEFAULT false,
  mainline                  BOOLEAN NOT NULL DEFAULT false,

  -- Subsidiary / nexus (we only care about GA for now, but captured for multi-state)
  netsuite_nexus_id         BIGINT,

  -- Bookkeeping
  source                    VARCHAR(20) NOT NULL DEFAULT 'netsuite_suiteql',
  synced_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  raw_row                   JSONB,                      -- full SuiteQL row for audit

  created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE (tenant_id, netsuite_uniquekey)
);

CREATE INDEX IF NOT EXISTS idx_histtax_tenant_date
  ON historical_sales_tax_lines(tenant_id, invoice_date);
CREATE INDEX IF NOT EXISTS idx_histtax_tenant_taxcode
  ON historical_sales_tax_lines(tenant_id, tax_code_name);
CREATE INDEX IF NOT EXISTS idx_histtax_tenant_trantype
  ON historical_sales_tax_lines(tenant_id, transaction_type);
CREATE INDEX IF NOT EXISTS idx_histtax_tenant_netsuite_txn
  ON historical_sales_tax_lines(tenant_id, netsuite_transaction_id);

-- Run log — one row per backfill run, for observability + resume after failure
CREATE TABLE IF NOT EXISTS historical_sales_tax_runs (
  id                   SERIAL PRIMARY KEY,
  tenant_id            UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  period_start         DATE NOT NULL,
  period_end           DATE NOT NULL,

  status               VARCHAR(20) NOT NULL DEFAULT 'running',   -- running | complete | failed
  rows_fetched         INTEGER NOT NULL DEFAULT 0,
  rows_upserted        INTEGER NOT NULL DEFAULT 0,
  rows_skipped         INTEGER NOT NULL DEFAULT 0,

  total_tax_collected  NUMERIC(14,2),                            -- snapshot: for reconciliation
  total_taxable_sales  NUMERIC(14,2),

  error_message        TEXT,
  started_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at         TIMESTAMPTZ,
  triggered_by         VARCHAR(255),

  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_histtaxruns_tenant_period
  ON historical_sales_tax_runs(tenant_id, period_start DESC);
