-- Workforce closures — holidays and one-off date-specific operating overrides
-- for the master company calendar.
--
-- Three kinds of closure:
--   full_close     yard is closed all day (no ops, no retail)
--   early_close    yard opens normally but closes early; alt_end_time is set
--   holiday_hours  yard runs reduced hours; alt_start_time + alt_end_time set
--
-- A row with no alt_* times implies a full_close. The master calendar reads
-- this table to render holiday bands and to flag scheduled shifts that fall
-- on a closure day.
--
-- See [[business-hours]] for the default operating window this overrides.

CREATE TABLE IF NOT EXISTS workforce_closures (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  closure_date    DATE NOT NULL,
  label           TEXT NOT NULL,
  closure_type    TEXT NOT NULL CHECK (closure_type IN ('full_close', 'early_close', 'holiday_hours')),
  alt_start_time  TIME,
  alt_end_time    TIME,
  notes           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, closure_date)
);

CREATE INDEX IF NOT EXISTS workforce_closures_tenant_date_idx
  ON workforce_closures (tenant_id, closure_date);

-- Seed 2026 federal holidays (rest of year from 2026-05-19) for the cummin tenant.
-- All seeded as full_close; admin can edit to early_close / holiday_hours as needed.
INSERT INTO workforce_closures (tenant_id, closure_date, label, closure_type)
SELECT t.id, d.closure_date, d.label, 'full_close'
FROM tenants t
CROSS JOIN (VALUES
  (DATE '2026-05-25', 'Memorial Day'),
  (DATE '2026-06-19', 'Juneteenth'),
  (DATE '2026-07-03', 'Independence Day (observed)'),
  (DATE '2026-09-07', 'Labor Day'),
  (DATE '2026-11-26', 'Thanksgiving Day'),
  (DATE '2026-11-27', 'Day after Thanksgiving'),
  (DATE '2026-12-25', 'Christmas Day')
) AS d(closure_date, label)
WHERE t.slug = 'cummin'
ON CONFLICT (tenant_id, closure_date) DO NOTHING;

COMMENT ON TABLE workforce_closures IS
  'Per-tenant date-specific operating overrides: holidays, full closures, early closes.';
COMMENT ON COLUMN workforce_closures.closure_type IS
  'full_close = closed all day; early_close = normal open, alt_end_time; holiday_hours = both alt_* set.';
