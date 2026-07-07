-- Per-employee default shift times. Optional — when set, the auto-fill
-- weekday scheduler uses these instead of the tenant-wide business-hours
-- weekday window. NULL means "fall back to tenant business hours".

ALTER TABLE workforce_employees
  ADD COLUMN IF NOT EXISTS default_start_time TIME,
  ADD COLUMN IF NOT EXISTS default_end_time   TIME;
