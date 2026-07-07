-- Backfill workforce_schedules.position_id from the employee's record.
-- Older auto-filled shifts were inserted without a position, which made every
-- shift land in the "Unassigned" bucket on the master calendar.
--
-- Scope: today and future only. Don't rewrite history — past shifts represent
-- what was actually worked, even if the position was implicit.

UPDATE workforce_schedules s
SET position_id = e.position_id,
    updated_at = NOW()
FROM workforce_employees e
WHERE s.employee_id = e.id
  AND s.tenant_id = e.tenant_id
  AND s.position_id IS NULL
  AND e.position_id IS NOT NULL
  AND s.schedule_date >= CURRENT_DATE;
