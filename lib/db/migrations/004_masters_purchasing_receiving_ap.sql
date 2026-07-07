-- Masters + Purchasing + Receiving + AP — the foundational ERP transactional layer.
--
-- This migration lands four logical groups in dependency order:
--   1. Masters: locations, vendors, customers, customer_addresses, items
--   2. Purchasing: purchase_orders, po_lines
--   3. Receiving: item_receipts, receipt_lines, receipt_landed_costs,
--                 receipt_landed_cost_allocations
--   4. AP: vendor_bills, bill_lines, bill_payments, bill_payment_applications
--
-- Conventions:
--   - Every transactional table is tenant-scoped via tenant_id UUID NOT NULL.
--   - Natural keys are unique per (tenant_id, key).
--   - FK relationships stay within a single tenant; enforced at the query layer.
--   - Sync metadata (netsuite_id, website_db_id, sync_status, ...) is on every
--     transactional table so we can run bidirectional sync during the
--     transition off NetSuite + the website logistics DB.
--   - Money: NUMERIC(12,2) on lines/totals, NUMERIC(14,2) on running balances.
--   - Items carry their shipping fields (TSV, packaging type, capacity per
--     truck class) up front so the SO -> delivery_stop port (migration 006)
--     does not require an items rewrite.

-- ============================================================================
-- 1. MASTERS
-- ============================================================================

-- 1a. Locations — physical sites (yard, warehouse, office, job site)
CREATE TABLE IF NOT EXISTS locations (
  id              SERIAL PRIMARY KEY,
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code            VARCHAR(40) NOT NULL,
  name            VARCHAR(255) NOT NULL,
  type            VARCHAR(20) NOT NULL DEFAULT 'warehouse',
  address_line1   VARCHAR(255),
  address_line2   VARCHAR(255),
  city            VARCHAR(100),
  state           VARCHAR(20),
  postal_code     VARCHAR(20),
  country         VARCHAR(2) DEFAULT 'US',
  latitude        NUMERIC(10,6),
  longitude       NUMERIC(10,6),
  is_active       BOOLEAN NOT NULL DEFAULT true,
  is_default      BOOLEAN NOT NULL DEFAULT false,
  netsuite_id     VARCHAR(50),
  website_db_id   BIGINT,
  sync_source     VARCHAR(20) DEFAULT 'manual',
  sync_status     VARCHAR(20) DEFAULT 'synced',
  sync_direction  VARCHAR(10) DEFAULT 'both',
  synced_at       TIMESTAMPTZ,
  sync_error      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, code)
);

CREATE INDEX IF NOT EXISTS idx_locations_tenant_active ON locations(tenant_id, is_active);

-- 1b. Vendors — anyone we pay (item suppliers, carriers, services, 1099s)
CREATE TABLE IF NOT EXISTS vendors (
  id                          SERIAL PRIMARY KEY,
  tenant_id                   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  vendor_number               VARCHAR(40) NOT NULL,
  name                        VARCHAR(255) NOT NULL,
  legal_name                  VARCHAR(255),
  vendor_type                 VARCHAR(30) DEFAULT 'item_vendor',
  email                       VARCHAR(255),
  phone                       VARCHAR(40),
  website                     VARCHAR(255),
  tax_id                      VARCHAR(40),
  is_1099                     BOOLEAN NOT NULL DEFAULT false,
  w9_on_file                  BOOLEAN NOT NULL DEFAULT false,
  insurance_on_file           BOOLEAN NOT NULL DEFAULT false,
  insurance_expires_on        DATE,
  payment_terms               VARCHAR(20) DEFAULT 'net30',
  default_currency            VARCHAR(3) DEFAULT 'USD',
  address_line1               VARCHAR(255),
  address_line2               VARCHAR(255),
  city                        VARCHAR(100),
  state                       VARCHAR(20),
  postal_code                 VARCHAR(20),
  country                     VARCHAR(2) DEFAULT 'US',
  default_expense_account_id  INTEGER REFERENCES gl_accounts(id),
  default_freight_account_id  INTEGER REFERENCES gl_accounts(id),
  default_ap_account_id       INTEGER REFERENCES gl_accounts(id),
  notes                       TEXT,
  is_active                   BOOLEAN NOT NULL DEFAULT true,
  netsuite_id                 VARCHAR(50),
  website_db_id               BIGINT,
  sync_source                 VARCHAR(20) DEFAULT 'manual',
  sync_status                 VARCHAR(20) DEFAULT 'synced',
  sync_direction              VARCHAR(10) DEFAULT 'in',
  synced_at                   TIMESTAMPTZ,
  sync_error                  TEXT,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, vendor_number)
);

CREATE INDEX IF NOT EXISTS idx_vendors_tenant_active ON vendors(tenant_id, is_active);
CREATE INDEX IF NOT EXISTS idx_vendors_tenant_name   ON vendors(tenant_id, name);

-- 1c. Customers
CREATE TABLE IF NOT EXISTS customers (
  id                          SERIAL PRIMARY KEY,
  tenant_id                   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_number             VARCHAR(40) NOT NULL,
  name                        VARCHAR(255) NOT NULL,
  legal_name                  VARCHAR(255),
  customer_type               VARCHAR(30) DEFAULT 'business',
  email                       VARCHAR(255),
  phone                       VARCHAR(40),
  alt_phone                   VARCHAR(40),
  payment_terms               VARCHAR(20) DEFAULT 'net30',
  credit_limit                NUMERIC(12,2),
  is_taxable                  BOOLEAN NOT NULL DEFAULT true,
  tax_exempt_certificate      VARCHAR(100),
  default_revenue_account_id  INTEGER REFERENCES gl_accounts(id),
  default_ar_account_id       INTEGER REFERENCES gl_accounts(id),
  bill_to_line1               VARCHAR(255),
  bill_to_line2               VARCHAR(255),
  bill_to_city                VARCHAR(100),
  bill_to_state               VARCHAR(20),
  bill_to_postal_code         VARCHAR(20),
  bill_to_country             VARCHAR(2) DEFAULT 'US',
  notes                       TEXT,
  is_active                   BOOLEAN NOT NULL DEFAULT true,
  netsuite_id                 VARCHAR(50),
  website_db_id               BIGINT,
  sync_source                 VARCHAR(20) DEFAULT 'manual',
  sync_status                 VARCHAR(20) DEFAULT 'synced',
  sync_direction              VARCHAR(10) DEFAULT 'in',
  synced_at                   TIMESTAMPTZ,
  sync_error                  TEXT,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, customer_number)
);

CREATE INDEX IF NOT EXISTS idx_customers_tenant_active ON customers(tenant_id, is_active);
CREATE INDEX IF NOT EXISTS idx_customers_tenant_name   ON customers(tenant_id, name);

-- 1d. Customer addresses — additional ship-to locations beyond the bill-to.
-- Each customer can have many delivery addresses. SOs (mig 005) snapshot the
-- chosen address onto the SO header so historical docs are immutable.
CREATE TABLE IF NOT EXISTS customer_addresses (
  id                  SERIAL PRIMARY KEY,
  tenant_id           UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id         INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  label               VARCHAR(100),
  contact_name        VARCHAR(255),
  contact_phone       VARCHAR(40),
  line1               VARCHAR(255) NOT NULL,
  line2               VARCHAR(255),
  city                VARCHAR(100),
  state               VARCHAR(20),
  postal_code         VARCHAR(20),
  country             VARCHAR(2) DEFAULT 'US',
  latitude            NUMERIC(10,6),
  longitude           NUMERIC(10,6),
  google_place_id     VARCHAR(255),
  delivery_notes      TEXT,
  is_default_shipping BOOLEAN NOT NULL DEFAULT false,
  is_active           BOOLEAN NOT NULL DEFAULT true,
  netsuite_id         VARCHAR(50),
  website_db_id       BIGINT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_customer_addresses_tenant_customer ON customer_addresses(tenant_id, customer_id);

-- 1e. Items — the master that everything else FKs into.
-- Includes shipping/dispatch fields up front so migration 006 (logistics)
-- doesn't have to ALTER this table again.
CREATE TABLE IF NOT EXISTS items (
  id                                 SERIAL PRIMARY KEY,
  tenant_id                          UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  item_number                        VARCHAR(80) NOT NULL,
  name                               VARCHAR(255) NOT NULL,
  description                        TEXT,
  item_type                          VARCHAR(20) NOT NULL DEFAULT 'inventory',
  category                           VARCHAR(80),
  -- Units of measure / conversions
  sales_uom                          VARCHAR(20) DEFAULT 'each',
  base_uom                           VARCHAR(20) DEFAULT 'each',
  base_to_sale_factor                NUMERIC(14,6) DEFAULT 1,
  common_uom                         NUMERIC(14,6) DEFAULT 1,
  weight_per_unit                    NUMERIC(12,4),
  weight_uom                         VARCHAR(10) DEFAULT 'lb',
  -- Costing & pricing
  default_cost                       NUMERIC(12,4),
  default_sales_price                NUMERIC(12,4),
  costing_method                     VARCHAR(20) DEFAULT 'weighted_average',
  default_landed_cost_allocation     VARCHAR(10) DEFAULT 'weight',
  -- GL defaults
  default_inventory_account_id       INTEGER REFERENCES gl_accounts(id),
  default_cogs_account_id            INTEGER REFERENCES gl_accounts(id),
  default_revenue_account_id         INTEGER REFERENCES gl_accounts(id),
  default_expense_account_id         INTEGER REFERENCES gl_accounts(id),
  -- Shipping / dispatch (used by SO -> delivery_stop algorithm)
  packaging_type                     SMALLINT,
  preferred_delivery_type            VARCHAR(20),
  tsv_per_unit                       NUMERIC(12,4),
  single_axle_max_units              NUMERIC(12,4),
  tandem_axle_max_units              NUMERIC(12,4),
  flatbed_max_units                  NUMERIC(12,4),
  dumptruck_max_nest_qty             NUMERIC(12,4),
  flex_items_flatbed_max_qty         NUMERIC(12,4),
  can_be_direct_shipped              BOOLEAN NOT NULL DEFAULT false,
  max_delivery_qty_su                NUMERIC(12,4),
  -- Misc
  is_taxable                         BOOLEAN NOT NULL DEFAULT true,
  is_active                          BOOLEAN NOT NULL DEFAULT true,
  preferred_vendor_id                INTEGER REFERENCES vendors(id),
  notes                              TEXT,
  netsuite_id                        VARCHAR(50),
  website_db_id                      BIGINT,
  sync_source                        VARCHAR(20) DEFAULT 'manual',
  sync_status                        VARCHAR(20) DEFAULT 'synced',
  sync_direction                     VARCHAR(10) DEFAULT 'in',
  synced_at                          TIMESTAMPTZ,
  sync_error                         TEXT,
  created_at                         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, item_number)
);

CREATE INDEX IF NOT EXISTS idx_items_tenant_active   ON items(tenant_id, is_active);
CREATE INDEX IF NOT EXISTS idx_items_tenant_type     ON items(tenant_id, item_type);
CREATE INDEX IF NOT EXISTS idx_items_tenant_category ON items(tenant_id, category);
CREATE INDEX IF NOT EXISTS idx_items_tenant_pkg      ON items(tenant_id, packaging_type);

-- ============================================================================
-- 2. PURCHASING — purchase orders + lines
-- ============================================================================

CREATE TABLE IF NOT EXISTS purchase_orders (
  id                  SERIAL PRIMARY KEY,
  tenant_id           UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  po_number           VARCHAR(40) NOT NULL,
  vendor_id           INTEGER NOT NULL REFERENCES vendors(id),
  ship_to_location_id INTEGER REFERENCES locations(id),
  -- Snapshot of vendor address at PO creation for historical immutability
  vendor_name_snap    VARCHAR(255),
  vendor_address_line1 VARCHAR(255),
  vendor_address_line2 VARCHAR(255),
  vendor_city         VARCHAR(100),
  vendor_state        VARCHAR(20),
  vendor_postal_code  VARCHAR(20),
  order_date          DATE NOT NULL,
  expected_date       DATE,
  status              VARCHAR(30) NOT NULL DEFAULT 'draft',
  payment_terms       VARCHAR(20),
  currency            VARCHAR(3) DEFAULT 'USD',
  subtotal            NUMERIC(12,2) NOT NULL DEFAULT 0,
  freight_estimate    NUMERIC(12,2) NOT NULL DEFAULT 0,
  tax_total           NUMERIC(12,2) NOT NULL DEFAULT 0,
  total               NUMERIC(12,2) NOT NULL DEFAULT 0,
  qty_received_total  NUMERIC(14,4) NOT NULL DEFAULT 0,
  qty_billed_total    NUMERIC(14,4) NOT NULL DEFAULT 0,
  memo                TEXT,
  internal_notes      TEXT,
  created_by          VARCHAR(255),
  approved_by         VARCHAR(255),
  approved_at         TIMESTAMPTZ,
  closed_at           TIMESTAMPTZ,
  cancelled_at        TIMESTAMPTZ,
  cancelled_reason    TEXT,
  netsuite_id         VARCHAR(50),
  website_db_id       BIGINT,
  sync_source         VARCHAR(20) DEFAULT 'erp',
  sync_status         VARCHAR(20) DEFAULT 'pending',
  sync_direction      VARCHAR(10) DEFAULT 'both',
  synced_at           TIMESTAMPTZ,
  sync_error          TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, po_number)
);

CREATE INDEX IF NOT EXISTS idx_po_tenant_status ON purchase_orders(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_po_tenant_vendor ON purchase_orders(tenant_id, vendor_id);
CREATE INDEX IF NOT EXISTS idx_po_tenant_date   ON purchase_orders(tenant_id, order_date);

CREATE TABLE IF NOT EXISTS po_lines (
  id                   SERIAL PRIMARY KEY,
  tenant_id            UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  po_id                INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  line_number          INTEGER NOT NULL,
  item_id              INTEGER REFERENCES items(id),
  description          TEXT,
  qty_ordered          NUMERIC(14,4) NOT NULL,
  qty_received         NUMERIC(14,4) NOT NULL DEFAULT 0,
  qty_billed           NUMERIC(14,4) NOT NULL DEFAULT 0,
  unit_cost            NUMERIC(12,4) NOT NULL DEFAULT 0,
  extended             NUMERIC(12,2) NOT NULL DEFAULT 0,
  required_by_date     DATE,
  inventory_account_id INTEGER REFERENCES gl_accounts(id),
  expense_account_id   INTEGER REFERENCES gl_accounts(id),
  memo                 TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_po_lines_tenant_po   ON po_lines(tenant_id, po_id);
CREATE INDEX IF NOT EXISTS idx_po_lines_tenant_item ON po_lines(tenant_id, item_id);

-- ============================================================================
-- 3. RECEIVING — item receipts + lines + landed cost capitalization
-- ============================================================================

CREATE TABLE IF NOT EXISTS item_receipts (
  id                       SERIAL PRIMARY KEY,
  tenant_id                UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  receipt_number           VARCHAR(40) NOT NULL,
  po_id                    INTEGER REFERENCES purchase_orders(id),
  vendor_id                INTEGER REFERENCES vendors(id),
  location_id              INTEGER REFERENCES locations(id),
  receipt_date             DATE NOT NULL,
  status                   VARCHAR(20) NOT NULL DEFAULT 'draft',
  -- Totals roll-ups (kept fresh by application code on save)
  total_item_cost          NUMERIC(14,2) NOT NULL DEFAULT 0,
  total_landed_cost        NUMERIC(14,2) NOT NULL DEFAULT 0,
  total_inventory_cost     NUMERIC(14,2) NOT NULL DEFAULT 0,
  total_weight             NUMERIC(14,4) NOT NULL DEFAULT 0,
  -- Posting bookkeeping
  posted_at                TIMESTAMPTZ,
  posted_by                VARCHAR(255),
  journal_entry_id         INTEGER REFERENCES journal_entries(id),
  void_journal_entry_id    INTEGER REFERENCES journal_entries(id),
  voided_at                TIMESTAMPTZ,
  voided_by                VARCHAR(255),
  void_reason              TEXT,
  memo                     TEXT,
  created_by               VARCHAR(255),
  netsuite_id              VARCHAR(50),
  website_db_id            BIGINT,
  sync_source              VARCHAR(20) DEFAULT 'erp',
  sync_status              VARCHAR(20) DEFAULT 'pending',
  sync_direction           VARCHAR(10) DEFAULT 'both',
  synced_at                TIMESTAMPTZ,
  sync_error               TEXT,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, receipt_number)
);

CREATE INDEX IF NOT EXISTS idx_receipts_tenant_status ON item_receipts(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_receipts_tenant_po     ON item_receipts(tenant_id, po_id);
CREATE INDEX IF NOT EXISTS idx_receipts_tenant_vendor ON item_receipts(tenant_id, vendor_id);
CREATE INDEX IF NOT EXISTS idx_receipts_tenant_date   ON item_receipts(tenant_id, receipt_date);

CREATE TABLE IF NOT EXISTS receipt_lines (
  id                      SERIAL PRIMARY KEY,
  tenant_id               UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  receipt_id              INTEGER NOT NULL REFERENCES item_receipts(id) ON DELETE CASCADE,
  po_line_id              INTEGER REFERENCES po_lines(id),
  item_id                 INTEGER NOT NULL REFERENCES items(id),
  line_number             INTEGER NOT NULL,
  qty_received            NUMERIC(14,4) NOT NULL,
  unit_cost               NUMERIC(12,4) NOT NULL DEFAULT 0,
  extended_cost           NUMERIC(14,2) NOT NULL DEFAULT 0,
  -- Snapshot of item weight at receive time, used for by-weight allocations
  weight_per_unit         NUMERIC(12,4),
  extended_weight         NUMERIC(14,4) NOT NULL DEFAULT 0,
  -- Landed cost rolled up from receipt_landed_cost_allocations
  allocated_landed_cost   NUMERIC(14,2) NOT NULL DEFAULT 0,
  total_inventory_cost    NUMERIC(14,2) NOT NULL DEFAULT 0,
  -- GL routing
  inventory_account_id    INTEGER REFERENCES gl_accounts(id),
  gr_ir_account_id        INTEGER REFERENCES gl_accounts(id),
  memo                    TEXT,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_receipt_lines_tenant_receipt ON receipt_lines(tenant_id, receipt_id);
CREATE INDEX IF NOT EXISTS idx_receipt_lines_tenant_item    ON receipt_lines(tenant_id, item_id);
CREATE INDEX IF NOT EXISTS idx_receipt_lines_tenant_po_line ON receipt_lines(tenant_id, po_line_id);

-- Landed cost rows: one per cost category (freight, fuel, duty, ...) on a receipt.
-- Capitalizes into Inventory via the allocation table below.
CREATE TABLE IF NOT EXISTS receipt_landed_costs (
  id                  SERIAL PRIMARY KEY,
  tenant_id           UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  receipt_id          INTEGER NOT NULL REFERENCES item_receipts(id) ON DELETE CASCADE,
  cost_type           VARCHAR(30) NOT NULL,
  truck_type          VARCHAR(10),
  vendor_id           INTEGER REFERENCES vendors(id),
  amount              NUMERIC(14,2) NOT NULL,
  allocation_method   VARCHAR(10) NOT NULL DEFAULT 'weight',
  -- Accrual account (e.g., Cummin uses 2016 "Landed Cost - Item Vendor")
  accrual_account_id  INTEGER REFERENCES gl_accounts(id),
  -- Set when the corresponding freight/duty bill is matched and posted
  bill_id             INTEGER,
  bill_line_id        INTEGER,
  cleared_at          TIMESTAMPTZ,
  description         TEXT,
  -- Source mapping (links back to the truck-to-landedcostamount field rule)
  source_field_name   VARCHAR(50),
  netsuite_id         VARCHAR(50),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rlc_tenant_receipt ON receipt_landed_costs(tenant_id, receipt_id);
CREATE INDEX IF NOT EXISTS idx_rlc_tenant_bill    ON receipt_landed_costs(tenant_id, bill_id);
CREATE INDEX IF NOT EXISTS idx_rlc_tenant_vendor  ON receipt_landed_costs(tenant_id, vendor_id);

CREATE TABLE IF NOT EXISTS receipt_landed_cost_allocations (
  id                       SERIAL PRIMARY KEY,
  tenant_id                UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  receipt_landed_cost_id   INTEGER NOT NULL REFERENCES receipt_landed_costs(id) ON DELETE CASCADE,
  receipt_line_id          INTEGER NOT NULL REFERENCES receipt_lines(id) ON DELETE CASCADE,
  amount                   NUMERIC(14,2) NOT NULL,
  basis                    NUMERIC(14,4),
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rlca_tenant_rlc  ON receipt_landed_cost_allocations(tenant_id, receipt_landed_cost_id);
CREATE INDEX IF NOT EXISTS idx_rlca_tenant_line ON receipt_landed_cost_allocations(tenant_id, receipt_line_id);

-- ============================================================================
-- 4. AP — vendor bills + lines + payments
-- ============================================================================

CREATE TABLE IF NOT EXISTS vendor_bills (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  internal_number       VARCHAR(40) NOT NULL,
  vendor_bill_number    VARCHAR(80),
  vendor_id             INTEGER NOT NULL REFERENCES vendors(id),
  bill_date             DATE NOT NULL,
  due_date              DATE,
  received_date         DATE,
  status                VARCHAR(20) NOT NULL DEFAULT 'draft',
  bill_type             VARCHAR(20) NOT NULL DEFAULT 'item',
  payment_terms         VARCHAR(20),
  currency              VARCHAR(3) DEFAULT 'USD',
  subtotal              NUMERIC(14,2) NOT NULL DEFAULT 0,
  tax_total             NUMERIC(14,2) NOT NULL DEFAULT 0,
  freight_total         NUMERIC(14,2) NOT NULL DEFAULT 0,
  total                 NUMERIC(14,2) NOT NULL DEFAULT 0,
  paid_amount           NUMERIC(14,2) NOT NULL DEFAULT 0,
  balance               NUMERIC(14,2) NOT NULL DEFAULT 0,
  ap_account_id         INTEGER REFERENCES gl_accounts(id),
  memo                  TEXT,
  internal_notes        TEXT,
  created_by            VARCHAR(255),
  approved_by           VARCHAR(255),
  approved_at           TIMESTAMPTZ,
  posted_at             TIMESTAMPTZ,
  posted_by             VARCHAR(255),
  journal_entry_id      INTEGER REFERENCES journal_entries(id),
  void_journal_entry_id INTEGER REFERENCES journal_entries(id),
  voided_at             TIMESTAMPTZ,
  voided_by             VARCHAR(255),
  void_reason           TEXT,
  document_url          TEXT,
  netsuite_id           VARCHAR(50),
  website_db_id         BIGINT,
  sync_source           VARCHAR(20) DEFAULT 'erp',
  sync_status           VARCHAR(20) DEFAULT 'pending',
  sync_direction        VARCHAR(10) DEFAULT 'both',
  synced_at             TIMESTAMPTZ,
  sync_error            TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, internal_number)
);

CREATE INDEX IF NOT EXISTS idx_bills_tenant_status ON vendor_bills(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_bills_tenant_vendor ON vendor_bills(tenant_id, vendor_id);
CREATE INDEX IF NOT EXISTS idx_bills_tenant_date   ON vendor_bills(tenant_id, bill_date);
CREATE INDEX IF NOT EXISTS idx_bills_tenant_due    ON vendor_bills(tenant_id, due_date);
CREATE INDEX IF NOT EXISTS idx_bills_tenant_type   ON vendor_bills(tenant_id, bill_type);

CREATE TABLE IF NOT EXISTS bill_lines (
  id                       SERIAL PRIMARY KEY,
  tenant_id                UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  bill_id                  INTEGER NOT NULL REFERENCES vendor_bills(id) ON DELETE CASCADE,
  line_number              INTEGER NOT NULL,
  line_type                VARCHAR(20) NOT NULL DEFAULT 'item',
  item_id                  INTEGER REFERENCES items(id),
  po_line_id               INTEGER REFERENCES po_lines(id),
  receipt_line_id          INTEGER REFERENCES receipt_lines(id),
  receipt_landed_cost_id   INTEGER REFERENCES receipt_landed_costs(id),
  description              TEXT,
  qty                      NUMERIC(14,4),
  unit_cost                NUMERIC(12,4),
  extended                 NUMERIC(14,2) NOT NULL DEFAULT 0,
  variance_amount          NUMERIC(14,2) NOT NULL DEFAULT 0,
  gl_account_id            INTEGER REFERENCES gl_accounts(id),
  department               VARCHAR(100),
  location_id              INTEGER REFERENCES locations(id),
  class                    VARCHAR(100),
  tax_code                 VARCHAR(20),
  memo                     TEXT,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bill_lines_tenant_bill         ON bill_lines(tenant_id, bill_id);
CREATE INDEX IF NOT EXISTS idx_bill_lines_tenant_item         ON bill_lines(tenant_id, item_id);
CREATE INDEX IF NOT EXISTS idx_bill_lines_tenant_po_line      ON bill_lines(tenant_id, po_line_id);
CREATE INDEX IF NOT EXISTS idx_bill_lines_tenant_receipt_line ON bill_lines(tenant_id, receipt_line_id);
CREATE INDEX IF NOT EXISTS idx_bill_lines_tenant_rlc          ON bill_lines(tenant_id, receipt_landed_cost_id);

CREATE TABLE IF NOT EXISTS bill_payments (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  payment_number        VARCHAR(40) NOT NULL,
  vendor_id             INTEGER NOT NULL REFERENCES vendors(id),
  payment_date          DATE NOT NULL,
  payment_method        VARCHAR(20) NOT NULL,
  bank_account_id       INTEGER REFERENCES gl_accounts(id),
  ap_account_id         INTEGER REFERENCES gl_accounts(id),
  amount                NUMERIC(14,2) NOT NULL,
  reference_number      VARCHAR(80),
  external_id           VARCHAR(100),
  status                VARCHAR(20) NOT NULL DEFAULT 'draft',
  cleared_date          DATE,
  memo                  TEXT,
  created_by            VARCHAR(255),
  posted_at             TIMESTAMPTZ,
  posted_by             VARCHAR(255),
  journal_entry_id      INTEGER REFERENCES journal_entries(id),
  void_journal_entry_id INTEGER REFERENCES journal_entries(id),
  voided_at             TIMESTAMPTZ,
  voided_by             VARCHAR(255),
  void_reason           TEXT,
  netsuite_id           VARCHAR(50),
  website_db_id         BIGINT,
  sync_source           VARCHAR(20) DEFAULT 'erp',
  sync_status           VARCHAR(20) DEFAULT 'pending',
  sync_direction        VARCHAR(10) DEFAULT 'both',
  synced_at             TIMESTAMPTZ,
  sync_error            TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, payment_number)
);

CREATE INDEX IF NOT EXISTS idx_payments_tenant_status ON bill_payments(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_payments_tenant_vendor ON bill_payments(tenant_id, vendor_id);
CREATE INDEX IF NOT EXISTS idx_payments_tenant_date   ON bill_payments(tenant_id, payment_date);

CREATE TABLE IF NOT EXISTS bill_payment_applications (
  id                  SERIAL PRIMARY KEY,
  tenant_id           UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  payment_id          INTEGER NOT NULL REFERENCES bill_payments(id) ON DELETE CASCADE,
  bill_id             INTEGER NOT NULL REFERENCES vendor_bills(id),
  amount_applied      NUMERIC(14,2) NOT NULL,
  discount_taken      NUMERIC(14,2) NOT NULL DEFAULT 0,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bpa_tenant_payment ON bill_payment_applications(tenant_id, payment_id);
CREATE INDEX IF NOT EXISTS idx_bpa_tenant_bill    ON bill_payment_applications(tenant_id, bill_id);

-- ============================================================================
-- 5. SYNC LOG — debug + audit trail for the bidirectional sync layer
-- ============================================================================

CREATE TABLE IF NOT EXISTS erp_sync_log (
  id            BIGSERIAL PRIMARY KEY,
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  source        VARCHAR(30) NOT NULL,
  target        VARCHAR(30) NOT NULL,
  entity_type   VARCHAR(50) NOT NULL,
  entity_id     INTEGER,
  external_id   VARCHAR(100),
  action        VARCHAR(20) NOT NULL,
  status        VARCHAR(20) NOT NULL,
  payload       JSONB,
  error         TEXT,
  duration_ms   INTEGER,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_erp_sync_log_tenant_entity ON erp_sync_log(tenant_id, entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_erp_sync_log_tenant_status ON erp_sync_log(tenant_id, status, created_at);

-- ============================================================================
-- 6. Module enablement defensive insert (no-op if already enabled by mig 001)
-- ============================================================================

INSERT INTO tenant_modules (tenant_id, module)
SELECT t.id, m.module
FROM tenants t
CROSS JOIN (VALUES ('ap'), ('receiving'), ('inventory')) AS m(module)
WHERE t.slug = 'cummin'
ON CONFLICT DO NOTHING
