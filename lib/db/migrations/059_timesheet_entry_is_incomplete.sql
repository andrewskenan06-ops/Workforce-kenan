-- Persist the "is_incomplete" flag (missing clock-out) on the timesheet
-- entry so pending-list queries can surface it without re-walking events
-- in JS. ensureEntryForDate sets it whenever it walks the day and finds
-- more clock_ins than real clock_outs.

ALTER TABLE workforce_timesheet_entries
  ADD COLUMN IF NOT EXISTS is_incomplete BOOLEAN NOT NULL DEFAULT FALSE;

-- Useful for the admin "needs attention" panel.
CREATE INDEX IF NOT EXISTS idx_timesheet_entries_incomplete
  ON workforce_timesheet_entries (tenant_id, entry_date DESC)
  WHERE is_incomplete = TRUE;
