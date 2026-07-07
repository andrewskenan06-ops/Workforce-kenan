-- Audit table for the logistics bridge runs.
-- Mirrors ecommerce_sync_log but with per-entity counts because one
-- bridge run pulls multiple entity types (trucks, zones, shifts,
-- routes, stops) and we want per-entity success/failure visibility.

CREATE TABLE IF NOT EXISTS logistics_sync_log (
  id                     BIGSERIAL PRIMARY KEY,
  tenant_id              UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  run_started_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  run_completed_at       TIMESTAMPTZ,
  since_timestamp        TIMESTAMPTZ,

  -- What the bridge was asked to pull. '*' = all entity types.
  entities_requested     TEXT[] NOT NULL DEFAULT ARRAY['*'],

  -- Per-entity counts (totals across all types are the sum of these)
  truck_types_pulled     INTEGER NOT NULL DEFAULT 0,
  truck_types_created    INTEGER NOT NULL DEFAULT 0,
  truck_types_updated    INTEGER NOT NULL DEFAULT 0,

  trucks_pulled          INTEGER NOT NULL DEFAULT 0,
  trucks_created         INTEGER NOT NULL DEFAULT 0,
  trucks_updated         INTEGER NOT NULL DEFAULT 0,

  zones_pulled           INTEGER NOT NULL DEFAULT 0,
  zones_created          INTEGER NOT NULL DEFAULT 0,
  zones_updated          INTEGER NOT NULL DEFAULT 0,

  shifts_pulled          INTEGER NOT NULL DEFAULT 0,
  shifts_created         INTEGER NOT NULL DEFAULT 0,
  shifts_updated         INTEGER NOT NULL DEFAULT 0,

  routes_pulled          INTEGER NOT NULL DEFAULT 0,
  routes_created         INTEGER NOT NULL DEFAULT 0,
  routes_updated         INTEGER NOT NULL DEFAULT 0,

  stops_pulled           INTEGER NOT NULL DEFAULT 0,
  stops_created          INTEGER NOT NULL DEFAULT 0,
  stops_updated          INTEGER NOT NULL DEFAULT 0,

  failed_count           INTEGER NOT NULL DEFAULT 0,
  status                 VARCHAR(20) NOT NULL DEFAULT 'running',
  error                  TEXT,
  triggered_by           VARCHAR(80),
  details                JSONB
);

CREATE INDEX IF NOT EXISTS idx_logistics_sync_log_tenant_started
  ON logistics_sync_log(tenant_id, run_started_at DESC);
