-- Seed CLS workforce data — departments, positions, employees, payroll items.
--
-- Source: NetSuite employee export + payroll items export (April 2026).
-- SSNs masked — never store raw SSNs in migrations.
-- System/placeholder accounts (Admin CLS, Loader Yard, Pro Driver, Sub Truck) excluded.
-- Terminated employees (Isaiah Glass) included with termination_date.

-- ============================================================================
-- 1. DEPARTMENTS
-- ============================================================================

INSERT INTO workforce_departments (tenant_id, code, name, description)
SELECT t.id, d.code, d.name, d.description
FROM tenants t
CROSS JOIN (VALUES
  ('EXEC',    'Executive',                    'Executive leadership'),
  ('OFFICE',  'Office',                       'Office administration, customer service, accounting'),
  ('YARD',    'Yard',                         'Yard operations, loading, material handling'),
  ('DRIVERS', 'Drivers',                      'CDL and non-CDL delivery drivers'),
  ('OPS',     'Operations Management',        'Operations oversight and logistics'),
  ('BIZ_DEV', 'Growth : Business Development','Business development and partnerships'),
  ('MKT',     'Growth : Marketing',           'Marketing, branding, and customer acquisition')
) AS d(code, name, description)
WHERE t.slug = 'cummin'
ON CONFLICT (tenant_id, code) DO NOTHING;

-- ============================================================================
-- 2. POSITIONS
-- ============================================================================

INSERT INTO workforce_positions (tenant_id, code, title, department_id, pay_type, default_pay_rate)
SELECT t.id, p.code, p.title,
  (SELECT id FROM workforce_departments WHERE tenant_id = t.id AND code = p.dept_code),
  p.pay_type, p.rate
FROM tenants t
CROSS JOIN (VALUES
  ('CEO',           'Chief Executive Officer',     'EXEC',    'salary',  120000),
  ('GM',            'General Manager',             'EXEC',    'salary',  NULL),
  ('CONTROLLER',    'Controller',                  'OFFICE',  'salary',  NULL),
  ('OFFICE_MGR',    'Office Manager',              'OFFICE',  'salary',  NULL),
  ('OFFICE_ADMIN',  'Office Administrator',        'OFFICE',  'salary',  NULL),
  ('OFFICE_ATTN',   'Office Attendant',            'OFFICE',  'hourly',  NULL),
  ('CSR',           'Customer Service Assistant',  'OFFICE',  'hourly',  NULL),
  ('DRIVER',        'Driver',                      'DRIVERS', 'hourly',  NULL),
  ('DRIVER_CDL',    'CDL Driver',                  'DRIVERS', 'hourly',  NULL),
  ('YARD_WORKER',   'Yard Worker',                 'YARD',    'hourly',  NULL),
  ('HEAVY_EQUIP',   'Heavy Equipment Operator',    'YARD',    'hourly',  NULL),
  ('LOGISTICS_MGR', 'Logistics Manager',           'OPS',     'salary',  NULL),
  ('LOGISTICS_H',   'Logistics (Hourly)',          'OPS',     'hourly',  NULL),
  ('MKT_MGR',       'Marketing Manager',           'MKT',     'salary',  NULL),
  ('MKT_FIELD',     'In-Field Marketing',          'MKT',     'hourly',  NULL),
  ('BIZ_DEV_MGR',   'Business Development Manager','BIZ_DEV', 'salary',  NULL),
  ('RENTAL',        'Rental Truck Operator',       'DRIVERS', 'hourly',  NULL),
  ('FOREMAN',       'Yard Foreman',                'YARD',    'hourly',  NULL)
) AS p(code, title, dept_code, pay_type, rate)
WHERE t.slug = 'cummin'
ON CONFLICT (tenant_id, code) DO NOTHING;

-- ============================================================================
-- 3. EMPLOYEES — real CLS team
-- ============================================================================

-- Helper: insert employees with department/position lookups
INSERT INTO workforce_employees (
  tenant_id, employee_number, first_name, last_name, email, phone,
  department_id, position_id,
  hire_date, termination_date, employment_type, employment_status,
  pay_type, pay_rate, pay_frequency,
  netsuite_id, custom_fields
)
SELECT t.id, e.emp_num, e.first_name, e.last_name, e.email, e.phone,
  (SELECT id FROM workforce_departments WHERE tenant_id = t.id AND code = e.dept_code),
  (SELECT id FROM workforce_positions WHERE tenant_id = t.id AND code = e.pos_code),
  e.hire_date::date, e.term_date::date, e.emp_type, e.emp_status,
  e.pay_type, e.pay_rate, 'biweekly',
  e.ns_id, e.custom::jsonb
FROM tenants t
CROSS JOIN (VALUES
  -- Justin Andrews — Owner/CEO
  ('EMP-001', 'Justin',   'Andrews',          'justin@cumminls.com',           '404-791-1515',
   'EXEC',    'CEO',      '2009-08-07', NULL, 'full_time', 'active',
   'salary',  120000.00,  '-5',
   '{"cdl": false, "license_class": "C", "dob_masked": "1982-05-XX", "location": "Conley"}'
  ),
  -- Donyal Andrews — Business Development
  ('EMP-002', 'Donyal',   'Andrews',          'donyal@cumminls.com',           NULL,
   'BIZ_DEV', 'BIZ_DEV_MGR', '2009-08-07', NULL, 'full_time', 'active',
   'salary',  57000.00,   '6204',
   '{"cdl": false, "dob_masked": "1977-02-XX", "location": "Company"}'
  ),
  -- Arielle Gibbs — Office
  ('EMP-003', 'Arielle',  'Gibbs',            'agibbs@cumminls.com',           '678-520-5701',
   'OFFICE',  'OFFICE_ADMIN', '2022-05-02', NULL, 'full_time', 'active',
   'salary',  59000.00,   '35644',
   '{"cdl": false, "license_class": "C", "dob_masked": "1990-10-XX", "location": "Conley"}'
  ),
  -- Bo Andrews — Operations Management
  ('EMP-004', 'Bo',       'Andrews',          'bo@cumminls.com',               NULL,
   'OPS',     'LOGISTICS_MGR', '2024-02-17', NULL, 'full_time', 'active',
   'salary',  NULL,        '47897',
   '{"cdl": false, "location": "Conley"}'
  ),
  -- Brandon Burton — Yard
  ('EMP-005', 'Brandon',  'Burton',           'mchugh81@yahoo.com',            '678-992-6493',
   'YARD',    'YARD_WORKER', '2017-02-17', NULL, 'full_time', 'active',
   'hourly',  25.00,       '6706',
   '{"cdl": false, "license_class": "C", "dob_masked": "1981-10-XX", "location": "Conley"}'
  ),
  -- Deltron Scott — CDL Driver
  ('EMP-006', 'Deltron',  'Scott',            'scott27.deltron@gmail.com',     '786-619-6232',
   'DRIVERS', 'DRIVER_CDL', '2022-06-18', NULL, 'full_time', 'active',
   'hourly',  30.50,       '37010',
   '{"cdl": true, "license_class": "A", "dob_masked": "1988-02-XX", "location": "Conley"}'
  ),
  -- Edward Mitchell — Yard
  ('EMP-007', 'Edward',   'Mitchell',         'ed@cumminls.com',               '404-844-1375',
   'YARD',    'YARD_WORKER', '2009-08-07', NULL, 'full_time', 'active',
   'hourly',  28.00,       '6712',
   '{"cdl": false, "license_class": "C", "dob_masked": "1986-09-XX", "location": "Conley"}'
  ),
  -- Karla Gutierrez — Office
  ('EMP-008', 'Karla',    'Gutierrez',        'karla@cumminls.com',            '404-918-9475',
   'OFFICE',  'CSR',       '2024-02-12', NULL, 'full_time', 'active',
   'hourly',  21.00,       '47697',
   '{"cdl": false, "license_class": "C", "dob_masked": "2000-03-XX", "location": "Conley"}'
  ),
  -- Leander Barber — CDL Driver
  ('EMP-009', 'Leander',  'Barber',           'barberleander@gmail.com',       '404-858-7543',
   'DRIVERS', 'DRIVER_CDL', '2023-03-06', NULL, 'full_time', 'active',
   'hourly',  29.25,       '40922',
   '{"cdl": true, "license_class": "A", "dob_masked": "1974-05-XX", "location": "Conley"}'
  ),
  -- Maria Hernandez — Office
  ('EMP-010', 'Maria',    'Hernandez',        'maria@cumminls.com',            '678-435-3578',
   'OFFICE',  'OFFICE_ATTN', '2025-07-03', NULL, 'full_time', 'active',
   'hourly',  18.00,       '176985',
   '{"cdl": false, "license_class": "C", "dob_masked": "1984-04-XX", "location": "Conley"}'
  ),
  -- Maurice Williams — CDL Driver
  ('EMP-011', 'Maurice',  'Williams',         'maurice34williams@gmail.com',   '786-474-5318',
   'DRIVERS', 'DRIVER_CDL', '2020-03-09', NULL, 'full_time', 'active',
   'hourly',  26.00,       '13407',
   '{"cdl": true, "license_class": "A", "dob_masked": "1979-06-XX", "location": "Conley"}'
  ),
  -- Tyler Phillips — Yard (CDL B)
  ('EMP-012', 'Tyler',    'Phillips',         'tyler@cumminls.com',            '404-867-5249',
   'YARD',    'FOREMAN',   '2009-09-01', NULL, 'full_time', 'active',
   'hourly',  NULL,        '6718',
   '{"cdl": true, "license_class": "B", "dob_masked": "1983-12-XX", "location": "Conley"}'
  ),
  -- Warren Geddes — Yard
  ('EMP-013', 'Warren',   'Geddes',           'geddeswarren55@gmail.com',      '470-921-5115',
   'YARD',    'YARD_WORKER', '2023-03-20', NULL, 'full_time', 'active',
   'hourly',  21.25,       '41225',
   '{"cdl": false, "license_class": "C", "dob_masked": "1973-08-XX", "location": "Conley"}'
  ),
  -- Yonathan Anchia Arguedas — CDL Driver
  ('EMP-014', 'Yonathan', 'Anchia Arguedas',  'itan072005@yahoo.com',          '678-756-5980',
   'DRIVERS', 'DRIVER_CDL', '2025-02-27', NULL, 'full_time', 'active',
   'hourly',  27.00,       '22871',
   '{"cdl": true, "license_class": "A", "dob_masked": "1995-02-XX", "location": "Conley"}'
  ),
  -- Jermaine Zeigler — CDL Driver (new hire)
  ('EMP-015', 'Jermaine', 'Zeigler',          'zeiglerjermaine@myyahoo.com',   '678-327-7488',
   'DRIVERS', 'DRIVER_CDL', '2025-04-28', NULL, 'full_time', 'active',
   'hourly',  NULL,        '174351',
   '{"cdl": true, "license_class": "A", "dob_masked": "1980-04-XX", "location": "Conley"}'
  ),
  -- Kara Stokes — Marketing
  ('EMP-016', 'Kara',     'Stokes',           'kara.stokes@cumminls.com',      '404-599-7269',
   'MKT',     'MKT_FIELD', '2023-06-07', NULL, 'full_time', 'active',
   'hourly',  NULL,        '43056',
   '{"cdl": true, "dob_masked": "1987-04-XX", "location": "Conley"}'
  ),
  -- Isaiah Glass — TERMINATED CDL Driver
  ('EMP-017', 'Isaiah',   'Glass',            'glass.isaiah22@gmail.com',      '404-931-8190',
   'DRIVERS', 'DRIVER_CDL', '2023-10-04', '2024-09-18', 'full_time', 'terminated',
   'hourly',  NULL,        '44497',
   '{"cdl": true, "license_class": "A", "dob_masked": "2001-09-XX", "location": "Conley"}'
  )
) AS e(emp_num, first_name, last_name, email, phone, dept_code, pos_code, hire_date, term_date, emp_type, emp_status, pay_type, pay_rate, ns_id, custom)
WHERE t.slug = 'cummin'
ON CONFLICT (tenant_id, employee_number) DO NOTHING;

-- ============================================================================
-- 4. LINK JUSTIN TO EXISTING USERS TABLE (owner)
-- ============================================================================

UPDATE workforce_employees SET user_id = (SELECT id FROM users WHERE username = 'justin')
WHERE employee_number = 'EMP-001'
  AND tenant_id = (SELECT id FROM tenants WHERE slug = 'cummin')
  AND user_id IS NULL;

-- ============================================================================
-- 5. EARNING TYPES — from NetSuite payroll items
-- ============================================================================

-- Clear existing seed data and replace with actual CLS payroll items
DELETE FROM workforce_earning_types WHERE tenant_id = (SELECT id FROM tenants WHERE slug = 'cummin');

INSERT INTO workforce_earning_types (tenant_id, code, name, category, multiplier, is_taxable, display_order)
SELECT t.id, e.code, e.name, e.category, e.mult, e.taxable, e.ord
FROM tenants t
CROSS JOIN (VALUES
  ('regular_salary',   'Salary',                      'regular',      1.00, true,  1),
  ('regular_hourly',   'Hourly Wage',                 'regular',      1.00, true,  2),
  ('ot_yard',          'OT - Yard',                   'overtime',     1.50, true,  3),
  ('ot_driver',        'OT - Driver',                 'overtime',     1.50, true,  4),
  ('ot_office',        'OT - Office',                 'overtime',     1.50, true,  5),
  ('ot_logistics',     'OT - Logistics',              'overtime',     1.50, true,  6),
  ('ot_mgmt',          'OT - Management',             'overtime',     1.50, true,  7),
  ('ot_csr',           'OT - Customer Service',       'overtime',     1.50, true,  8),
  ('ot_heavy_equip',   'OT - Heavy Equipment',        'overtime',     1.50, true,  9),
  ('ot_marketing',     'OT - Marketing',              'overtime',     1.50, true,  10),
  ('ot_rental',        'OT - Rental',                 'overtime',     1.50, true,  11),
  ('holiday_hourly',   'Holiday Pay (Hourly)',         'holiday',      1.50, true,  12),
  ('bonus',            'Bonus Pay',                    'bonus',        1.00, true,  13),
  ('pto',              'PTO',                          'other',        1.00, true,  14),
  ('not_paid_time_off','Unpaid Time Off',              'other',        0.00, false, 15),
  ('car_allowance',    'Car Allowance',                'other',        1.00, true,  16),
  ('car_stipend',      'Car Allowance Stipend',        'reimbursement',1.00, false, 17),
  ('health_stipend',   'Health Insurance Stipend',     'other',        1.00, true,  18),
  ('covid_sick',       'Covid-19 Sick Pay',            'other',        1.00, true,  19),
  ('1099_addition',    '1099 Employee Addition',       'other',        1.00, true,  20)
) AS e(code, name, category, mult, taxable, ord)
WHERE t.slug = 'cummin'
ON CONFLICT (tenant_id, code) DO NOTHING;

-- ============================================================================
-- 6. DEDUCTION TYPES — from NetSuite payroll items
-- ============================================================================

DELETE FROM workforce_deduction_types WHERE tenant_id = (SELECT id FROM tenants WHERE slug = 'cummin');

INSERT INTO workforce_deduction_types (tenant_id, code, name, category, tax_treatment, calculation_type, display_order)
SELECT t.id, d.code, d.name, d.category, d.tax_treat, d.calc_type, d.ord
FROM tenants t
CROSS JOIN (VALUES
  ('beam_dental',       'Beam Dental Insurance',      'benefit',      'pre_tax',  'fixed',  1),
  ('united_health',     'United Health Insurance',     'benefit',      'pre_tax',  'fixed',  2),
  ('child_support_ga',  'Child Support (GA)',          'garnishment',  'post_tax', 'fixed',  3),
  ('child_support_fl',  'Child Support (FL)',          'garnishment',  'post_tax', 'fixed',  4),
  ('child_support_tx',  'Child Support (TX)',          'garnishment',  'post_tax', 'fixed',  5),
  ('child_support_dc',  'Child Support (DC)',          'garnishment',  'post_tax', 'fixed',  6),
  ('dept_education',    'Dept of Education',           'garnishment',  'post_tax', 'fixed',  7),
  ('pay_advance',       'Pay Advance Repayment',       'voluntary',   'post_tax', 'fixed',  8),
  ('phone_replacement', 'Phone Replacement',           'voluntary',   'post_tax', 'fixed',  9)
) AS d(code, name, category, tax_treat, calc_type, ord)
WHERE t.slug = 'cummin'
ON CONFLICT (tenant_id, code) DO NOTHING;

-- ============================================================================
-- 7. CDL CREDENTIALS — for drivers with CDL
-- ============================================================================

INSERT INTO workforce_credentials (tenant_id, employee_id, credential_type, credential_name, credential_number, status, is_verified)
SELECT t.id, e.id, 'cdl',
  'CDL Class ' || COALESCE(e.custom_fields->>'license_class', 'A'),
  'GA-' || COALESCE(e.netsuite_id, e.employee_number),
  'active', true
FROM workforce_employees e
JOIN tenants t ON t.id = e.tenant_id
WHERE e.tenant_id = (SELECT id FROM tenants WHERE slug = 'cummin')
  AND e.custom_fields->>'cdl' = 'true'
  AND e.employment_status = 'active'
ON CONFLICT DO NOTHING;

-- ============================================================================
-- 8. DEFAULT PINs — 4-digit based on employee number suffix
-- ============================================================================

-- Set default PINs (employees should change these on first login)
-- PIN = last 4 of netsuite_id, or 1000 + employee id
UPDATE workforce_employees SET
  pin_hash = encode(digest(
    CASE
      WHEN netsuite_id IS NOT NULL AND length(netsuite_id) >= 4 THEN right(netsuite_id, 4)
      ELSE lpad((1000 + id)::text, 4, '0')
    END,
    'sha256'
  ), 'hex'),
  pin_set_at = NOW()
WHERE tenant_id = (SELECT id FROM tenants WHERE slug = 'cummin')
  AND pin_hash IS NULL
  AND employment_status = 'active';

-- ============================================================================
-- 9. SHIFT TEMPLATES — standard CLS shifts
-- ============================================================================

INSERT INTO workforce_shift_templates (tenant_id, name, code, start_time, end_time, break_minutes, shift_type, color, department_id)
SELECT t.id, s.name, s.code, s.start_time::time, s.end_time::time, s.break_min, s.shift_type, s.color,
  (SELECT id FROM workforce_departments WHERE tenant_id = t.id AND code = s.dept_code)
FROM tenants t
CROSS JOIN (VALUES
  ('Yard Day Shift',      'YARD_DAY',    '07:00', '16:00', 60, 'regular',  '#22C55E', 'YARD'),
  ('Driver Day Shift',    'DRIVER_DAY',  '06:00', '16:00', 60, 'regular',  '#3B82F6', 'DRIVERS'),
  ('Office Day Shift',    'OFFICE_DAY',  '08:00', '17:00', 60, 'regular',  '#A855F7', 'OFFICE'),
  ('Early Morning Load',  'EARLY_LOAD',  '05:00', '14:00', 30, 'regular',  '#F59E0B', 'YARD'),
  ('Half Day',            'HALF_DAY',    '07:00', '12:00',  0, 'regular',  '#6B7280', NULL),
  ('Saturday Shift',      'SAT_SHIFT',   '07:00', '12:00',  0, 'regular',  '#EF4444', NULL)
) AS s(name, code, start_time, end_time, break_min, shift_type, color, dept_code)
WHERE t.slug = 'cummin'
ON CONFLICT (tenant_id, code) DO NOTHING;

-- ============================================================================
-- 10. HOLIDAYS — 2026 CLS holiday calendar
-- ============================================================================

INSERT INTO workforce_holidays (tenant_id, name, holiday_date, holiday_type, pay_multiplier, is_paid_day_off, recurring_annually)
SELECT t.id, h.name, h.hdate::date, h.htype, h.mult, h.paid, h.recurring
FROM tenants t
CROSS JOIN (VALUES
  ('New Year''s Day',        '2026-01-01', 'federal',  1.5, true,  true),
  ('MLK Jr Day',             '2026-01-19', 'federal',  1.5, true,  false),
  ('Memorial Day',           '2026-05-25', 'federal',  1.5, true,  false),
  ('Independence Day',       '2026-07-04', 'federal',  1.5, true,  true),
  ('Labor Day',              '2026-09-07', 'federal',  1.5, true,  false),
  ('Thanksgiving',           '2026-11-26', 'federal',  1.5, true,  false),
  ('Day After Thanksgiving', '2026-11-27', 'company',  1.0, true,  false),
  ('Christmas Eve',          '2026-12-24', 'company',  1.0, true,  true),
  ('Christmas Day',          '2026-12-25', 'federal',  1.5, true,  true),
  ('New Year''s Eve',        '2026-12-31', 'company',  1.0, false, true)
) AS h(name, hdate, htype, mult, paid, recurring)
WHERE t.slug = 'cummin'
ON CONFLICT (tenant_id, holiday_date, name) DO NOTHING;

-- ============================================================================
-- 11. PTO ACCRUAL POLICIES
-- ============================================================================

INSERT INTO workforce_accrual_policies (tenant_id, name, accrual_type, accrual_frequency, accrual_rate, waiting_period_days, max_balance, payout_on_termination, applies_to_all)
SELECT t.id, a.name, a.atype, a.freq, a.rate, a.wait, a.max_bal, a.payout, a.all_emp
FROM tenants t
CROSS JOIN (VALUES
  ('CLS Paid Time Off',  'vacation', 'per_pay_period', 3.08, 90,  80.00, true,  true),
  ('Sick Leave',          'sick',     'per_pay_period', 1.54, 0,   40.00, false, true)
) AS a(name, atype, freq, rate, wait, max_bal, payout, all_emp)
WHERE t.slug = 'cummin'
ON CONFLICT DO NOTHING;

-- ============================================================================
-- 12. INIT ACCRUAL BALANCES for active employees
-- ============================================================================

INSERT INTO workforce_time_accruals (tenant_id, employee_id, accrual_type, balance_hours, accrued_ytd, used_ytd)
SELECT e.tenant_id, e.id, a.accrual_type, 0, 0, 0
FROM workforce_employees e
CROSS JOIN (VALUES ('vacation'), ('sick')) AS a(accrual_type)
WHERE e.tenant_id = (SELECT id FROM tenants WHERE slug = 'cummin')
  AND e.employment_status = 'active'
ON CONFLICT (tenant_id, employee_id, accrual_type) DO NOTHING;

-- ============================================================================
-- 13. DEFAULT BRIEFING — first day equipment checklist
-- ============================================================================

INSERT INTO workforce_briefings (
  tenant_id, title, description, content_type, text_content,
  interaction_required, interaction_type, interaction_prompt, interaction_config,
  min_watch_pct, briefing_type, gates_clock_in, gates_clock_out,
  briefing_category, status, published_at
)
SELECT t.id,
  'Daily Equipment Checkout',
  'Confirm you have all required equipment before starting your shift.',
  'text',
  E'Before starting your shift, confirm the following:\n\n1. Two-way radio — powered on, charged, on correct channel\n2. Safety vest — visible and in good condition\n3. Work gloves — available and correct size\n4. Hard hat (if applicable to your role)\n5. Steel-toe boots worn\n6. Phone charged for delivery tracking\n\nIf any equipment is missing or damaged, notify your supervisor immediately.',
  true, 'checklist', 'I confirm I have all equipment:',
  '{"items": ["Two-way radio powered on", "Safety vest on", "Work gloves ready", "Steel-toe boots worn", "Phone charged"]}'::jsonb,
  100, 'recurring', true, false,
  'equipment', 'published', NOW()
FROM tenants t WHERE t.slug = 'cummin'
ON CONFLICT DO NOTHING;

-- Clock-out briefing
INSERT INTO workforce_briefings (
  tenant_id, title, description, content_type, text_content,
  interaction_required, interaction_type, interaction_prompt, interaction_config,
  min_watch_pct, briefing_type, gates_clock_in, gates_clock_out,
  briefing_category, status, published_at
)
SELECT t.id,
  'End of Day Checkout',
  'Confirm equipment return and site status before clocking out.',
  'text',
  E'Before clocking out, confirm:\n\n1. Two-way radio returned and charging\n2. Keys returned to key box\n3. Truck/equipment parked and secured\n4. Any incidents or damage reported\n5. Work area clean and organized',
  true, 'checklist', 'I confirm end-of-day checkout:',
  '{"items": ["Radio returned and charging", "Keys returned", "Truck/equipment secured", "Incidents reported (if any)", "Work area clean"]}'::jsonb,
  100, 'recurring', false, true,
  'equipment', 'published', NOW()
FROM tenants t WHERE t.slug = 'cummin'
ON CONFLICT DO NOTHING;
