-- General Ledger — chart of accounts, accounting periods, journal entries.
-- Ported from nextjs-boilerplate migration 141 with multi-tenant scoping added.
--
-- Every table carries tenant_id NOT NULL; natural-key uniqueness is scoped
-- to (tenant_id, key). FK relationships between these tables stay within a
-- single tenant — that invariant is enforced at the query layer, not the DB.

-- 1. Chart of Accounts
CREATE TABLE IF NOT EXISTS gl_accounts (
  id                   SERIAL PRIMARY KEY,
  tenant_id            UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  account_number       VARCHAR(20) NOT NULL,
  name                 VARCHAR(255) NOT NULL,
  account_type         VARCHAR(50) NOT NULL,
  sub_type             VARCHAR(50),
  parent_account_id    INTEGER REFERENCES gl_accounts(id),
  description          TEXT,
  is_active            BOOLEAN NOT NULL DEFAULT true,
  is_system            BOOLEAN NOT NULL DEFAULT false,
  normal_balance       VARCHAR(10) NOT NULL DEFAULT 'debit',
  currency             VARCHAR(3) DEFAULT 'USD',
  tax_code             VARCHAR(20),
  netsuite_account_id  VARCHAR(50),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, account_number)
);

CREATE INDEX IF NOT EXISTS idx_gl_accounts_tenant_type   ON gl_accounts(tenant_id, account_type);
CREATE INDEX IF NOT EXISTS idx_gl_accounts_tenant_parent ON gl_accounts(tenant_id, parent_account_id);

-- 2. Accounting Periods
CREATE TABLE IF NOT EXISTS accounting_periods (
  id              SERIAL PRIMARY KEY,
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name            VARCHAR(100) NOT NULL,
  period_type     VARCHAR(20) NOT NULL DEFAULT 'month',
  start_date      DATE NOT NULL,
  end_date        DATE NOT NULL,
  is_closed       BOOLEAN NOT NULL DEFAULT false,
  closed_by       VARCHAR(255),
  closed_at       TIMESTAMPTZ,
  fiscal_year     INTEGER NOT NULL,
  fiscal_quarter  INTEGER,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, start_date, end_date, period_type)
);

CREATE INDEX IF NOT EXISTS idx_accounting_periods_tenant_year ON accounting_periods(tenant_id, fiscal_year);

-- 3. Journal Entries (double-entry header)
CREATE TABLE IF NOT EXISTS journal_entries (
  id                   SERIAL PRIMARY KEY,
  tenant_id            UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  entry_number         VARCHAR(20) NOT NULL,
  entry_date           DATE NOT NULL,
  period_id            INTEGER REFERENCES accounting_periods(id),
  memo                 TEXT,
  source               VARCHAR(50),
  source_type          VARCHAR(50),
  source_id            VARCHAR(100),
  status               VARCHAR(20) NOT NULL DEFAULT 'draft',
  is_reversing         BOOLEAN NOT NULL DEFAULT false,
  reversed_by_id       INTEGER REFERENCES journal_entries(id),
  posted_by            VARCHAR(255),
  posted_at            TIMESTAMPTZ,
  created_by           VARCHAR(255),
  approved_by          VARCHAR(255),
  approved_at          TIMESTAMPTZ,
  netsuite_journal_id  VARCHAR(50),
  total_debit          NUMERIC(12,2) NOT NULL DEFAULT 0,
  total_credit         NUMERIC(12,2) NOT NULL DEFAULT 0,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, entry_number)
);

CREATE INDEX IF NOT EXISTS idx_journal_entries_tenant_date   ON journal_entries(tenant_id, entry_date);
CREATE INDEX IF NOT EXISTS idx_journal_entries_tenant_status ON journal_entries(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_journal_entries_tenant_source ON journal_entries(tenant_id, source_type, source_id);

-- 4. Journal Entry Lines (debits and credits)
CREATE TABLE IF NOT EXISTS journal_entry_lines (
  id                SERIAL PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  journal_entry_id  INTEGER NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
  line_number       INTEGER NOT NULL,
  account_id        INTEGER NOT NULL REFERENCES gl_accounts(id),
  debit             NUMERIC(12,2) NOT NULL DEFAULT 0,
  credit            NUMERIC(12,2) NOT NULL DEFAULT 0,
  memo              TEXT,
  entity_type       VARCHAR(50),
  entity_id         INTEGER,
  department        VARCHAR(100),
  location          VARCHAR(100),
  class             VARCHAR(100),
  tax_code          VARCHAR(20),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_journal_entry_lines_tenant_entry   ON journal_entry_lines(tenant_id, journal_entry_id);
CREATE INDEX IF NOT EXISTS idx_journal_entry_lines_tenant_account ON journal_entry_lines(tenant_id, account_id);

-- 5. GL Balances (materialized running balances per period)
CREATE TABLE IF NOT EXISTS gl_balances (
  id               SERIAL PRIMARY KEY,
  tenant_id        UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  account_id       INTEGER NOT NULL REFERENCES gl_accounts(id),
  period_id        INTEGER NOT NULL REFERENCES accounting_periods(id),
  opening_balance  NUMERIC(14,2) NOT NULL DEFAULT 0,
  total_debits     NUMERIC(14,2) NOT NULL DEFAULT 0,
  total_credits    NUMERIC(14,2) NOT NULL DEFAULT 0,
  closing_balance  NUMERIC(14,2) NOT NULL DEFAULT 0,
  last_updated     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, account_id, period_id)
);

-- NOTE: no chart-of-accounts seed here on purpose. Cummin Landscape Supply
-- already has a real COA in NetSuite. The COA is imported into gl_accounts
-- via tools/db/import-coa-from-netsuite.mjs, which derives it from the
-- existing general_ledger table (the NetSuite sync RESTlet's
-- search_chart_of_accounts action is blocked by a permissions gap).
-- Future tenants get their COA from the tenant provisioning flow (not yet built).
