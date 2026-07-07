-- Fix for migration 054: reconciliation_statements.tenant_id was
-- declared NOT NULL without a DEFAULT, but the API endpoint doesn't
-- pass tenant_id yet (Phase 2 of the multi-tenant refactor hasn't
-- shipped). Every INSERT bombs with:
--   null value in column "tenant_id" of relation
--   "reconciliation_statements" violates not-null constraint
--
-- Apply the same non-breaking pattern as 047: keep NOT NULL but add
-- a column DEFAULT pointing at the CLS tenant UUID, so legacy
-- INSERTs auto-bind.

DO $$
DECLARE
  cls_tenant_id UUID;
BEGIN
  SELECT id INTO cls_tenant_id FROM tenants WHERE slug = 'cummin' LIMIT 1;
  IF cls_tenant_id IS NULL THEN
    RAISE EXCEPTION 'Cannot find tenant slug=cummin — migration 003 must run first.';
  END IF;
  EXECUTE format(
    'ALTER TABLE reconciliation_statements ALTER COLUMN tenant_id SET DEFAULT %L::uuid',
    cls_tenant_id
  );
END $$;
