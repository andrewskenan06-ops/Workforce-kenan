-- Andco Group — Family investment / holding / lending arm
--
-- Sets up Andco as a TAINDOS tenant and installs the lending module.
-- Core purpose: track loans Andco makes (to companies and individuals),
-- capital Andco raises, operating expenses, and loan-related documents.
--
-- Design:
--   • Every table prefixed `andco_` and scoped by tenant_id
--   • Borrowers are polymorphic (company or individual)
--   • Loans carry a generated amortization schedule + per-payment ledger
--   • Capital events track inflows (contributions/raises) and outflows
--   • Expenses are lightweight; GL integration comes later
--   • Documents can attach to loans, borrowers, capital events, or standalone

-- ============================================================================
-- 1. TENANT SETUP — create Andco, enroll owner users, enable lending module
-- ============================================================================

INSERT INTO tenants (slug, name, plan)
VALUES ('andco', 'Andco Group', 'internal')
ON CONFLICT (slug) DO NOTHING;

-- Enable the lending module for Andco
INSERT INTO tenant_modules (tenant_id, module)
SELECT t.id, m.module
FROM tenants t
CROSS JOIN (VALUES ('andco_lending')) AS m(module)
WHERE t.slug = 'andco'
ON CONFLICT DO NOTHING;

-- Enroll every platform super-admin into Andco so they can access + switch
INSERT INTO tenant_users (tenant_id, user_id, role, is_default)
SELECT t.id, u.id, 'owner', false
FROM tenants t, users u
WHERE t.slug = 'andco' AND u.is_super_admin = true
ON CONFLICT DO NOTHING;

-- ============================================================================
-- 2. BORROWERS — companies and individuals that owe Andco money
-- ============================================================================

CREATE TABLE IF NOT EXISTS andco_borrowers (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  borrower_number       VARCHAR(40) NOT NULL,
  borrower_type         VARCHAR(20) NOT NULL DEFAULT 'company',  -- company, individual
  -- Display
  name                  VARCHAR(255) NOT NULL,
  legal_name            VARCHAR(255),
  -- Contact
  contact_name          VARCHAR(255),
  email                 VARCHAR(255),
  phone                 VARCHAR(40),
  address_line1         VARCHAR(255),
  address_line2         VARCHAR(255),
  city                  VARCHAR(100),
  state                 VARCHAR(40),
  postal_code           VARCHAR(20),
  country               VARCHAR(40) DEFAULT 'US',
  -- Identity (last 4 only — never store full SSN/EIN)
  tax_id_last4          VARCHAR(4),
  -- Relationship
  relationship          VARCHAR(40),  -- family, portfolio_company, friend, employee, other
  related_tenant_slug   VARCHAR(60),  -- if borrower is another TAINDOS tenant
  -- Status
  is_active             BOOLEAN NOT NULL DEFAULT true,
  notes                 TEXT,
  custom_fields         JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, borrower_number)
);

CREATE INDEX IF NOT EXISTS idx_andco_borrowers_tenant ON andco_borrowers(tenant_id, is_active);
CREATE INDEX IF NOT EXISTS idx_andco_borrowers_name ON andco_borrowers(tenant_id, name);

-- ============================================================================
-- 3. LOANS — the money Andco has lent
-- ============================================================================

CREATE TABLE IF NOT EXISTS andco_loans (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  loan_number           VARCHAR(40) NOT NULL,
  borrower_id           INTEGER NOT NULL REFERENCES andco_borrowers(id),
  -- Money
  principal_amount      NUMERIC(14,2) NOT NULL,
  interest_rate_annual  NUMERIC(7,5) NOT NULL,  -- e.g. 0.06250 = 6.25%
  rate_type             VARCHAR(20) NOT NULL DEFAULT 'fixed',  -- fixed, variable
  -- Terms
  loan_type             VARCHAR(30) NOT NULL DEFAULT 'term',
  -- loan_type: term | interest_only | balloon | line_of_credit | demand
  amortization_type     VARCHAR(30) NOT NULL DEFAULT 'amortizing',
  -- amortization_type: amortizing | interest_only | balloon
  term_months           INTEGER NOT NULL,
  payment_frequency     VARCHAR(20) NOT NULL DEFAULT 'monthly',
  -- payment_frequency: monthly | quarterly | semiannual | annual | at_maturity
  balloon_after_months  INTEGER,  -- for balloon loans: months until balloon payment
  -- Dates
  origination_date      DATE NOT NULL,
  first_payment_date    DATE NOT NULL,
  maturity_date         DATE NOT NULL,
  -- Compounding / day-count
  compounding           VARCHAR(20) NOT NULL DEFAULT 'monthly',  -- simple, monthly, daily
  day_count             VARCHAR(20) NOT NULL DEFAULT '30/360',   -- 30/360, actual/365, actual/360
  -- Current state (refreshed as payments post)
  current_principal     NUMERIC(14,2) NOT NULL DEFAULT 0,
  accrued_interest      NUMERIC(14,2) NOT NULL DEFAULT 0,
  total_paid_principal  NUMERIC(14,2) NOT NULL DEFAULT 0,
  total_paid_interest   NUMERIC(14,2) NOT NULL DEFAULT 0,
  last_accrual_date     DATE,
  -- Classification
  purpose               TEXT,
  status                VARCHAR(30) NOT NULL DEFAULT 'active',
  -- status: draft | active | delinquent | paid | defaulted | written_off | restructured
  -- Funding
  funded_from_account   VARCHAR(100),
  funding_reference     VARCHAR(100),  -- wire/ACH id, check #
  -- AFR compliance
  afr_rate_at_origination NUMERIC(7,5),
  is_below_afr          BOOLEAN NOT NULL DEFAULT false,
  -- Notes
  notes                 TEXT,
  custom_fields         JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, loan_number)
);

CREATE INDEX IF NOT EXISTS idx_andco_loans_tenant_status ON andco_loans(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_andco_loans_tenant_borrower ON andco_loans(tenant_id, borrower_id);
CREATE INDEX IF NOT EXISTS idx_andco_loans_tenant_maturity ON andco_loans(tenant_id, maturity_date);

-- ============================================================================
-- 4. LOAN SCHEDULES — expected payment installments
-- ============================================================================

CREATE TABLE IF NOT EXISTS andco_loan_schedules (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  loan_id               INTEGER NOT NULL REFERENCES andco_loans(id) ON DELETE CASCADE,
  installment_number    INTEGER NOT NULL,
  due_date              DATE NOT NULL,
  scheduled_principal   NUMERIC(14,2) NOT NULL,
  scheduled_interest    NUMERIC(14,2) NOT NULL,
  scheduled_total       NUMERIC(14,2) NOT NULL,
  balance_after         NUMERIC(14,2) NOT NULL,
  status                VARCHAR(20) NOT NULL DEFAULT 'pending',
  -- status: pending | paid | partial | late | skipped
  paid_at               TIMESTAMPTZ,
  paid_principal        NUMERIC(14,2) NOT NULL DEFAULT 0,
  paid_interest         NUMERIC(14,2) NOT NULL DEFAULT 0,
  notes                 TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, loan_id, installment_number)
);

CREATE INDEX IF NOT EXISTS idx_andco_sched_tenant_due ON andco_loan_schedules(tenant_id, due_date, status);
CREATE INDEX IF NOT EXISTS idx_andco_sched_loan ON andco_loan_schedules(loan_id, installment_number);

-- ============================================================================
-- 5. LOAN PAYMENTS — actual money received
-- ============================================================================

CREATE TABLE IF NOT EXISTS andco_loan_payments (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  loan_id               INTEGER NOT NULL REFERENCES andco_loans(id) ON DELETE CASCADE,
  payment_date          DATE NOT NULL,
  amount                NUMERIC(14,2) NOT NULL,
  principal_applied     NUMERIC(14,2) NOT NULL DEFAULT 0,
  interest_applied      NUMERIC(14,2) NOT NULL DEFAULT 0,
  fees_applied          NUMERIC(14,2) NOT NULL DEFAULT 0,
  -- Application
  schedule_id           INTEGER REFERENCES andco_loan_schedules(id),
  -- Provenance
  payment_method        VARCHAR(30),  -- ach, wire, check, cash, journal
  reference             VARCHAR(100),
  deposited_to_account  VARCHAR(100),
  -- Balance snapshot after this payment
  balance_after         NUMERIC(14,2),
  notes                 TEXT,
  reversed_at           TIMESTAMPTZ,
  reversed_reason       TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_andco_pmt_tenant_loan ON andco_loan_payments(tenant_id, loan_id, payment_date);
CREATE INDEX IF NOT EXISTS idx_andco_pmt_tenant_date ON andco_loan_payments(tenant_id, payment_date);

-- ============================================================================
-- 6. CAPITAL EVENTS — money in and out at the Andco level
-- ============================================================================

-- Sources of capital (LLC members, banks, self-funding, etc.)
CREATE TABLE IF NOT EXISTS andco_capital_sources (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  source_code           VARCHAR(40) NOT NULL,
  source_type           VARCHAR(30) NOT NULL,  -- member_equity, member_loan, bank_line, self_funded, outside_investor
  name                  VARCHAR(255) NOT NULL,
  legal_name            VARCHAR(255),
  contact_name          VARCHAR(255),
  email                 VARCHAR(255),
  phone                 VARCHAR(40),
  ownership_pct         NUMERIC(6,4),  -- for equity sources (0.0000–1.0000)
  commitment_amount     NUMERIC(14,2),
  notes                 TEXT,
  is_active             BOOLEAN NOT NULL DEFAULT true,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, source_code)
);

CREATE INDEX IF NOT EXISTS idx_andco_capsrc_tenant ON andco_capital_sources(tenant_id, is_active);

-- Capital inflows / outflows
CREATE TABLE IF NOT EXISTS andco_capital_events (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  source_id             INTEGER REFERENCES andco_capital_sources(id),
  event_date            DATE NOT NULL,
  direction             VARCHAR(10) NOT NULL,  -- in, out
  event_type            VARCHAR(40) NOT NULL,
  -- event_type: contribution | distribution | loan_from_member | repayment_to_member | dividend | return_of_capital | fee_income | other
  amount                NUMERIC(14,2) NOT NULL,
  account               VARCHAR(100),  -- bank account the money moved to/from
  reference             VARCHAR(100),
  description           TEXT,
  notes                 TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_andco_capevt_tenant_date ON andco_capital_events(tenant_id, event_date);
CREATE INDEX IF NOT EXISTS idx_andco_capevt_tenant_src ON andco_capital_events(tenant_id, source_id);

-- ============================================================================
-- 7. OPERATING EXPENSES — Andco's own OpEx
-- ============================================================================

CREATE TABLE IF NOT EXISTS andco_expenses (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  expense_date          DATE NOT NULL,
  category              VARCHAR(60),
  -- category: legal, accounting, tax, bank_fees, travel, office, software, insurance, other
  vendor                VARCHAR(255),
  amount                NUMERIC(14,2) NOT NULL,
  payment_method        VARCHAR(30),
  reference             VARCHAR(100),
  account               VARCHAR(100),
  description           TEXT,
  memo                  TEXT,
  receipt_url           TEXT,
  is_reimbursable       BOOLEAN NOT NULL DEFAULT false,
  reimbursed_at         TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_andco_exp_tenant_date ON andco_expenses(tenant_id, expense_date);
CREATE INDEX IF NOT EXISTS idx_andco_exp_tenant_cat ON andco_expenses(tenant_id, category);

-- ============================================================================
-- 8. DOCUMENTS — loan agreements, promissory notes, wire instructions, etc.
-- ============================================================================

CREATE TABLE IF NOT EXISTS andco_documents (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  -- Polymorphic link — at most one should be set
  loan_id               INTEGER REFERENCES andco_loans(id) ON DELETE CASCADE,
  borrower_id           INTEGER REFERENCES andco_borrowers(id) ON DELETE CASCADE,
  capital_event_id      INTEGER REFERENCES andco_capital_events(id) ON DELETE CASCADE,
  expense_id            INTEGER REFERENCES andco_expenses(id) ON DELETE CASCADE,
  -- Document
  document_type         VARCHAR(40) NOT NULL,
  -- document_type: promissory_note | loan_agreement | amendment | wire_confirmation | receipt | statement | tax_form | other
  title                 VARCHAR(255) NOT NULL,
  description           TEXT,
  file_url              TEXT NOT NULL,
  filename              VARCHAR(255),
  mime_type             VARCHAR(100),
  size_bytes            BIGINT,
  document_date         DATE,
  -- Provenance
  uploaded_by           INTEGER REFERENCES users(id),
  tags                  JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_andco_doc_tenant_loan ON andco_documents(tenant_id, loan_id);
CREATE INDEX IF NOT EXISTS idx_andco_doc_tenant_borrower ON andco_documents(tenant_id, borrower_id);
CREATE INDEX IF NOT EXISTS idx_andco_doc_tenant_type ON andco_documents(tenant_id, document_type);

-- ============================================================================
-- 9. INTEREST ACCRUAL LOG — daily accrual history for audit trail
-- ============================================================================

CREATE TABLE IF NOT EXISTS andco_interest_accruals (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  loan_id               INTEGER NOT NULL REFERENCES andco_loans(id) ON DELETE CASCADE,
  accrual_date          DATE NOT NULL,
  period_start          DATE NOT NULL,
  period_end            DATE NOT NULL,
  days_in_period        INTEGER NOT NULL,
  principal_balance     NUMERIC(14,2) NOT NULL,
  rate_used             NUMERIC(7,5) NOT NULL,
  interest_accrued      NUMERIC(14,2) NOT NULL,
  running_accrued       NUMERIC(14,2) NOT NULL,
  notes                 TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, loan_id, accrual_date)
);

CREATE INDEX IF NOT EXISTS idx_andco_accr_tenant_loan ON andco_interest_accruals(tenant_id, loan_id, accrual_date);
