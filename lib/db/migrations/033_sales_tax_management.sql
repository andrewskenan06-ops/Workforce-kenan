-- Sales Tax Management — payments, adjustments, payment plans.
--
-- Closes the loop from "calculate what we owe" to "track what we paid + settle the GL".
--
-- New tables:
--   tax_payments         — every payment TO GA DOR (filing remittance,
--                          monthly prepayment, payment-plan installment,
--                          interest, late fee). One row per wire/draft.
--   tax_adjustments      — manual adjustments to sales tax liability
--                          (amendment, rate correction, reclassification,
--                          writeoff). Signed: + increases liability.
--   tax_payment_plans    — active DOR payment plans for back-taxes. Balance
--                          is computed from tax_payments rows with
--                          payment_type='payment_plan'.
--
-- All three carry journal_entry_id so the GL side is traceable. Journal
-- entry creation happens in the API layer (lib/erp/sales-tax-management.ts)
-- so this migration is pure schema.

BEGIN;

-- ============================================================================
-- 1. tax_payment_plans — DOR-negotiated plans for back-taxes
-- ============================================================================

CREATE TABLE IF NOT EXISTS tax_payment_plans (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  state                 VARCHAR(2) NOT NULL DEFAULT 'GA',

  -- DOR-assigned plan identifier (optional — sometimes there isn't one)
  plan_number           VARCHAR(60),

  -- Dates + amounts
  start_date            DATE NOT NULL,
  expected_end_date     DATE,
  original_balance      NUMERIC(14,2) NOT NULL,
  monthly_installment   NUMERIC(14,2),

  -- Status
  status                VARCHAR(20) NOT NULL DEFAULT 'active',
    -- 'active', 'completed', 'defaulted', 'renegotiated'

  -- Provenance
  source_return         VARCHAR(100),       -- e.g. "ST-3 Jan 2024 amended"
  notes                 TEXT,
  created_by            VARCHAR(255),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tax_payment_plans_tenant
  ON tax_payment_plans(tenant_id, state, status);

-- ============================================================================
-- 2. tax_payments — every payment made to GA DOR
-- ============================================================================

CREATE TABLE IF NOT EXISTS tax_payments (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  state                 VARCHAR(2) NOT NULL DEFAULT 'GA',

  payment_date          DATE NOT NULL,
  amount                NUMERIC(14,2) NOT NULL CHECK (amount > 0),

  -- What kind of payment. Shapes what it offsets on the ledger.
  payment_type          VARCHAR(30) NOT NULL CHECK (payment_type IN (
    'return',             -- main ST-3 remittance — Line 13 Total Amount Due
    'prepayment',         -- monthly prepayment — Line 12 on prior return
    'payment_plan',       -- installment against tax_payment_plans row
    'interest',           -- DOR-assessed interest
    'late_fee',           -- DOR-assessed penalty
    'amendment',          -- payment with an amended return
    'adjustment'          -- any other corrective payment
  )),

  -- Optional links — at most one of these is populated per row
  filing_period_id      INTEGER REFERENCES tax_filing_periods(id) ON DELETE SET NULL,
  payment_plan_id       INTEGER REFERENCES tax_payment_plans(id) ON DELETE SET NULL,

  -- How paid
  method                VARCHAR(20) NOT NULL DEFAULT 'ach_debit' CHECK (method IN (
    'ach_debit',          -- GTC-drafted ACH (most common)
    'ach_credit',         -- taxpayer-initiated ACH
    'check',
    'wire',
    'credit_card',
    'other'
  )),
  confirmation_number   VARCHAR(100),       -- from GTC or bank
  bank_account_last4    VARCHAR(4),

  -- GL
  journal_entry_id      INTEGER REFERENCES journal_entries(id) ON DELETE SET NULL,

  description           TEXT,
  created_by            VARCHAR(255),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tax_payments_tenant_date
  ON tax_payments(tenant_id, state, payment_date DESC);
CREATE INDEX IF NOT EXISTS idx_tax_payments_tenant_period
  ON tax_payments(tenant_id, filing_period_id) WHERE filing_period_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tax_payments_tenant_plan
  ON tax_payments(tenant_id, payment_plan_id) WHERE payment_plan_id IS NOT NULL;

-- ============================================================================
-- 3. tax_adjustments — manual corrections to the sales tax liability ledger
-- ============================================================================

CREATE TABLE IF NOT EXISTS tax_adjustments (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  state                 VARCHAR(2) NOT NULL DEFAULT 'GA',

  adjustment_date       DATE NOT NULL,

  -- Signed: + increases the liability (we owe more); - decreases (credit)
  amount                NUMERIC(14,2) NOT NULL CHECK (amount <> 0),

  adjustment_type       VARCHAR(30) NOT NULL CHECK (adjustment_type IN (
    'amendment',          -- reflects an amended return's delta from original
    'rate_correction',    -- fixing a wrong tax rate applied historically
    'reclassification',   -- moving between jurisdictions
    'writeoff',           -- liability DOR told us to drop
    'credit',             -- DOR-issued credit we can offset against
    'other'
  )),

  -- Optional context
  jurisdiction_code     VARCHAR(20),
  filing_period_id      INTEGER REFERENCES tax_filing_periods(id) ON DELETE SET NULL,
  reason                TEXT NOT NULL,
  description           TEXT,

  -- GL + approval
  journal_entry_id      INTEGER REFERENCES journal_entries(id) ON DELETE SET NULL,
  approved_by           VARCHAR(255),
  approved_at           TIMESTAMPTZ,

  created_by            VARCHAR(255),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tax_adjustments_tenant_date
  ON tax_adjustments(tenant_id, state, adjustment_date DESC);

COMMIT;
