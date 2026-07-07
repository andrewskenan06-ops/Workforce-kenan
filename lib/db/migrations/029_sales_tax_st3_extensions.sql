-- Sales Tax — ST-3 filing extensions.
--
-- Backs the rewrite of lib/erp/sales-tax-report.ts against the real
-- GA DOR ST-3 XSD (see docs/ga-st3-spec/ST3_FileSchemaV2018.xsd).
--
-- What this adds:
--   tax_codes                  + indicator      (E/R/RTE/TE/TE1/F/JF/JT)
--                              + location_id    (for master-number filers)
--                              + atlanta_city   (flag — 044A/060A emit)
--   use_tax_accruals           new table — per-jurisdiction use tax with reason code
--   tax_filing_periods         payment-block + master columns so we can persist
--                              the exact inputs we handed GTC
--   company_locations          new — per-location STNs for Master=true filers

BEGIN;

-- ============================================================================
-- 1. tax_codes — add indicator + location pointer + atlanta flag
-- ============================================================================

ALTER TABLE tax_codes
  -- GA DOR jurisdiction-code suffix for this rate row. Drives the suffix
  -- appended to jurisdiction_code in the ST-3 XML:
  --   E    energy sold to manufacturers
  --   R    motor vehicles in jurisdictions with special exemptions (031/044A/060A/106)
  --   RTE  TSPLOST-exempt motor vehicles (106, > $5,000/sale)
  --   F    exempt food sourced to DeKalb outside Atlanta (044 only)
  --   TE   exempt from all TSPLOSTs
  --   TE1  exempt from TSPLOST 1 only, subject to TSPLOST 2 + other locals (148 only)
  --   JF   jet fuel — state code 000 only
  --   JT   jet fuel — local codes
  ADD COLUMN IF NOT EXISTS indicator VARCHAR(4),

  -- For Master=true filers: the location's individual sales-tax number.
  -- Joins to company_locations.location_stn.
  ADD COLUMN IF NOT EXISTS location_id INTEGER,

  -- Is this jurisdiction inside the City of Atlanta? Drives the 'A' suffix
  -- on county codes 044 (DeKalb) and 060 (Fulton).
  ADD COLUMN IF NOT EXISTS atlanta_city BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN tax_codes.indicator IS
  'GA DOR jurisdiction suffix: E, R, RTE, F, TE, TE1, JF, JT. Null = plain code.';

-- ============================================================================
-- 2. company_locations — per-location STNs for master filers
-- ============================================================================
--
-- A "Master" ST-3 return is filed under a single master STN but must break
-- down sales / collected tax / use tax by individual location STN. 4+
-- locations triggers master filing.
--
-- Nothing to seed; tenants with only one location can skip this entirely
-- and set Master=false on the XML.

CREATE TABLE IF NOT EXISTS company_locations (
  id             SERIAL PRIMARY KEY,
  tenant_id      UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,

  -- GA-issued sales-tax number for this specific location
  location_stn   VARCHAR(40) NOT NULL,
  -- Display name — e.g. "CLS - Savannah Yard"
  name           VARCHAR(200) NOT NULL,

  -- Address (for the GTC return header when this location files its own)
  address1       VARCHAR(200),
  address2       VARCHAR(200),
  city           VARCHAR(100),
  state          VARCHAR(2),
  postal_code    VARCHAR(20),

  -- Which state return this location rolls up into (usually ctx.state,
  -- but keeps the door open for multi-state filers).
  filing_state   VARCHAR(2) NOT NULL DEFAULT 'GA',

  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  notes          TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE (tenant_id, location_stn)
);

CREATE INDEX IF NOT EXISTS idx_company_locations_tenant
  ON company_locations(tenant_id, is_active);

-- Wire the tax_codes FK now that the table exists.
ALTER TABLE tax_codes
  ADD CONSTRAINT tax_codes_location_fk
    FOREIGN KEY (location_id) REFERENCES company_locations(id) ON DELETE SET NULL;

-- Every AR invoice can optionally carry which location it was sold from —
-- required for accurate master-return MasterSalesDistribution rows.
ALTER TABLE ar_invoices
  ADD COLUMN IF NOT EXISTS location_id INTEGER REFERENCES company_locations(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_ar_invoices_tenant_location
  ON ar_invoices(tenant_id, location_id) WHERE location_id IS NOT NULL;

-- ============================================================================
-- 3. use_tax_accruals — per-jurisdiction use-tax entries
-- ============================================================================
--
-- Use tax is tax the business owes on items it *purchased* (not sold) in
-- specific scenarios:
--   01  Georgia Use          (local only) — bought tax-paid in GA, used in a
--                            higher-rate county. Pay the *differential* to
--                            the higher-rate county.
--   02  Withdrawal from Inv  (local only) — pulled inventory for own use
--                            (shop trucks, yard equipment, etc.)
--   03  Import-Use (state)   — bought out-of-state with no GA tax; state
--                            portion. MUST use jurisdiction 000.
--   04  Import-Use (local)   — same, but the local portion, paired with
--                            the actual use-jurisdiction code.
--
-- Source docs: vendor bills (for 03/04), inventory adjustments (02),
-- or manual accrual entries (01). `source_type` / `source_id` points back.

CREATE TABLE IF NOT EXISTS use_tax_accruals (
  id                 SERIAL PRIMARY KEY,
  tenant_id          UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,

  -- Which period this accrual counts toward (filed on the return covering this date)
  accrual_date       DATE NOT NULL,

  state              VARCHAR(2) NOT NULL,
  jurisdiction_code  VARCHAR(20) NOT NULL,         -- 000, 044, 060A, 106E, etc.
  reason_code        VARCHAR(2)  NOT NULL CHECK (reason_code IN ('01','02','03','04')),

  -- For master filers — which location accrued it
  location_id        INTEGER REFERENCES company_locations(id) ON DELETE SET NULL,

  -- The dollars
  taxable_base       NUMERIC(14,2) NOT NULL,       -- the purchase amount
  tax_rate           NUMERIC(8,5)  NOT NULL,       -- rate applied (for audit)
  tax_amount         NUMERIC(14,2) NOT NULL,       -- what goes on the return

  -- Provenance
  source_type        VARCHAR(30),                  -- 'vendor_bill', 'inventory_withdrawal', 'manual', 'import'
  source_id          INTEGER,                      -- id in the source table
  description        TEXT,

  -- Filing — once rolled into a tax_filing_periods.id, this is immutable
  filing_period_id   INTEGER REFERENCES tax_filing_periods(id) ON DELETE SET NULL,

  created_by         VARCHAR(255),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_use_tax_tenant_date
  ON use_tax_accruals(tenant_id, state, accrual_date DESC);
CREATE INDEX IF NOT EXISTS idx_use_tax_tenant_unfiled
  ON use_tax_accruals(tenant_id, state) WHERE filing_period_id IS NULL;

-- Reason-03 sanity: Import-Use state MUST use jurisdiction 000.
ALTER TABLE use_tax_accruals
  ADD CONSTRAINT use_tax_reason_03_state_only
    CHECK (reason_code <> '03' OR jurisdiction_code = '000');

-- ============================================================================
-- 4. tax_filing_periods — payment block + master flag + use-tax totals
-- ============================================================================

ALTER TABLE tax_filing_periods
  -- Part A lines we couldn't store before
  ADD COLUMN IF NOT EXISTS total_use_tax          NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pre_paid_local_sumf    NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS excess_tax             NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_vendors_comp     NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS previous_pre_paid      NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS current_pre_paid       NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_remittance_due   NUMERIC(14,2) NOT NULL DEFAULT 0,

  -- Filing flags
  ADD COLUMN IF NOT EXISTS is_master              BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS is_amended             BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS no_sales               BOOLEAN NOT NULL DEFAULT FALSE,

  -- Payment block snapshot (what we told GTC to draft from)
  ADD COLUMN IF NOT EXISTS payment_routing_last4  VARCHAR(4),
  ADD COLUMN IF NOT EXISTS payment_account_last4  VARCHAR(4),
  ADD COLUMN IF NOT EXISTS payment_account_type   VARCHAR(1)
    CHECK (payment_account_type IN ('C','S') OR payment_account_type IS NULL),
  ADD COLUMN IF NOT EXISTS payment_date           DATE,

  -- Filer / software meta (the XSD's SoftwareVendor/Product/ErrorMessage)
  ADD COLUMN IF NOT EXISTS software_vendor        VARCHAR(100) DEFAULT 'TAINDOS',
  ADD COLUMN IF NOT EXISTS software_product       VARCHAR(100) DEFAULT 'Chief Analytics Officer';

COMMIT;
