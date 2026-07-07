-- Customer zero is Cummin Landscape Supply, not "AG Paving" as mistakenly
-- seeded in 001. Rename in place. Migration 001 is left as-is per the
-- "never edit applied migrations" rule; future fresh DBs will see 001
-- create the wrong row, then 003 immediately rename it.

UPDATE tenants
SET slug = 'cummin',
    name = 'Cummin Landscape Supply',
    updated_at = NOW()
WHERE slug = 'ag-paving'
