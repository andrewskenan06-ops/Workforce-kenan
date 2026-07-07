-- NetSuite → GA DOR jurisdiction code mapping.
--
-- historical_sales_tax_lines carries NetSuite-style codes (GA_CLAYTON,
-- GA_FULTON__ATLANTA, GA_DEKALB_YY7S, etc.). Those have no FK to tax_codes,
-- so the liability report couldn't emit them into <SalesDistributions>.
-- This map gives every NetSuite name a (jurisdiction_code, atlanta_city,
-- indicator) triple so the ST-3 exporter can treat them as first-class
-- jurisdictions.

BEGIN;

CREATE TABLE IF NOT EXISTS netsuite_tax_code_map (
  id                 SERIAL PRIMARY KEY,
  tenant_id          UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,

  -- Match against historical_sales_tax_lines.tax_code_name (exact, case-sensitive)
  netsuite_name      VARCHAR(100) NOT NULL,

  -- Resolved GA DOR coordinates
  jurisdiction_code  VARCHAR(10),              -- '060', '044', '000', null = exempt
  atlanta_city       BOOLEAN NOT NULL DEFAULT FALSE,
  indicator          VARCHAR(4),               -- E/R/RTE/TE/TE1/F/JF/JT or null
  is_exempt          BOOLEAN NOT NULL DEFAULT FALSE,    -- true = shouldn't hit distributions at all

  -- Optional — nicer name for report UI
  display_name       VARCHAR(150),
  notes              TEXT,

  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE (tenant_id, netsuite_name)
);

CREATE INDEX IF NOT EXISTS idx_ns_tax_map_tenant
  ON netsuite_tax_code_map(tenant_id, netsuite_name);

-- ----------------------------------------------------------------------
-- Seed for CLS's NetSuite tax codes observed in Mar 2026 data.
-- Run for every tenant that has historical_sales_tax_lines rows — in
-- practice just CLS's tenant_id. Uses ILIKE match on tenants.name so the
-- same migration works when we spin up Finally Wine / future tenants.
-- ----------------------------------------------------------------------

WITH cls AS (
  SELECT id AS tenant_id FROM tenants WHERE name ILIKE '%cummin%' LIMIT 1
)
INSERT INTO netsuite_tax_code_map (tenant_id, netsuite_name, jurisdiction_code, atlanta_city, indicator, is_exempt, display_name)
SELECT cls.tenant_id, v.netsuite_name, v.jcode, v.atl, v.ind, v.exempt, v.disp
FROM cls
CROSS JOIN (VALUES
  -- Core counties (plain — outside city of Atlanta)
  ('GA_CLAYTON',               '031', FALSE, NULL::varchar, FALSE, 'Clayton County'),
  ('GA_CLAYTON CO',            '031', FALSE, NULL,          FALSE, 'Clayton County'),
  ('GA_COBB',                  '033', FALSE, NULL,          FALSE, 'Cobb County'),
  ('GA_CHEROKEE',              '028', FALSE, NULL,          FALSE, 'Cherokee County'),
  ('GA_COWETA',                '038', FALSE, NULL,          FALSE, 'Coweta County'),
  ('GA_CARROLL',               '022', FALSE, NULL,          FALSE, 'Carroll County'),
  ('GA_DOUGLAS',               '048', FALSE, NULL,          FALSE, 'Douglas County'),
  ('GA_FAYETTE',               '056', FALSE, NULL,          FALSE, 'Fayette County'),
  ('GA_FORSYTH',               '058', FALSE, NULL,          FALSE, 'Forsyth County'),
  ('GA_GWINNETT',              '067', FALSE, NULL,          FALSE, 'Gwinnett County'),
  ('GA_HALL',                  '069', FALSE, NULL,          FALSE, 'Hall County'),
  ('GA_HENRY',                 '073', FALSE, NULL,          FALSE, 'Henry County'),
  ('GA_MERIWETHER',            '099', FALSE, NULL,          FALSE, 'Meriwether County'),
  ('GA_PAULDING',              '110', FALSE, NULL,          FALSE, 'Paulding County'),
  ('GA_ROCKDALE',              '122', FALSE, NULL,          FALSE, 'Rockdale County'),
  ('GA_WALTON',                '147', FALSE, NULL,          FALSE, 'Walton County'),
  ('GA_BARROW',                '007', FALSE, NULL,          FALSE, 'Barrow County'),

  -- Fulton variants
  ('GA_FULTON',                '060', FALSE, NULL,          FALSE, 'Fulton County (outside Atlanta)'),
  ('GA_FULTON__ATLANTA',       '060', TRUE,  NULL,          FALSE, 'Fulton / City of Atlanta'),   -- emits 060A
  ('GA_FULTON_ATLANTA',        '060', TRUE,  NULL,          FALSE, 'Fulton / City of Atlanta'),   -- emits 060A (single-underscore variant)
  ('GA_FULTON_EAST POINT',     '060', FALSE, NULL,          FALSE, 'Fulton / East Point (outside Atlanta)'),
  ('GA_FULTON_COLLEGE PARK',   '060', FALSE, NULL,          FALSE, 'Fulton / College Park (outside Atlanta)'),

  -- DeKalb variants
  ('GA_DEKALB',                '044', FALSE, NULL,          FALSE, 'DeKalb County (outside Atlanta)'),
  ('GA_DEKALB_ATLANTA',        '044', TRUE,  NULL,          FALSE, 'DeKalb / City of Atlanta'),   -- emits 044A
  ('GA_DEKALB_YY7S',           '044', FALSE, NULL,          FALSE, 'DeKalb YY7S (legacy NetSuite subcode)'),

  -- Non-taxable markers — flagged as exempt so they drop out of distributions
  ('-Not Taxable-',            NULL,  FALSE, NULL,          TRUE,  'Non-taxable (exemption)'),
  ('EXEMPT',                   NULL,  FALSE, NULL,          TRUE,  'Exempt (generic)')
) AS v(netsuite_name, jcode, atl, ind, exempt, disp)
ON CONFLICT (tenant_id, netsuite_name) DO UPDATE SET
  jurisdiction_code = EXCLUDED.jurisdiction_code,
  atlanta_city      = EXCLUDED.atlanta_city,
  indicator         = EXCLUDED.indicator,
  is_exempt         = EXCLUDED.is_exempt,
  display_name      = EXCLUDED.display_name,
  updated_at        = NOW();

COMMIT;
