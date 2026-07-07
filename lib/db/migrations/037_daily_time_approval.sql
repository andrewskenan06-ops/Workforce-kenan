-- Daily Time Approval (Workforce module)
--
-- Employees must approve their previous day's hours before they can clock in
-- the next day. Two-button flow: Approve (locks the entry) or Dispute (flags
-- it with a reason for manager correction).
--
-- Pattern mirrors the briefings clock-in gate (lib/workforce/briefings.ts).

-- ── Per-day approval columns on workforce_timesheet_entries ─────────

-- Denormalized employee_id makes "this employee's pending approvals" a
-- single-table query (no join through workforce_timesheets needed).
ALTER TABLE workforce_timesheet_entries
  ADD COLUMN IF NOT EXISTS employee_id INTEGER REFERENCES workforce_employees(id) ON DELETE CASCADE;

-- Backfill from parent timesheet for existing rows.
UPDATE workforce_timesheet_entries e
SET employee_id = ts.employee_id
FROM workforce_timesheets ts
WHERE e.timesheet_id = ts.id
  AND e.employee_id IS NULL;

-- Approval / dispute lifecycle.
ALTER TABLE workforce_timesheet_entries
  ADD COLUMN IF NOT EXISTS employee_approved_at        TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS disputed_at                 TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS dispute_reason              TEXT,
  ADD COLUMN IF NOT EXISTS dispute_resolved_at         TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS dispute_resolved_by         INTEGER REFERENCES workforce_employees(id),
  ADD COLUMN IF NOT EXISTS dispute_resolution_notes    TEXT,
  -- Last reminder sent (so the SMS cron doesn't spam)
  ADD COLUMN IF NOT EXISTS approval_reminder_sent_at   TIMESTAMPTZ;

-- Pending approvals lookup: "all entries this employee owes me an approval on".
-- Excludes already-approved and resolved-disputed entries.
CREATE INDEX IF NOT EXISTS idx_wf_tse_pending_approval
  ON workforce_timesheet_entries (tenant_id, employee_id, entry_date)
  WHERE employee_approved_at IS NULL AND dispute_resolved_at IS NULL;

-- Disputes admin queue.
CREATE INDEX IF NOT EXISTS idx_wf_tse_disputed_open
  ON workforce_timesheet_entries (tenant_id, disputed_at)
  WHERE disputed_at IS NOT NULL AND dispute_resolved_at IS NULL;

-- Sanity: backfill should have populated everything; enforce going forward.
-- (Not enforced as NOT NULL because existing rows from before the backfill
-- ran could remain NULL on a partial migration; app code defends against it.)
