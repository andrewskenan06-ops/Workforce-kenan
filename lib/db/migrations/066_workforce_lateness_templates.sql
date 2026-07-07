-- Per-tenant overrides for the lateness coaching messages shown at the kiosk
-- when an employee clocks in. Mirrors workforce_sms_templates: absent rows
-- fall back to the code default in lib/workforce/lateness-templates.ts.

CREATE TABLE IF NOT EXISTS workforce_lateness_templates (
  id            SERIAL PRIMARY KEY,
  tenant_id     UUID NOT NULL,
  template_key  TEXT NOT NULL,
  message_body  TEXT NOT NULL,
  updated_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, template_key)
);

CREATE INDEX IF NOT EXISTS idx_lateness_templates_tenant
  ON workforce_lateness_templates (tenant_id);
