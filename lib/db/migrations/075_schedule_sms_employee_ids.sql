-- 075_schedule_sms_employee_ids.sql
--
-- Adds an explicit per-employee whitelist to the schedule SMS filter so
-- admins can target individual people in addition to / instead of whole
-- departments. NULL/empty = no employee-level restriction (existing
-- day-of-week + department rules still apply).

ALTER TABLE workforce_schedule_sms_settings
  ADD COLUMN IF NOT EXISTS employee_ids INTEGER[] NULL;
