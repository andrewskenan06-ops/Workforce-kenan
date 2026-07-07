-- AI usage log — one row per Anthropic API call.
-- Captures token counts + computed cost so the admin UI and future
-- per-tenant billing can attribute spend by feature, model, and user.
--
-- tenant_id is nullable so cron-style routes that have no auth context
-- can still log calls; we backfill when tenant scoping lands on each route.

CREATE TABLE IF NOT EXISTS ai_usage_log (
  id                  BIGSERIAL PRIMARY KEY,
  tenant_id           UUID REFERENCES tenants(id) ON DELETE CASCADE,
  user_id             INTEGER REFERENCES users(id) ON DELETE SET NULL,
  feature             VARCHAR(80) NOT NULL,
  model               VARCHAR(80) NOT NULL,
  input_tokens        INTEGER NOT NULL DEFAULT 0,
  output_tokens       INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens   INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens  INTEGER NOT NULL DEFAULT 0,
  cost_usd            NUMERIC(12,6) NOT NULL DEFAULT 0,
  duration_ms         INTEGER,
  status              VARCHAR(20) NOT NULL DEFAULT 'success',
  error               TEXT,
  metadata            JSONB,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_usage_tenant_date    ON ai_usage_log(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_usage_tenant_feature ON ai_usage_log(tenant_id, feature, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_usage_tenant_model   ON ai_usage_log(tenant_id, model, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_usage_created_at     ON ai_usage_log(created_at DESC);
