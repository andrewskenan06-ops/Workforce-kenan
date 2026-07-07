-- Seed the Conley location (the only physical CLS site as of 2026-05-26) and
-- backfill primary_location_id on every workforce_employees row so the NS
-- Time Bill push has a location to send. NetSuite internal id 8 confirmed
-- by Justin from the locationlist screen.
--
-- One location per tenant, keyed by code='CONLEY'. Re-runs are safe.

INSERT INTO locations (tenant_id, code, name, netsuite_id, type, is_active, is_default)
SELECT DISTINCT tenant_id, 'CONLEY', 'Conley', '8', 'warehouse', TRUE, TRUE
FROM workforce_employees
ON CONFLICT DO NOTHING;

-- Backfill any employee without a primary location.
UPDATE workforce_employees emp
SET primary_location_id = loc.id
FROM locations loc
WHERE loc.tenant_id = emp.tenant_id
  AND loc.code = 'CONLEY'
  AND emp.primary_location_id IS NULL;
