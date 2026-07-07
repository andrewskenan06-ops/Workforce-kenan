-- employee_time — add canonical numeric hours column.
--
-- duration_hours has been stored as text since the table was created.
-- The NetSuite "hours" field on TimeBill returns "H:MM" via getValue,
-- so newer rows (Nov 2025+) cannot be cast to double precision and
-- break any analytics that does duration_hours::numeric. Older rows
-- happen to be decimal-form strings ("8.00") that cast cleanly, but
-- relying on that is fragile.
--
-- Add hours_decimal NUMERIC(6,2) as the canonical numeric value.
-- Keep duration_hours text as the raw source-of-truth from NetSuite.

BEGIN;

ALTER TABLE employee_time
  ADD COLUMN IF NOT EXISTS hours_decimal NUMERIC(6,2);

-- Backfill: parse "H:MM" → H + MM/60, otherwise treat as decimal text.
UPDATE employee_time
SET hours_decimal =
  CASE
    WHEN duration_hours ~ '^[0-9]+:[0-9]{2}$' THEN
      split_part(duration_hours, ':', 1)::numeric
      + split_part(duration_hours, ':', 2)::numeric / 60.0
    WHEN duration_hours ~ '^[0-9]+(\.[0-9]+)?$' THEN
      duration_hours::numeric
    ELSE NULL
  END
WHERE hours_decimal IS NULL;

CREATE INDEX IF NOT EXISTS idx_employee_time_emp_date
  ON employee_time(employee, work_date);

COMMIT;
