-- Multi-tenant refactor for the bank-rec + Plaid + NS-mirror tables.
-- Until now these tables used `bank_account` as the only scope key,
-- which works for a single-tenant deployment but leaks across tenants
-- when we onboard the second client (Finally Wine, etc.).
--
-- ── SAFE-TO-RUN-IMMEDIATELY DESIGN ──
-- This migration is intentionally NON-BREAKING. The app keeps working
-- unchanged after it runs, because:
--   1. tenant_id is added as NULLABLE (not NOT NULL).
--   2. A column DEFAULT points at the CLS tenant_id, so INSERTs from
--      legacy code (which doesn't pass tenant_id) automatically get
--      the right value.
--   3. Existing rows are backfilled with the same CLS tenant_id.
-- A later migration (Phase 2, after all queries are updated to pass
-- tenant_id explicitly) will SET NOT NULL and drop the DEFAULT.
--
-- IDEMPOTENT: every ALTER uses IF NOT EXISTS / IF EXISTS so re-runs
-- on partially-migrated DBs are safe.

DO $$
DECLARE
  cls_tenant_id UUID;
  default_clause TEXT;
BEGIN
  SELECT id INTO cls_tenant_id FROM tenants WHERE slug = 'cummin' LIMIT 1;
  IF cls_tenant_id IS NULL THEN
    RAISE EXCEPTION 'Cannot find tenant slug=cummin — migration 003 must run first.';
  END IF;
  -- DEFAULT must be a literal so legacy INSERTs without tenant_id
  -- auto-bind. Format the UUID into the ALTER TABLE.
  default_clause := format('SET DEFAULT %L::uuid', cls_tenant_id);

  -- ── bank_statement_transactions ──
  ALTER TABLE bank_statement_transactions
    ADD COLUMN IF NOT EXISTS tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE;
  EXECUTE format('ALTER TABLE bank_statement_transactions ALTER COLUMN tenant_id %s', default_clause);
  UPDATE bank_statement_transactions SET tenant_id = cls_tenant_id WHERE tenant_id IS NULL;

  -- ── reconciliation_rules ──
  ALTER TABLE reconciliation_rules
    ADD COLUMN IF NOT EXISTS tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE;
  EXECUTE format('ALTER TABLE reconciliation_rules ALTER COLUMN tenant_id %s', default_clause);
  UPDATE reconciliation_rules SET tenant_id = cls_tenant_id WHERE tenant_id IS NULL;

  -- ── reconciliation_ns_skips ──
  ALTER TABLE reconciliation_ns_skips
    ADD COLUMN IF NOT EXISTS tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE;
  EXECUTE format('ALTER TABLE reconciliation_ns_skips ALTER COLUMN tenant_id %s', default_clause);
  UPDATE reconciliation_ns_skips SET tenant_id = cls_tenant_id WHERE tenant_id IS NULL;

  -- ── bank_cc_transactions (NS mirror) ──
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'bank_cc_transactions') THEN
    ALTER TABLE bank_cc_transactions
      ADD COLUMN IF NOT EXISTS tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE;
    EXECUTE format('ALTER TABLE bank_cc_transactions ALTER COLUMN tenant_id %s', default_clause);
    UPDATE bank_cc_transactions SET tenant_id = cls_tenant_id WHERE tenant_id IS NULL;
  END IF;

  -- ── chart_of_accounts (NS COA cache) ──
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'chart_of_accounts') THEN
    ALTER TABLE chart_of_accounts
      ADD COLUMN IF NOT EXISTS tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE;
    EXECUTE format('ALTER TABLE chart_of_accounts ALTER COLUMN tenant_id %s', default_clause);
    UPDATE chart_of_accounts SET tenant_id = cls_tenant_id WHERE tenant_id IS NULL;
  END IF;

  -- ── netsuite_vendors_cache ──
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'netsuite_vendors_cache') THEN
    ALTER TABLE netsuite_vendors_cache
      ADD COLUMN IF NOT EXISTS tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE;
    EXECUTE format('ALTER TABLE netsuite_vendors_cache ALTER COLUMN tenant_id %s', default_clause);
    UPDATE netsuite_vendors_cache SET tenant_id = cls_tenant_id WHERE tenant_id IS NULL;
  END IF;

  -- ── plaid_items ──
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'plaid_items') THEN
    ALTER TABLE plaid_items
      ADD COLUMN IF NOT EXISTS tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE;
    EXECUTE format('ALTER TABLE plaid_items ALTER COLUMN tenant_id %s', default_clause);
    UPDATE plaid_items SET tenant_id = cls_tenant_id WHERE tenant_id IS NULL;
  END IF;

  -- ── plaid_accounts ──
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'plaid_accounts') THEN
    ALTER TABLE plaid_accounts
      ADD COLUMN IF NOT EXISTS tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE;
    EXECUTE format('ALTER TABLE plaid_accounts ALTER COLUMN tenant_id %s', default_clause);
    UPDATE plaid_accounts SET tenant_id = cls_tenant_id WHERE tenant_id IS NULL;
  END IF;

  -- ── plaid_statements (added in 046) ──
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'plaid_statements') THEN
    ALTER TABLE plaid_statements
      ADD COLUMN IF NOT EXISTS tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE;
    EXECUTE format('ALTER TABLE plaid_statements ALTER COLUMN tenant_id %s', default_clause);
    UPDATE plaid_statements SET tenant_id = cls_tenant_id WHERE tenant_id IS NULL;
  END IF;

  -- ── bank_account_balances (baseline / statement endings) ──
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'bank_account_balances') THEN
    ALTER TABLE bank_account_balances
      ADD COLUMN IF NOT EXISTS tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE;
    EXECUTE format('ALTER TABLE bank_account_balances ALTER COLUMN tenant_id %s', default_clause);
    UPDATE bank_account_balances SET tenant_id = cls_tenant_id WHERE tenant_id IS NULL;
  END IF;

  -- ── bank_cleared_items ──
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'bank_cleared_items') THEN
    ALTER TABLE bank_cleared_items
      ADD COLUMN IF NOT EXISTS tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE;
    EXECUTE format('ALTER TABLE bank_cleared_items ALTER COLUMN tenant_id %s', default_clause);
    UPDATE bank_cleared_items SET tenant_id = cls_tenant_id WHERE tenant_id IS NULL;
  END IF;

  -- ── reconciliation_sessions ──
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'reconciliation_sessions') THEN
    ALTER TABLE reconciliation_sessions
      ADD COLUMN IF NOT EXISTS tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE;
    EXECUTE format('ALTER TABLE reconciliation_sessions ALTER COLUMN tenant_id %s', default_clause);
    UPDATE reconciliation_sessions SET tenant_id = cls_tenant_id WHERE tenant_id IS NULL;
  END IF;

  -- ── reconciliation_group_matches ──
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'reconciliation_group_matches') THEN
    ALTER TABLE reconciliation_group_matches
      ADD COLUMN IF NOT EXISTS tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE;
    EXECUTE format('ALTER TABLE reconciliation_group_matches ALTER COLUMN tenant_id %s', default_clause);
    UPDATE reconciliation_group_matches SET tenant_id = cls_tenant_id WHERE tenant_id IS NULL;
  END IF;

  -- ── bank_account_settings ──
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'bank_account_settings') THEN
    ALTER TABLE bank_account_settings
      ADD COLUMN IF NOT EXISTS tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE;
    EXECUTE format('ALTER TABLE bank_account_settings ALTER COLUMN tenant_id %s', default_clause);
    UPDATE bank_account_settings SET tenant_id = cls_tenant_id WHERE tenant_id IS NULL;
  END IF;
END $$;

-- ── Per-tenant indexes for query performance ──

CREATE INDEX IF NOT EXISTS idx_bst_tenant_account
  ON bank_statement_transactions (tenant_id, bank_account, status);

CREATE INDEX IF NOT EXISTS idx_recon_rules_tenant_account
  ON reconciliation_rules (tenant_id, bank_account, enabled);

CREATE INDEX IF NOT EXISTS idx_ns_skips_tenant
  ON reconciliation_ns_skips (tenant_id, account_name);

CREATE INDEX IF NOT EXISTS idx_bank_cc_tenant_account
  ON bank_cc_transactions (tenant_id, account);

CREATE INDEX IF NOT EXISTS idx_coa_tenant
  ON chart_of_accounts (tenant_id);

CREATE INDEX IF NOT EXISTS idx_vendor_cache_tenant
  ON netsuite_vendors_cache (tenant_id, entityid);

CREATE INDEX IF NOT EXISTS idx_plaid_items_tenant
  ON plaid_items (tenant_id);

CREATE INDEX IF NOT EXISTS idx_plaid_accounts_tenant
  ON plaid_accounts (tenant_id, bank_account_label);

CREATE INDEX IF NOT EXISTS idx_plaid_statements_tenant
  ON plaid_statements (tenant_id, bank_account_label, period_end DESC);

-- Per-tenant uniqueness is deferred to Phase 2 — when app code starts
-- passing tenant_id explicitly. For now, the existing unique constraints
-- on bank_statement_transactions (bank_account+fitid) still hold and are
-- correct because every row belongs to one tenant (CLS).
