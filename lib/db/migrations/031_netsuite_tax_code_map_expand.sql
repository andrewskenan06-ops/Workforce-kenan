-- Expand netsuite_tax_code_map to cover every GA county + city variants + special codes.
--
-- Migration 030 hand-typed only the 25 codes observed in March 2026.
-- That left 133 GA counties unmapped (anything a future month touches would
-- land in the [NetSuite unmapped] bucket) AND had one wrong row (GA_HENRY
-- was 073 but Henry is 075 — Hart=073, Heard=074, Henry=075).
--
-- This migration:
--   1. Auto-generates a mapping for all 158 GA counties from tax_codes
--      (which already carries the canonical jurisdiction_code per county).
--      Self-correcting if tax_codes is ever updated.
--   2. Upserts explicit overrides for Atlanta compounds (044A/060A),
--      Fulton/DeKalb inside-county cities (Sandy Springs, Dunwoody,
--      East Point, College Park, Hapeville, Brookhaven), and special
--      NetSuite codes (GA_YY7S, GA_GA).
--   3. Corrects GA_HENRY (073 -> 075) via the auto-derive.

BEGIN;

-- 1. Auto-derive mapping from tax_codes for every GA county this tenant has
WITH cls AS (
  SELECT id AS tenant_id FROM tenants WHERE name ILIKE '%cummin%' LIMIT 1
),
county_codes AS (
  SELECT DISTINCT ON (jurisdiction_code)
    tenant_id, jurisdiction_code, county
  FROM tax_codes
  WHERE state = 'GA' AND county IS NOT NULL
    AND tenant_id = (SELECT tenant_id FROM cls)
  ORDER BY jurisdiction_code, effective_date DESC
)
INSERT INTO netsuite_tax_code_map (
  tenant_id, netsuite_name, jurisdiction_code, atlanta_city, indicator, is_exempt, display_name
)
SELECT
  cc.tenant_id,
  'GA_' || UPPER(cc.county),
  cc.jurisdiction_code,
  FALSE, NULL, FALSE,
  cc.county || ' County'
FROM county_codes cc
ON CONFLICT (tenant_id, netsuite_name) DO UPDATE SET
  jurisdiction_code = EXCLUDED.jurisdiction_code,
  atlanta_city      = EXCLUDED.atlanta_city,
  indicator         = EXCLUDED.indicator,
  is_exempt         = EXCLUDED.is_exempt,
  display_name      = EXCLUDED.display_name,
  updated_at        = NOW();

-- 2. Overrides — compounds, city-only, and special codes
WITH cls AS (
  SELECT id AS tenant_id FROM tenants WHERE name ILIKE '%cummin%' LIMIT 1
)
INSERT INTO netsuite_tax_code_map (
  tenant_id, netsuite_name, jurisdiction_code, atlanta_city, indicator, is_exempt, display_name
)
SELECT cls.tenant_id, v.netsuite_name, v.jcode, v.atl, v.ind, v.exempt, v.disp
FROM cls
CROSS JOIN (VALUES
  -- Atlanta compounds — emit suffix A (City of Atlanta inside Fulton/DeKalb)
  ('GA_FULTON__ATLANTA',      '060', TRUE,  NULL::varchar, FALSE, 'Fulton / City of Atlanta'),
  ('GA_FULTON_ATLANTA',       '060', TRUE,  NULL,          FALSE, 'Fulton / City of Atlanta'),
  ('GA_DEKALB_ATLANTA',       '044', TRUE,  NULL,          FALSE, 'DeKalb / City of Atlanta'),
  ('GA_ATLANTA',              '060', TRUE,  NULL,          FALSE, 'Atlanta (default Fulton; review if sourced from DeKalb)'),

  -- Fulton inside-county cities OUTSIDE Atlanta (no A suffix)
  ('GA_FULTON_EAST POINT',    '060', FALSE, NULL,          FALSE, 'Fulton / East Point'),
  ('GA_FULTON_COLLEGE PARK',  '060', FALSE, NULL,          FALSE, 'Fulton / College Park'),
  ('GA_EAST POINT',           '060', FALSE, NULL,          FALSE, 'East Point (Fulton)'),
  ('GA_COLLEGE PARK',         '060', FALSE, NULL,          FALSE, 'College Park (Fulton)'),
  ('GA_HAPEVILLE',            '060', FALSE, NULL,          FALSE, 'Hapeville (Fulton)'),
  ('GA_SANDY SPRINGS',        '060', FALSE, NULL,          FALSE, 'Sandy Springs (Fulton)'),
  ('GA_SANDY SPGS',           '060', FALSE, NULL,          FALSE, 'Sandy Springs (Fulton, abbr.)'),

  -- DeKalb inside-county cities OUTSIDE Atlanta
  ('GA_DUNWOODY',             '044', FALSE, NULL,          FALSE, 'Dunwoody (DeKalb)'),
  ('GA_BROOKHAVEN',           '044', FALSE, NULL,          FALSE, 'Brookhaven (DeKalb)'),
  ('GA_DEKALB_YY7S',          '044', FALSE, NULL,          FALSE, 'DeKalb MARTA-carrier (DeKalb + YY7S add-on)'),

  -- Special / legacy codes
  ('GA_YY7S',                 NULL,  FALSE, NULL,          TRUE,  'MARTA 1% add-on — never stands alone; treat as exempt'),
  ('GA_GA',                   '000', FALSE, NULL,          FALSE, 'State-only GA (4%)'),
  ('GA_CLAYTON CO',           '031', FALSE, NULL,          FALSE, 'Clayton County (legacy alias)'),
  ('-Not Taxable-',           NULL,  FALSE, NULL,          TRUE,  'Non-taxable (exemption)'),
  ('EXEMPT',                  NULL,  FALSE, NULL,          TRUE,  'Exempt (generic)')
) AS v(netsuite_name, jcode, atl, ind, exempt, disp)
ON CONFLICT (tenant_id, netsuite_name) DO UPDATE SET
  jurisdiction_code = EXCLUDED.jurisdiction_code,
  atlanta_city      = EXCLUDED.atlanta_city,
  indicator         = EXCLUDED.indicator,
  is_exempt         = EXCLUDED.is_exempt,
  display_name      = EXCLUDED.display_name,
  updated_at        = NOW();

COMMIT;
