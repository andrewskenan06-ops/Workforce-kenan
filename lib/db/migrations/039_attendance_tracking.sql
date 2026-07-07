-- Attendance tracking — detect lateness on clock-in vs. scheduled shift start.
-- Powers the lateness-coaching loop (clock_event flagged late → metrics →
-- auto-coaching case after threshold) and the positive-streak loop
-- (on-time count → kudos case at configurable milestones).

ALTER TABLE workforce_clock_events
  -- The shift the employee was scheduled to work. Resolved at clock-in time
  -- so a later schedule edit doesn't rewrite history.
  ADD COLUMN IF NOT EXISTS scheduled_start_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS scheduled_schedule_id INTEGER REFERENCES workforce_schedules(id),
  -- How many minutes past scheduled_start_at they actually clocked in.
  -- 0 or negative = on time / early. >0 = late by that many minutes.
  ADD COLUMN IF NOT EXISTS tardy_minutes INTEGER,
  -- Convenience flag (tardy_minutes > grace). Materialized at clock-in.
  ADD COLUMN IF NOT EXISTS is_late BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_wf_clock_events_late
  ON workforce_clock_events (tenant_id, employee_id, event_time)
  WHERE is_late = true;

COMMENT ON COLUMN workforce_clock_events.tardy_minutes IS
  'Minutes between scheduled_start_at and event_time at clock-in. NULL if no schedule was found.';
COMMENT ON COLUMN workforce_clock_events.is_late IS
  'True when tardy_minutes > grace period (default 5 minutes). Drives lateness coaching cases.';
