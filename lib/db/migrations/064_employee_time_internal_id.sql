-- employee_time — add NetSuite employee internal id for clean numeric joins
-- to workforce_employees.netsuite_id. The mapEmployeeTime() RESTlet function
-- already returns this value (result.getValue('employee')); the sync column
-- map just wasn't writing it. Backfill happens on the next full resync.

BEGIN;

ALTER TABLE employee_time
  ADD COLUMN IF NOT EXISTS employee_internal_id VARCHAR(50);

CREATE INDEX IF NOT EXISTS idx_employee_time_internal_id
  ON employee_time(employee_internal_id, work_date);

COMMIT;
