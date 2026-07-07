-- Workforce incentives — points-based behavior reward system.
--
-- Four tables:
--   1. workforce_incentive_rules    — what earns points (data, not code).
--                                     Triggers fire from existing hooks
--                                     (clock-in, briefing complete, kudos),
--                                     plus periodic sweeps (no-incident week).
--   2. workforce_incentive_ledger   — immutable accrual/redemption journal.
--                                     Balance = SUM(points). Idempotency keys
--                                     prevent double-awards on retries.
--   3. workforce_incentive_rewards  — admin-curated catalog (gift cert, PTO
--                                     hour, lunch, cash bonus). Inactive rows
--                                     are kept for ledger history.
--   4. workforce_incentive_redemptions — employee → admin approval queue.
--
-- Multi-tenant: every table is keyed by tenant_id with FK cascade.

CREATE TABLE IF NOT EXISTS workforce_incentive_rules (
  id              SERIAL PRIMARY KEY,
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  rule_code       TEXT NOT NULL,
  -- One of: on_time_clock_in, briefing_on_time, no_incident_week,
  -- no_case_month, kudos_received, kudos_given, manager_award,
  -- agent_award, streak_milestone.
  trigger_type    TEXT NOT NULL,
  label           TEXT NOT NULL,
  points          INTEGER NOT NULL,
  -- Min seconds between two awards under this rule for the same employee.
  -- Zero = no throttle. Default 23h = "once per calendar day".
  cooldown_sec    INTEGER NOT NULL DEFAULT 0,
  active          BOOLEAN NOT NULL DEFAULT true,
  metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, rule_code)
);

CREATE INDEX IF NOT EXISTS idx_incentive_rules_trigger
  ON workforce_incentive_rules (tenant_id, trigger_type, active);

CREATE TABLE IF NOT EXISTS workforce_incentive_ledger (
  id              BIGSERIAL PRIMARY KEY,
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id     INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  -- Positive = accrual. Negative = redemption / reversal.
  points          INTEGER NOT NULL,
  -- Free-text rule code or reward slug. References workforce_incentive_rules.rule_code
  -- for accruals, workforce_incentive_rewards.slug for redemptions, or
  -- 'manager_award' / 'agent_award' / 'reversal' for ad-hoc entries.
  reason_code     TEXT NOT NULL,
  reason          TEXT,
  -- Idempotency: rule+employee+source_event_id must be unique. Prevents
  -- double-credit on retries (e.g. clock-in webhook fires twice).
  source_event_id TEXT,
  -- Optional FK-style pointers for traceability.
  rule_id         INTEGER REFERENCES workforce_incentive_rules(id) ON DELETE SET NULL,
  reward_id       INTEGER,
  redemption_id   INTEGER,
  clock_event_id  INTEGER,
  briefing_completion_id INTEGER,
  recognition_id  INTEGER,
  case_id         INTEGER,
  -- Who awarded — null for system, employee_id for manager/peer/agent.
  awarded_by      INTEGER REFERENCES workforce_employees(id) ON DELETE SET NULL,
  awarded_by_kind TEXT NOT NULL DEFAULT 'system',
    -- system, manager, peer, agent, employee_redeem
  metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_incentive_ledger_idem
  ON workforce_incentive_ledger (tenant_id, employee_id, reason_code, source_event_id)
  WHERE source_event_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_incentive_ledger_employee
  ON workforce_incentive_ledger (tenant_id, employee_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_incentive_ledger_tenant_date
  ON workforce_incentive_ledger (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS workforce_incentive_rewards (
  id              SERIAL PRIMARY KEY,
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  slug            TEXT NOT NULL,
  name            TEXT NOT NULL,
  description     TEXT,
  -- gift_card, pto_hours, lunch, cash_bonus, swag, custom
  reward_type     TEXT NOT NULL,
  points_cost     INTEGER NOT NULL,
  -- e.g. $ amount for gift_card / cash_bonus, hours for pto_hours.
  cash_value      NUMERIC(10,2),
  pto_hours       NUMERIC(6,2),
  -- Limit redemptions per employee per N days. Null = unlimited.
  per_employee_limit INTEGER,
  per_employee_limit_days INTEGER,
  -- Hard inventory cap (e.g. 5 lunches/month total). Null = unlimited.
  total_stock     INTEGER,
  active          BOOLEAN NOT NULL DEFAULT true,
  metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_incentive_rewards_active
  ON workforce_incentive_rewards (tenant_id, active);

CREATE TABLE IF NOT EXISTS workforce_incentive_redemptions (
  id              SERIAL PRIMARY KEY,
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id     INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  reward_id       INTEGER NOT NULL REFERENCES workforce_incentive_rewards(id) ON DELETE RESTRICT,
  points_cost     INTEGER NOT NULL,
  -- pending, approved, fulfilled, rejected, cancelled
  status          TEXT NOT NULL DEFAULT 'pending',
  ledger_id       BIGINT REFERENCES workforce_incentive_ledger(id) ON DELETE SET NULL,
  notes           TEXT,
  decided_by      INTEGER REFERENCES workforce_employees(id) ON DELETE SET NULL,
  decided_at      TIMESTAMPTZ,
  fulfilled_at    TIMESTAMPTZ,
  metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_incentive_redemptions_status
  ON workforce_incentive_redemptions (tenant_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_incentive_redemptions_employee
  ON workforce_incentive_redemptions (tenant_id, employee_id, created_at DESC);

-- ── Seed: default rules for the CLS tenant ──────────────────────────
-- Tuned so a typical full-time employee earns ~120-150 pts/month if they
-- show up on time, complete briefings, and stay incident-free. That's
-- enough to redeem a $25 gift card or 2 PTO hours each month.

INSERT INTO workforce_incentive_rules (tenant_id, rule_code, trigger_type, label, points, cooldown_sec, active)
SELECT t.id, r.rule_code, r.trigger_type, r.label, r.points, r.cooldown_sec, true
FROM tenants t
CROSS JOIN (VALUES
  ('on_time_daily',        'on_time_clock_in',  'On-time clock-in (per day)',         5,   72000),  -- once/day-ish (20h)
  ('briefing_on_time',     'briefing_on_time',  'Briefing complete during shift',     3,   72000),
  ('no_incident_week',     'no_incident_week',  'Incident-free week',                25,  518400), -- ~6 days throttle
  ('no_case_month',        'no_case_month',     'No open case for 30 days',          50, 2419200),
  ('kudos_received',       'kudos_received',    'Received a kudos',                  10,       0),
  ('kudos_given',          'kudos_given',       'Gave a kudos',                       3,       0),
  ('manager_award',        'manager_award',     'Manager discretionary award',        0,       0),
  ('agent_award',          'agent_award',       'AI agent discretionary award',       0,       0),
  ('streak_milestone',     'streak_milestone',  'Streak milestone (7/30/90 day)',    15,       0)
) AS r(rule_code, trigger_type, label, points, cooldown_sec)
WHERE t.slug = 'cummin'
ON CONFLICT (tenant_id, rule_code) DO NOTHING;

-- ── Seed: starter rewards catalog ──────────────────────────────────

INSERT INTO workforce_incentive_rewards
  (tenant_id, slug, name, description, reward_type, points_cost, cash_value, pto_hours, active)
SELECT t.id, w.slug, w.name, w.description, w.reward_type, w.points_cost, w.cash_value, w.pto_hours, true
FROM tenants t
CROSS JOIN (VALUES
  ('giftcard_25', 'Gift card — $25',     '$25 gift card (Amazon / Visa / your pick).',   'gift_card',  150,  25.00, NULL),
  ('giftcard_50', 'Gift card — $50',     '$50 gift card.',                                'gift_card',  280,  50.00, NULL),
  ('lunch_on_us', 'Lunch on the company', 'Catered or paid-for lunch on your next shift.', 'lunch',      80,  20.00, NULL),
  ('pto_1h',      'Extra PTO — 1 hour',  '1 hour added to your PTO balance.',             'pto_hours',  120,  NULL,  1.00),
  ('pto_4h',      'Extra PTO — half day','4 PTO hours.',                                  'pto_hours',  450,  NULL,  4.00),
  ('cash_50',     'Cash bonus — $50',    '$50 added as a bonus line on your next paycheck.', 'cash_bonus', 300, 50.00, NULL)
) AS w(slug, name, description, reward_type, points_cost, cash_value, pto_hours)
WHERE t.slug = 'cummin'
ON CONFLICT (tenant_id, slug) DO NOTHING;

COMMENT ON TABLE workforce_incentive_rules IS
  'Per-tenant rules that map workforce events to point awards. Editable via admin UI / agent.';
COMMENT ON TABLE workforce_incentive_ledger IS
  'Immutable accrual+redemption journal. Balance = SUM(points). Unique on source_event_id keeps it idempotent.';
COMMENT ON TABLE workforce_incentive_rewards IS
  'Reward catalog (gift card / PTO / lunch / cash bonus). Inactive rows kept for ledger history.';
COMMENT ON TABLE workforce_incentive_redemptions IS
  'Employee → admin approval queue. Status: pending|approved|fulfilled|rejected|cancelled.';
