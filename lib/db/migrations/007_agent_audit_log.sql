-- Agent audit log + chat sessions for the CAO back-office agent.
--
-- agent_chat_sessions: one row per agentic conversation. Origin distinguishes
--   interactive chat (a human in the UI) from cron jobs and email-triggered
--   runs that we'll add later. Token + cost totals are rolled up here so the
--   admin UI can show "today CAO ran 47 sessions and spent $3.21".
--
-- agent_audit_log: one row per tool call. Captures tenant + user + tool name +
--   the input the agent passed + a short summary of what came back + the
--   decision (auto vs approved vs denied vs error). This is the compliance
--   trail for productization — every action the agent takes is attributable.
--
-- Both tables are tenant-scoped. Agents are gated by the 'agent' tenant
-- module so a tenant can opt out entirely.

CREATE TABLE IF NOT EXISTS agent_chat_sessions (
  id                    BIGSERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id               INTEGER REFERENCES users(id) ON DELETE SET NULL,
  origin                VARCHAR(40) NOT NULL,
  registry_version      VARCHAR(40),
  title                 TEXT,
  status                VARCHAR(20) NOT NULL DEFAULT 'open',
  total_input_tokens    INTEGER NOT NULL DEFAULT 0,
  total_output_tokens   INTEGER NOT NULL DEFAULT 0,
  total_cost_usd        NUMERIC(12,6) NOT NULL DEFAULT 0,
  metadata              JSONB,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agent_chat_sessions_tenant_created
  ON agent_chat_sessions(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_chat_sessions_user
  ON agent_chat_sessions(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS agent_audit_log (
  id              BIGSERIAL PRIMARY KEY,
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  session_id      BIGINT REFERENCES agent_chat_sessions(id) ON DELETE CASCADE,
  user_id         INTEGER REFERENCES users(id) ON DELETE SET NULL,
  tool_name       VARCHAR(80) NOT NULL,
  module          VARCHAR(40) NOT NULL,
  decision        VARCHAR(20) NOT NULL DEFAULT 'auto',
  input           JSONB,
  output_summary  TEXT,
  duration_ms     INTEGER,
  error           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agent_audit_tenant_created
  ON agent_audit_log(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_audit_session
  ON agent_audit_log(session_id, created_at);
CREATE INDEX IF NOT EXISTS idx_agent_audit_tenant_tool
  ON agent_audit_log(tenant_id, tool_name, created_at DESC);
