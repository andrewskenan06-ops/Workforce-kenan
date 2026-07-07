-- NetSuite payroll item reference + per-employee regular/OT assignments.
-- Seeded from the Cummin Landscape Supply NS payroll item search (May 2026).
-- Only positive internal ids are stored — negative ids are system tax/withholding
-- items that never apply to a Time Bill push.

CREATE TABLE IF NOT EXISTS netsuite_payroll_items (
  internal_id     INTEGER PRIMARY KEY,
  name            TEXT NOT NULL,
  item_type       TEXT,
  master_pay_code TEXT,
  is_overtime     BOOLEAN GENERATED ALWAYS AS (master_pay_code = 'Overtime Premium') STORED,
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ns_payroll_items_ot  ON netsuite_payroll_items(is_overtime, is_active);

-- Seed: positive-id labor items only. Upserts so re-running the migration is safe.
INSERT INTO netsuite_payroll_items (internal_id, name, item_type, master_pay_code) VALUES
  (1,   'Sick Time',                       'Sick',       'Sick Pay'),
  (2,   'PTO',                             'Vacation',   'Paid Time Off - Taxable'),
  (3,   'Logistics Manager',               'Salary',     'Regular'),
  (4,   'General Manager',                 'Salary',     'Regular'),
  (5,   'Office Manager',                  'Salary',     'Regular'),
  (6,   'CEO',                             'Salary',     'Regular'),
  (7,   'Controller',                      'Salary',     'Regular'),
  (8,   'Yard',                            'Wage',       'Regular'),
  (10,  'Yard Attendant-S2',               'Wage',       'Regular'),
  (11,  'Office Attendant-S1',             'Wage',       'Regular'),
  (12,  'Office Attendant-S2',             'Wage',       'Regular'),
  (13,  'Driver 1',                        'Wage',       'Regular'),
  (14,  'Driver 2',                        'Wage',       'Regular'),
  (15,  'Driver 3',                        'Wage',       'Regular'),
  (16,  'Driver 4',                        'Wage',       'Regular'),
  (17,  'Driver 5',                        'Wage',       'Regular'),
  (20,  'OT-001',                          'Wage',       'Overtime Premium'),
  (21,  'OT-002',                          'Wage',       'Overtime Premium'),
  (22,  'OT-003',                          'Wage',       'Overtime Premium'),
  (23,  'OT-004',                          'Wage',       'Overtime Premium'),
  (24,  'OT-005',                          'Wage',       'Overtime Premium'),
  (25,  'OT-Management',                   'Wage',       'Overtime Premium'),
  (26,  'OT- Yard',                        'Wage',       'Overtime Premium'),
  (27,  'OT- Yard Attendant-Store 2',      'Wage',       'Overtime Premium'),
  (28,  'OT-Office Attendant Store 1',     'Wage',       'Overtime Premium'),
  (29,  'OT-Office Attendant-Store 2',     'Wage',       'Overtime Premium'),
  (33,  'Office Manager(H)',               'Wage',       'Regular'),
  (34,  'Holiday-Hourly',                  'Wage',       'Holiday'),
  (37,  'Logistics(H)',                    'Wage',       'Regular'),
  (41,  'OT-Office Manager',               'Wage',       'Overtime Premium'),
  (46,  'Logistics(H) OT',                 'Wage',       'Overtime Premium'),
  (49,  'Christmas Pay',                   'Wage',       'Regular'),
  (50,  'Christmas Pay OT',                'Wage',       'Overtime Premium'),
  (51,  'Driver 6',                        'Wage',       'Regular'),
  (52,  'OT-006',                          'Wage',       'Overtime Premium'),
  (55,  'Driver Downtime',                 'Wage',       'Regular'),
  (61,  'Customer Service Assistant',      'Wage',       'Regular'),
  (62,  'OT-Customer Service Assistant',   'Wage',       'Regular'),
  (63,  'Website Assistant',               'Wage',       'Regular'),
  (64,  'OT-Website Assistant',            'Wage',       'Regular'),
  (70,  'Marketing',                       'Salary',     'Regular'),
  (71,  'Driver 8',                        'Wage',       'Regular'),
  (72,  'OT-008',                          'Wage',       'Overtime Premium'),
  (73,  'Driver 7',                        'Wage',       'Regular'),
  (74,  'OT-007',                          'Wage',       'Overtime Premium'),
  (75,  'Inside Sales',                    'Wage',       'Regular'),
  (76,  'OT-Inside Sales',                 'Wage',       'Overtime Premium'),
  (78,  'Driver 9',                        'Wage',       'Regular'),
  (79,  'Driver 10',                       'Wage',       'Regular'),
  (80,  'OT-009',                          'Wage',       'Overtime Premium'),
  (81,  'OT-010',                          'Wage',       'Overtime Premium'),
  (82,  'Driver 11',                       'Wage',       'Regular'),
  (83,  'Driver 12',                       'Wage',       'Regular'),
  (84,  'OT-011',                          'Wage',       'Overtime Premium'),
  (85,  'OT-012',                          'Wage',       'Overtime Premium'),
  (86,  'Rental truck',                    'Wage',       'Regular'),
  (87,  'OT-Rental',                       'Wage',       'Overtime Premium'),
  (88,  'Mechanic',                        'Wage',       'Regular'),
  (89,  'OT-Mechanic',                     'Wage',       'Overtime Premium'),
  (92,  'Flatbed Overtime Spring time',    'Wage',       'Overtime Premium'),
  (93,  'Flatbed Overtime Spring time 8',  'Wage',       'Overtime Premium'),
  (94,  'Driver 13',                       'Wage',       'Regular'),
  (95,  'OT-013',                          'Wage',       'Overtime Premium'),
  (96,  'Marketing(H)',                    'Wage',       'Regular'),
  (97,  'OT-Marketing(H)',                 'Wage',       'Overtime Premium'),
  (99,  'Driver 14',                       'Wage',       'Regular'),
  (100, 'OT-014',                          'Wage',       'Overtime Premium'),
  (104, 'Heavy Equipment Operator',        'Wage',       'Regular'),
  (105, 'OT-Heavy Equipment Operator',     'Wage',       'Overtime Premium'),
  (107, 'In Field Marketing (H)',          'Wage',       'Regular'),
  (108, 'Driver 15',                       'Wage',       'Regular'),
  (109, 'OT-015',                          'Wage',       'Overtime Premium'),
  (111, 'Office Administrator',            'Salary',     'Regular'),
  (112, 'Driver',                          'Wage',       'Regular'),
  (113, 'OT-Driver',                       'Wage',       'Overtime Premium')
ON CONFLICT (internal_id) DO UPDATE SET
  name = EXCLUDED.name,
  item_type = EXCLUDED.item_type,
  master_pay_code = EXCLUDED.master_pay_code,
  updated_at = NOW();

-- Per-employee payroll item assignments. Both nullable — the sync skips with
-- a clear error when either is missing on a row that needs it.
ALTER TABLE workforce_employees
  ADD COLUMN IF NOT EXISTS payroll_item_regular_id  INTEGER REFERENCES netsuite_payroll_items(internal_id),
  ADD COLUMN IF NOT EXISTS payroll_item_overtime_id INTEGER REFERENCES netsuite_payroll_items(internal_id);

-- A single timesheet row now produces up to two NS Time Bills (regular + OT).
-- ns_time_id (migration 067) is repurposed to hold the REGULAR Time Bill id;
-- ns_time_id_overtime holds the OT Time Bill id when overtime_hours > 0.
ALTER TABLE workforce_timesheet_entries
  ADD COLUMN IF NOT EXISTS ns_time_id_overtime VARCHAR(50);

-- Sensible defaults inferred from department + name. Only sets when the column
-- is currently NULL so reruns don't clobber manual overrides.
-- Yard (Conley)
UPDATE workforce_employees SET payroll_item_regular_id = 8
  WHERE payroll_item_regular_id IS NULL
    AND id IN (SELECT id FROM workforce_employees WHERE department_id IN (
      SELECT id FROM workforce_departments WHERE LOWER(name) LIKE '%yard%'
    ));
UPDATE workforce_employees SET payroll_item_overtime_id = 26
  WHERE payroll_item_overtime_id IS NULL
    AND id IN (SELECT id FROM workforce_employees WHERE department_id IN (
      SELECT id FROM workforce_departments WHERE LOWER(name) LIKE '%yard%'
    ));

-- Office (hourly office staff get Office Attendant-S1 / OT)
UPDATE workforce_employees SET payroll_item_regular_id = 11
  WHERE payroll_item_regular_id IS NULL
    AND pay_type = 'hourly'
    AND id IN (SELECT id FROM workforce_employees WHERE department_id IN (
      SELECT id FROM workforce_departments WHERE LOWER(name) = 'office'
    ));
UPDATE workforce_employees SET payroll_item_overtime_id = 28
  WHERE payroll_item_overtime_id IS NULL
    AND pay_type = 'hourly'
    AND id IN (SELECT id FROM workforce_employees WHERE department_id IN (
      SELECT id FROM workforce_departments WHERE LOWER(name) = 'office'
    ));

-- Drivers — generic Driver / OT-Driver. Per-truck codes (Driver 1..15) must be
-- set manually per employee.
UPDATE workforce_employees SET payroll_item_regular_id = 112
  WHERE payroll_item_regular_id IS NULL
    AND id IN (SELECT id FROM workforce_employees WHERE department_id IN (
      SELECT id FROM workforce_departments WHERE LOWER(name) LIKE '%driver%'
    ));
UPDATE workforce_employees SET payroll_item_overtime_id = 113
  WHERE payroll_item_overtime_id IS NULL
    AND id IN (SELECT id FROM workforce_employees WHERE department_id IN (
      SELECT id FROM workforce_departments WHERE LOWER(name) LIKE '%driver%'
    ));

-- Mechanic
UPDATE workforce_employees SET payroll_item_regular_id = 88
  WHERE payroll_item_regular_id IS NULL
    AND id IN (SELECT id FROM workforce_employees WHERE department_id IN (
      SELECT id FROM workforce_departments WHERE LOWER(name) LIKE '%mechanic%'
    ));
UPDATE workforce_employees SET payroll_item_overtime_id = 89
  WHERE payroll_item_overtime_id IS NULL
    AND id IN (SELECT id FROM workforce_employees WHERE department_id IN (
      SELECT id FROM workforce_departments WHERE LOWER(name) LIKE '%mechanic%'
    ));
