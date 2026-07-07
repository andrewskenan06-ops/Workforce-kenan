-- Per-entry NetSuite payroll item override on the daily timesheet.
-- Admin sets this from the pencil/Edit Time modal when the day's work
-- should be billed to a payroll item other than the employee's default
-- (e.g. an employee normally tagged Yard who spent the day driving).
-- NULL = fall back to workforce_employees.payroll_item_regular_id at
-- NetSuite push time. OT classification is still derived from the
-- employee's payroll_item_overtime_id — only the "regular" item is
-- overridden per entry.

ALTER TABLE workforce_timesheet_entries
  ADD COLUMN IF NOT EXISTS payroll_item_id INTEGER
    REFERENCES netsuite_payroll_items(internal_id);

CREATE INDEX IF NOT EXISTS idx_wf_tse_payroll_item
  ON workforce_timesheet_entries(payroll_item_id)
  WHERE payroll_item_id IS NOT NULL;
