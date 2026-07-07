-- PTO Policy — set the cap once at the tenant level (with optional per-
-- department overrides) instead of having to enter it per employee.
--
-- Resolution chain when computing an employee's cap:
--   1. workforce_time_accruals.manual_max_override = true  → use the row's max_balance as-is
--   2. workforce_departments.default_pto_hours (if non-null and the employee has a department)
--   3. tenants.default_pto_hours
--
-- Saving the policy snaps every active employee to their resolved cap
-- (skipping anyone marked manual_max_override).

ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS default_pto_hours NUMERIC(6, 2);

ALTER TABLE workforce_departments
  ADD COLUMN IF NOT EXISTS default_pto_hours NUMERIC(6, 2);

ALTER TABLE workforce_time_accruals
  ADD COLUMN IF NOT EXISTS manual_max_override BOOLEAN NOT NULL DEFAULT false;
