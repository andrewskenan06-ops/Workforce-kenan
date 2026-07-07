-- Customizable SMS templates per tenant.
--
-- Each notify* helper in lib/workforce/notifications.ts has a built-in default
-- message body. This table lets an admin override that wording per tenant
-- (and update it without a code change). Rows are upserted by (tenant, key);
-- absent rows fall back to the code default.
--
-- The body supports {{variable}} placeholders that the helper interpolates
-- before sending. Each template_key has its own documented variable set.

CREATE TABLE IF NOT EXISTS workforce_sms_templates (
  id            SERIAL PRIMARY KEY,
  tenant_id     UUID NOT NULL,
  template_key  TEXT NOT NULL,
  title         TEXT NOT NULL,
  message_body  TEXT NOT NULL,
  updated_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, template_key)
);

CREATE INDEX IF NOT EXISTS idx_sms_templates_tenant
  ON workforce_sms_templates (tenant_id);
