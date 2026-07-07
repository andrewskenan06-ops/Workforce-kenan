-- Workforce business hours — the canonical operating hours that drive
-- (a) auto-scheduling of weekday shifts for every active employee, and
-- (b) the Saturday-specific default in the admin scheduling UI.
--
-- One row per tenant. Sunday is closed (no auto-fill, no Saturday-style
-- default). Saturday is opt-in: admin schedules specific people manually.
--
-- See [[business-hours]] memory for the CLS-specific values.

CREATE TABLE IF NOT EXISTS workforce_business_hours (
  tenant_id              UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  -- Weekday shift (Mon–Fri). 06:30 ops prep → 16:30 close.
  weekday_start          TIME NOT NULL DEFAULT '06:30:00',
  weekday_end            TIME NOT NULL DEFAULT '16:30:00',
  -- Saturday default (used when admin creates a new shift on a Saturday).
  saturday_start         TIME NOT NULL DEFAULT '07:30:00',
  saturday_end           TIME NOT NULL DEFAULT '11:00:00',
  -- Toggle the nightly auto-fill of Mon–Fri shifts. Saturday is always manual.
  auto_schedule_weekdays BOOLEAN NOT NULL DEFAULT true,
  -- How far ahead the cron fills. 8 weeks gives PTO planning room.
  weeks_ahead            INTEGER NOT NULL DEFAULT 8,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Seed for the cummin tenant (CLS yard).
INSERT INTO workforce_business_hours (tenant_id)
SELECT id FROM tenants WHERE slug = 'cummin'
ON CONFLICT (tenant_id) DO NOTHING;

COMMENT ON TABLE workforce_business_hours IS
  'Per-tenant operating hours. Drives auto-scheduling and shift-creation defaults.';
COMMENT ON COLUMN workforce_business_hours.auto_schedule_weekdays IS
  'When true, the nightly cron auto-fills Mon–Fri shifts for every active employee.';
COMMENT ON COLUMN workforce_business_hours.weeks_ahead IS
  'Rolling window for auto-fill. Cron ensures shifts exist for N weeks forward.';
