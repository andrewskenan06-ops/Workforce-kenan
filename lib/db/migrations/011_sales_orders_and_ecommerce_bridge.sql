-- Sales Orders + Ecommerce Bridge.
--
-- This migration lands:
--   1. erp_sales_orders (header) + erp_so_lines — the canonical ERP sales order
--      model, flexible enough to absorb both native ERP entry AND
--      ecommerce-derived orders via the bridge.
--   2. ecommerce_sync_log — audit + idempotency tracker for the
--      lib/erp/ecommerce-bridge.ts pull job.
--
-- The ecommerce side (nextjs-boilerplate) already has 1,500+ orders
-- and a mature NetSuite sync. This migration is step 1 of adding a
-- *second* fork from that bridge so every web/phone/in-store order
-- also lands in the new ERP. Eventually NetSuite gets cut off; the
-- ERP becomes source of truth.
--
-- Key design choices:
--   - ship_to and bill_to addresses are DENORMALIZED on the order
--     header, not FKs to customer_addresses. A historical SO must stay
--     immutable even if the customer edits their address later.
--   - customer info is snapshotted too (name/email/phone) with an
--     optional FK to customers for future analytics joins.
--   - erp_so_lines stores both a link to our items.id AND a snapshot of
--     the item_netsuite_id + name, so an ecommerce line that references
--     an item we don't have yet still gets ingested (item_id = null,
--     name_snap populated, backfill later).
--   - ecommerce_order_id has a partial unique index so the bridge is
--     idempotent — re-running the pull updates instead of dupes.

-- ============================================================================
-- 1. erp_sales_orders (header)
-- ============================================================================

CREATE TABLE IF NOT EXISTS erp_sales_orders (
  id                           SERIAL PRIMARY KEY,
  tenant_id                    UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  so_number                    VARCHAR(40) NOT NULL,

  -- Source tracking (where did this SO originate?)
  source                       VARCHAR(30) NOT NULL DEFAULT 'manual',
  source_display               VARCHAR(80),

  -- External references
  ecommerce_order_id           INTEGER,
  ecommerce_order_number       VARCHAR(80),
  netsuite_id                  VARCHAR(50),
  netsuite_order_number        VARCHAR(80),

  -- Customer (snapshot + optional FK)
  customer_id                  INTEGER REFERENCES customers(id),
  customer_number_snap         VARCHAR(40),
  customer_name_snap           VARCHAR(255),
  customer_email_snap          VARCHAR(255),
  customer_phone_snap          VARCHAR(40),
  ecommerce_customer_id        INTEGER,

  -- Ship-to (denormalized for immutability)
  ship_to_name                 VARCHAR(255),
  ship_to_address_line1        VARCHAR(255),
  ship_to_address_line2        VARCHAR(255),
  ship_to_city                 VARCHAR(100),
  ship_to_state                VARCHAR(20),
  ship_to_postal_code          VARCHAR(20),
  ship_to_country              VARCHAR(2) DEFAULT 'US',
  ship_to_latitude             NUMERIC(10,6),
  ship_to_longitude            NUMERIC(10,6),
  ship_to_delivery_notes       TEXT,
  zone_location                VARCHAR(100),

  -- Bill-to (denormalized)
  bill_to_address_line1        VARCHAR(255),
  bill_to_city                 VARCHAR(100),
  bill_to_state                VARCHAR(20),
  bill_to_postal_code          VARCHAR(20),

  -- Dates
  order_date                   DATE NOT NULL,
  requested_date               DATE,
  target_delivery_date         DATE,
  target_max_delivery_date     DATE,
  delivery_window_start        TIME,
  delivery_window_end          TIME,

  -- Statuses (orthogonal)
  status                       VARCHAR(30) NOT NULL DEFAULT 'draft',
  payment_status               VARCHAR(30),
  fulfillment_status           VARCHAR(30),

  -- Money
  currency                     VARCHAR(3) DEFAULT 'USD',
  subtotal                     NUMERIC(14,2) NOT NULL DEFAULT 0,
  tax_total                    NUMERIC(14,2) NOT NULL DEFAULT 0,
  shipping_total               NUMERIC(14,2) NOT NULL DEFAULT 0,
  discount_total               NUMERIC(14,2) NOT NULL DEFAULT 0,
  total                        NUMERIC(14,2) NOT NULL DEFAULT 0,

  -- Logistics (mirrors ecommerce columns)
  truck_type                   VARCHAR(40),
  pallet_count                 NUMERIC(10,2),
  pallet_qty_total             NUMERIC(10,2),
  cubic_yards                  NUMERIC(10,2),
  total_tsv                    NUMERIC(12,2),
  total_distance               NUMERIC(10,2),
  load_time_minutes            INTEGER,
  unload_time_minutes          INTEGER,
  total_trip_time_minutes      INTEGER,
  drive_to_time_minutes        INTEGER,
  shipping_method              VARCHAR(80),
  shipping_breakdown           JSONB,

  -- Linked docs
  trip_id                      INTEGER,
  ar_account_id                INTEGER REFERENCES gl_accounts(id),

  -- Meta
  terms                        VARCHAR(40),
  memo                         TEXT,
  internal_notes               TEXT,
  dispatch_notes               TEXT,
  created_by                   VARCHAR(255),
  approved_by                  VARCHAR(255),
  approved_at                  TIMESTAMPTZ,
  closed_at                    TIMESTAMPTZ,
  cancelled_at                 TIMESTAMPTZ,
  cancelled_reason             TEXT,

  -- Sync metadata
  sync_source                  VARCHAR(20) DEFAULT 'erp',
  sync_status                  VARCHAR(20) DEFAULT 'pending',
  sync_direction               VARCHAR(10) DEFAULT 'both',
  synced_at                    TIMESTAMPTZ,
  sync_error                   TEXT,

  created_at                   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE (tenant_id, so_number)
);

CREATE INDEX IF NOT EXISTS idx_erp_sales_orders_tenant_status   ON erp_sales_orders(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_erp_sales_orders_tenant_date     ON erp_sales_orders(tenant_id, order_date);
CREATE INDEX IF NOT EXISTS idx_erp_sales_orders_tenant_customer ON erp_sales_orders(tenant_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_erp_sales_orders_tenant_source   ON erp_sales_orders(tenant_id, source);
CREATE INDEX IF NOT EXISTS idx_erp_sales_orders_tenant_ns_num   ON erp_sales_orders(tenant_id, netsuite_order_number);

-- Partial unique: idempotent ecommerce bridge (re-runs UPDATE, not duplicate)
CREATE UNIQUE INDEX IF NOT EXISTS uniq_erp_sales_orders_ecommerce
  ON erp_sales_orders(tenant_id, ecommerce_order_id)
  WHERE ecommerce_order_id IS NOT NULL;

-- ============================================================================
-- 2. erp_so_lines
-- ============================================================================

CREATE TABLE IF NOT EXISTS erp_so_lines (
  id                      SERIAL PRIMARY KEY,
  tenant_id               UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  so_id                   INTEGER NOT NULL REFERENCES erp_sales_orders(id) ON DELETE CASCADE,
  line_number             INTEGER NOT NULL,

  -- Item linkage — may be null if the ecommerce line references an item
  -- we haven't imported yet. Description + name_snap are always populated.
  item_id                 INTEGER REFERENCES items(id),
  item_number_snap        VARCHAR(200),
  item_name_snap          VARCHAR(255),
  item_netsuite_id_snap   VARCHAR(50),
  description             TEXT,

  -- Quantities
  qty_ordered             NUMERIC(14,4) NOT NULL,
  qty_fulfilled           NUMERIC(14,4) NOT NULL DEFAULT 0,
  qty_invoiced            NUMERIC(14,4) NOT NULL DEFAULT 0,

  -- UOM
  uom_name                VARCHAR(80),

  -- Pricing
  unit_price              NUMERIC(12,4) NOT NULL DEFAULT 0,
  extended                NUMERIC(14,2) NOT NULL DEFAULT 0,
  tax_amount              NUMERIC(14,2) NOT NULL DEFAULT 0,
  discount_amount         NUMERIC(14,2) NOT NULL DEFAULT 0,

  -- Fulfillment / logistics at line level
  packaging_type          SMALLINT,
  tsv_total               NUMERIC(12,4),
  pallet_description      TEXT,
  pallet_count            NUMERIC(10,2),
  image_url               TEXT,

  -- Required delivery date for this line
  required_by_date        DATE,

  memo                    TEXT,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_erp_so_lines_tenant_so   ON erp_so_lines(tenant_id, so_id);
CREATE INDEX IF NOT EXISTS idx_erp_so_lines_tenant_item ON erp_so_lines(tenant_id, item_id);

-- ============================================================================
-- 3. ecommerce_sync_log — audit trail for bridge pulls
-- ============================================================================

CREATE TABLE IF NOT EXISTS ecommerce_sync_log (
  id                      BIGSERIAL PRIMARY KEY,
  tenant_id               UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  run_started_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  run_completed_at        TIMESTAMPTZ,
  since_timestamp         TIMESTAMPTZ,
  pulled_count            INTEGER NOT NULL DEFAULT 0,
  created_count           INTEGER NOT NULL DEFAULT 0,
  updated_count           INTEGER NOT NULL DEFAULT 0,
  skipped_count           INTEGER NOT NULL DEFAULT 0,
  failed_count            INTEGER NOT NULL DEFAULT 0,
  unresolved_items        INTEGER NOT NULL DEFAULT 0,
  status                  VARCHAR(20) NOT NULL DEFAULT 'running',
  error                   TEXT,
  triggered_by            VARCHAR(80),
  details                 JSONB
);

CREATE INDEX IF NOT EXISTS idx_ecom_sync_log_tenant_started
  ON ecommerce_sync_log(tenant_id, run_started_at DESC);

-- ============================================================================
-- 4. Roadmap status updates
-- ============================================================================

UPDATE roadmap_modules
SET status       = 'built',
    admin_path   = '/admin/sales-orders',
    completed_at = NOW(),
    updated_at   = NOW()
WHERE slug = 'sales-orders'
  AND tenant_id IN (SELECT id FROM tenants WHERE slug = 'cummin')
  AND status <> 'built';

UPDATE roadmap_modules
SET status       = 'built',
    admin_path   = '/admin/bridge/ecommerce',
    completed_at = NOW(),
    updated_at   = NOW()
WHERE slug = 'ecommerce-so-bridge'
  AND tenant_id IN (SELECT id FROM tenants WHERE slug = 'cummin')
  AND status <> 'built';

-- Also mark a few modules that are already built but still show 'planned' on the roadmap
UPDATE roadmap_modules
SET status       = 'built',
    admin_path   = '/admin/bill-payments',
    completed_at = NOW(),
    updated_at   = NOW()
WHERE slug = 'bill-payments'
  AND tenant_id IN (SELECT id FROM tenants WHERE slug = 'cummin')
  AND status <> 'built';

UPDATE roadmap_modules
SET status       = 'built',
    admin_path   = '/admin/journal-entries',
    completed_at = NOW(),
    updated_at   = NOW()
WHERE slug = 'gl-viewer'
  AND tenant_id IN (SELECT id FROM tenants WHERE slug = 'cummin')
  AND status <> 'built'
