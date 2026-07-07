-- AR Loop — Invoices + Customer Payments.
--
-- Mirror of the AP tables (vendor_bills, bill_lines, bill_payments,
-- bill_payment_applications) on the AR side. Closes the money-in
-- half of the GL loop.
--
-- AR invoice creation flow (see lib/erp/ar-invoices.ts):
--   1. User picks a sales order to invoice
--   2. System computes weighted-average COGS per line from
--      inventory_movements
--   3. Insert header + lines
--   4. Write negative inventory_movements rows (qty out, cost = wavg)
--   5. Update sales order qty_invoiced + roll status to 'invoiced'
--   6. Post balanced JE:
--      Dr AR                        total
--      Cr Revenue                   subtotal
--      Cr Sales Tax Payable         tax_total (if any)
--      Dr COGS                      sum(line cogs)
--      Cr Inventory                 sum(line cogs)
--
-- Customer payment flow mirrors bill payments: pick customer,
-- see open invoices, check what to pay, post JE Dr Bank / Cr AR.
--
-- Table naming: plain (no erp_ prefix) because no legacy collisions.
-- ar_invoices FKs to erp_sales_orders (prefixed due to legacy
-- sales_orders collision). Mixed naming is a known wart — tracked
-- for a future rename pass.

-- ============================================================================
-- 1. ar_invoices (header)
-- ============================================================================

CREATE TABLE IF NOT EXISTS ar_invoices (
  id                         SERIAL PRIMARY KEY,
  tenant_id                  UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  invoice_number             VARCHAR(40) NOT NULL,

  -- Type of document: 'invoice' (terms, AR open), 'sales_receipt'
  -- (paid on creation, bypasses AR), 'credit_memo' (negative).
  document_type              VARCHAR(20) NOT NULL DEFAULT 'invoice',

  -- Links back to source documents
  sales_order_id             INTEGER REFERENCES erp_sales_orders(id),
  ecommerce_order_id         INTEGER,
  netsuite_id                VARCHAR(50),
  netsuite_number            VARCHAR(80),

  -- Customer (snapshot + optional FK)
  customer_id                INTEGER REFERENCES customers(id),
  customer_name_snap         VARCHAR(255),
  customer_email_snap        VARCHAR(255),
  customer_phone_snap        VARCHAR(40),

  -- Ship-to (denormalized for immutability)
  ship_to_name               VARCHAR(255),
  ship_to_address_line1      VARCHAR(255),
  ship_to_city               VARCHAR(100),
  ship_to_state              VARCHAR(20),
  ship_to_postal_code        VARCHAR(20),

  -- Bill-to (denormalized)
  bill_to_address_line1      VARCHAR(255),
  bill_to_city               VARCHAR(100),
  bill_to_state              VARCHAR(20),
  bill_to_postal_code        VARCHAR(20),

  -- Dates
  invoice_date               DATE NOT NULL,
  due_date                   DATE,
  fulfilled_date             DATE,

  -- Status
  status                     VARCHAR(20) NOT NULL DEFAULT 'open',
  payment_terms              VARCHAR(40),

  -- Money
  currency                   VARCHAR(3) DEFAULT 'USD',
  subtotal                   NUMERIC(14,2) NOT NULL DEFAULT 0,
  shipping_total             NUMERIC(14,2) NOT NULL DEFAULT 0,
  tax_total                  NUMERIC(14,2) NOT NULL DEFAULT 0,
  discount_total             NUMERIC(14,2) NOT NULL DEFAULT 0,
  total                      NUMERIC(14,2) NOT NULL DEFAULT 0,
  paid_amount                NUMERIC(14,2) NOT NULL DEFAULT 0,
  balance                    NUMERIC(14,2) NOT NULL DEFAULT 0,

  -- GL routing
  ar_account_id              INTEGER REFERENCES gl_accounts(id),

  -- COGS roll-up (filled at post time)
  total_cogs                 NUMERIC(14,2) NOT NULL DEFAULT 0,

  -- Posting bookkeeping
  posted_at                  TIMESTAMPTZ,
  posted_by                  VARCHAR(255),
  journal_entry_id           INTEGER REFERENCES journal_entries(id),

  -- Void
  voided_at                  TIMESTAMPTZ,
  voided_by                  VARCHAR(255),
  void_reason                TEXT,
  void_journal_entry_id      INTEGER REFERENCES journal_entries(id),

  -- Meta
  memo                       TEXT,
  internal_notes             TEXT,
  created_by                 VARCHAR(255),

  -- Sync metadata
  sync_source                VARCHAR(20) DEFAULT 'erp',
  sync_status                VARCHAR(20) DEFAULT 'pending',
  sync_direction             VARCHAR(10) DEFAULT 'both',
  synced_at                  TIMESTAMPTZ,
  sync_error                 TEXT,

  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE (tenant_id, invoice_number)
);

CREATE INDEX IF NOT EXISTS idx_ar_invoices_tenant_status   ON ar_invoices(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_ar_invoices_tenant_date     ON ar_invoices(tenant_id, invoice_date);
CREATE INDEX IF NOT EXISTS idx_ar_invoices_tenant_customer ON ar_invoices(tenant_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_ar_invoices_tenant_so       ON ar_invoices(tenant_id, sales_order_id);
CREATE INDEX IF NOT EXISTS idx_ar_invoices_tenant_due      ON ar_invoices(tenant_id, due_date);

-- ============================================================================
-- 2. ar_invoice_lines
-- ============================================================================

CREATE TABLE IF NOT EXISTS ar_invoice_lines (
  id                      SERIAL PRIMARY KEY,
  tenant_id               UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  invoice_id              INTEGER NOT NULL REFERENCES ar_invoices(id) ON DELETE CASCADE,
  line_number             INTEGER NOT NULL,
  line_type               VARCHAR(20) NOT NULL DEFAULT 'item',

  -- Source link back to SO line (for audit / partial-invoice tracking)
  so_line_id              INTEGER,
  item_id                 INTEGER REFERENCES items(id),
  item_number_snap        VARCHAR(200),
  item_name_snap          VARCHAR(255),
  item_netsuite_id_snap   VARCHAR(50),
  description             TEXT,

  -- Quantities
  qty                     NUMERIC(14,4) NOT NULL,
  uom_name                VARCHAR(80),

  -- Pricing
  unit_price              NUMERIC(12,4) NOT NULL DEFAULT 0,
  extended                NUMERIC(14,2) NOT NULL DEFAULT 0,
  tax_amount              NUMERIC(14,2) NOT NULL DEFAULT 0,
  discount_amount         NUMERIC(14,2) NOT NULL DEFAULT 0,

  -- COGS snapshot (weighted average at invoice post time)
  unit_cost               NUMERIC(14,6),
  extended_cost           NUMERIC(14,2),

  -- GL routing (per line, falls back to item default)
  revenue_account_id      INTEGER REFERENCES gl_accounts(id),
  cogs_account_id         INTEGER REFERENCES gl_accounts(id),
  inventory_account_id    INTEGER REFERENCES gl_accounts(id),

  -- Inventory movement created by this line (for traceability)
  inventory_movement_id   BIGINT,

  memo                    TEXT,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ar_invoice_lines_tenant_invoice ON ar_invoice_lines(tenant_id, invoice_id);
CREATE INDEX IF NOT EXISTS idx_ar_invoice_lines_tenant_item    ON ar_invoice_lines(tenant_id, item_id);
CREATE INDEX IF NOT EXISTS idx_ar_invoice_lines_tenant_so_line ON ar_invoice_lines(tenant_id, so_line_id);

-- ============================================================================
-- 3. customer_payments
-- ============================================================================

CREATE TABLE IF NOT EXISTS customer_payments (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  payment_number        VARCHAR(40) NOT NULL,

  customer_id           INTEGER NOT NULL REFERENCES customers(id),
  customer_name_snap    VARCHAR(255),

  payment_date          DATE NOT NULL,
  payment_method        VARCHAR(20) NOT NULL,

  bank_account_id       INTEGER REFERENCES gl_accounts(id),
  ar_account_id         INTEGER REFERENCES gl_accounts(id),

  amount                NUMERIC(14,2) NOT NULL,
  unapplied_amount      NUMERIC(14,2) NOT NULL DEFAULT 0,

  reference_number      VARCHAR(80),
  external_id           VARCHAR(100),

  status                VARCHAR(20) NOT NULL DEFAULT 'cleared',
  cleared_date          DATE,

  memo                  TEXT,
  created_by            VARCHAR(255),
  posted_at             TIMESTAMPTZ,
  posted_by             VARCHAR(255),
  journal_entry_id      INTEGER REFERENCES journal_entries(id),

  -- Void
  voided_at             TIMESTAMPTZ,
  voided_by             VARCHAR(255),
  void_reason           TEXT,
  void_journal_entry_id INTEGER REFERENCES journal_entries(id),

  -- Sync metadata
  netsuite_id           VARCHAR(50),
  ecommerce_payment_id  INTEGER,
  sync_source           VARCHAR(20) DEFAULT 'erp',
  sync_status           VARCHAR(20) DEFAULT 'pending',
  sync_direction        VARCHAR(10) DEFAULT 'both',
  synced_at             TIMESTAMPTZ,
  sync_error            TEXT,

  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE (tenant_id, payment_number)
);

CREATE INDEX IF NOT EXISTS idx_customer_payments_tenant_status   ON customer_payments(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_customer_payments_tenant_customer ON customer_payments(tenant_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_customer_payments_tenant_date     ON customer_payments(tenant_id, payment_date);

-- ============================================================================
-- 4. customer_payment_applications
-- ============================================================================

CREATE TABLE IF NOT EXISTS customer_payment_applications (
  id                 SERIAL PRIMARY KEY,
  tenant_id          UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  payment_id         INTEGER NOT NULL REFERENCES customer_payments(id) ON DELETE CASCADE,
  invoice_id         INTEGER NOT NULL REFERENCES ar_invoices(id),
  amount_applied     NUMERIC(14,2) NOT NULL,
  discount_taken     NUMERIC(14,2) NOT NULL DEFAULT 0,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cpa_tenant_payment ON customer_payment_applications(tenant_id, payment_id);
CREATE INDEX IF NOT EXISTS idx_cpa_tenant_invoice ON customer_payment_applications(tenant_id, invoice_id);

-- ============================================================================
-- 5. Roadmap updates
-- ============================================================================

UPDATE roadmap_modules
SET status       = 'built',
    admin_path   = '/admin/ar-invoices',
    completed_at = NOW(),
    updated_at   = NOW()
WHERE slug = 'ar-invoices'
  AND tenant_id IN (SELECT id FROM tenants WHERE slug = 'cummin')
  AND status <> 'built';

UPDATE roadmap_modules
SET status       = 'built',
    admin_path   = '/admin/customer-payments',
    completed_at = NOW(),
    updated_at   = NOW()
WHERE slug = 'customer-payments'
  AND tenant_id IN (SELECT id FROM tenants WHERE slug = 'cummin')
  AND status <> 'built';

-- Also flip inventory-on-hand since Justin built the page in an earlier commit
UPDATE roadmap_modules
SET status       = 'built',
    admin_path   = '/admin/inventory/on-hand',
    completed_at = NOW(),
    updated_at   = NOW()
WHERE slug = 'inventory-on-hand'
  AND tenant_id IN (SELECT id FROM tenants WHERE slug = 'cummin')
  AND status <> 'built'
