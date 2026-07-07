-- Inventory ledger — one row per in/out movement per item per location.
--
-- This is the backbone of on-hand quantity and COGS. Every document
-- that moves inventory posts one row per affected (item, location):
--   - item_receipt:       qty > 0 (in)
--   - fulfillment:        qty < 0 (out) — future
--   - inventory_adjust:   qty +/-
--   - transfer_in/out:    qty +/- at source and destination
--   - build/unbuild:      qty +/- for assemblies and components
--
-- Per-row cost is captured at movement time so on-hand value is the
-- weighted sum of the historical movements (not the current default
-- cost on the item). For item_receipt rows, unit_cost includes the
-- allocated landed cost, so freight capitalization flows naturally
-- into on-hand inventory value.
--
-- Backfilled from existing posted receipt_lines at migration time.
-- After this migration, the createItemReceipt flow writes one
-- inventory_movements row per receipt line atomically (see
-- lib/erp/item-receipts.ts).

CREATE TABLE IF NOT EXISTS inventory_movements (
  id                    BIGSERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  item_id               INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  location_id           INTEGER REFERENCES locations(id),
  movement_date         DATE NOT NULL,
  movement_type         VARCHAR(30) NOT NULL,
  source_type           VARCHAR(50),
  source_id             INTEGER,
  source_line_id        INTEGER,
  qty                   NUMERIC(14,4) NOT NULL,
  unit_cost             NUMERIC(14,6),
  extended_cost         NUMERIC(14,2),
  memo                  TEXT,
  created_by            VARCHAR(255),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_inv_movements_tenant_item     ON inventory_movements(tenant_id, item_id, movement_date);
CREATE INDEX IF NOT EXISTS idx_inv_movements_tenant_location ON inventory_movements(tenant_id, location_id, movement_date);
CREATE INDEX IF NOT EXISTS idx_inv_movements_tenant_source   ON inventory_movements(tenant_id, source_type, source_id);

-- Prevent duplicate backfills: exactly one movement per source line
CREATE UNIQUE INDEX IF NOT EXISTS uniq_inv_movements_source_line
  ON inventory_movements(tenant_id, source_type, source_line_id)
  WHERE source_line_id IS NOT NULL;

-- Backfill from posted item receipts
INSERT INTO inventory_movements (
  tenant_id, item_id, location_id, movement_date, movement_type,
  source_type, source_id, source_line_id,
  qty, unit_cost, extended_cost, memo, created_by, created_at
)
SELECT
  rl.tenant_id,
  rl.item_id,
  r.location_id,
  r.receipt_date,
  'receipt',
  'item_receipt',
  r.id,
  rl.id,
  rl.qty_received,
  CASE WHEN rl.qty_received > 0
       THEN rl.total_inventory_cost / rl.qty_received
       ELSE 0
  END,
  rl.total_inventory_cost,
  CONCAT('Receipt ', r.receipt_number),
  r.created_by,
  COALESCE(r.posted_at, r.created_at)
FROM receipt_lines rl
JOIN item_receipts r
  ON r.id = rl.receipt_id AND r.tenant_id = rl.tenant_id
WHERE r.status = 'posted'
ON CONFLICT DO NOTHING;

-- Mark the Inventory Ledger module as built on the roadmap
UPDATE roadmap_modules
SET status       = 'built',
    admin_path   = '/admin/inventory/on-hand',
    completed_at = NOW(),
    updated_at   = NOW()
WHERE slug = 'inventory-ledger'
  AND tenant_id IN (SELECT id FROM tenants WHERE slug = 'cummin')
  AND status <> 'built'
