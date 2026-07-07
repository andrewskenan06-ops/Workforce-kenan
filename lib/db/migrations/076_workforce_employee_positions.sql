-- Multi-position support.
--
-- Some employees switch roles day-to-day (e.g. office_worker → sales_manager).
-- When that happens the timesheet must bill the day to a different NetSuite
-- payroll item. Admin enables it per employee with the "allow multiple
-- positions" flag; at the clock terminal we then show a position picker.
--
-- workforce_employee_positions
--   Optional extra (position, payroll-item pair) rows for an employee.
--   Their existing workforce_employees.payroll_item_regular_id / overtime_id
--   columns stay as the primary/default and we DO NOT duplicate the primary
--   into this table — it's strictly "extras".
--
-- workforce_clock_events.payroll_item_regular_id / overtime_id
--   The pair the employee picked when they clocked in. NULL means "use the
--   employee's defaults" (employees with allow_multiple_positions = false or
--   who only have a primary set).

ALTER TABLE workforce_employees
  ADD COLUMN IF NOT EXISTS allow_multiple_positions BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS workforce_employee_positions (
  id SERIAL PRIMARY KEY,
  tenant_id UUID NOT NULL,
  employee_id INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  payroll_item_regular_id INTEGER NOT NULL REFERENCES netsuite_payroll_items(internal_id),
  payroll_item_overtime_id INTEGER REFERENCES netsuite_payroll_items(internal_id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (employee_id, payroll_item_regular_id)
);

CREATE INDEX IF NOT EXISTS idx_wf_emp_positions_employee
  ON workforce_employee_positions(employee_id);

ALTER TABLE workforce_clock_events
  ADD COLUMN IF NOT EXISTS payroll_item_regular_id INTEGER
    REFERENCES netsuite_payroll_items(internal_id),
  ADD COLUMN IF NOT EXISTS payroll_item_overtime_id INTEGER
    REFERENCES netsuite_payroll_items(internal_id);

CREATE INDEX IF NOT EXISTS idx_wf_clock_events_payroll_item
  ON workforce_clock_events(payroll_item_regular_id)
  WHERE payroll_item_regular_id IS NOT NULL;
