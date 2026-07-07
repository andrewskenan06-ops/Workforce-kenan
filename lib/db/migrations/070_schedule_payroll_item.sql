-- Per-shift NetSuite payroll item override on the schedule.
-- Admin can pick which payroll item (Yard, Driver, etc.) applies to this
-- specific shift. If left NULL the push falls back to the employee's
-- default payroll_item_regular_id (see migration 069). OT classification
-- is still derived from the employee's payroll_item_overtime_id at push
-- time — only the "regular" item is overridden per shift.

ALTER TABLE workforce_schedules
  ADD COLUMN IF NOT EXISTS payroll_item_id INTEGER
    REFERENCES netsuite_payroll_items(internal_id);

CREATE INDEX IF NOT EXISTS idx_wf_sched_payroll_item
  ON workforce_schedules(payroll_item_id)
  WHERE payroll_item_id IS NOT NULL;
