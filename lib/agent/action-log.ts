// lib/agent/action-log.ts — project-wide "every action is training data"
// infrastructure. Any mutation endpoint anywhere in the app calls
// `logAction()` once per state change; the logger silently captures
// the action + a feature snapshot so the agent can later detect
// patterns and propose rules.
//
// Design contract (READ THIS BEFORE WIRING NEW MODULES):
//
//   1. logAction() NEVER throws. Every error is swallowed and logged
//      to console.error. Mutation endpoints must NOT depend on the
//      log call succeeding — calling logAction is purely additive.
//
//   2. logAction() does not block the response. Endpoints can `await`
//      it for ordering, but they shouldn't fail their own request if
//      the log call fails (it can't fail anyway — see #1).
//
//   3. Schema is auto-created on first call (lazy, idempotent). No
//      migration step required when wiring a new module.
//
//   4. `features` is an arbitrary JSON blob — stash whatever the
//      module's pattern detector cares about. The shape is
//      module-specific; the detector lives next to the module.
//
//   5. `module` and `entity_type` are free-form strings. Convention:
//      module = the surface area ("bank_recon", "landed_cost",
//      "po_verify", etc.); entity_type = the record being acted on
//      ("item_receipt", "bank_row", "po_line", etc.).
//
//   6. `outcome` defaults to 'success'. Pass 'reverted' when the user
//      undoes an earlier action — that's a strong negative training
//      signal that the pattern detector should weigh heavily.
//
// The agent_learnings endpoint reads this table. Keep it lean —
// don't dump entire records into `features`, just the discriminating
// fields the detector needs to group on.

import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const SETUP_SQL = `
CREATE TABLE IF NOT EXISTS agent_action_log (
  id              BIGSERIAL PRIMARY KEY,
  module          TEXT NOT NULL,
  entity_type     TEXT NOT NULL,
  entity_id       TEXT,
  action          TEXT NOT NULL,
  features        JSONB NOT NULL DEFAULT '{}'::jsonb,
  payload         JSONB,
  outcome         TEXT NOT NULL DEFAULT 'success',
  user_label      TEXT,
  source          TEXT NOT NULL DEFAULT 'human',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agent_action_log_module
  ON agent_action_log (module, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_agent_action_log_module_action
  ON agent_action_log (module, action, created_at DESC);

-- GIN index lets pattern detectors filter by feature key/value
-- without a full scan once the log grows.
CREATE INDEX IF NOT EXISTS idx_agent_action_log_features
  ON agent_action_log USING GIN (features);
`;

let setupRan = false;
async function ensureSchema(): Promise<void> {
  if (setupRan) return;
  try {
    await pool.query(SETUP_SQL);
    setupRan = true;
  } catch (err) {
    console.error('[action-log] schema setup failed:', err);
    // Don't set setupRan — let the next call retry. Upstream callers
    // are protected by their own try/catch in logAction.
  }
}

export interface LogActionInput {
  /** Surface area: "bank_recon" | "landed_cost" | "po_verify" | etc. */
  module: string;
  /** Record kind: "item_receipt" | "bank_row" | "po_line" | etc. */
  entity_type: string;
  /** Stable identifier for the row being acted on (NS internal_id is ideal). */
  entity_id?: string | number | null;
  /** What was done: "set_landed_cost" | "clear_landed_cost" | "match" | etc. */
  action: string;
  /** Discriminating fields the pattern detector groups on. Module-specific. */
  features?: Record<string, unknown>;
  /** Full action payload for audit. Pattern detector usually ignores this. */
  payload?: Record<string, unknown>;
  /** "success" (default) | "reverted" | "failed". 'reverted' = strong negative signal. */
  outcome?: 'success' | 'reverted' | 'failed';
  /** Who took the action. Default: 'user' (until we wire real auth). */
  user_label?: string;
  /** "human" (default) | "agent" | "rule" | "cron". Lets us measure
   *  what fraction of work is human vs automated over time. */
  source?: 'human' | 'agent' | 'rule' | 'cron';
}

/**
 * Log a single action. Never throws. Safe to call from anywhere.
 * Returns true on successful write, false otherwise — callers
 * generally ignore the return value.
 */
export async function logAction(input: LogActionInput): Promise<boolean> {
  try {
    await ensureSchema();
    await pool.query(
      `INSERT INTO agent_action_log (
         module, entity_type, entity_id, action, features, payload,
         outcome, user_label, source
       ) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9)`,
      [
        input.module,
        input.entity_type,
        input.entity_id != null ? String(input.entity_id) : null,
        input.action,
        JSON.stringify(input.features || {}),
        input.payload ? JSON.stringify(input.payload) : null,
        input.outcome || 'success',
        input.user_label || 'user',
        input.source || 'human',
      ]
    );
    return true;
  } catch (err) {
    console.error('[action-log] write failed (non-fatal):', err);
    return false;
  }
}

/**
 * Convenience: log an outcome update on a previously-logged action.
 * Used when the user reverts/undoes — the original row stays as
 * a record of what happened, and a new row records the reversal so
 * the detector sees the correction.
 */
export async function logReversal(input: Omit<LogActionInput, 'outcome'>): Promise<boolean> {
  return logAction({ ...input, outcome: 'reverted' });
}
