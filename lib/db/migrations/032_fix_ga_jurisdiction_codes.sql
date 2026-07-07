-- Fix GA jurisdiction codes in tax_codes + re-derive netsuite_tax_code_map.
--
-- Discovery path: GTC imported the ST-3 XML fine but rendered it with two
-- counties mis-tagged — Paulding sales showed up as Oglethorpe, Meriwether
-- as McIntosh. Audit revealed tax_codes is missing Jenkins County and the
-- 77 counties alphabetically after Jenkins (Johnson -> Worth) all carry
-- jurisdiction_code one below their true GA DOR code. Our netsuite map
-- inherited the same bug from tax_codes via the auto-derive JOIN.
--
-- Fix:
--   1. Insert Jenkins (082) into tax_codes if missing.
--   2. UPDATE jurisdiction_code on every GA county row in tax_codes
--      to the canonical value (indexed by alphabetical position).
--   3. Re-upsert netsuite_tax_code_map from fixed tax_codes so
--      GA_PAULDING -> 110, GA_MERIWETHER -> 099, GA_WORTH -> 159, etc.
--
-- Anything after the 060A/044A overrides already correct — those sit in
-- migration 031 and are re-applied idempotently below.

BEGIN;

-- 1. Jenkins was missing. Seed for any tenant that has GA rows.
INSERT INTO tax_codes (tenant_id, country, state, county, jurisdiction_code, name, short_code,
                       state_rate, local_rate, effective_date, is_active)
SELECT DISTINCT tenant_id, 'US', 'GA', 'Jenkins', '082', 'Jenkins County, GA', 'GA-JENKINS',
                0.04, 0.03, DATE '2018-04-01', TRUE
FROM tax_codes
WHERE state = 'GA'
  AND NOT EXISTS (
    SELECT 1 FROM tax_codes tc2
    WHERE tc2.tenant_id = tax_codes.tenant_id
      AND tc2.state = 'GA'
      AND tc2.county ILIKE 'Jenkins'
  )
ON CONFLICT DO NOTHING;

-- 2. Fix every GA county's jurisdiction_code to the canonical alphabetical
--    position. Idempotent — correct rows are untouched by the WHERE clause.
WITH canon(county, jcode) AS (VALUES
  ('Appling','001'),('Atkinson','002'),('Bacon','003'),('Baker','004'),('Baldwin','005'),
  ('Banks','006'),('Barrow','007'),('Bartow','008'),('Ben Hill','009'),('Berrien','010'),
  ('Bibb','011'),('Bleckley','012'),('Brantley','013'),('Brooks','014'),('Bryan','015'),
  ('Bulloch','016'),('Burke','017'),('Butts','018'),('Calhoun','019'),('Camden','020'),
  ('Candler','021'),('Carroll','022'),('Catoosa','023'),('Charlton','024'),('Chatham','025'),
  ('Chattahoochee','026'),('Chattooga','027'),('Cherokee','028'),('Clarke','029'),('Clay','030'),
  ('Clayton','031'),('Clinch','032'),('Cobb','033'),('Coffee','034'),('Colquitt','035'),
  ('Columbia','036'),('Cook','037'),('Coweta','038'),('Crawford','039'),('Crisp','040'),
  ('Dade','041'),('Dawson','042'),('Decatur','043'),('DeKalb','044'),('Dodge','045'),
  ('Dooly','046'),('Dougherty','047'),('Douglas','048'),('Early','049'),('Echols','050'),
  ('Effingham','051'),('Elbert','052'),('Emanuel','053'),('Evans','054'),('Fannin','055'),
  ('Fayette','056'),('Floyd','057'),('Forsyth','058'),('Franklin','059'),('Fulton','060'),
  ('Gilmer','061'),('Glascock','062'),('Glynn','063'),('Gordon','064'),('Grady','065'),
  ('Greene','066'),('Gwinnett','067'),('Habersham','068'),('Hall','069'),('Hancock','070'),
  ('Haralson','071'),('Harris','072'),('Hart','073'),('Heard','074'),('Henry','075'),
  ('Houston','076'),('Irwin','077'),('Jackson','078'),('Jasper','079'),('Jeff Davis','080'),
  ('Jefferson','081'),('Jenkins','082'),('Johnson','083'),('Jones','084'),('Lamar','085'),
  ('Lanier','086'),('Laurens','087'),('Lee','088'),('Liberty','089'),('Lincoln','090'),
  ('Long','091'),('Lowndes','092'),('Lumpkin','093'),('Macon','094'),('Madison','095'),
  ('Marion','096'),('McDuffie','097'),('McIntosh','098'),('Meriwether','099'),('Miller','100'),
  ('Mitchell','101'),('Monroe','102'),('Montgomery','103'),('Morgan','104'),('Murray','105'),
  ('Muscogee','106'),('Newton','107'),('Oconee','108'),('Oglethorpe','109'),('Paulding','110'),
  ('Peach','111'),('Pickens','112'),('Pierce','113'),('Pike','114'),('Polk','115'),
  ('Pulaski','116'),('Putnam','117'),('Quitman','118'),('Rabun','119'),('Randolph','120'),
  ('Richmond','121'),('Rockdale','122'),('Schley','123'),('Screven','124'),('Seminole','125'),
  ('Spalding','126'),('Stephens','127'),('Stewart','128'),('Sumter','129'),('Talbot','130'),
  ('Taliaferro','131'),('Tattnall','132'),('Taylor','133'),('Telfair','134'),('Terrell','135'),
  ('Thomas','136'),('Tift','137'),('Toombs','138'),('Towns','139'),('Treutlen','140'),
  ('Troup','141'),('Turner','142'),('Twiggs','143'),('Union','144'),('Upson','145'),
  ('Walker','146'),('Walton','147'),('Ware','148'),('Warren','149'),('Washington','150'),
  ('Wayne','151'),('Webster','152'),('Wheeler','153'),('White','154'),('Whitfield','155'),
  ('Wilcox','156'),('Wilkes','157'),('Wilkinson','158'),('Worth','159')
)
UPDATE tax_codes AS t
SET jurisdiction_code = canon.jcode,
    updated_at = NOW()
FROM canon
WHERE t.state = 'GA'
  AND UPPER(t.county) = UPPER(canon.county)
  AND t.jurisdiction_code IS DISTINCT FROM canon.jcode;

-- 3. Re-derive netsuite_tax_code_map from fixed tax_codes. Uses the
--    same DISTINCT ON pattern as migration 031; idempotent because of
--    the ON CONFLICT clause.
WITH county_codes AS (
  SELECT DISTINCT ON (tenant_id, jurisdiction_code)
    tenant_id, jurisdiction_code, county
  FROM tax_codes
  WHERE state = 'GA' AND county IS NOT NULL
  ORDER BY tenant_id, jurisdiction_code, effective_date DESC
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
  updated_at        = NOW();

COMMIT;
