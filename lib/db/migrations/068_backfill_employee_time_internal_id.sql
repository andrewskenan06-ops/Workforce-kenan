-- Backfill employee_time.employee_internal_id for historical rows that were
-- ingested before migration 064 (the column existed but old rows have NULL).
-- The NS History page flags every employee with "name-only" rows because of
-- this — once backfilled, the flag clears and downstream joins prefer the
-- internal-id path.
--
-- Match rule: case-insensitive trim of "first_name last_name" against
-- employee_time.employee, and only when the lookup yields exactly ONE
-- workforce_employees row with a non-null netsuite_id. Ambiguous names are
-- left NULL so they fall through to the name-match path and stay flagged
-- for manual review.

WITH name_lookup AS (
  SELECT
    LOWER(TRIM(emp.first_name || ' ' || emp.last_name)) AS full_name,
    MIN(emp.netsuite_id) AS ns_id,
    COUNT(*) AS match_count
  FROM workforce_employees emp
  WHERE emp.netsuite_id IS NOT NULL
  GROUP BY LOWER(TRIM(emp.first_name || ' ' || emp.last_name))
  HAVING COUNT(*) = 1
)
UPDATE employee_time t
SET employee_internal_id = nl.ns_id
FROM name_lookup nl
WHERE t.employee_internal_id IS NULL
  AND LOWER(TRIM(t.employee)) = nl.full_name;
