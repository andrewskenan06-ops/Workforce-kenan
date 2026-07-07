-- Workforce: complete payroll, scheduling, and compliance tables.
--
-- Fills gaps identified in schema audit:
--   1. Pay rates (multiple per employee, effective dates, shift differentials)
--   2. Pay period definitions
--   3. Earning types + deduction types (pre-tax/post-tax)
--   4. Employee deductions + garnishments
--   5. Overtime rules (daily/weekly, state-specific)
--   6. Break rules per location/state
--   7. Holiday calendar
--   8. Shift templates + department schedule templates
--   9. Employee demographic/compliance fields
--  10. Accrual policies

-- ============================================================================
-- 1. PAY RATES — multiple rates per employee with effective dates
-- ============================================================================

CREATE TABLE IF NOT EXISTS workforce_pay_rates (
  id                SERIAL PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id       INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  rate_type         VARCHAR(30) NOT NULL DEFAULT 'base',  -- base, shift_differential, temporary, override
  label             VARCHAR(100),         -- "Night Shift Premium", "Weekend Rate", etc.
  rate              NUMERIC(12,4) NOT NULL,
  rate_unit         VARCHAR(10) NOT NULL DEFAULT 'hourly',  -- hourly, salary_annual, salary_monthly
  effective_date    DATE NOT NULL,
  end_date          DATE,                 -- NULL = current
  position_id       INTEGER REFERENCES workforce_positions(id),
  location_id       INTEGER REFERENCES locations(id),
  -- Shift differential conditions
  applies_to_days   JSONB,                -- ["saturday","sunday"] or NULL for all days
  applies_to_hours  JSONB,                -- {"after":"18:00","before":"06:00"} or NULL
  multiplier        NUMERIC(4,2) DEFAULT 1.00,  -- 1.5 for OT, 2.0 for double-time
  is_active         BOOLEAN NOT NULL DEFAULT true,
  notes             TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_payrate_emp ON workforce_pay_rates(tenant_id, employee_id, effective_date);

-- ============================================================================
-- 2. PAY PERIOD DEFINITIONS
-- ============================================================================

CREATE TABLE IF NOT EXISTS workforce_pay_periods (
  id                SERIAL PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  frequency         VARCHAR(20) NOT NULL DEFAULT 'biweekly',  -- weekly, biweekly, semimonthly, monthly
  period_start      DATE NOT NULL,
  period_end        DATE NOT NULL,
  cutoff_date       DATE NOT NULL,        -- last day to submit time for this period
  pay_date          DATE NOT NULL,
  status            VARCHAR(20) NOT NULL DEFAULT 'upcoming',  -- upcoming, open, closed, paid
  payroll_run_id    INTEGER REFERENCES workforce_payroll_runs(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, period_start)
);

CREATE INDEX IF NOT EXISTS idx_wf_payperiod_tenant ON workforce_pay_periods(tenant_id, status);

-- ============================================================================
-- 3. EARNING TYPES + DEDUCTION TYPES (masters)
-- ============================================================================

-- Earning types: what kinds of pay exist
CREATE TABLE IF NOT EXISTS workforce_earning_types (
  id                SERIAL PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code              VARCHAR(30) NOT NULL,
  name              VARCHAR(100) NOT NULL,
  category          VARCHAR(20) NOT NULL DEFAULT 'regular',  -- regular, overtime, holiday, bonus, commission, reimbursement, other
  multiplier        NUMERIC(4,2) DEFAULT 1.00,  -- 1.0 regular, 1.5 OT, 2.0 double
  is_taxable        BOOLEAN NOT NULL DEFAULT true,
  is_active         BOOLEAN NOT NULL DEFAULT true,
  display_order     INTEGER DEFAULT 0,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, code)
);

-- Deduction types: health insurance, 401k, garnishments, etc.
CREATE TABLE IF NOT EXISTS workforce_deduction_types (
  id                SERIAL PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code              VARCHAR(30) NOT NULL,
  name              VARCHAR(100) NOT NULL,
  category          VARCHAR(30) NOT NULL DEFAULT 'benefit',  -- benefit, retirement, tax, garnishment, voluntary, other
  tax_treatment     VARCHAR(15) NOT NULL DEFAULT 'pre_tax',  -- pre_tax, post_tax, exempt
  calculation_type  VARCHAR(15) NOT NULL DEFAULT 'fixed',    -- fixed, percent_gross, percent_net
  default_amount    NUMERIC(12,2),
  default_percent   NUMERIC(6,4),
  annual_limit      NUMERIC(12,2),         -- e.g. 401k $23,500 limit
  employer_match    BOOLEAN NOT NULL DEFAULT false,
  employer_match_pct NUMERIC(6,4),
  employer_match_cap NUMERIC(12,2),
  is_active         BOOLEAN NOT NULL DEFAULT true,
  display_order     INTEGER DEFAULT 0,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, code)
);

-- ============================================================================
-- 4. EMPLOYEE DEDUCTIONS + GARNISHMENTS
-- ============================================================================

-- Which deductions apply to which employees
CREATE TABLE IF NOT EXISTS workforce_employee_deductions (
  id                SERIAL PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id       INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  deduction_type_id INTEGER NOT NULL REFERENCES workforce_deduction_types(id),
  amount            NUMERIC(12,2),         -- fixed amount per pay period
  percent           NUMERIC(6,4),          -- percent of gross (if calc type = percent)
  effective_date    DATE NOT NULL,
  end_date          DATE,
  status            VARCHAR(20) NOT NULL DEFAULT 'active',  -- active, paused, terminated
  notes             TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_empdeduct_emp ON workforce_employee_deductions(tenant_id, employee_id, status);

-- Garnishments — court-ordered withholdings
CREATE TABLE IF NOT EXISTS workforce_garnishments (
  id                SERIAL PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id       INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  garnishment_type  VARCHAR(30) NOT NULL,  -- child_support, tax_levy, wage_garnishment, student_loan, bankruptcy, other
  case_number       VARCHAR(100),
  court_order_date  DATE,
  issuing_agency    VARCHAR(255),
  contact_info      TEXT,
  -- Amount
  amount_type       VARCHAR(10) NOT NULL DEFAULT 'fixed',  -- fixed, percent
  amount            NUMERIC(12,2),
  percent_of_disposable NUMERIC(6,4),
  max_total         NUMERIC(12,2),         -- total to be withheld before stopping
  total_withheld    NUMERIC(12,2) NOT NULL DEFAULT 0,
  -- Dates
  effective_date    DATE NOT NULL,
  end_date          DATE,
  -- Priority (federal law dictates garnishment priority)
  priority          INTEGER NOT NULL DEFAULT 1,  -- 1=child support, 2=tax levy, 3=other
  status            VARCHAR(20) NOT NULL DEFAULT 'active',
  document_url      TEXT,
  notes             TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_garnish_emp ON workforce_garnishments(tenant_id, employee_id, status);

-- ============================================================================
-- 5. OVERTIME RULES
-- ============================================================================

CREATE TABLE IF NOT EXISTS workforce_overtime_rules (
  id                SERIAL PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name              VARCHAR(100) NOT NULL,
  state             VARCHAR(2),            -- NULL = company default, 'CA', 'NV', etc.
  -- Weekly OT
  weekly_ot_threshold  NUMERIC(4,1) NOT NULL DEFAULT 40,  -- hours before weekly OT
  weekly_ot_multiplier NUMERIC(4,2) NOT NULL DEFAULT 1.5,
  -- Daily OT (CA, NV, etc.)
  daily_ot_enabled     BOOLEAN NOT NULL DEFAULT false,
  daily_ot_threshold   NUMERIC(4,1) DEFAULT 8,
  daily_ot_multiplier  NUMERIC(4,2) DEFAULT 1.5,
  -- Double time
  daily_dt_enabled     BOOLEAN NOT NULL DEFAULT false,
  daily_dt_threshold   NUMERIC(4,1) DEFAULT 12,
  daily_dt_multiplier  NUMERIC(4,2) DEFAULT 2.0,
  -- 7th consecutive day rules (CA)
  seventh_day_enabled  BOOLEAN NOT NULL DEFAULT false,
  seventh_day_multiplier NUMERIC(4,2) DEFAULT 1.5,
  seventh_day_dt_after NUMERIC(4,1) DEFAULT 8,
  -- Holiday OT
  holiday_multiplier   NUMERIC(4,2) DEFAULT 1.5,
  is_default        BOOLEAN NOT NULL DEFAULT false,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_otrules_tenant ON workforce_overtime_rules(tenant_id, state);

-- ============================================================================
-- 6. BREAK RULES
-- ============================================================================

CREATE TABLE IF NOT EXISTS workforce_break_rules (
  id                SERIAL PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name              VARCHAR(100) NOT NULL,
  state             VARCHAR(2),            -- state-specific rules
  location_id       INTEGER REFERENCES locations(id),
  -- Meal break
  meal_break_required      BOOLEAN NOT NULL DEFAULT true,
  meal_break_after_hours   NUMERIC(4,1) DEFAULT 5,     -- must take meal break after X hours
  meal_break_duration_min  INTEGER DEFAULT 30,
  meal_break_paid          BOOLEAN NOT NULL DEFAULT false,
  -- Rest break
  rest_break_required      BOOLEAN NOT NULL DEFAULT false,
  rest_break_every_hours   NUMERIC(4,1) DEFAULT 4,     -- rest break every X hours
  rest_break_duration_min  INTEGER DEFAULT 10,
  rest_break_paid          BOOLEAN NOT NULL DEFAULT true,
  -- Auto-deduct
  auto_deduct_break        BOOLEAN NOT NULL DEFAULT false,  -- auto-deduct meal break if not taken
  is_default               BOOLEAN NOT NULL DEFAULT false,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_breakrules_tenant ON workforce_break_rules(tenant_id, state);

-- ============================================================================
-- 7. HOLIDAY CALENDAR
-- ============================================================================

CREATE TABLE IF NOT EXISTS workforce_holidays (
  id                SERIAL PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name              VARCHAR(100) NOT NULL,
  holiday_date      DATE NOT NULL,
  holiday_type      VARCHAR(20) NOT NULL DEFAULT 'company',  -- federal, state, company, floating
  pay_multiplier    NUMERIC(4,2) DEFAULT 1.5,  -- how much extra for working this day
  is_paid_day_off   BOOLEAN NOT NULL DEFAULT true,  -- company pays even if not worked
  applies_to_all    BOOLEAN NOT NULL DEFAULT true,
  department_ids    JSONB,                 -- specific departments if not all
  recurring_annually BOOLEAN NOT NULL DEFAULT false,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, holiday_date, name)
);

CREATE INDEX IF NOT EXISTS idx_wf_holidays_tenant ON workforce_holidays(tenant_id, holiday_date);

-- ============================================================================
-- 8. SHIFT TEMPLATES + DEPARTMENT SCHEDULE TEMPLATES
-- ============================================================================

-- Shift templates: reusable shift definitions
CREATE TABLE IF NOT EXISTS workforce_shift_templates (
  id                SERIAL PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name              VARCHAR(100) NOT NULL,  -- "Day Shift", "Night Shift", "Split Shift"
  code              VARCHAR(30) NOT NULL,
  start_time        TIME NOT NULL,
  end_time          TIME NOT NULL,
  break_minutes     INTEGER NOT NULL DEFAULT 30,
  shift_type        VARCHAR(20) DEFAULT 'regular',  -- regular, overnight, split
  color             VARCHAR(7),            -- hex color for UI (#3B82F6)
  department_id     INTEGER REFERENCES workforce_departments(id),
  location_id       INTEGER REFERENCES locations(id),
  position_id       INTEGER REFERENCES workforce_positions(id),
  -- Pay differential for this shift
  differential_rate NUMERIC(12,4),
  differential_type VARCHAR(10),           -- flat ($/hr extra), multiplier (1.1x)
  is_active         BOOLEAN NOT NULL DEFAULT true,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, code)
);

CREATE INDEX IF NOT EXISTS idx_wf_shifttempl_tenant ON workforce_shift_templates(tenant_id, is_active);

-- Schedule templates: copy a full week pattern
CREATE TABLE IF NOT EXISTS workforce_schedule_templates (
  id                SERIAL PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name              VARCHAR(100) NOT NULL,  -- "Week 1 Pattern", "Summer Schedule"
  department_id     INTEGER REFERENCES workforce_departments(id),
  -- Template stores an array of shift assignments
  -- [{employee_id, day_of_week (0=Mon), shift_template_id, start_time, end_time}]
  pattern           JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active         BOOLEAN NOT NULL DEFAULT true,
  created_by        INTEGER REFERENCES workforce_employees(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_schedtempl_tenant ON workforce_schedule_templates(tenant_id, department_id);

-- Track when schedules are copied (for audit)
CREATE TABLE IF NOT EXISTS workforce_schedule_copy_log (
  id                SERIAL PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  source_type       VARCHAR(20) NOT NULL,  -- week, template
  source_week_start DATE,                  -- if copied from a week
  source_template_id INTEGER REFERENCES workforce_schedule_templates(id),
  target_week_start DATE NOT NULL,
  schedules_created INTEGER NOT NULL DEFAULT 0,
  copied_by         INTEGER REFERENCES workforce_employees(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 9. EMPLOYEE FIELDS — add missing demographic/compliance columns
-- ============================================================================

ALTER TABLE workforce_employees ADD COLUMN IF NOT EXISTS gender VARCHAR(20);
ALTER TABLE workforce_employees ADD COLUMN IF NOT EXISTS ethnicity VARCHAR(40);
ALTER TABLE workforce_employees ADD COLUMN IF NOT EXISTS marital_status VARCHAR(20);
ALTER TABLE workforce_employees ADD COLUMN IF NOT EXISTS veteran_status BOOLEAN DEFAULT false;
ALTER TABLE workforce_employees ADD COLUMN IF NOT EXISTS disability_status BOOLEAN DEFAULT false;
ALTER TABLE workforce_employees ADD COLUMN IF NOT EXISTS exempt_status VARCHAR(10) DEFAULT 'non_exempt';  -- exempt, non_exempt
ALTER TABLE workforce_employees ADD COLUMN IF NOT EXISTS union_member BOOLEAN DEFAULT false;
ALTER TABLE workforce_employees ADD COLUMN IF NOT EXISTS union_name VARCHAR(100);
ALTER TABLE workforce_employees ADD COLUMN IF NOT EXISTS w4_filing_status VARCHAR(30);
ALTER TABLE workforce_employees ADD COLUMN IF NOT EXISTS w4_additional_withholding NUMERIC(8,2) DEFAULT 0;
ALTER TABLE workforce_employees ADD COLUMN IF NOT EXISTS i9_verified BOOLEAN DEFAULT false;
ALTER TABLE workforce_employees ADD COLUMN IF NOT EXISTS i9_verified_date DATE;
ALTER TABLE workforce_employees ADD COLUMN IF NOT EXISTS background_check_status VARCHAR(20);
ALTER TABLE workforce_employees ADD COLUMN IF NOT EXISTS background_check_date DATE;

-- ============================================================================
-- 10. ACCRUAL POLICIES — rules engine for PTO accrual
-- ============================================================================

CREATE TABLE IF NOT EXISTS workforce_accrual_policies (
  id                SERIAL PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name              VARCHAR(100) NOT NULL,
  accrual_type      VARCHAR(30) NOT NULL,  -- vacation, sick, personal, comp_time
  -- Accrual schedule
  accrual_frequency VARCHAR(20) NOT NULL DEFAULT 'per_pay_period',  -- per_pay_period, monthly, annually, on_hire_date
  accrual_rate      NUMERIC(8,4) NOT NULL,  -- hours per accrual event
  -- Eligibility
  waiting_period_days INTEGER DEFAULT 0,    -- days after hire before accruing
  min_hours_per_week  NUMERIC(4,1),         -- minimum FTE hours to qualify
  -- Limits
  max_balance       NUMERIC(8,2),           -- cap on balance (use-it-or-lose-it)
  max_carryover     NUMERIC(8,2),           -- max carried into new year
  -- Payout
  payout_on_termination BOOLEAN DEFAULT false,
  payout_rate       NUMERIC(4,2) DEFAULT 1.0,  -- 1.0 = full rate, 0.5 = half
  -- Assignment
  applies_to_all    BOOLEAN NOT NULL DEFAULT true,
  department_ids    JSONB,
  employment_types  JSONB,                  -- ["full_time","part_time"]
  is_active         BOOLEAN NOT NULL DEFAULT true,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_accrpol_tenant ON workforce_accrual_policies(tenant_id, accrual_type);

-- ============================================================================
-- 11. SEED DEFAULT EARNING/DEDUCTION TYPES FOR CUMMIN
-- ============================================================================

INSERT INTO workforce_earning_types (tenant_id, code, name, category, multiplier, display_order)
SELECT t.id, e.code, e.name, e.category, e.multiplier, e.display_order
FROM tenants t
CROSS JOIN (VALUES
  ('regular',    'Regular Pay',     'regular',      1.00, 1),
  ('overtime',   'Overtime (1.5x)', 'overtime',     1.50, 2),
  ('doubletime', 'Double Time (2x)','overtime',     2.00, 3),
  ('holiday',    'Holiday Pay',     'holiday',      1.50, 4),
  ('bonus',      'Bonus',           'bonus',        1.00, 5),
  ('commission', 'Commission',      'commission',   1.00, 6),
  ('pto_payout', 'PTO Payout',      'other',        1.00, 7),
  ('reimburse',  'Reimbursement',   'reimbursement',1.00, 8)
) AS e(code, name, category, multiplier, display_order)
WHERE t.slug = 'cummin'
ON CONFLICT DO NOTHING;

INSERT INTO workforce_deduction_types (tenant_id, code, name, category, tax_treatment, calculation_type, display_order)
SELECT t.id, d.code, d.name, d.category, d.tax_treatment, d.calc_type, d.display_order
FROM tenants t
CROSS JOIN (VALUES
  ('health_medical', 'Medical Insurance',  'benefit',    'pre_tax',  'fixed',  1),
  ('health_dental',  'Dental Insurance',   'benefit',    'pre_tax',  'fixed',  2),
  ('health_vision',  'Vision Insurance',   'benefit',    'pre_tax',  'fixed',  3),
  ('401k',           '401(k) Retirement',  'retirement', 'pre_tax',  'percent_gross', 4),
  ('roth_401k',      'Roth 401(k)',        'retirement', 'post_tax', 'percent_gross', 5),
  ('hsa',            'HSA Contribution',   'benefit',    'pre_tax',  'fixed',  6),
  ('life_insurance', 'Life Insurance',     'benefit',    'post_tax', 'fixed',  7),
  ('disability',     'Disability Insurance','benefit',   'post_tax', 'fixed',  8),
  ('union_dues',     'Union Dues',         'voluntary',  'post_tax', 'fixed',  9),
  ('garnishment',    'Garnishment',        'garnishment','post_tax', 'fixed',  10)
) AS d(code, name, category, tax_treatment, calc_type, display_order)
WHERE t.slug = 'cummin'
ON CONFLICT DO NOTHING;

-- Default OT rules (federal standard)
INSERT INTO workforce_overtime_rules (tenant_id, name, weekly_ot_threshold, weekly_ot_multiplier, is_default)
SELECT t.id, 'Federal Standard (40hr/week)', 40, 1.5, true
FROM tenants t WHERE t.slug = 'cummin'
ON CONFLICT DO NOTHING;

-- Default break rules
INSERT INTO workforce_break_rules (tenant_id, name, meal_break_required, meal_break_after_hours, meal_break_duration_min, is_default)
SELECT t.id, 'Standard Break Rules', true, 5, 30, true
FROM tenants t WHERE t.slug = 'cummin'
ON CONFLICT DO NOTHING;
