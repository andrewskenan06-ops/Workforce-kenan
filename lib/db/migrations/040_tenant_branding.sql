-- Tenant branding + mission/values + incentives flag.
-- Every workforce surface (kiosk, employee app, admin) reads these to
-- white-label the experience for the customer.

ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS brand_logo_url        TEXT,
  ADD COLUMN IF NOT EXISTS brand_primary_color   VARCHAR(20),
  ADD COLUMN IF NOT EXISTS brand_secondary_color VARCHAR(20),
  ADD COLUMN IF NOT EXISTS mission_statement     TEXT,
  -- Array of {title, description} objects, e.g.
  --   [{"title":"Reliability","description":"Show up. Do the work."}, ...]
  ADD COLUMN IF NOT EXISTS core_values           JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS incentives_enabled    BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN tenants.brand_primary_color IS 'Hex like #134B70 — applied as accent across employee app and kiosk.';
COMMENT ON COLUMN tenants.core_values IS 'JSONB array of {title, description} objects. Surfaced on briefings landing.';
