-- Unit of Measure — first-class tables for UOM types and conversion units.
--
-- Mirrors NetSuite's Units Type / UOM sublist model so Cummin's existing
-- UOM definitions (Accessories, Bags, Block/Cap, Brick, Cubic Yard, Mortar
-- & concrete, Palletized Items, Plants, Pounds, Square Feet, Weight-loose)
-- can be imported 1:1. Every item can reference a uom_type; the UOMs
-- under that type define every way the item can be sold/purchased with
-- conversion rates back to the base unit.
--
-- Seeded from netsuite_uom_setup_prompt.md for the Cummin tenant.
--
-- Separate tables (not a single denormalized uoms table) because:
--   - Most items share a small set of types; storing conversions separately
--     avoids duplication.
--   - Adding a new UOM to a type (e.g., new pallet config) is one insert,
--     not an update to every item.
--   - Exactly-one-base-unit-per-type is enforced by a partial unique index.

-- ============================================================================
-- 1. Tables
-- ============================================================================

CREATE TABLE IF NOT EXISTS uom_types (
  id             SERIAL PRIMARY KEY,
  tenant_id      UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name           VARCHAR(120) NOT NULL,
  description    TEXT,
  is_active      BOOLEAN NOT NULL DEFAULT true,
  sort_order     INTEGER NOT NULL DEFAULT 0,
  netsuite_id    VARCHAR(50),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, name)
);

CREATE INDEX IF NOT EXISTS idx_uom_types_tenant_active ON uom_types(tenant_id, is_active);

CREATE TABLE IF NOT EXISTS uom_units (
  id                   SERIAL PRIMARY KEY,
  tenant_id            UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  uom_type_id          INTEGER NOT NULL REFERENCES uom_types(id) ON DELETE CASCADE,
  name                 VARCHAR(120) NOT NULL,
  plural_name          VARCHAR(120),
  abbreviation         VARCHAR(80),
  plural_abbreviation  VARCHAR(80),
  conversion_rate      NUMERIC(14,6) NOT NULL DEFAULT 1,
  is_base              BOOLEAN NOT NULL DEFAULT false,
  sort_order           INTEGER NOT NULL DEFAULT 0,
  is_active            BOOLEAN NOT NULL DEFAULT true,
  netsuite_id          VARCHAR(50),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, uom_type_id, name)
);

CREATE INDEX IF NOT EXISTS idx_uom_units_tenant_type ON uom_units(tenant_id, uom_type_id, sort_order);

-- Exactly one base unit per (tenant, uom_type)
CREATE UNIQUE INDEX IF NOT EXISTS uniq_uom_units_one_base
  ON uom_units(tenant_id, uom_type_id)
  WHERE is_base = true;

-- ============================================================================
-- 2. Items: link to uom_type
-- ============================================================================

ALTER TABLE items ADD COLUMN IF NOT EXISTS uom_type_id INTEGER REFERENCES uom_types(id);
CREATE INDEX IF NOT EXISTS idx_items_tenant_uom_type ON items(tenant_id, uom_type_id);

-- ============================================================================
-- 3. Seed UOM types for Cummin
-- ============================================================================

INSERT INTO uom_types (tenant_id, name, description, sort_order)
SELECT t.id, v.name, v.description, v.sort_order
FROM tenants t
CROSS JOIN (VALUES
  ('Accessories',        'Misc accessories, rolls, cartons, tarps, spikes',         10),
  ('Bags',               'Bagged products',                                         20),
  ('Block, Cap, & more', 'Blocks, caps, treads, pavers, fire pit kits',             30),
  ('Brick',              'Bricks',                                                  40),
  ('Cubic Yard',         'Loose bulk by cubic yard (mulch, compost, topsoil)',      50),
  ('Mortar & concrete',  'Bagged mortar, concrete, polymeric sand',                 60),
  ('Palletized Items',   'Palletized products measured by weight (river rock, boulders, flagstone)', 70),
  ('Plants',             'Plants and nursery stock',                                80),
  ('Pounds',             'Items sold by the pound',                                 90),
  ('Square Feet',        'Pavers and patio products by square foot',               100),
  ('Weight-loose',       'Loose bulk products by ton',                             110)
) AS v(name, description, sort_order)
WHERE t.slug = 'cummin'
ON CONFLICT (tenant_id, name) DO NOTHING;

-- ============================================================================
-- 4. Seed UOM units for Cummin — ~141 rows across 11 types
-- ============================================================================

INSERT INTO uom_units (tenant_id, uom_type_id, name, plural_name, abbreviation, plural_abbreviation, conversion_rate, is_base, sort_order)
SELECT t.id, ut.id, v.name, v.plural_name, v.abbr, v.plural_abbr, v.conv_rate::numeric(14,6), v.is_base, v.sort_order
FROM tenants t
CROSS JOIN (VALUES
  -- Accessories (21)
  ('Accessories', 'Unit',                        'units',                  'units',                 'units',                 1.0,      true,  0),
  ('Accessories', 'Roll 100''',                  'Rolls 100''',            'Roll',                  'Roll',                  1.0,      false, 1),
  ('Accessories', 'Roll',                        'Roll',                   'Roll',                  'Roll',                  1.0,      false, 2),
  ('Accessories', 'Tarps 12x16',                 'Tarps 12x16',            'Tarp',                  'Tarp',                  1.0,      false, 3),
  ('Accessories', 'Bale (Rectangle)',            'Bale (Rectangle)',       'Bale (Rectangle)',      'Bale (Rectangle)',      1.0,      false, 4),
  ('Accessories', 'Tarps 9x12',                  'Tarps 9x12',             'Tarp',                  'Tarp',                  1.0,      false, 5),
  ('Accessories', 'Roll 50''',                   'Rolls 50''',             'Roll',                  'Rolls',                 1.0,      false, 6),
  ('Accessories', 'Round Bale',                  'Round Bale',             'Round Bale',            'Round Bale',            2.15,     false, 7),
  ('Accessories', 'CTN(8)',                      'Carton(8)',              'Carton(8)',             'Carton(8)',             8.0,      false, 8),
  ('Accessories', 'Tarps 12x16 Case',            'Tarps 12x16 Case',       'Case',                  'Case',                  10.0,     false, 9),
  ('Accessories', 'Turf Glue Case (12)',         'Turf Glue Case (12)',    'Turf Glue Case (12)',   'Turf Glue Case (12)',   12.0,     false, 10),
  ('Accessories', 'Bundle(Paver Rails 12)',      'Bundle(Paver Rails 12)', 'Bundle(12)',            'Bundle(12)',            12.0,     false, 11),
  ('Accessories', 'Roll 100 ctn (18)',           'Roll 100 ctn (18)',      'ctn(18)',               'ctn(18)',               18.0,     false, 12),
  ('Accessories', 'Tarps 9x12 Case',             'Tarps 9 x12 Case',       'Case',                  'Case',                  20.0,     false, 13),
  ('Accessories', 'Half Pallet(28) Infill Sand', 'Half Pallet(28) Infill Sand', 'Half Pallet(28)', 'Half Pallet(28)',       28.0,     false, 14),
  ('Accessories', 'Roll 50 ctn',                 'Rolls 50(34)',           'ctn(34)',               'ctns',                  34.0,     false, 15),
  ('Accessories', 'Polymeric Sand Pallet (49)',  'Pallet (49)',            'Pallet (49)',           'Pallet (49)',           49.0,     false, 16),
  ('Accessories', 'Bag(50)',                     'Bag(50)',                'Bag(50)',               'Bag(50)',               50.0,     false, 17),
  ('Accessories', 'Full Pallet (56) Infill Sand','Full Pallet (56)',       'Full Pallet (56)',      'Full Pallet (56)',      56.0,     false, 18),
  ('Accessories', 'Carton-Spikes',               'Carton-Spikes',          'Carton (150)+-',        'Carton (150)+-',        150.0,    false, 19),
  ('Accessories', 'Carton',                      'Cartons',                'ctn(500)',              'ctns',                  500.0,    false, 20),

  -- Bags (2)
  ('Bags', 'Bag',               'Bags',          'Bag',          'Bags',          1.0,  true,  0),
  ('Bags', 'Bag 2CF (pallet)',  'Pallet (2cft)', 'Pallet (2cft)','Pallet (2cft)', 65.0, false, 1),

  -- Block, Cap, & more (21)
  ('Block, Cap, & more', 'Block',               'BLocks',                  'Block',               'Blocks',                1.0,    true,  0),
  ('Block, Cap, & more', 'Tread',               'Tread',                   'Tread',               'Tread',                 1.0,    false, 1),
  ('Block, Cap, & more', 'Cap',                 'Caps',                    'Cap',                 'Caps',                  1.0,    false, 2),
  ('Block, Cap, & more', 'Fire Pit Kit',        'Fire Pit Kit',            'Fire Pit Kit',        'Fire Pit Kit',          1.0,    false, 3),
  ('Block, Cap, & more', 'Hexagon',             'Paver',                   'Paver',               'Pavers',                1.0,    false, 4),
  ('Block, Cap, & more', 'Diamond 2.0',         'Diamond2.0..',            'Diamond 2.0',         'Diamond2.0..',          22.5,   false, 5),
  ('Block, Cap, & more', 'Allan Block Pallet',  'Allan Block Pallet',      'Allan Block Pallet',  'Allan Block-Pallet',    36.0,   false, 6),
  ('Block, Cap, & more', 'Hexagon-Pallets(44)', 'Hexagon-Pallets(44)',     'Hexagon-Pallets(44)', 'Hexagon-Pallets(44)',   44.0,   false, 7),
  ('Block, Cap, & more', 'Diamond Pro Pallet',  'Diamond Pro Pallet',      'Diamond Pro Pallet',  'Diamond Pro-P',         48.0,   false, 8),
  ('Block, Cap, & more', 'Diamond 9D Pallet',   'Diamond 9D',              'Diamond 9D',          'Diamond 9D-P',          60.0,   false, 9),
  ('Block, Cap, & more', 'Wall cap pallet(64)', 'Wall cap pallet(64)',     'Wall cap pallet(64)', 'Wall cap pallet(64)',   64.0,   false, 10),
  ('Block, Cap, & more', 'Castle manor Caps',   'Castle manor Caps',       'Caps(72)',            'Caps(72)',              72.0,   false, 11),
  ('Block, Cap, & more', '72',                  '72',                      '72',                  '72',                    72.0,   false, 12),
  ('Block, Cap, & more', 'Block-Pallet 90',     'Block-Pallet 90',         'Block-Pallet 90',     'Block-Pallet 90',       90.0,   false, 13),
  ('Block, Cap, & more', '10x7x4 Pallet(100)',  '10x7x4 Pallet(100)',      '10x7x4 Pallet(100)',  '10x7x4 Pallet(100)',    100.0,  false, 14),
  ('Block, Cap, & more', 'Block-Pallet 108',    'Pallets of 8" Block 108', 'Block-Pallet 108',    'Pallet of 8" Blocks',   108.0,  false, 15),
  ('Block, Cap, & more', 'Weston Stone',        'Pallet-Weston',           'Pallet-Weston',       'Pallet-Weston',         120.0,  false, 16),
  ('Block, Cap, & more', '9x5x4 Pallet (140)',  '9x5x4 Pallet (140)',      '9x5x4 Pallet (140)',  '9x5x4 Pallet 140 qty',  140.0,  false, 17),
  ('Block, Cap, & more', 'Cap-Pallet',          'Pallets of 4"Cap',        'Pallet of 4" Cap',    'Pallets of 4" cap',     144.0,  false, 18),
  ('Block, Cap, & more', '8x4x4 Pallet (225)',  '8x4x4 Pallet(225)',       '8x4x4 Pallet(225)',   '8x4x4 Pallet(225)',     225.0,  false, 19),
  ('Block, Cap, & more', '4x4x4 Pallet(550)',   '4x4x4 Pallet(550)',       '4x4x4 Pallet(550)',   '4x4x4 Pallet(550)',     550.0,  false, 20),

  -- Brick (1)
  ('Brick', 'Brick', 'Bricks', 'Brick', 'Bricks', 1.0, true, 0),

  -- Cubic Yard (15)
  ('Cubic Yard', 'Cubic Yard',        'Cubic Yards',         'Cubic Yard',          'Cubic Yards',         1.0,   true,  0),
  ('Cubic Yard', '.5 Cubic Yard',     '.5 Cubic Yards',      '1/2 Yard',            '.5 Cubic Yards',      0.5,   false, 1),
  ('Cubic Yard', '1.5 Cubic Yards',   '1.5 Cubic Yards',     '1.5yd',               '1.5 Cubic Yards',     1.5,   false, 2),
  ('Cubic Yard', 'Tandem Load',       'Tandem Load',         'Tandem Load',         'Tandem Load',         14.0,  false, 3),
  ('Cubic Yard', '18 Cubic Yards',    '18 Cubic Yards',      '18yd',                '18 Cubic Yards',      18.0,  false, 4),
  ('Cubic Yard', 'Trailer Load C29',  'Trailer Compost 29',  'Trailer Compost (c*)','Trailer Compost (c*)',29.0,  false, 5),
  ('Cubic Yard', '30 Yards',          'Dump Trailer Load (C)','Dump Trailer Load C','Dump Trailer Load C', 30.0,  false, 6),
  ('Cubic Yard', 'Trailer Load',      'Trailer (Compost)',   'Trailer Load (c)',    'Trailer Load(c)',     35.0,  false, 7),
  ('Cubic Yard', 'Trailer Load CRM4', 'Trailer-CRM4',        'Trailer Load-CRM4',   'TL-CRM4',             40.0,  false, 8),
  ('Cubic Yard', 'Oak67',             'Trailer Load (oak)',  'Trailer Load (oak)',  'Trailer Load (oak)',  67.0,  false, 9),
  ('Cubic Yard', 'Oak75t',            'Trailer Load(Oak)t',  'Trailer Load(Oak)t',  'Trailer Load(Oak)t',  75.0,  false, 10),
  ('Cubic Yard', '85 Cubic Yards',    '85 Load',             'Truck Load -85 Yards','85 Load',             75.0,  false, 11),
  ('Cubic Yard', 'Cypress',           'Trailer Load(M)',     'Trailer Load(M)',     'Trailer Load(M)',     85.0,  false, 12),
  ('Cubic Yard', '85',                '85 Load T',           'Truck Load-85 Yards-','85 Load--T',          85.0,  false, 13),
  ('Cubic Yard', 'Trailer Load(MP)',  'Trailer Load(MP)',    'Trailer Load(MP)',    'Trailer Load(MP)',    100.0, false, 14),

  -- Mortar & concrete (5)
  ('Mortar & concrete', 'Bag',                   'Bags',              'Bag',         'Bags',       1.0,  true,  0),
  ('Mortar & concrete', 'Pallet-Portland',       'Pallet-p',          'Pallet-p',    'Pallets-p',  35.0, false, 1),
  ('Mortar & concrete', 'Concrete/AMX Mortar',   'Pallet-Concrete/AMX','Pallet-c',   'pallets-c',  42.0, false, 2),
  ('Mortar & concrete', 'Pallet -S',             'Pallet -sn',        'Pallet-s&n',  'Pallets-s&n',45.0, false, 3),
  ('Mortar & concrete', 'Pallet-Polymeric Sand', 'Pallet(49)',        'Pallet(49)',  'Pallet(49)', 49.0, false, 4),

  -- Palletized Items (24) — base is Pound
  ('Palletized Items', 'Pound',                    'Pounds',                  'lb',                   'lbs',                    1.0,      true,  0),
  ('Palletized Items', 'Tumbled Cobble Stone',     'Cobble',                  'stone',                'block',                  12.0,     false, 1),
  ('Palletized Items', 'Bag(river rock)',          'Bags',                    'Bag',                  'Bags',                   44.0,     false, 2),
  ('Palletized Items', 'Bag(WM)',                  'Bag(WM)',                 'Bag(WM)',              'Bag(WM)',                44.0,     false, 3),
  ('Palletized Items', '1/2 Yard RR',              '1/2 Yard RR',             '1/2 Yard RR',          '1/2 Yard RR',            1250.0,   false, 4),
  ('Palletized Items', 'Ton_s',                    'Tons',                    'Ton',                  'Tons',                   2000.0,   false, 5),
  ('Palletized Items', 'Quarry Stack 1.1',         'Quarry Stack 1.1t',       'Quarry Stack 1.1',     'Quarry Stack 1.1',       2200.0,   false, 6),
  ('Palletized Items', 'Metric Ton',               'Metric Tons',             'MT',                   'MTS',                    2204.62,  false, 7),
  ('Palletized Items', 'River-Pallet-pa',          'River Pallets-pa 1.425t', 'River Pallet-pa',      'River Pallets-pa',       2850.0,   false, 8),
  ('Palletized Items', 'River Pallets ~3k',        'River Pallets ~3k 1.5t',  'River Pallets ~3k',    'River Pallets ~3k',      3000.0,   false, 9),
  ('Palletized Items', '1 Man Boulder-Pallet',     '1 Man Boulder-Pallet 1.5t','1 Man Boulder-Pallet','1 Boulder-Pallet 3k',    3000.0,   false, 10),
  ('Palletized Items', 'Bag(44) Pallet',           'Pallet of bags (72)',     'Pallet of bags (72)',  'Pallet of bags (72)',    3168.0,   false, 11),
  ('Palletized Items', 'Pallet 1.65 T',            'Pallet 1.65 T',           'Pallet 1.65 T',        'Pallet 1.65 T',          3300.0,   false, 12),
  ('Palletized Items', '2 Man Boulder Pallet',     '2 Man Boulder Pallet 1.65t','2 Man Boulder Pallet','2 Man Boulder Pallet',  3300.0,   false, 13),
  ('Palletized Items', 'Big Bag',                  'Big Bag',                 'Big Bag',              'Big Bag',                3307.0,   false, 14),
  ('Palletized Items', '1.75 tons +/-',            '1.75 tons +/-',           '1.75 tons +/-',        '1.75 tons +/-',          3500.0,   false, 15),
  ('Palletized Items', 'River Pallet -CO',         'River Pallet -CO 1.8',    'River Pallet -CO',     'River Pallet -CO',       3600.0,   false, 16),
  ('Palletized Items', 'Pallet (Avg1.8tn)n',       'Pallet (Avg1.8tn)p',      'Pallet +/- 1.8',       'Pallet (Avg1.8tn)pa',    3600.0,   false, 17),
  ('Palletized Items', 'Pallet 1.8 T',             'Pallet 1.8 T',            'Pallet 1.8 T',         'Pallet 1.8 T',           3600.0,   false, 18),
  ('Palletized Items', 'Thick Stack Pallet 1.85~-','Thick Stack Pallet 1.85t','Thick Stack Pallet',   'Thick Stack Pallet',     3700.0,   false, 19),
  ('Palletized Items', 'Medium Stack Pallet',      'Medium Stack Pallet 1.85t','Medium Stack Pallet', 'Medium Stack Pallet',    3700.0,   false, 20),
  ('Palletized Items', 'Flagstone 1.9',            'Flagstone Pallet 1.9t',   'Flagstone Pallet 1.9', 'Flagstone Pallet 1.9',   3800.0,   false, 21),
  ('Palletized Items', 'Pallet',                   'pallet 2t',               'pallet',               'pallet',                 4000.0,   false, 22),
  ('Palletized Items', 'Flagstone 2.1',            'Flagstone 2.1t',          'Flagstone 2.1',        'Flagstone 2.1',          4200.0,   false, 23),

  -- Plants (1)
  ('Plants', 'Plant', 'Plant', 'Plant', 'Plant', 1.0, true, 0),

  -- Pounds (1)
  ('Pounds', 'Pound', 'lbs', 'lb', 'lbs', 1.0, true, 0),

  -- Square Feet (40)
  ('Square Feet', 'Square foot',               'Square feet',               'sq ft',                'sq ft',                 1.0,     true,  0),
  ('Square Feet', '4x4x4',                     '4x4x4',                     '4x4x4',                'Piece 4x4',             0.111,   false, 1),
  ('Square Feet', 'Brooklyn Piece',            'Brooklyn Piece',            'Brooklyn Piece',       'Brooklyn Piece',        0.1875,  false, 2),
  ('Square Feet', '8x4x4',                     '8x4x4',                     '8x4x4',                'Piece 8x4',             0.2218,  false, 3),
  ('Square Feet', '9x5x4',                     '9x5x4',                     '9x5x4',                'Piece 9x5',             0.3125,  false, 4),
  ('Square Feet', '10x7x4',                    '10x7x4',                    '10x7x4',               '10x7x4',                0.535,   false, 5),
  ('Square Feet', '12x12',                     '12x12',                     '12x12',                'Piece 12x12',           1.0,     false, 6),
  ('Square Feet', '6x24',                      '6x24',                      '6x24',                 'Piece 6x24',            1.0,     false, 7),
  ('Square Feet', '6x30',                      '6x30',                      '6x30',                 'Piece 6x30',            1.25,    false, 8),
  ('Square Feet', '12x18',                     '12x18',                     '12x18',                'Piece 12x18',           1.5,     false, 9),
  ('Square Feet', '12x24',                     '12x24',                     '12x24',                'Piece 12x24',           2.0,     false, 10),
  ('Square Feet', '18x18',                     '18x18',                     '18x18',                'Piece 18x18',           2.25,    false, 11),
  ('Square Feet', '12x30',                     '12x30',                     '12x30',                'Piece 12x30',           2.5,     false, 12),
  ('Square Feet', '18x24',                     '18x24',                     '18x24',                'Piece 18x24',           3.0,     false, 13),
  ('Square Feet', '12x36',                     '12x36',                     '12x36',                '12x36',                 3.0,     false, 14),
  ('Square Feet', '18x30',                     '18x30',                     '18x30',                'Piece 18x30',           3.75,    false, 15),
  ('Square Feet', '24x24',                     '24x24',                     '24x24',                'Piece 24x24',           4.0,     false, 16),
  ('Square Feet', '24x36',                     '24x36',                     '24x36',                'Piece 24x36',           6.0,     false, 17),
  ('Square Feet', 'CastleManor RW',            'CastleManor RW',            'Pallet(32.3)',         'Pallet(32.3)',          32.3,    false, 18),
  ('Square Feet', '9x5x4 Pallet (140)',        '9x5x4 Pallet (140)',        '9x5x4 Pallet (140)',   '9x5x4 Pallet 140 qty',  43.75,   false, 19),
  ('Square Feet', '8x4x4 Pallet (225)',        '8x4x4 Pallet (225)',        '8x4x4 Pallet (225)',   '8x4x4 Pallet 225 qty',  49.905,  false, 20),
  ('Square Feet', '10x7x4 Pallet(100)',        '10x7x4 Pallet(100)',        '10x7x4 Pallet(100)',   '10x7x4 Pallet 100qty',  53.5,    false, 21),
  ('Square Feet', 'Pallet (100) Cobbles',      'Pallet (100) Cobbles',      'Pallet (100) Cobbles', 'Pallet (100) Cobbles',  53.5,    false, 22),
  ('Square Feet', '4x4x4 Pallet (550)',        '4x4x4 Pallet (550)',        '4x4x4 Pallet (550)',   '4x4x4 Pallet 550 qty',  61.05,   false, 23),
  ('Square Feet', 'Ashlar Tandem Wall 70',     'Ashlar Tandem Wall 70',     'Pallet (70)s',         'Pallet (70)s',          70.0,    false, 24),
  ('Square Feet', 'Aqualine & ECO Pallet',     'Aqualine & ECO Pallet',     'Pallet (90)s',         'Pallet (90)s',          90.0,    false, 25),
  ('Square Feet', 'Eco Large -Mega-Sqft-92-P', 'Eco Large -Mega-Sqft-92-P', 'Pallet (92)s',         'Pallet (92)s',          92.0,    false, 26),
  ('Square Feet', 'Pallet (103.13)s',          'Pallet (103.13)s',          'Pallet (103.13)s',     'Pallet (103.13)s',      103.13,  false, 27),
  ('Square Feet', 'Dimensions',                'Dimensions',                'Pallet(112.5)sf',      'Pallet(112.5)sf',       112.5,   false, 28),
  ('Square Feet', 'Mega Cambridge',            'Mega Cambridge',            'Pallet (114)s',        'Pallet (114)s',         114.0,   false, 29),
  ('Square Feet', 'Melville Plank 115',        'Melville Plank 115',        'Pallet (115)s',        'Pallet (115)s',         115.0,   false, 30),
  ('Square Feet', 'Holland Stone 120',         'Holland Stone 120',         'Pallet (120)s',        'Pallet (120)s',         120.0,   false, 31),
  ('Square Feet', 'Lafitt 125',                'Lafitt 125',                'Pallet (125)s',        'Pallet (125)s',         125.0,   false, 32),
  ('Square Feet', 'Cambridge & Dublin 126',    'Cambridge & Dublin 126',    'Pallet (126)s',        'Pallet (126)s',         126.0,   false, 33),
  ('Square Feet', 'Melville Slab 128',         'Melville Slab 128',         'Pallet (128)s',        'Pallet (128)s',         128.0,   false, 34),
  ('Square Feet', 'Turfstone Pallet',          'Turfstone Pallet',          'Pallet (133)s',        'Pallet (133)s',         133.0,   false, 35),
  ('Square Feet', 'Lafitt Rustic 151',         'Lafitt Rustic 151',         'Pallet (151)s',        'Pallet (151)s',         151.0,   false, 36),
  ('Square Feet', 'Random Pallet 1.5" PA',     'Random Pallet 1.5" PA',     'Pallet (160) 1.5"',    'Pallet (160) 1.5"',     160.0,   false, 37),
  ('Square Feet', 'Lafitt 170',                'Lafitt 170',                'Pallet (170)s',        'Pallet (170)s',         170.0,   false, 38),
  ('Square Feet', 'Cambridge Tile 172',        'Cambridge Tile 172',        'Pallet (172)s',        'Pallet (172)s',         172.0,   false, 39),

  -- Weight-loose (10) — base is Ton
  ('Weight-loose', 'Ton_g',              'Tons',              'Ton',                'Tons',              1.0,    true,  0),
  ('Weight-loose', 'lbs',                'lbs',               'lb',                 'lbs',               0.0005, false, 1),
  ('Weight-loose', 'Half Cubic yards-a', 'Half Cubic yards-a','Half Cubic Yard-b',  'Half Cubic yards-a',0.525,  false, 2),
  ('Weight-loose', 'Half Cubic yards-b', 'Half Cubic Yard-b', 'Half Cubic Yard-b',  'Half Cubic Yard-b', 0.6,    false, 3),
  ('Weight-loose', 'Half Cubic yards-c', 'Half Cubic yards-c','Half Cubic Yard-b',  'Half Cubic yards-c',0.675,  false, 4),
  ('Weight-loose', 'Cubic Yard -2100',   'Yard.',             'yd-a',               'yds-a',             1.05,   false, 5),
  ('Weight-loose', 'cubic Yard -2400',   'Yard"',             'yd-b',               'yds-b',             1.2,    false, 6),
  ('Weight-loose', 'Cubic Yard -2700',   'Yard...',           'yd-c',               'yds-c',             1.35,   false, 7),
  ('Weight-loose', 'Tandem Load',        'Tandem Load',       'Tandem Load',        'Tandem Load',       16.0,   false, 8),
  ('Weight-loose', 'Dump Trailer Load',  'Dump Trailer Load', 'Dump Trailer Load',  'Dump Trailer Load', 23.0,   false, 9)
) AS v(type_name, name, plural_name, abbr, plural_abbr, conv_rate, is_base, sort_order)
JOIN uom_types ut ON ut.tenant_id = t.id AND ut.name = v.type_name
WHERE t.slug = 'cummin'
ON CONFLICT (tenant_id, uom_type_id, name) DO NOTHING;

-- ============================================================================
-- 5. Mark the UOM module as built on the roadmap
-- ============================================================================

UPDATE roadmap_modules
SET status       = 'built',
    admin_path   = '/admin/uom-types',
    completed_at = NOW(),
    updated_at   = NOW()
WHERE slug = 'uom'
  AND tenant_id IN (SELECT id FROM tenants WHERE slug = 'cummin')
  AND status <> 'built'
