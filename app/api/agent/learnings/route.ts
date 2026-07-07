// /api/agent/learnings — pattern detector that reads the
// agent_action_log and surfaces "you keep doing X" candidates the
// user can adopt as rules. Module-aware: pass ?module=landed_cost
// to scope; otherwise returns top patterns across every module.
//
// The detector groups log entries by (action, feature signature)
// and counts repeats. A "feature signature" is a deterministic
// stringification of the discriminating fields the module logged —
// the module decides what to log, the detector treats it as opaque.
//
// Threshold: 3+ same-action repeats with no contradictory reversal
// in the window. Tunable via ?threshold=N. Reversals subtract from
// the count so a pattern the user has explicitly undone fades.
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

interface LogRow {
  module: string;
  entity_type: string;
  action: string;
  features: Record<string, unknown>;
  outcome: string;
  count: number;
  reverted_count: number;
  last_seen: string;
  sample_entity_ids: string[];
}

/**
 * Stable signature for a feature blob. Sorted keys, stringified
 * values. Same shape → same signature → groupable by the detector.
 * Module-specific feature schemas don't need to coordinate; we just
 * group on whatever they wrote.
 */
function signature(features: Record<string, unknown>): string {
  const keys = Object.keys(features).sort();
  return keys.map(k => `${k}=${JSON.stringify(features[k])}`).join('|');
}

export async function GET(request: NextRequest) {
  const startTime = Date.now();
  try {
    const { searchParams } = new URL(request.url);
    const module = searchParams.get('module');
    const threshold = Math.max(2, parseInt(searchParams.get('threshold') || '3', 10));
    const lookbackDays = parseInt(searchParams.get('lookback_days') || '180', 10);

    const params: (string | number)[] = [lookbackDays];
    let where = `created_at >= NOW() - ($1 || ' days')::interval`;
    if (module) {
      params.push(module);
      where += ` AND module = $${params.length}`;
    }

    // Pull every log row in the window. We aggregate client-side by
    // feature signature because Postgres can't easily group on a
    // hash of a JSONB; for the volumes we'll see (thousands, not
    // millions) the in-memory grouping is fine.
    const { rows } = await pool.query<{
      module: string;
      entity_type: string;
      action: string;
      features: Record<string, unknown>;
      outcome: string;
      entity_id: string | null;
      created_at: string;
    }>(
      `SELECT module, entity_type, action, features, outcome,
              entity_id, created_at::text
       FROM agent_action_log
       WHERE ${where}
       ORDER BY created_at DESC
       LIMIT 5000`,
      params
    );

    // Group by (module, action, feature signature).
    const groups = new Map<string, LogRow>();
    for (const r of rows) {
      const sig = signature(r.features || {});
      const key = `${r.module}|${r.action}|${sig}`;
      const g = groups.get(key);
      if (g) {
        if (r.outcome === 'reverted') g.reverted_count++;
        else g.count++;
        if (r.created_at > g.last_seen) g.last_seen = r.created_at;
        if (r.entity_id && g.sample_entity_ids.length < 5 && !g.sample_entity_ids.includes(r.entity_id)) {
          g.sample_entity_ids.push(r.entity_id);
        }
      } else {
        groups.set(key, {
          module: r.module,
          entity_type: r.entity_type,
          action: r.action,
          features: r.features || {},
          outcome: r.outcome,
          count: r.outcome === 'reverted' ? 0 : 1,
          reverted_count: r.outcome === 'reverted' ? 1 : 0,
          last_seen: r.created_at,
          sample_entity_ids: r.entity_id ? [r.entity_id] : [],
        });
      }
    }

    // Filter by threshold (net of reversals) and rank by net count.
    const candidates = Array.from(groups.values())
      .map(g => ({ ...g, net: g.count - g.reverted_count }))
      .filter(g => g.net >= threshold)
      .sort((a, b) => b.net - a.net)
      .slice(0, 25);

    return NextResponse.json({
      success: true,
      module: module || 'all',
      threshold,
      candidates,
      total_actions: rows.length,
      executionTimeMs: Date.now() - startTime,
    });
  } catch (err: unknown) {
    console.error('[agent/learnings]', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
