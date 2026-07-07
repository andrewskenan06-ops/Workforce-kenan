-- Short-lived, single-use device pairing tokens.
--
-- The /admin/devices share-link panel used to mint a static URL
-- (/pair?role=...&label=...) that anyone could keep using to pair new
-- browsers forever. This table backs a tokenized share-link: admin mints
-- a row, the URL becomes /pair?token=<opaque>, the token is consumed on
-- the first successful pair, and it auto-expires after 2 minutes anyway.

CREATE TABLE IF NOT EXISTS device_pair_tokens (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  token                 TEXT NOT NULL UNIQUE,
  -- Pre-fills for the /pair form. Locked when present.
  role                  VARCHAR(40),
  label                 VARCHAR(80),
  location              VARCHAR(80),
  next_path             TEXT,
  -- Lifecycle.
  expires_at            TIMESTAMPTZ NOT NULL,
  used_at               TIMESTAMPTZ,
  used_by_uuid          TEXT,
  -- Audit.
  created_by_user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_device_pair_tokens_active
  ON device_pair_tokens(token) WHERE used_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_device_pair_tokens_tenant
  ON device_pair_tokens(tenant_id, created_at DESC);

COMMENT ON TABLE device_pair_tokens IS
  'Short-lived, single-use pairing tokens minted by admin via /admin/devices. Default TTL 2 minutes. Consumed on first successful /api/devices/register.';
