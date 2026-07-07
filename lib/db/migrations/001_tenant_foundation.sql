-- Multi-tenant foundation for the AI-native ERP platform.
-- Establishes tenants, per-tenant module enablement, tenant memberships,
-- and backfills the existing users into a default "AG Paving" tenant.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Tenants — one row per customer using the platform
CREATE TABLE IF NOT EXISTS tenants (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        TEXT UNIQUE NOT NULL,
  name        TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'active',
  plan        TEXT NOT NULL DEFAULT 'internal',
  settings    JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tenants_status ON tenants(status);

-- 2. Per-tenant module enablement — composability is the productization moat
CREATE TABLE IF NOT EXISTS tenant_modules (
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  module      TEXT NOT NULL,
  enabled     BOOLEAN NOT NULL DEFAULT true,
  config      JSONB NOT NULL DEFAULT '{}'::jsonb,
  enabled_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, module)
);

-- 3. Tenant memberships — links existing users to tenants with a per-tenant role
CREATE TABLE IF NOT EXISTS tenant_users (
  tenant_id    UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role         TEXT NOT NULL DEFAULT 'admin',
  is_default   BOOLEAN NOT NULL DEFAULT false,
  invited_by   INTEGER REFERENCES users(id),
  joined_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_tenant_users_user ON tenant_users(user_id);

-- 4. Add platform-level super-admin flag to existing users table
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_super_admin BOOLEAN NOT NULL DEFAULT false;

-- 5. Seed: default AG Paving tenant (customer zero)
INSERT INTO tenants (slug, name, plan)
VALUES ('ag-paving', 'AG Paving', 'internal')
ON CONFLICT (slug) DO NOTHING;

-- 6. Enable all modules for AG Paving
INSERT INTO tenant_modules (tenant_id, module)
SELECT t.id, m.module
FROM tenants t
CROSS JOIN (VALUES ('gl'), ('ap'), ('ar'), ('inventory'), ('receiving'), ('assemblies'), ('timetracking'), ('agent')) AS m(module)
WHERE t.slug = 'ag-paving'
ON CONFLICT DO NOTHING;

-- 7. Existing 'owner' role users become platform super-admins
UPDATE users SET is_super_admin = true WHERE role = 'owner' AND is_super_admin = false;

-- 8. Backfill: enroll all existing users into the AG Paving tenant
INSERT INTO tenant_users (tenant_id, user_id, role, is_default)
SELECT t.id, u.id, u.role, true
FROM tenants t, users u
WHERE t.slug = 'ag-paving'
ON CONFLICT DO NOTHING
