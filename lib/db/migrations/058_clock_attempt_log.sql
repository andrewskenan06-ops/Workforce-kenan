-- Punch-attempt audit log. Records EVERY clock action attempt (success or
-- failure) at the terminal API boundary, so we can diagnose "I clocked in
-- but no record exists" reports after the fact.
--
-- This is distinct from workforce_clock_events (which only stores committed
-- punches). Rows here are append-only and never gate behavior.

CREATE TABLE IF NOT EXISTS workforce_clock_attempts (
  id           BIGSERIAL PRIMARY KEY,
  tenant_id    UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id  INT  REFERENCES workforce_employees(id) ON DELETE SET NULL,
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  action       TEXT NOT NULL,   -- clock_in | clock_out | break_start | break_end
  success      BOOLEAN NOT NULL,
  -- Result detail: error message if !success, or the new event_id if success.
  error        TEXT,
  event_id     BIGINT,          -- references workforce_clock_events.id (no FK to keep this best-effort)
  -- Gate snapshot so we can see WHY a punch was rejected.
  briefing_gate_pending INT,    -- count of outstanding briefings, if known
  approval_gate_reason  TEXT,   -- e.g. 'pending_approval', 'disputed_unresolved'
  geo_verified          BOOLEAN,
  geo_distance_m        NUMERIC,
  -- Request metadata.
  ip_address   TEXT,
  device_type  TEXT,
  user_agent   TEXT,
  latitude     DOUBLE PRECISION,
  longitude    DOUBLE PRECISION
);

CREATE INDEX IF NOT EXISTS idx_clock_attempts_tenant_emp_time
  ON workforce_clock_attempts (tenant_id, employee_id, attempted_at DESC);

CREATE INDEX IF NOT EXISTS idx_clock_attempts_failures
  ON workforce_clock_attempts (tenant_id, attempted_at DESC)
  WHERE success = false;
