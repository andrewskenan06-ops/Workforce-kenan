-- Workforce Platform — TAINDOS module: workforce
--
-- A complete employee management, training, scheduling, time tracking,
-- payroll, and HR platform designed as an extractable TAINDOS module.
--
-- Design principles:
--   1. Every table prefixed with `workforce_` for clean module extraction.
--   2. Every table scoped by `tenant_id` — no cross-tenant leakage.
--   3. AI-native: tables that AI generates, analyzes, or acts on carry
--      ai_generated, ai_confidence, ai_metadata, ai_reviewed_by/at columns.
--   4. Custom fields: major entities carry `custom_fields JSONB` backed by
--      a definitions table so each tenant can extend the schema without DDL.
--   5. Row-level security mindset: employee-facing queries MUST filter by
--      employee_id. No employee should ever see another employee's data.
--   6. Sync metadata columns on transactional tables (same pattern as ERP).
--
-- Sections:
--   1. Core — departments, positions, employees
--   2. Custom field definitions
--   3. Training & Briefings (the centerpiece)
--   4. Clock & Attendance
--   5. Scheduling & Shift Swaps
--   6. Time Management — timesheets, time off, accruals
--   7. Payroll — runs, pay stubs, benefits, deductions
--   8. HR — documents, credentials, performance reviews
--   9. Communications — notifications, bulletins, events
--  10. Audit log

-- ============================================================================
-- 1. CORE — departments, positions, employees
-- ============================================================================

-- 1a. Departments
CREATE TABLE IF NOT EXISTS workforce_departments (
  id              SERIAL PRIMARY KEY,
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code            VARCHAR(40) NOT NULL,
  name            VARCHAR(255) NOT NULL,
  description     TEXT,
  parent_id       INTEGER REFERENCES workforce_departments(id),
  manager_id      INTEGER,  -- FK to workforce_employees, added after employees table
  is_active       BOOLEAN NOT NULL DEFAULT true,
  custom_fields   JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, code)
);

CREATE INDEX IF NOT EXISTS idx_wf_dept_tenant ON workforce_departments(tenant_id, is_active);

-- 1b. Positions — job titles / roles within the company
CREATE TABLE IF NOT EXISTS workforce_positions (
  id              SERIAL PRIMARY KEY,
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code            VARCHAR(40) NOT NULL,
  title           VARCHAR(255) NOT NULL,
  description     TEXT,
  department_id   INTEGER REFERENCES workforce_departments(id),
  pay_type        VARCHAR(20) NOT NULL DEFAULT 'hourly',  -- hourly, salary, contract
  default_pay_rate NUMERIC(12,4),
  is_active       BOOLEAN NOT NULL DEFAULT true,
  custom_fields   JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, code)
);

CREATE INDEX IF NOT EXISTS idx_wf_pos_tenant ON workforce_positions(tenant_id, is_active);

-- 1c. Employees — the HR record. Linked to users table for portal access.
CREATE TABLE IF NOT EXISTS workforce_employees (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_number       VARCHAR(40) NOT NULL,
  -- Link to platform user for portal login (NULL = no portal access yet)
  user_id               INTEGER REFERENCES users(id),
  -- Identity
  first_name            VARCHAR(100) NOT NULL,
  last_name             VARCHAR(100) NOT NULL,
  preferred_name        VARCHAR(100),
  email                 VARCHAR(255),
  personal_email        VARCHAR(255),
  phone                 VARCHAR(40),
  alt_phone             VARCHAR(40),
  date_of_birth         DATE,
  -- Employment
  department_id         INTEGER REFERENCES workforce_departments(id),
  position_id           INTEGER REFERENCES workforce_positions(id),
  manager_id            INTEGER REFERENCES workforce_employees(id),
  hire_date             DATE NOT NULL,
  termination_date      DATE,
  employment_type       VARCHAR(20) NOT NULL DEFAULT 'full_time',  -- full_time, part_time, contract, seasonal
  employment_status     VARCHAR(20) NOT NULL DEFAULT 'active',     -- active, on_leave, suspended, terminated
  -- Compensation
  pay_type              VARCHAR(20) NOT NULL DEFAULT 'hourly',     -- hourly, salary
  pay_rate              NUMERIC(12,4),
  pay_frequency         VARCHAR(20) DEFAULT 'biweekly',            -- weekly, biweekly, semimonthly, monthly
  -- Location & geo verification
  primary_location_id   INTEGER REFERENCES locations(id),
  geo_fence_enabled     BOOLEAN NOT NULL DEFAULT false,
  geo_fence_radius_m    INTEGER DEFAULT 200,  -- meters from location
  allow_mobile_clock    BOOLEAN NOT NULL DEFAULT true,
  -- Emergency contact
  emergency_contact_name  VARCHAR(255),
  emergency_contact_phone VARCHAR(40),
  emergency_contact_relation VARCHAR(60),
  -- Address
  address_line1         VARCHAR(255),
  address_line2         VARCHAR(255),
  city                  VARCHAR(100),
  state                 VARCHAR(20),
  postal_code           VARCHAR(20),
  country               VARCHAR(2) DEFAULT 'US',
  -- Tax & payroll (encrypted at rest by the payroll provider)
  tax_filing_status     VARCHAR(20),
  tax_exemptions        INTEGER DEFAULT 0,
  direct_deposit_setup  BOOLEAN NOT NULL DEFAULT false,
  external_payroll_id   VARCHAR(100),  -- ID in Check/Gusto
  -- Profile
  photo_url             TEXT,
  notes                 TEXT,
  -- AI-native fields
  ai_metadata           JSONB NOT NULL DEFAULT '{}'::jsonb,  -- AI-derived insights (engagement score, risk flags, etc.)
  -- Custom fields (tenant-extensible)
  custom_fields         JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- Sync
  netsuite_id           VARCHAR(50),
  sync_source           VARCHAR(20) DEFAULT 'manual',
  sync_status           VARCHAR(20) DEFAULT 'synced',
  synced_at             TIMESTAMPTZ,
  sync_error            TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, employee_number)
);

CREATE INDEX IF NOT EXISTS idx_wf_emp_tenant_status   ON workforce_employees(tenant_id, employment_status);
CREATE INDEX IF NOT EXISTS idx_wf_emp_tenant_dept     ON workforce_employees(tenant_id, department_id);
CREATE INDEX IF NOT EXISTS idx_wf_emp_tenant_mgr      ON workforce_employees(tenant_id, manager_id);
CREATE INDEX IF NOT EXISTS idx_wf_emp_tenant_user     ON workforce_employees(tenant_id, user_id);
CREATE INDEX IF NOT EXISTS idx_wf_emp_tenant_location ON workforce_employees(tenant_id, primary_location_id);

-- Now add the FK for department manager (skip if already exists)
DO $$ BEGIN
  ALTER TABLE workforce_departments
    ADD CONSTRAINT fk_wf_dept_manager FOREIGN KEY (manager_id)
    REFERENCES workforce_employees(id);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ============================================================================
-- 2. CUSTOM FIELD DEFINITIONS — tenant-extensible schema
-- ============================================================================

-- Tenants define what custom fields exist per entity type.
-- The actual values live in the `custom_fields` JSONB on each record.
CREATE TABLE IF NOT EXISTS workforce_custom_field_defs (
  id              SERIAL PRIMARY KEY,
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  entity_type     VARCHAR(40) NOT NULL,  -- 'employee', 'department', 'briefing', 'clock_event', etc.
  field_key       VARCHAR(60) NOT NULL,  -- JSON key in custom_fields
  label           VARCHAR(255) NOT NULL, -- display label
  field_type      VARCHAR(20) NOT NULL DEFAULT 'text',  -- text, number, date, boolean, select, multi_select
  options         JSONB,                 -- for select/multi_select: ["Option A", "Option B"]
  is_required     BOOLEAN NOT NULL DEFAULT false,
  default_value   TEXT,
  display_order   INTEGER NOT NULL DEFAULT 0,
  visible_to      VARCHAR(20) NOT NULL DEFAULT 'admin',  -- admin, employee, all
  is_active       BOOLEAN NOT NULL DEFAULT true,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, entity_type, field_key)
);

CREATE INDEX IF NOT EXISTS idx_wf_cfd_tenant_entity ON workforce_custom_field_defs(tenant_id, entity_type, is_active);

-- ============================================================================
-- 3. TRAINING & BRIEFINGS — the centerpiece
-- ============================================================================

-- 3a. Training programs — collections of briefings (e.g., "New Hire Onboarding", "Safety Week")
CREATE TABLE IF NOT EXISTS workforce_training_programs (
  id              SERIAL PRIMARY KEY,
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code            VARCHAR(40) NOT NULL,
  name            VARCHAR(255) NOT NULL,
  description     TEXT,
  program_type    VARCHAR(30) NOT NULL DEFAULT 'onboarding', -- onboarding, safety, compliance, culture, custom
  is_required     BOOLEAN NOT NULL DEFAULT true,
  -- Who must complete it
  target_audience VARCHAR(30) NOT NULL DEFAULT 'all',  -- all, department, position, individual
  target_ids      JSONB,  -- array of department_ids, position_ids, or employee_ids
  -- AI-native
  ai_generated    BOOLEAN NOT NULL DEFAULT false,
  ai_metadata     JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- Status
  is_active       BOOLEAN NOT NULL DEFAULT true,
  published_at    TIMESTAMPTZ,
  archived_at     TIMESTAMPTZ,
  custom_fields   JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by      INTEGER REFERENCES workforce_employees(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, code)
);

CREATE INDEX IF NOT EXISTS idx_wf_tp_tenant ON workforce_training_programs(tenant_id, is_active);

-- 3b. Briefings — individual content items (video, audio, text)
CREATE TABLE IF NOT EXISTS workforce_briefings (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  -- Optionally part of a training program
  training_program_id   INTEGER REFERENCES workforce_training_programs(id),
  sequence_order        INTEGER DEFAULT 0,
  -- Content
  title                 VARCHAR(255) NOT NULL,
  description           TEXT,
  content_type          VARCHAR(20) NOT NULL DEFAULT 'video',  -- video, audio, text, mixed
  -- Media references (Mux playback IDs, Vercel Blob URLs, etc.)
  video_url             TEXT,
  video_playback_id     VARCHAR(255),     -- Mux playback ID
  video_duration_sec    INTEGER,
  audio_url             TEXT,
  audio_duration_sec    INTEGER,
  text_content          TEXT,             -- rich text / markdown body
  thumbnail_url         TEXT,
  -- Interaction gate — employee must complete this to pass
  interaction_required  BOOLEAN NOT NULL DEFAULT true,
  interaction_type      VARCHAR(30) NOT NULL DEFAULT 'acknowledge',  -- acknowledge, quiz, checklist, response
  interaction_prompt    TEXT,             -- "What is the #1 safety rule on site today?"
  interaction_config    JSONB NOT NULL DEFAULT '{}'::jsonb,  -- quiz answers, checklist items, min response length, etc.
  min_watch_pct         INTEGER NOT NULL DEFAULT 80,  -- must watch at least N% of video/audio
  -- Scheduling & dispatch
  briefing_type         VARCHAR(20) NOT NULL DEFAULT 'daily',  -- daily, one_time, recurring, on_demand
  scheduled_date        DATE,
  recurrence_rule       VARCHAR(100),     -- iCal RRULE for recurring briefings
  target_audience       VARCHAR(30) NOT NULL DEFAULT 'all',
  target_ids            JSONB,
  dispatched_at         TIMESTAMPTZ,
  dispatch_method       VARCHAR(20) DEFAULT 'app',  -- app, sms, both
  -- Gates clock-in?
  gates_clock_in        BOOLEAN NOT NULL DEFAULT true,
  -- AI-native
  ai_generated          BOOLEAN NOT NULL DEFAULT false,
  ai_model              VARCHAR(50),
  ai_prompt             TEXT,             -- prompt used to generate this briefing
  ai_confidence         NUMERIC(3,2),     -- 0.00–1.00
  ai_context            JSONB NOT NULL DEFAULT '{}'::jsonb,  -- weather, schedule, safety incidents that informed AI
  ai_reviewed_by        INTEGER REFERENCES workforce_employees(id),
  ai_reviewed_at        TIMESTAMPTZ,
  -- Status
  status                VARCHAR(20) NOT NULL DEFAULT 'draft',  -- draft, published, archived
  published_at          TIMESTAMPTZ,
  archived_at           TIMESTAMPTZ,
  created_by            INTEGER REFERENCES workforce_employees(id),
  custom_fields         JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_brief_tenant_status ON workforce_briefings(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_wf_brief_tenant_date   ON workforce_briefings(tenant_id, scheduled_date);
CREATE INDEX IF NOT EXISTS idx_wf_brief_tenant_type   ON workforce_briefings(tenant_id, briefing_type);
CREATE INDEX IF NOT EXISTS idx_wf_brief_tenant_prog   ON workforce_briefings(tenant_id, training_program_id);

-- 3c. Briefing completions — per employee per briefing
CREATE TABLE IF NOT EXISTS workforce_briefing_completions (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  briefing_id           INTEGER NOT NULL REFERENCES workforce_briefings(id) ON DELETE CASCADE,
  employee_id           INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  -- Engagement tracking
  started_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at          TIMESTAMPTZ,
  watch_duration_sec    INTEGER,          -- actual seconds watched/listened
  watch_pct             INTEGER,          -- percentage watched
  interaction_response  JSONB,            -- employee's answer/acknowledgment/checklist state
  interaction_passed    BOOLEAN,          -- did they pass the interaction gate?
  attempts              INTEGER NOT NULL DEFAULT 1,
  -- Device context
  device_type           VARCHAR(20),      -- mobile, desktop, tablet
  ip_address            INET,
  user_agent            TEXT,
  -- AI-native — engagement quality scoring
  ai_engagement_score   NUMERIC(3,2),     -- 0.00–1.00, AI-assessed quality of engagement
  ai_metadata           JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- One completion record per employee per briefing (re-attempts update the same row)
  UNIQUE (tenant_id, briefing_id, employee_id)
);

CREATE INDEX IF NOT EXISTS idx_wf_bc_tenant_emp     ON workforce_briefing_completions(tenant_id, employee_id);
CREATE INDEX IF NOT EXISTS idx_wf_bc_tenant_brief   ON workforce_briefing_completions(tenant_id, briefing_id);
CREATE INDEX IF NOT EXISTS idx_wf_bc_completed      ON workforce_briefing_completions(tenant_id, completed_at);

-- ============================================================================
-- 4. CLOCK & ATTENDANCE
-- ============================================================================

CREATE TABLE IF NOT EXISTS workforce_clock_events (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id           INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  event_type            VARCHAR(10) NOT NULL,  -- clock_in, clock_out, break_start, break_end
  event_time            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Geolocation verification
  latitude              NUMERIC(10,6),
  longitude             NUMERIC(10,6),
  geo_accuracy_m        NUMERIC(8,2),     -- GPS accuracy in meters
  geo_verified          BOOLEAN,          -- was employee within geo-fence?
  geo_distance_m        NUMERIC(10,2),    -- distance from expected location
  location_id           INTEGER REFERENCES locations(id),  -- expected work location
  -- Device context
  ip_address            INET,
  device_type           VARCHAR(20),
  user_agent            TEXT,
  -- Briefing gate — was briefing completed before this clock-in?
  briefing_completed    BOOLEAN,
  briefing_completion_id INTEGER REFERENCES workforce_briefing_completions(id),
  -- Admin corrections
  is_manual_entry       BOOLEAN NOT NULL DEFAULT false,
  original_time         TIMESTAMPTZ,      -- if corrected, what was the original time
  corrected_by          INTEGER REFERENCES workforce_employees(id),
  correction_reason     TEXT,
  -- AI-native anomaly detection
  ai_anomaly_flag       BOOLEAN NOT NULL DEFAULT false,
  ai_anomaly_type       VARCHAR(40),      -- wrong_location, unusual_time, buddy_punch_risk, missed_briefing, etc.
  ai_anomaly_score      NUMERIC(3,2),     -- 0.00–1.00 confidence it's anomalous
  ai_metadata           JSONB NOT NULL DEFAULT '{}'::jsonb,
  ai_reviewed_by        INTEGER REFERENCES workforce_employees(id),
  ai_reviewed_at        TIMESTAMPTZ,
  -- Notes
  notes                 TEXT,
  custom_fields         JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_clock_tenant_emp   ON workforce_clock_events(tenant_id, employee_id, event_time);
CREATE INDEX IF NOT EXISTS idx_wf_clock_tenant_date  ON workforce_clock_events(tenant_id, event_time);
CREATE INDEX IF NOT EXISTS idx_wf_clock_anomaly      ON workforce_clock_events(tenant_id, ai_anomaly_flag) WHERE ai_anomaly_flag = true;

-- ============================================================================
-- 5. SCHEDULING & SHIFT SWAPS
-- ============================================================================

-- 5a. Schedules — one row per employee per shift
CREATE TABLE IF NOT EXISTS workforce_schedules (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id           INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  schedule_date         DATE NOT NULL,
  start_time            TIME NOT NULL,
  end_time              TIME NOT NULL,
  break_minutes         INTEGER NOT NULL DEFAULT 0,
  location_id           INTEGER REFERENCES locations(id),
  position_id           INTEGER REFERENCES workforce_positions(id),
  -- Status
  status                VARCHAR(20) NOT NULL DEFAULT 'draft',  -- draft, published, confirmed, cancelled
  published_at          TIMESTAMPTZ,
  confirmed_by_emp      BOOLEAN NOT NULL DEFAULT false,
  confirmed_at          TIMESTAMPTZ,
  -- Dispatch tracking
  dispatched_at         TIMESTAMPTZ,
  dispatch_method       VARCHAR(20),  -- sms, app, both
  dispatch_sms_id       VARCHAR(100),
  -- AI-native scheduling
  ai_suggested          BOOLEAN NOT NULL DEFAULT false,
  ai_optimization_score NUMERIC(3,2),   -- how optimal is this assignment (0.00–1.00)
  ai_rationale          TEXT,           -- why AI suggested this assignment
  ai_metadata           JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- Notes
  notes                 TEXT,
  custom_fields         JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by            INTEGER REFERENCES workforce_employees(id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_sched_tenant_date ON workforce_schedules(tenant_id, schedule_date);
CREATE INDEX IF NOT EXISTS idx_wf_sched_tenant_emp  ON workforce_schedules(tenant_id, employee_id, schedule_date);
CREATE INDEX IF NOT EXISTS idx_wf_sched_status      ON workforce_schedules(tenant_id, status);

-- 5b. Shift swap requests
CREATE TABLE IF NOT EXISTS workforce_shift_swaps (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  requester_id          INTEGER NOT NULL REFERENCES workforce_employees(id),
  target_id             INTEGER NOT NULL REFERENCES workforce_employees(id),
  requester_schedule_id INTEGER NOT NULL REFERENCES workforce_schedules(id),
  target_schedule_id    INTEGER NOT NULL REFERENCES workforce_schedules(id),
  reason                TEXT,
  status                VARCHAR(20) NOT NULL DEFAULT 'pending',  -- pending, target_accepted, approved, denied, cancelled
  -- Target employee response
  target_responded_at   TIMESTAMPTZ,
  target_accepted       BOOLEAN,
  -- Admin review
  reviewed_by           INTEGER REFERENCES workforce_employees(id),
  reviewed_at           TIMESTAMPTZ,
  review_notes          TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_swap_tenant_status ON workforce_shift_swaps(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_wf_swap_requester     ON workforce_shift_swaps(tenant_id, requester_id);
CREATE INDEX IF NOT EXISTS idx_wf_swap_target        ON workforce_shift_swaps(tenant_id, target_id);

-- ============================================================================
-- 6. TIME MANAGEMENT — timesheets, time off, accruals
-- ============================================================================

-- 6a. Timesheets — weekly/biweekly aggregation of clock events
CREATE TABLE IF NOT EXISTS workforce_timesheets (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id           INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  period_start          DATE NOT NULL,
  period_end            DATE NOT NULL,
  -- Computed totals
  regular_hours         NUMERIC(6,2) NOT NULL DEFAULT 0,
  overtime_hours        NUMERIC(6,2) NOT NULL DEFAULT 0,
  double_time_hours     NUMERIC(6,2) NOT NULL DEFAULT 0,
  break_hours           NUMERIC(6,2) NOT NULL DEFAULT 0,
  total_hours           NUMERIC(6,2) NOT NULL DEFAULT 0,
  -- Status & approval
  status                VARCHAR(20) NOT NULL DEFAULT 'open',  -- open, submitted, approved, rejected, paid
  submitted_at          TIMESTAMPTZ,
  approved_by           INTEGER REFERENCES workforce_employees(id),
  approved_at           TIMESTAMPTZ,
  rejection_reason      TEXT,
  -- AI-native analysis
  ai_anomaly_flags      JSONB NOT NULL DEFAULT '[]'::jsonb,  -- [{type, description, severity}]
  ai_overtime_alert     BOOLEAN NOT NULL DEFAULT false,
  ai_metadata           JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- Notes
  notes                 TEXT,
  custom_fields         JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, employee_id, period_start)
);

CREATE INDEX IF NOT EXISTS idx_wf_ts_tenant_emp    ON workforce_timesheets(tenant_id, employee_id);
CREATE INDEX IF NOT EXISTS idx_wf_ts_tenant_period ON workforce_timesheets(tenant_id, period_start, period_end);
CREATE INDEX IF NOT EXISTS idx_wf_ts_tenant_status ON workforce_timesheets(tenant_id, status);

-- 6b. Timesheet entries — daily line items linking to clock events
CREATE TABLE IF NOT EXISTS workforce_timesheet_entries (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  timesheet_id          INTEGER NOT NULL REFERENCES workforce_timesheets(id) ON DELETE CASCADE,
  entry_date            DATE NOT NULL,
  clock_in_id           INTEGER REFERENCES workforce_clock_events(id),
  clock_out_id          INTEGER REFERENCES workforce_clock_events(id),
  regular_hours         NUMERIC(6,2) NOT NULL DEFAULT 0,
  overtime_hours        NUMERIC(6,2) NOT NULL DEFAULT 0,
  break_hours           NUMERIC(6,2) NOT NULL DEFAULT 0,
  total_hours           NUMERIC(6,2) NOT NULL DEFAULT 0,
  -- Override / manual entry
  is_manual             BOOLEAN NOT NULL DEFAULT false,
  manual_reason         TEXT,
  entered_by            INTEGER REFERENCES workforce_employees(id),
  notes                 TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_tse_tenant_ts   ON workforce_timesheet_entries(tenant_id, timesheet_id);
CREATE INDEX IF NOT EXISTS idx_wf_tse_tenant_date ON workforce_timesheet_entries(tenant_id, entry_date);

-- 6c. Time off requests
CREATE TABLE IF NOT EXISTS workforce_time_off_requests (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id           INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  leave_type            VARCHAR(30) NOT NULL,  -- vacation, sick, personal, bereavement, jury_duty, other
  start_date            DATE NOT NULL,
  end_date              DATE NOT NULL,
  hours_requested       NUMERIC(6,2),
  reason                TEXT,
  status                VARCHAR(20) NOT NULL DEFAULT 'pending',  -- pending, approved, denied, cancelled
  reviewed_by           INTEGER REFERENCES workforce_employees(id),
  reviewed_at           TIMESTAMPTZ,
  review_notes          TEXT,
  -- Notification tracking
  notify_sms_sent       BOOLEAN NOT NULL DEFAULT false,
  notify_sms_id         VARCHAR(100),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_tor_tenant_emp    ON workforce_time_off_requests(tenant_id, employee_id);
CREATE INDEX IF NOT EXISTS idx_wf_tor_tenant_status ON workforce_time_off_requests(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_wf_tor_tenant_dates  ON workforce_time_off_requests(tenant_id, start_date, end_date);

-- 6d. Time accruals — PTO/sick/vacation balances
CREATE TABLE IF NOT EXISTS workforce_time_accruals (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id           INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  accrual_type          VARCHAR(30) NOT NULL,  -- vacation, sick, personal, comp_time
  balance_hours         NUMERIC(8,2) NOT NULL DEFAULT 0,
  accrued_ytd           NUMERIC(8,2) NOT NULL DEFAULT 0,
  used_ytd              NUMERIC(8,2) NOT NULL DEFAULT 0,
  max_balance           NUMERIC(8,2),          -- cap (NULL = unlimited)
  accrual_rate          NUMERIC(6,4),          -- hours per pay period
  last_accrual_date     DATE,
  notes                 TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, employee_id, accrual_type)
);

CREATE INDEX IF NOT EXISTS idx_wf_ta_tenant_emp ON workforce_time_accruals(tenant_id, employee_id);

-- 6e. Time accrual ledger — every add/deduct to accrual balance for audit
CREATE TABLE IF NOT EXISTS workforce_time_accrual_ledger (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  accrual_id            INTEGER NOT NULL REFERENCES workforce_time_accruals(id) ON DELETE CASCADE,
  employee_id           INTEGER NOT NULL REFERENCES workforce_employees(id),
  entry_type            VARCHAR(20) NOT NULL,  -- accrual, usage, adjustment, carryover, forfeit
  hours                 NUMERIC(8,2) NOT NULL, -- positive = add, negative = deduct
  balance_after         NUMERIC(8,2) NOT NULL,
  effective_date        DATE NOT NULL,
  reference_type        VARCHAR(30),           -- time_off_request, payroll_run, manual
  reference_id          INTEGER,
  notes                 TEXT,
  entered_by            INTEGER REFERENCES workforce_employees(id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_tal_tenant_accrual ON workforce_time_accrual_ledger(tenant_id, accrual_id);
CREATE INDEX IF NOT EXISTS idx_wf_tal_tenant_emp     ON workforce_time_accrual_ledger(tenant_id, employee_id);

-- ============================================================================
-- 7. PAYROLL — runs, pay stubs, benefits, deductions
-- ============================================================================

-- 7a. Payroll runs
CREATE TABLE IF NOT EXISTS workforce_payroll_runs (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  run_number            VARCHAR(40) NOT NULL,
  period_start          DATE NOT NULL,
  period_end            DATE NOT NULL,
  pay_date              DATE NOT NULL,
  status                VARCHAR(20) NOT NULL DEFAULT 'draft',  -- draft, processing, approved, paid, voided
  employee_count        INTEGER NOT NULL DEFAULT 0,
  total_gross           NUMERIC(14,2) NOT NULL DEFAULT 0,
  total_deductions      NUMERIC(14,2) NOT NULL DEFAULT 0,
  total_taxes           NUMERIC(14,2) NOT NULL DEFAULT 0,
  total_net             NUMERIC(14,2) NOT NULL DEFAULT 0,
  total_employer_taxes  NUMERIC(14,2) NOT NULL DEFAULT 0,
  total_employer_benefits NUMERIC(14,2) NOT NULL DEFAULT 0,
  -- External payroll provider
  external_provider     VARCHAR(30),  -- check, gusto
  external_run_id       VARCHAR(100),
  external_status       VARCHAR(30),
  external_payload      JSONB,
  -- GL integration
  journal_entry_id      INTEGER REFERENCES journal_entries(id),
  -- Approval
  created_by            INTEGER REFERENCES workforce_employees(id),
  approved_by           INTEGER REFERENCES workforce_employees(id),
  approved_at           TIMESTAMPTZ,
  processed_at          TIMESTAMPTZ,
  notes                 TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, run_number)
);

CREATE INDEX IF NOT EXISTS idx_wf_pr_tenant_status ON workforce_payroll_runs(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_wf_pr_tenant_date   ON workforce_payroll_runs(tenant_id, pay_date);

-- 7b. Pay stubs — one per employee per payroll run
CREATE TABLE IF NOT EXISTS workforce_pay_stubs (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  payroll_run_id        INTEGER NOT NULL REFERENCES workforce_payroll_runs(id) ON DELETE CASCADE,
  employee_id           INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  timesheet_id          INTEGER REFERENCES workforce_timesheets(id),
  -- Hours
  regular_hours         NUMERIC(6,2) NOT NULL DEFAULT 0,
  overtime_hours        NUMERIC(6,2) NOT NULL DEFAULT 0,
  -- Pay
  regular_pay           NUMERIC(12,2) NOT NULL DEFAULT 0,
  overtime_pay          NUMERIC(12,2) NOT NULL DEFAULT 0,
  other_pay             NUMERIC(12,2) NOT NULL DEFAULT 0,
  gross_pay             NUMERIC(12,2) NOT NULL DEFAULT 0,
  -- Deductions & taxes (detail in JSONB for flexibility across providers)
  deductions            JSONB NOT NULL DEFAULT '[]'::jsonb,  -- [{type, description, employee_amount, employer_amount}]
  taxes                 JSONB NOT NULL DEFAULT '[]'::jsonb,  -- [{type, description, employee_amount, employer_amount}]
  total_deductions      NUMERIC(12,2) NOT NULL DEFAULT 0,
  total_taxes           NUMERIC(12,2) NOT NULL DEFAULT 0,
  net_pay               NUMERIC(12,2) NOT NULL DEFAULT 0,
  -- Benefits visibility (what company pays vs employee pays)
  benefits_summary      JSONB NOT NULL DEFAULT '[]'::jsonb,  -- [{benefit, company_cost, employee_cost}]
  -- YTD totals (snapshot at time of pay stub)
  ytd_gross             NUMERIC(14,2),
  ytd_taxes             NUMERIC(14,2),
  ytd_deductions        NUMERIC(14,2),
  ytd_net               NUMERIC(14,2),
  -- PDF
  pdf_url               TEXT,
  pdf_generated_at      TIMESTAMPTZ,
  -- External
  external_stub_id      VARCHAR(100),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, payroll_run_id, employee_id)
);

CREATE INDEX IF NOT EXISTS idx_wf_ps_tenant_emp ON workforce_pay_stubs(tenant_id, employee_id);
CREATE INDEX IF NOT EXISTS idx_wf_ps_tenant_run ON workforce_pay_stubs(tenant_id, payroll_run_id);

-- 7c. Benefits — enrolled benefits per employee
CREATE TABLE IF NOT EXISTS workforce_benefits (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id           INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  benefit_type          VARCHAR(40) NOT NULL,  -- health, dental, vision, 401k, life, disability, hsa, other
  plan_name             VARCHAR(255),
  provider              VARCHAR(255),
  coverage_level        VARCHAR(30),  -- employee, employee_spouse, employee_children, family
  company_contribution  NUMERIC(12,2) NOT NULL DEFAULT 0,  -- per pay period
  employee_contribution NUMERIC(12,2) NOT NULL DEFAULT 0,  -- per pay period
  effective_date        DATE NOT NULL,
  end_date              DATE,
  status                VARCHAR(20) NOT NULL DEFAULT 'active',  -- active, pending, terminated
  notes                 TEXT,
  custom_fields         JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_ben_tenant_emp ON workforce_benefits(tenant_id, employee_id);
CREATE INDEX IF NOT EXISTS idx_wf_ben_tenant_type ON workforce_benefits(tenant_id, benefit_type, status);

-- ============================================================================
-- 8. HR — documents, credentials, performance reviews
-- ============================================================================

-- 8a. Documents — company-wide and per-employee documents
CREATE TABLE IF NOT EXISTS workforce_documents (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  -- NULL employee_id = company-wide document
  employee_id           INTEGER REFERENCES workforce_employees(id),
  title                 VARCHAR(255) NOT NULL,
  category              VARCHAR(40) NOT NULL,  -- policy, handbook, offer_letter, tax_form, other
  description           TEXT,
  file_url              TEXT NOT NULL,
  file_name             VARCHAR(255),
  file_size_bytes       BIGINT,
  mime_type             VARCHAR(100),
  -- Visibility
  visible_to_employees  BOOLEAN NOT NULL DEFAULT false,
  requires_ack          BOOLEAN NOT NULL DEFAULT false,  -- employee must acknowledge reading
  -- Version tracking
  version               INTEGER NOT NULL DEFAULT 1,
  previous_version_id   INTEGER REFERENCES workforce_documents(id),
  -- E-signature (future)
  requires_signature    BOOLEAN NOT NULL DEFAULT false,
  signed_at             TIMESTAMPTZ,
  signature_url         TEXT,
  uploaded_by           INTEGER REFERENCES workforce_employees(id),
  custom_fields         JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_doc_tenant_emp ON workforce_documents(tenant_id, employee_id);
CREATE INDEX IF NOT EXISTS idx_wf_doc_tenant_cat ON workforce_documents(tenant_id, category);

-- 8b. Document acknowledgments
CREATE TABLE IF NOT EXISTS workforce_document_acks (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  document_id           INTEGER NOT NULL REFERENCES workforce_documents(id) ON DELETE CASCADE,
  employee_id           INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  acknowledged_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ip_address            INET,
  UNIQUE (tenant_id, document_id, employee_id)
);

-- 8c. Credentials — certifications, licenses, safety cards
CREATE TABLE IF NOT EXISTS workforce_credentials (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id           INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  credential_type       VARCHAR(40) NOT NULL,  -- cdl, osha, first_aid, forklift, hazmat, custom
  credential_name       VARCHAR(255) NOT NULL,
  issuing_authority     VARCHAR(255),
  credential_number     VARCHAR(100),
  issued_date           DATE,
  expiry_date           DATE,
  status                VARCHAR(20) NOT NULL DEFAULT 'active',  -- active, expired, revoked, pending_renewal
  is_verified           BOOLEAN NOT NULL DEFAULT false,
  verified_by           INTEGER REFERENCES workforce_employees(id),
  verified_at           TIMESTAMPTZ,
  document_url          TEXT,
  -- AI-native expiry alerting
  ai_alert_sent         BOOLEAN NOT NULL DEFAULT false,
  ai_alert_sent_at      TIMESTAMPTZ,
  ai_renewal_reminder_days INTEGER DEFAULT 30,
  notes                 TEXT,
  custom_fields         JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_cred_tenant_emp    ON workforce_credentials(tenant_id, employee_id);
CREATE INDEX IF NOT EXISTS idx_wf_cred_tenant_expiry ON workforce_credentials(tenant_id, expiry_date);
CREATE INDEX IF NOT EXISTS idx_wf_cred_tenant_status ON workforce_credentials(tenant_id, status);

-- 8d. Performance reviews
CREATE TABLE IF NOT EXISTS workforce_performance_reviews (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id           INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  reviewer_id           INTEGER NOT NULL REFERENCES workforce_employees(id),
  review_period         VARCHAR(40) NOT NULL,  -- "2026-Q1", "2026-H1", "2026-annual"
  review_type           VARCHAR(20) NOT NULL DEFAULT 'annual',  -- annual, quarterly, probationary, ad_hoc
  scheduled_date        DATE,
  -- Scoring
  categories            JSONB NOT NULL DEFAULT '[]'::jsonb,  -- [{name, score, weight, comments}]
  overall_score         NUMERIC(4,2),
  -- Text fields
  employee_self_review  TEXT,
  reviewer_comments     TEXT,
  goals_next_period     TEXT,
  -- AI-native
  ai_draft_review       TEXT,           -- AI-generated draft for reviewer to edit
  ai_trend_analysis     JSONB NOT NULL DEFAULT '{}'::jsonb,  -- AI analysis of trends across reviews
  ai_model              VARCHAR(50),
  ai_reviewed_by        INTEGER REFERENCES workforce_employees(id),
  ai_reviewed_at        TIMESTAMPTZ,
  -- Status
  status                VARCHAR(20) NOT NULL DEFAULT 'scheduled',  -- scheduled, in_progress, completed, cancelled
  completed_at          TIMESTAMPTZ,
  acknowledged_by_emp   BOOLEAN NOT NULL DEFAULT false,
  acknowledged_at       TIMESTAMPTZ,
  custom_fields         JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_pr_tenant_emp    ON workforce_performance_reviews(tenant_id, employee_id);
CREATE INDEX IF NOT EXISTS idx_wf_pr_tenant_status ON workforce_performance_reviews(tenant_id, status);

-- ============================================================================
-- 9. COMMUNICATIONS — notifications, bulletins, events
-- ============================================================================

-- 9a. Notification preferences per employee
CREATE TABLE IF NOT EXISTS workforce_notification_prefs (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id           INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  channel               VARCHAR(20) NOT NULL,  -- sms, email, push, app
  category              VARCHAR(40) NOT NULL,  -- schedule, briefing, timeoff, payroll, credential, bulletin, all
  enabled               BOOLEAN NOT NULL DEFAULT true,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, employee_id, channel, category)
);

-- 9b. Notification log — every notification sent
CREATE TABLE IF NOT EXISTS workforce_notifications (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id           INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  channel               VARCHAR(20) NOT NULL,  -- sms, email, push
  category              VARCHAR(40) NOT NULL,
  title                 VARCHAR(255),
  message               TEXT NOT NULL,
  -- Delivery tracking
  status                VARCHAR(20) NOT NULL DEFAULT 'pending',  -- pending, sent, delivered, failed, read
  sent_at               TIMESTAMPTZ,
  delivered_at          TIMESTAMPTZ,
  read_at               TIMESTAMPTZ,
  external_id           VARCHAR(100),  -- Twilio SID, etc.
  error                 TEXT,
  -- AI-native: was this notification AI-triggered?
  ai_triggered          BOOLEAN NOT NULL DEFAULT false,
  ai_trigger_reason     TEXT,
  ai_metadata           JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- Reference to what triggered it
  reference_type        VARCHAR(40),   -- briefing, schedule, time_off, credential, clock_event, etc.
  reference_id          INTEGER,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_notif_tenant_emp ON workforce_notifications(tenant_id, employee_id, created_at);
CREATE INDEX IF NOT EXISTS idx_wf_notif_tenant_cat ON workforce_notifications(tenant_id, category, status);

-- 9c. Company bulletins / events
CREATE TABLE IF NOT EXISTS workforce_company_events (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  title                 VARCHAR(255) NOT NULL,
  description           TEXT,
  event_type            VARCHAR(20) NOT NULL DEFAULT 'bulletin',  -- bulletin, event, holiday, meeting
  event_date            DATE,
  start_time            TIME,
  end_time              TIME,
  location              VARCHAR(255),
  is_all_day            BOOLEAN NOT NULL DEFAULT false,
  is_company_wide       BOOLEAN NOT NULL DEFAULT true,
  target_department_ids JSONB,
  -- Media
  image_url             TEXT,
  attachment_url        TEXT,
  -- AI-native
  ai_generated          BOOLEAN NOT NULL DEFAULT false,
  ai_metadata           JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- Status
  published             BOOLEAN NOT NULL DEFAULT false,
  published_at          TIMESTAMPTZ,
  created_by            INTEGER REFERENCES workforce_employees(id),
  custom_fields         JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_evt_tenant_date ON workforce_company_events(tenant_id, event_date);
CREATE INDEX IF NOT EXISTS idx_wf_evt_tenant_type ON workforce_company_events(tenant_id, event_type, published);

-- ============================================================================
-- 10. AUDIT LOG — workforce-specific audit trail
-- ============================================================================

CREATE TABLE IF NOT EXISTS workforce_audit_log (
  id                    BIGSERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  actor_employee_id     INTEGER REFERENCES workforce_employees(id),
  actor_user_id         INTEGER REFERENCES users(id),
  action                VARCHAR(40) NOT NULL,  -- create, update, delete, approve, deny, clock_in, clock_out, etc.
  entity_type           VARCHAR(40) NOT NULL,  -- employee, briefing, schedule, timesheet, etc.
  entity_id             INTEGER,
  changes               JSONB,                 -- {field: {old, new}} for updates
  ip_address            INET,
  user_agent            TEXT,
  -- AI traceability
  ai_initiated          BOOLEAN NOT NULL DEFAULT false,
  ai_model              VARCHAR(50),
  ai_tool_call_id       VARCHAR(100),
  metadata              JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_audit_tenant_entity ON workforce_audit_log(tenant_id, entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_wf_audit_tenant_actor  ON workforce_audit_log(tenant_id, actor_employee_id);
CREATE INDEX IF NOT EXISTS idx_wf_audit_tenant_date   ON workforce_audit_log(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS idx_wf_audit_ai            ON workforce_audit_log(tenant_id, ai_initiated) WHERE ai_initiated = true;

-- ============================================================================
-- 11. MODULE ENABLEMENT — register workforce modules
-- ============================================================================

INSERT INTO tenant_modules (tenant_id, module)
SELECT t.id, m.module
FROM tenants t
CROSS JOIN (VALUES
  ('workforce'),
  ('workforce_training'),
  ('workforce_scheduling'),
  ('workforce_payroll')
) AS m(module)
WHERE t.slug = 'cummin'
ON CONFLICT DO NOTHING;
