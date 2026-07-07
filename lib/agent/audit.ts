// agent_audit_log helper — best-effort, never throws.
//
// Every tool the agent invokes goes through logToolCall. The audit row
// captures who, when, what tool, what input, what came back, and how the
// decision was made (auto-executed read, approved write, denied write,
// or error). This is the compliance trail for productization.

import { sql } from '@/lib/db';

export interface AuditEntry {
  tenant_id: string;
  session_id: number | null;
  user_id: number | null;
  tool_name: string;
  module: string;
  decision: 'auto' | 'approved' | 'denied' | 'error';
  input: unknown;
  output_summary: string | null;
  duration_ms: number;
  error: string | null;
}

export async function logToolCall(entry: AuditEntry): Promise<void> {
  try {
    await sql`
      INSERT INTO agent_audit_log (
        tenant_id, session_id, user_id, tool_name, module,
        decision, input, output_summary, duration_ms, error
      ) VALUES (
        ${entry.tenant_id},
        ${entry.session_id},
        ${entry.user_id},
        ${entry.tool_name},
        ${entry.module},
        ${entry.decision},
        ${entry.input == null ? null : JSON.stringify(entry.input)},
        ${entry.output_summary},
        ${entry.duration_ms},
        ${entry.error}
      )
    `;
  } catch (err) {
    console.error(
      '[agent_audit_log] insert failed:',
      err instanceof Error ? err.message : err
    );
  }
}

/** Cap any output for log readability — we don't store the full tool result. */
export function summarizeOutput(out: unknown): string {
  if (out == null) return 'null';
  if (typeof out === 'string') return out.slice(0, 500);
  try {
    const json = JSON.stringify(out);
    if (json.length <= 500) return json;
    if (typeof out === 'object' && out !== null && 'count' in out) {
      const count = (out as { count: unknown }).count;
      return `count=${count} ${json.slice(0, 460)}…`;
    }
    return json.slice(0, 480) + '…';
  } catch {
    return '[unserializable]';
  }
}
