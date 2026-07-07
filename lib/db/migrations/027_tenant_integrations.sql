-- Tenant integrations / secrets vault
--
-- Per-tenant storage for API keys, OAuth tokens, and other sensitive config
-- that varies by tenant (each tenant's Mercury, Resend, Dropbox, etc.).
--
-- Design:
--   • Secrets encrypted client-side (Node AES-256-GCM) before hitting the DB
--   • Storage format: TEXT column holding "v1:<iv_b64>:<authtag_b64>:<cipher_b64>"
--   • Encryption key sourced from SECRETS_ENCRYPTION_KEY env var (platform-level)
--   • Non-secret config stored in plain JSONB alongside (account nicknames, webhook URLs, etc.)
--   • Every read/write/rotate/delete is audit-logged

CREATE TABLE IF NOT EXISTS tenant_integrations (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  integration_key       VARCHAR(60) NOT NULL,  -- mercury, resend, twilio, dropbox, s3, openai, netsuite, quickbooks, stripe, custom
  label                 VARCHAR(255),           -- display name for this specific config ("Main Mercury account")
  category              VARCHAR(40),            -- banking, email, sms, storage, llm, erp, accounting, payments, custom
  -- Secret payload (AES-256-GCM encrypted JSON blob)
  encrypted_config      TEXT,                   -- format: "v1:<iv>:<tag>:<cipher>"
  -- Non-secret supporting config (safe to display/log)
  non_secret_config     JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- Status
  is_active             BOOLEAN NOT NULL DEFAULT true,
  -- Rotation & provenance
  last_rotated_at       TIMESTAMPTZ,
  last_used_at          TIMESTAMPTZ,            -- updated by getTenantSecret() calls
  created_by            INTEGER REFERENCES users(id),
  updated_by            INTEGER REFERENCES users(id),
  notes                 TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, integration_key)
);

CREATE INDEX IF NOT EXISTS idx_tenant_int_tenant ON tenant_integrations(tenant_id, is_active);
CREATE INDEX IF NOT EXISTS idx_tenant_int_category ON tenant_integrations(tenant_id, category);

-- Audit log — every secret read/write/rotate/delete
CREATE TABLE IF NOT EXISTS tenant_integration_audit (
  id                    BIGSERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  integration_key       VARCHAR(60) NOT NULL,
  action                VARCHAR(30) NOT NULL,   -- created, updated, rotated, deleted, reveal, read_server
  actor_user_id         INTEGER REFERENCES users(id),
  actor_username        VARCHAR(100),
  -- Context of the read (only for read_server/reveal actions)
  called_from           VARCHAR(255),           -- e.g. 'lib/mercury-client.ts'
  request_ip            VARCHAR(45),
  user_agent            TEXT,
  -- What changed (for write actions) — never contains secrets
  changed_fields        JSONB,                  -- ["api_key", "webhook_url"]
  metadata              JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tenant_int_audit_tenant ON tenant_integration_audit(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tenant_int_audit_key ON tenant_integration_audit(tenant_id, integration_key, created_at DESC);
