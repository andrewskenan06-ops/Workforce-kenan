-- Self-serve PIN reset for the clock terminal.
--
-- Flow: employee taps "Forgot PIN?" at the kiosk, enters their phone number,
-- receives a 6-digit SMS code, enters it back, then sets a new PIN.
-- This table holds the in-flight code + the single-use reset token issued
-- after the code is verified.

CREATE TABLE IF NOT EXISTS workforce_pin_reset_codes (
  id            SERIAL PRIMARY KEY,
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id   INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  phone_e164    VARCHAR(40) NOT NULL,
  code_hash     VARCHAR(64) NOT NULL,
  attempts      INTEGER NOT NULL DEFAULT 0,
  verified_at   TIMESTAMPTZ,
  reset_token   VARCHAR(64),
  consumed_at   TIMESTAMPTZ,
  expires_at    TIMESTAMPTZ NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ip_address    INET
);

CREATE INDEX IF NOT EXISTS idx_pin_reset_emp     ON workforce_pin_reset_codes(tenant_id, employee_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pin_reset_token   ON workforce_pin_reset_codes(reset_token) WHERE reset_token IS NOT NULL;
