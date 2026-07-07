-- Workforce staffing needs — required headcount per (weekday, position).
-- Drives the coverage indicator on the master calendar: for each date we
-- compare scheduled count per position against the required count and
-- flag green / yellow / red.
--
-- Phase 1: weekday-only (0=Sunday … 6=Saturday). Per-date overrides can be
-- layered on later if seasonal spikes need it.

CREATE TABLE IF NOT EXISTS workforce_staffing_needs (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  position_id    INTEGER NOT NULL REFERENCES workforce_positions(id) ON DELETE CASCADE,
  weekday        SMALLINT NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  required_count INTEGER NOT NULL CHECK (required_count >= 0),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, position_id, weekday)
);

CREATE INDEX IF NOT EXISTS workforce_staffing_needs_tenant_idx
  ON workforce_staffing_needs (tenant_id, weekday);

COMMENT ON TABLE workforce_staffing_needs IS
  'Required headcount per position per weekday. Zero means no requirement (e.g. Sunday).';
COMMENT ON COLUMN workforce_staffing_needs.weekday IS
  '0=Sunday, 1=Monday, ... 6=Saturday (matches PostgreSQL EXTRACT(DOW)).';
