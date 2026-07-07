-- Add a free-text role name to each extra position so the kiosk picker
-- shows something human-readable (e.g. "Sales Manager Mode") instead of
-- the raw NetSuite payroll item name. The primary role on the employee
-- record still falls back to the payroll item name.

ALTER TABLE workforce_employee_positions
  ADD COLUMN IF NOT EXISTS role_label TEXT;
