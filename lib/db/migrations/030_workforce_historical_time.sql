-- Workforce — historical NetSuite time-entry backfill.
--
-- Lands the ~48k NetSuite time-search rows (2017-2026) under the new
-- workforce module so analytics (/admin/workforce/analytics/hours) can
-- show multi-year trends out of the box.
--
-- Raw CSV rows → workforce_historical_time_entries (full provenance)
-- Roll-up      → workforce_timesheets + workforce_timesheet_entries
--                tagged ai_metadata.source='backfill'.
--
-- See docs/PAYROLL_MODULE.md "Historical Backfill" for the full pipeline.
-- Importer script: scripts/import-netsuite-time.mjs

BEGIN;

-- ============================================================================
-- 1. workforce_employees — alias for NetSuite's "Employee" column
-- ============================================================================
--
-- NetSuite exports the display name as e.g. "Maurice S Williams".
-- That rarely matches our first_name + last_name exactly (middle initial,
-- suffix, etc). Store the literal display string so the importer can
-- resolve employee_id deterministically without a fuzzy-match heuristic.

ALTER TABLE workforce_employees
  ADD COLUMN IF NOT EXISTS netsuite_display_name VARCHAR(200);

CREATE INDEX IF NOT EXISTS idx_wf_emp_netsuite_name
  ON workforce_employees(tenant_id, netsuite_display_name)
  WHERE netsuite_display_name IS NOT NULL;

-- ============================================================================
-- 2. workforce_historical_time_entries — raw CSV landing zone
-- ============================================================================
--
-- One row per CSV line. Never overwritten; re-running the importer
-- upserts on (tenant_id, netsuite_internal_id, entry_date, payroll_item)
-- so edited rows from NetSuite propagate cleanly.
--
-- The roll-up into workforce_timesheets happens in application code,
-- not in this table. Leave this as the audit trail.

CREATE TABLE IF NOT EXISTS workforce_historical_time_entries (
  id                      SERIAL PRIMARY KEY,
  tenant_id               UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,

  -- Resolution
  employee_id             INTEGER REFERENCES workforce_employees(id) ON DELETE SET NULL,
  employee_display_name   VARCHAR(200) NOT NULL,   -- literal from CSV even if unresolved

  -- When
  entry_date              DATE NOT NULL,

  -- How much — Duration parsed as HH:MM in the CSV
  hours_decimal           NUMERIC(6,2) NOT NULL,

  -- What kind of pay
  payroll_item            VARCHAR(100) NOT NULL,   -- literal CSV value
  earning_category        VARCHAR(30) NOT NULL,    -- regular|overtime|holiday|pto|bonus|stipend|unpaid|other

  -- Primary Earning Amount — pay rate at time of entry (useful for cost backfill)
  rate_amount             NUMERIC(12,4),

  -- Provenance
  netsuite_internal_id    VARCHAR(40) NOT NULL,
  netsuite_last_modified  DATE,
  source_file             VARCHAR(200),
  imported_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- Link back to the rolled-up timesheet (nullable — set when aggregation
  -- runs; cleared if we ever re-aggregate so the importer knows what's dirty)
  timesheet_id            INTEGER REFERENCES workforce_timesheets(id) ON DELETE SET NULL,

  notes                   TEXT,

  UNIQUE (tenant_id, netsuite_internal_id, entry_date, payroll_item)
);

CREATE INDEX IF NOT EXISTS idx_wf_hist_tenant_emp_date
  ON workforce_historical_time_entries(tenant_id, employee_id, entry_date);

CREATE INDEX IF NOT EXISTS idx_wf_hist_tenant_unresolved
  ON workforce_historical_time_entries(tenant_id, employee_display_name)
  WHERE employee_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_wf_hist_tenant_category
  ON workforce_historical_time_entries(tenant_id, earning_category, entry_date);

CREATE INDEX IF NOT EXISTS idx_wf_hist_tenant_unagg
  ON workforce_historical_time_entries(tenant_id, employee_id, entry_date)
  WHERE timesheet_id IS NULL AND employee_id IS NOT NULL;

-- ============================================================================
-- 3. workforce_timesheets — flag the source so analytics can isolate
-- ============================================================================
--
-- We don't need a new column; ai_metadata is JSONB and already on the table.
-- The importer sets ai_metadata = jsonb_build_object('source','backfill', ...)
-- so queries can split live vs historical when they need to:
--
--   -- live only
--   WHERE ts.ai_metadata->>'source' IS DISTINCT FROM 'backfill'
--
--   -- historical only
--   WHERE ts.ai_metadata->>'source' = 'backfill'
--
-- Partial index to speed up those filters:

CREATE INDEX IF NOT EXISTS idx_wf_ts_backfill
  ON workforce_timesheets(tenant_id, employee_id, period_start)
  WHERE (ai_metadata->>'source') = 'backfill';

COMMIT;
