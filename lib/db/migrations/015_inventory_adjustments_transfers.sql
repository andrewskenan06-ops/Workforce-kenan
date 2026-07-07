-- Inventory Adjustments + Transfers.
--
-- Two new document types that sit on top of the existing
-- inventory_movements ledger (migration 010):
--
--   - inventory_adjustments: corrects on-hand qty and cost at a
--     single location (shrinkage, found inventory, write-off,
--     count variance). Posts JE Dr/Cr Inventory vs Inventory
--     Variance expense account.
--
--   - inventory_transfers: moves inventory between two locations
--     at its weighted-average cost. No GL impact (assumes one
--     inventory account across locations). Each line writes two
--     movement rows: qty- at from_location, qty+ at to_location.
--
-- Both tables have a header + lines pattern. Lines carry unit_cost
-- (resolved at post time from the movement ledger for out-going
-- qty) so rollback and display don't need to recompute.

-- ============================================================================
-- 1. inventory_adjustments (header)
-- ============================================================================

CREATE TABLE IF NOT EXISTS inventory_adjustments (
  id                       SERIAL PRIMARY KEY,
  tenant_id                UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  adjustment_number        VARCHAR(40) NOT NULL,

  adjustment_date          DATE NOT NULL,
  location_id              INTEGER NOT NULL REFERENCES locations(id),

  -- 'shrinkage' | 'found' | 'write_off' | 'count_variance' | 'damage' | 'other'
  reason                   VARCHAR(30) NOT NULL DEFAULT 'count_variance',
  memo                     TEXT,

  -- Rollup of lines
  line_count               INTEGER NOT NULL DEFAULT 0,
  total_cost_impact        NUMERIC(14,2) NOT NULL DEFAULT 0,

  -- GL
  inventory_account_id     INTEGER REFERENCES gl_accounts(id),
  variance_account_id      INTEGER REFERENCES gl_accounts(id),
  journal_entry_id         INTEGER REFERENCES journal_entries(id),

  status                   VARCHAR(20) NOT NULL DEFAULT 'posted',

  created_by               VARCHAR(255),
  posted_at                TIMESTAMPTZ,
  posted_by                VARCHAR(255),
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, adjustment_number)
);

CREATE INDEX IF NOT EXISTS idx_inv_adj_tenant_date    ON inventory_adjustments(tenant_id, adjustment_date DESC);
CREATE INDEX IF NOT EXISTS idx_inv_adj_tenant_loc     ON inventory_adjustments(tenant_id, location_id);
CREATE INDEX IF NOT EXISTS idx_inv_adj_tenant_status  ON inventory_adjustments(tenant_id, status);

-- ============================================================================
-- 2. inventory_adjustment_lines
-- ============================================================================

CREATE TABLE IF NOT EXISTS inventory_adjustment_lines (
  id                       SERIAL PRIMARY KEY,
  tenant_id                UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  adjustment_id            INTEGER NOT NULL REFERENCES inventory_adjustments(id) ON DELETE CASCADE,
  line_number              INTEGER NOT NULL,

  item_id                  INTEGER NOT NULL REFERENCES items(id),
  item_number_snap         VARCHAR(80),
  item_name_snap           VARCHAR(255),

  -- qty_delta > 0 = add to on-hand (found / positive count variance)
  -- qty_delta < 0 = subtract from on-hand (shrinkage / damage / write-off)
  qty_delta                NUMERIC(14,4) NOT NULL,

  -- Unit cost used to value the movement.
  -- For negative deltas (outgoing) this is resolved at post time from
  -- the item's weighted-average cost in inventory_movements.
  -- For positive deltas this is user-supplied (or pulled from default_cost).
  unit_cost                NUMERIC(14,6) NOT NULL,
  extended_cost            NUMERIC(14,2) NOT NULL,

  memo                     TEXT,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_inv_adj_lines_tenant_adj  ON inventory_adjustment_lines(tenant_id, adjustment_id);
CREATE INDEX IF NOT EXISTS idx_inv_adj_lines_tenant_item ON inventory_adjustment_lines(tenant_id, item_id);

-- ============================================================================
-- 3. inventory_transfers (header)
-- ============================================================================

CREATE TABLE IF NOT EXISTS inventory_transfers (
  id                       SERIAL PRIMARY KEY,
  tenant_id                UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  transfer_number          VARCHAR(40) NOT NULL,

  transfer_date            DATE NOT NULL,
  from_location_id         INTEGER NOT NULL REFERENCES locations(id),
  to_location_id           INTEGER NOT NULL REFERENCES locations(id),

  memo                     TEXT,
  reference_number         VARCHAR(80),

  -- Rollup
  line_count               INTEGER NOT NULL DEFAULT 0,
  total_cost               NUMERIC(14,2) NOT NULL DEFAULT 0,

  -- 'posted' | 'voided'. Transfers don't have a draft state — they
  -- post immediately on create like item receipts.
  status                   VARCHAR(20) NOT NULL DEFAULT 'posted',

  created_by               VARCHAR(255),
  posted_at                TIMESTAMPTZ,
  posted_by                VARCHAR(255),
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, transfer_number),
  CHECK (from_location_id <> to_location_id)
);

CREATE INDEX IF NOT EXISTS idx_inv_xfer_tenant_date ON inventory_transfers(tenant_id, transfer_date DESC);
CREATE INDEX IF NOT EXISTS idx_inv_xfer_tenant_from ON inventory_transfers(tenant_id, from_location_id);
CREATE INDEX IF NOT EXISTS idx_inv_xfer_tenant_to   ON inventory_transfers(tenant_id, to_location_id);

-- ============================================================================
-- 4. inventory_transfer_lines
-- ============================================================================

CREATE TABLE IF NOT EXISTS inventory_transfer_lines (
  id                       SERIAL PRIMARY KEY,
  tenant_id                UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  transfer_id              INTEGER NOT NULL REFERENCES inventory_transfers(id) ON DELETE CASCADE,
  line_number              INTEGER NOT NULL,

  item_id                  INTEGER NOT NULL REFERENCES items(id),
  item_number_snap         VARCHAR(80),
  item_name_snap           VARCHAR(255),

  qty                      NUMERIC(14,4) NOT NULL CHECK (qty > 0),

  -- Weighted-average cost at the from_location, resolved at post time.
  unit_cost                NUMERIC(14,6) NOT NULL,
  extended_cost            NUMERIC(14,2) NOT NULL,

  memo                     TEXT,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_inv_xfer_lines_tenant_xfer ON inventory_transfer_lines(tenant_id, transfer_id);
CREATE INDEX IF NOT EXISTS idx_inv_xfer_lines_tenant_item ON inventory_transfer_lines(tenant_id, item_id);

-- ============================================================================
-- 5. Roadmap updates
-- ============================================================================

-- Mark the existing cycle-counts slug as built (its admin path is
-- the adjustments list — cycle count sheets can be generated later
-- but the adjust-and-post flow is the core of that module).
UPDATE roadmap_modules
SET status       = 'built',
    admin_path   = '/admin/inventory/adjustments',
    completed_at = NOW(),
    updated_at   = NOW()
WHERE slug = 'cycle-counts'
  AND tenant_id IN (SELECT id FROM tenants WHERE slug = 'cummin')
  AND status <> 'built';

-- Mark inventory-transfers (added in migration 012) as built.
UPDATE roadmap_modules
SET status       = 'built',
    admin_path   = '/admin/inventory/transfers',
    completed_at = NOW(),
    updated_at   = NOW()
WHERE slug = 'inventory-transfers'
  AND tenant_id IN (SELECT id FROM tenants WHERE slug = 'cummin')
  AND status <> 'built';
