-- Employee PIN system + timezone support
--
-- Employees clock in via 4-6 digit PIN on a shared tablet or their phone.
-- No username/password needed for the clock terminal — just PIN.
-- PIN is hashed (SHA-256) like passwords. Unique per tenant.
--
-- Timezone: stored at tenant level (default) and location level (override).
-- All clock events store UTC but display in the location/tenant timezone.

-- ============================================================================
-- 1. EMPLOYEE PIN
-- ============================================================================

ALTER TABLE workforce_employees ADD COLUMN IF NOT EXISTS pin_hash VARCHAR(64);
ALTER TABLE workforce_employees ADD COLUMN IF NOT EXISTS pin_set_at TIMESTAMPTZ;
ALTER TABLE workforce_employees ADD COLUMN IF NOT EXISTS pin_attempts_failed INTEGER DEFAULT 0;
ALTER TABLE workforce_employees ADD COLUMN IF NOT EXISTS pin_locked_until TIMESTAMPTZ;

-- Unique PIN per tenant (hashed, so we index the hash)
CREATE INDEX IF NOT EXISTS idx_wf_emp_pin ON workforce_employees(tenant_id, pin_hash) WHERE pin_hash IS NOT NULL;

-- ============================================================================
-- 2. TIMEZONE ON TENANT + LOCATIONS
-- ============================================================================

-- Tenant-level default timezone
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS timezone VARCHAR(50) DEFAULT 'America/New_York';

-- Location-level timezone override
ALTER TABLE locations ADD COLUMN IF NOT EXISTS timezone VARCHAR(50);

-- Clock events: store the display timezone used at clock time
ALTER TABLE workforce_clock_events ADD COLUMN IF NOT EXISTS timezone VARCHAR(50);
ALTER TABLE workforce_clock_events ADD COLUMN IF NOT EXISTS local_time TIMESTAMPTZ;

-- ============================================================================
-- 3. CLOCK TERMINAL SESSIONS — track shared device sessions
-- ============================================================================

CREATE TABLE IF NOT EXISTS workforce_clock_terminals (
  id              SERIAL PRIMARY KEY,
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  terminal_name   VARCHAR(100) NOT NULL,
  location_id     INTEGER REFERENCES locations(id),
  device_id       VARCHAR(255),           -- browser fingerprint or device UUID
  is_active       BOOLEAN NOT NULL DEFAULT true,
  last_activity   TIMESTAMPTZ,
  ip_address      INET,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, terminal_name)
);

-- ============================================================================
-- 4. UPDATE CUMMIN TENANT TIMEZONE
-- ============================================================================

UPDATE tenants SET timezone = 'America/New_York' WHERE slug = 'cummin';
