-- Clock-in scheduled-shift reminder flags.
--
-- These are admin-review markers set when an employee confirms the clock-in
-- prompt. They are NOT gates — clock-in is never blocked on them.
--
--   unscheduled  → no matching scheduled shift within ±4h of the punch.
--   early_punch  → clocked in >30 min before the matched shift's start.
--   late_punch   → clocked in >30 min after the matched shift's start.
--
-- Distinct from `is_late` (5-min grace) which drives the attendance coaching
-- loop in lib/workforce/attendance.ts. `late_punch` is a wider 30-min window
-- intended for the admin-review surface, not behavior cases.

ALTER TABLE workforce_clock_events
  ADD COLUMN IF NOT EXISTS unscheduled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS early_punch BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS late_punch  BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_wf_clock_events_admin_review
  ON workforce_clock_events (tenant_id, event_time)
  WHERE unscheduled = true OR early_punch = true OR late_punch = true;

COMMENT ON COLUMN workforce_clock_events.unscheduled IS
  'True when the clock-in did not match any scheduled shift within ±4 hours.';
COMMENT ON COLUMN workforce_clock_events.early_punch IS
  'True when clock-in was >30 minutes before the matched scheduled start.';
COMMENT ON COLUMN workforce_clock_events.late_punch IS
  'True when clock-in was >30 minutes after the matched scheduled start. Separate from is_late (5-min grace, attendance coaching).';
