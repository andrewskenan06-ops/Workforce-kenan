-- Benefits administration — replaces the flat workforce_benefits stub with
-- a real plan catalog, tiered pricing, dependents, and enrollment workflow.
--
-- Phased schema (this migration adds all the structure; UI ships in waves):
--   1. workforce_benefit_plans            — what the company offers
--   2. workforce_benefit_plan_tiers       — per-coverage-tier pricing + split
--   3. workforce_dependents               — employee family members
--   4. workforce_benefit_enrollment_periods — open enrollment windows
--   5. workforce_benefit_enrollments      — who's enrolled in what
--   6. workforce_enrollment_dependents    — which dependents are covered

-- ── 1. Plan catalog ────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS workforce_benefit_plans (
  id                   SERIAL PRIMARY KEY,
  tenant_id            UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  benefit_type         VARCHAR(40) NOT NULL,  -- health, dental, vision, 401k, life, std, ltd, hsa, fsa
  name                 VARCHAR(255) NOT NULL, -- "Anthem Blue PPO"
  carrier              VARCHAR(255),          -- "Anthem"
  plan_code            VARCHAR(100),          -- carrier plan ID for exports
  description          TEXT,
  -- Plan-level details
  network_type         VARCHAR(40),           -- HMO, PPO, EPO, POS, HDHP
  deductible_individual NUMERIC(10,2),
  deductible_family     NUMERIC(10,2),
  oop_max_individual    NUMERIC(10,2),
  oop_max_family        NUMERIC(10,2),
  copay_pcp             NUMERIC(10,2),
  copay_specialist      NUMERIC(10,2),
  -- Documents
  summary_url           TEXT,                  -- SBC PDF
  policy_url            TEXT,
  -- Eligibility rules
  waiting_period_days   INTEGER NOT NULL DEFAULT 0,
  eligible_for_status   TEXT[] NOT NULL DEFAULT ARRAY['active'],  -- which employment_status values qualify
  min_hours_per_week    NUMERIC(5,2),          -- e.g. 30 for ACA full-time
  -- Lifecycle
  is_active             BOOLEAN NOT NULL DEFAULT true,
  effective_date        DATE,
  end_date              DATE,
  ai_metadata           JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_plans_tenant_type
  ON workforce_benefit_plans (tenant_id, benefit_type, is_active);

-- ── 2. Plan tiers (pricing per coverage level) ────────────────────

CREATE TABLE IF NOT EXISTS workforce_benefit_plan_tiers (
  id                       SERIAL PRIMARY KEY,
  tenant_id                UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  plan_id                  INTEGER NOT NULL REFERENCES workforce_benefit_plans(id) ON DELETE CASCADE,
  coverage_level           VARCHAR(40) NOT NULL,  -- employee, employee_spouse, employee_children, family
  -- Per pay period (already split out — keep both stored to avoid runtime math
  -- ambiguity; UI lets admin enter total + percent and computes the split).
  total_premium            NUMERIC(10,2) NOT NULL,
  company_contribution     NUMERIC(10,2) NOT NULL,
  employee_contribution    NUMERIC(10,2) NOT NULL,
  -- For audit / re-derivation
  company_contribution_pct NUMERIC(5,2),
  pay_period               VARCHAR(20) NOT NULL DEFAULT 'biweekly', -- monthly, biweekly, weekly, semimonthly
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, plan_id, coverage_level)
);

CREATE INDEX IF NOT EXISTS idx_wf_tiers_plan
  ON workforce_benefit_plan_tiers (tenant_id, plan_id);

-- ── 3. Dependents ─────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS workforce_dependents (
  id                SERIAL PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id       INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  relationship      VARCHAR(20) NOT NULL,  -- spouse, domestic_partner, child, stepchild, foster_child, other
  first_name        VARCHAR(100) NOT NULL,
  last_name         VARCHAR(100) NOT NULL,
  middle_name       VARCHAR(100),
  date_of_birth     DATE NOT NULL,
  gender            VARCHAR(20),
  -- SSN encrypted at rest (app-level encryption; column type lets app store
  -- ciphertext base64 if it wants — schema doesn't enforce).
  ssn_last4         VARCHAR(4),
  ssn_encrypted     TEXT,
  -- Compliance / status
  is_disabled       BOOLEAN NOT NULL DEFAULT false,
  is_full_time_student BOOLEAN NOT NULL DEFAULT false,
  effective_date    DATE NOT NULL DEFAULT CURRENT_DATE,
  end_date          DATE,
  -- Misc
  notes             TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_dep_emp
  ON workforce_dependents (tenant_id, employee_id);

-- ── 4. Enrollment periods ─────────────────────────────────────────

CREATE TABLE IF NOT EXISTS workforce_benefit_enrollment_periods (
  id              SERIAL PRIMARY KEY,
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name            VARCHAR(120) NOT NULL,             -- "2027 Open Enrollment", "New-hire window"
  period_type     VARCHAR(30) NOT NULL,              -- open_enrollment, new_hire, qualifying_event
  start_date      DATE NOT NULL,
  end_date        DATE NOT NULL,
  effective_date  DATE NOT NULL,                     -- when chosen elections take effect
  is_active       BOOLEAN NOT NULL DEFAULT true,
  description     TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── 5. Enrollments ────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS workforce_benefit_enrollments (
  id                       SERIAL PRIMARY KEY,
  tenant_id                UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id              INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  plan_id                  INTEGER NOT NULL REFERENCES workforce_benefit_plans(id),
  tier_id                  INTEGER NOT NULL REFERENCES workforce_benefit_plan_tiers(id),
  enrollment_period_id     INTEGER REFERENCES workforce_benefit_enrollment_periods(id),
  -- Status lifecycle
  status                   VARCHAR(30) NOT NULL DEFAULT 'pending',  -- pending, active, terminated, denied, waived
  effective_date           DATE NOT NULL,
  end_date                 DATE,
  -- Resolved per-paycheck amounts (snapshotted at enroll time so historical
  -- payroll doesn't shift when rates change).
  company_contribution     NUMERIC(10,2) NOT NULL,
  employee_contribution    NUMERIC(10,2) NOT NULL,
  pay_period               VARCHAR(20) NOT NULL DEFAULT 'biweekly',
  -- Workflow tracking
  submitted_at             TIMESTAMPTZ,
  reviewed_by              INTEGER REFERENCES workforce_employees(id),
  reviewed_at              TIMESTAMPTZ,
  review_notes             TEXT,
  -- E-sign + carrier sync
  signed_at                TIMESTAMPTZ,
  signature_text           TEXT,                      -- typed name
  carrier_synced_at        TIMESTAMPTZ,
  carrier_member_id        VARCHAR(100),
  -- Misc
  ai_metadata              JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_enr_tenant_emp
  ON workforce_benefit_enrollments (tenant_id, employee_id);
CREATE INDEX IF NOT EXISTS idx_wf_enr_active
  ON workforce_benefit_enrollments (tenant_id, employee_id)
  WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_wf_enr_pending
  ON workforce_benefit_enrollments (tenant_id, status, submitted_at)
  WHERE status = 'pending';

-- ── 6. Enrollment ↔ dependents link ───────────────────────────────

CREATE TABLE IF NOT EXISTS workforce_enrollment_dependents (
  enrollment_id   INTEGER NOT NULL REFERENCES workforce_benefit_enrollments(id) ON DELETE CASCADE,
  dependent_id    INTEGER NOT NULL REFERENCES workforce_dependents(id) ON DELETE CASCADE,
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  PRIMARY KEY (enrollment_id, dependent_id)
);

CREATE INDEX IF NOT EXISTS idx_wf_enr_deps_dep
  ON workforce_enrollment_dependents (tenant_id, dependent_id);
