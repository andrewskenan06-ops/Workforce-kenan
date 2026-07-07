-- Per-entry NetSuite overtime payroll item. Mirrors payroll_item_id
-- (migration 071) which already overrides the regular item per day.
-- This lets the kiosk role picker push BOTH legs through to NetSuite
-- using the chosen role's items, not the employee's default OT item.

ALTER TABLE workforce_timesheet_entries
  ADD COLUMN IF NOT EXISTS payroll_item_overtime_id INTEGER
    REFERENCES netsuite_payroll_items(internal_id);
