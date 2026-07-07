-- Admin-side approval signal on workforce_timesheet_entries.
--
-- Until now we only had employee_approved_at + the dispute columns. The
-- admin Timesheet page needs its own signal: an admin reviews a day's
-- clock-in/clock-out and either Approves it (locking the entry as
-- payroll-ready) or unapproves to send back. Disputes still flow through
-- the existing dispute_resolved_* columns.

ALTER TABLE workforce_timesheet_entries
  ADD COLUMN IF NOT EXISTS admin_approved_at  TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS admin_approved_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS admin_review_notes TEXT;

-- Pending lookup: rows the admin still hasn't approved.
CREATE INDEX IF NOT EXISTS idx_timesheet_entries_admin_pending
  ON workforce_timesheet_entries (tenant_id, admin_approved_at)
  WHERE admin_approved_at IS NULL;
