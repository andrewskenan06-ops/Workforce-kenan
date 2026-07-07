-- Sales Tax — tax codes, exemption certificates, and filing periods.
--
-- Solves: "how much GA sales tax do we owe this month and where does it go?"
--
-- Design:
--   tax_codes          jurisdiction-level rate tables, effective-dated so
--                      historical invoices always use the rate in force on
--                      their invoice_date (rate-at-time-of-sale).
--   tax_exemption_certificates
--                      per-customer resale / agricultural / nonprofit
--                      exemption certs. If a customer has an active cert
--                      on invoice_date, tax_amount = 0 on that invoice.
--   tax_filing_periods log of filing runs — the ST-3 snapshot we generated
--                      and submitted to GA DOR. Immutable once filed.
--
-- Resolution at invoice-post time (lib/erp/sales-tax.ts):
--   1. If customer.is_taxable=false OR has active exemption cert → $0 tax
--   2. Look up tax_code by (state, ship_to_postal_code → county) and
--      invoice_date between effective_date and effective_until
--   3. Per line: taxable if items.is_taxable, tax = extended * total_rate
--   4. Store per-line tax_amount + header tax_total (already columns)
--
-- ST-3 report (app/(dashboard)/admin/sales-tax-liability/page.tsx):
--   Aggregate ar_invoices by tax_code.jurisdiction_code over a period,
--   split state_rate vs local_rate, export XML matching GA DOR's schema.

-- ============================================================================
-- 1. tax_codes — jurisdictional rate tables
-- ============================================================================

CREATE TABLE IF NOT EXISTS tax_codes (
  id                   SERIAL PRIMARY KEY,
  tenant_id            UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,

  -- Jurisdiction identity
  country              VARCHAR(2)  NOT NULL DEFAULT 'US',
  state                VARCHAR(2)  NOT NULL,
  county               VARCHAR(100),       -- null = state-only rate (e.g. flat-rate state)
  city                 VARCHAR(100),       -- null for county-level rates
  -- GA DOR jurisdiction code used on ST-3 filings. Source: GA DOR rate chart.
  -- E.g. Fulton = '060', DeKalb = '044'. Leave null for non-GA for now.
  jurisdiction_code    VARCHAR(20),

  -- Display
  name                 VARCHAR(150) NOT NULL,   -- "Fulton County, GA"
  short_code           VARCHAR(40)  NOT NULL,   -- "GA-FULTON" (internal key)

  -- Rate breakdown (stored as decimals: 0.04 = 4%)
  state_rate           NUMERIC(8,5) NOT NULL DEFAULT 0,
  local_rate           NUMERIC(8,5) NOT NULL DEFAULT 0,   -- county + city combined
  total_rate           NUMERIC(8,5) GENERATED ALWAYS AS (state_rate + local_rate) STORED,

  -- Optional per-component breakdown for ST-3 XML (LOST/SPLOST/ESPLOST/TSPLOST/MOST)
  lost_rate            NUMERIC(8,5),
  splost_rate          NUMERIC(8,5),
  esplost_rate         NUMERIC(8,5),
  tsplost_rate         NUMERIC(8,5),
  most_rate            NUMERIC(8,5),

  -- Effective dating — rate lookup uses invoice_date BETWEEN effective_date AND effective_until.
  -- effective_until NULL = still in force.
  effective_date       DATE NOT NULL,
  effective_until      DATE,

  -- Does this code apply to shipping/freight line items?
  -- GA: shipping is taxable when the underlying item is taxable.
  shipping_taxable     BOOLEAN NOT NULL DEFAULT true,

  is_active            BOOLEAN NOT NULL DEFAULT true,
  notes                TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE (tenant_id, short_code, effective_date)
);

CREATE INDEX IF NOT EXISTS idx_tax_codes_tenant_state_county
  ON tax_codes(tenant_id, state, county);
CREATE INDEX IF NOT EXISTS idx_tax_codes_tenant_effective
  ON tax_codes(tenant_id, effective_date, effective_until);
CREATE INDEX IF NOT EXISTS idx_tax_codes_tenant_jurisdiction
  ON tax_codes(tenant_id, jurisdiction_code) WHERE jurisdiction_code IS NOT NULL;

-- ============================================================================
-- 2. tax_exemption_certificates — per-customer resale / exempt status
-- ============================================================================
--
-- A customer is exempt on an invoice when:
--   - They have a row here
--   - is_active = true
--   - invoice_date >= issued_date
--   - (expires_at IS NULL OR invoice_date <= expires_at)
--   - state matches the invoice's ship_to_state (certs are state-specific)

CREATE TABLE IF NOT EXISTS tax_exemption_certificates (
  id                SERIAL PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id       INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,

  certificate_number VARCHAR(100) NOT NULL,
  certificate_type   VARCHAR(40)  NOT NULL DEFAULT 'resale',
    -- 'resale', 'agricultural', 'manufacturing', 'nonprofit', 'government', 'other'

  state             VARCHAR(2)   NOT NULL,        -- scope of this certificate

  -- Reason / description shown on ST-3
  reason            TEXT,

  issued_date       DATE NOT NULL,
  expires_at        DATE,                         -- NULL = no expiration (rare)

  -- Optional file pointer (uploaded PDF of the cert)
  document_url      TEXT,

  is_active         BOOLEAN NOT NULL DEFAULT true,
  notes             TEXT,
  created_by        VARCHAR(255),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE (tenant_id, customer_id, certificate_number)
);

CREATE INDEX IF NOT EXISTS idx_tax_exempt_certs_tenant_customer
  ON tax_exemption_certificates(tenant_id, customer_id, is_active);
CREATE INDEX IF NOT EXISTS idx_tax_exempt_certs_tenant_state
  ON tax_exemption_certificates(tenant_id, state);

-- ============================================================================
-- 3. tax_filing_periods — record of what we filed, when, and for how much
-- ============================================================================
--
-- One row per (state, period_start, period_end). Immutable once status='filed'.
-- Holds the aggregate numbers reported on that return + pointer to the
-- generated XML/CSV artifacts so we can re-download for audit.

CREATE TABLE IF NOT EXISTS tax_filing_periods (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,

  state                 VARCHAR(2)  NOT NULL,
  period_start          DATE NOT NULL,
  period_end            DATE NOT NULL,
  filing_frequency      VARCHAR(20) NOT NULL DEFAULT 'monthly',
    -- 'monthly', 'quarterly', 'annual'

  -- Aggregates (snapshot at filing time — not recomputed)
  gross_sales           NUMERIC(14,2) NOT NULL DEFAULT 0,
  exempt_sales          NUMERIC(14,2) NOT NULL DEFAULT 0,
  taxable_sales         NUMERIC(14,2) NOT NULL DEFAULT 0,
  state_tax             NUMERIC(14,2) NOT NULL DEFAULT 0,
  local_tax             NUMERIC(14,2) NOT NULL DEFAULT 0,
  total_tax_owed        NUMERIC(14,2) NOT NULL DEFAULT 0,

  -- Per-jurisdiction breakdown (JSON so we don't need a second table for a report artifact)
  jurisdiction_breakdown JSONB,

  -- Filing lifecycle
  status                VARCHAR(20) NOT NULL DEFAULT 'draft',
    -- 'draft' (report generated, not filed)
    -- 'filed' (Justin uploaded XML to GTC)
    -- 'paid'  (remitted + confirmed)
    -- 'amended' (superseded by another row)

  filed_at              TIMESTAMPTZ,
  filed_by              VARCHAR(255),
  confirmation_number   VARCHAR(100),    -- GTC confirmation

  paid_at               TIMESTAMPTZ,
  payment_reference     VARCHAR(100),
  payment_journal_entry_id INTEGER REFERENCES journal_entries(id),

  -- Artifacts
  xml_artifact          TEXT,            -- the ST-3 XML we generated (persisted for audit)
  csv_artifact          TEXT,

  notes                 TEXT,
  created_by            VARCHAR(255),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE (tenant_id, state, period_start, period_end, filing_frequency)
);

CREATE INDEX IF NOT EXISTS idx_tax_filing_periods_tenant_state_period
  ON tax_filing_periods(tenant_id, state, period_start DESC);
CREATE INDEX IF NOT EXISTS idx_tax_filing_periods_tenant_status
  ON tax_filing_periods(tenant_id, status);

-- ============================================================================
-- 4. ar_invoice_lines — add tax_code pointer for traceability
-- ============================================================================
--
-- Lets the liability report join back to tax_codes for jurisdiction
-- grouping without having to re-resolve by ZIP. Nullable: historical
-- lines without a tax code still work (report treats them as state-only
-- or needs manual coding).

ALTER TABLE ar_invoice_lines
  ADD COLUMN IF NOT EXISTS tax_code_id INTEGER REFERENCES tax_codes(id),
  ADD COLUMN IF NOT EXISTS tax_rate_snapshot NUMERIC(8,5);

CREATE INDEX IF NOT EXISTS idx_ar_invoice_lines_tenant_tax_code
  ON ar_invoice_lines(tenant_id, tax_code_id) WHERE tax_code_id IS NOT NULL;

ALTER TABLE ar_invoices
  ADD COLUMN IF NOT EXISTS tax_code_id INTEGER REFERENCES tax_codes(id),
  ADD COLUMN IF NOT EXISTS tax_exemption_certificate_id INTEGER REFERENCES tax_exemption_certificates(id);

CREATE INDEX IF NOT EXISTS idx_ar_invoices_tenant_tax_code
  ON ar_invoices(tenant_id, tax_code_id) WHERE tax_code_id IS NOT NULL;
