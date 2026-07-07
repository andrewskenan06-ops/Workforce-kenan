-- paired_devices: workstation registry keyed by a client-generated UUID.
--
-- The browser stores a UUID in localStorage as `deviceId` and sends it on
-- every request as the X-Device-Id header. This table maps that UUID to a
-- human label and per-device defaults. Pairing creates the row; until then
-- the device is "unrecognized" and the app forces explicit picks.
--
-- Multi-tenant from day 1, matching the 047 pattern:
--   tenant_id is nullable with a DEFAULT pointing at the CLS tenant, so
--   legacy callers that omit tenant_id still bind correctly. A future
--   migration can SET NOT NULL once every caller passes it explicitly.

CREATE TABLE IF NOT EXISTS paired_devices (
  id                  SERIAL PRIMARY KEY,
  tenant_id           UUID REFERENCES tenants(id) ON DELETE CASCADE,
  device_uuid         TEXT NOT NULL UNIQUE,
  label               TEXT NOT NULL,
  location            TEXT,
  role                TEXT,
  is_active           BOOLEAN NOT NULL DEFAULT TRUE,
  last_seen_at        TIMESTAMPTZ,
  paired_by_user_id   INTEGER,
  notes               TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$
DECLARE
  cls_tenant_id UUID;
BEGIN
  SELECT id INTO cls_tenant_id FROM tenants WHERE slug = 'cummin' LIMIT 1;
  IF cls_tenant_id IS NULL THEN
    RAISE EXCEPTION 'Cannot find tenant slug=cummin — earlier tenant migration must run first.';
  END IF;
  EXECUTE format('ALTER TABLE paired_devices ALTER COLUMN tenant_id SET DEFAULT %L::uuid', cls_tenant_id);
  UPDATE paired_devices SET tenant_id = cls_tenant_id WHERE tenant_id IS NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_paired_devices_active
  ON paired_devices(tenant_id, is_active) WHERE is_active = TRUE;
CREATE INDEX IF NOT EXISTS idx_paired_devices_label
  ON paired_devices(tenant_id, LOWER(label));

COMMENT ON TABLE paired_devices IS
  'Workstation registry. device_uuid is a client-generated id in localStorage; admin pairs it with a label + defaults so users do not have to pick on every action.';
COMMENT ON COLUMN paired_devices.device_uuid IS
  'Stable per-browser UUID generated in localStorage on first load. Sent as X-Device-Id header.';
COMMENT ON COLUMN paired_devices.role IS
  'Free-text role hint, e.g. clock_terminal | admin_desk | signature_pad | kiosk. Callers interpret.';
