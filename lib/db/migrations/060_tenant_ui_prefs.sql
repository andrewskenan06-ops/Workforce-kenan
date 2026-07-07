-- Tenant-scoped UI preferences. Generic key/value so we can use this for
-- any future "remember the order/layout the admin chose" feature. First
-- consumer: drag-to-reorder tabs on /admin/workforce/approvals (key =
-- 'approvals_tab_order', value = ['timeoff','benefits','swaps']).

CREATE TABLE IF NOT EXISTS tenant_ui_prefs (
  tenant_id  UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  pref_key   TEXT NOT NULL,
  value      JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, pref_key)
);
