-- Bank statement reconciliation workflow.
--
-- Each row = one calendar-month statement for one bank account.
-- The user enters the statement-end date + ending balance once, the
-- page narrows to that period, they match/create until the diff hits
-- zero, then they "Mark statement reconciled" — which locks every
-- bank row in that period and advances the baseline.
--
-- Status:
--   open       — period is being actively reconciled
--   reconciled — period locked, ending balance becomes next baseline
--
-- Multi-tenant from day one (lesson from 047).

CREATE TABLE IF NOT EXISTS reconciliation_statements (
  id                 SERIAL PRIMARY KEY,
  tenant_id          UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  bank_account       TEXT NOT NULL,
  period_start       DATE,
  period_end         DATE NOT NULL,
  ending_balance     NUMERIC(14,2) NOT NULL,
  status             TEXT NOT NULL DEFAULT 'open',
  notes              TEXT,
  reconciled_at      TIMESTAMPTZ,
  reconciled_by      TEXT,
  /** Optional link to a Plaid-pulled statement PDF (plaid_statements.statement_id). */
  plaid_statement_id TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, bank_account, period_end)
);

CREATE INDEX IF NOT EXISTS idx_recon_stmt_account
  ON reconciliation_statements (tenant_id, bank_account, period_end DESC);
CREATE INDEX IF NOT EXISTS idx_recon_stmt_status
  ON reconciliation_statements (tenant_id, bank_account, status);

-- Bank rows that have been locked by a reconciled statement. The
-- reference here is the cleanest way to enforce "once reconciled,
-- this row is no longer in scope for re-matching."
ALTER TABLE bank_statement_transactions
  ADD COLUMN IF NOT EXISTS reconciled_statement_id INT
  REFERENCES reconciliation_statements(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_bst_reconciled_statement
  ON bank_statement_transactions (reconciled_statement_id)
  WHERE reconciled_statement_id IS NOT NULL;
