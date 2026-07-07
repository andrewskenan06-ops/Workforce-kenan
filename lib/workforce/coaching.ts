// Coaching sessions — running 1:1 log between a manager and an employee.
//
// AI-native: on save, optionally generate an ai_summary and ai_followups
// (list of items to check on at the next session). Manager can prompt the
// AI to draft the agenda from recent data (briefings missed, cases open,
// goals at risk, attendance).

import { sql } from '@/lib/db';
import { callAnthropic } from '@/lib/anthropic/client';

export interface CoachingSession {
  id: number;
  tenant_id: string;
  employee_id: number;
  manager_id: number;
  session_date: string;
  session_type: '1on1' | 'check_in' | 'post_incident' | 'performance';
  duration_min: number | null;
  agenda: string | null;
  notes: string | null;
  action_items: Array<{ text: string; due?: string; status?: string; owner?: number }>;
  employee_comments: string | null;
  is_private: boolean;
  ai_summary: string | null;
  ai_followups: Array<{ text: string; reason?: string }> | null;
  ai_metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export async function createSession(
  tenantId: string,
  input: {
    employee_id: number;
    manager_id: number;
    session_date: string;
    session_type?: CoachingSession['session_type'];
    duration_min?: number;
    agenda?: string;
    notes?: string;
    action_items?: CoachingSession['action_items'];
    is_private?: boolean;
    ai_analyze?: boolean;
  }
): Promise<CoachingSession> {
  let aiSummary: string | null = null;
  let aiFollowups: CoachingSession['ai_followups'] = null;
  let aiMeta: Record<string, unknown> = {};

  if (input.ai_analyze && (input.notes || input.agenda)) {
    try {
      const result = await callAnthropic({
        feature: 'workforce.coaching_analyze',
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 400,
        temperature: 0.3,
        system: `You summarize a 1:1 coaching session between a manager and an employee. Output strict JSON:
{
  "summary": "2-3 sentence neutral summary",
  "followups": [{"text": "thing to check on next session", "reason": "why"}]
}`,
        messages: [{
          role: 'user',
          content: `Agenda: ${input.agenda ?? '(none)'}
Notes: ${input.notes ?? '(none)'}
Action items: ${JSON.stringify(input.action_items ?? [])}`,
        }],
        tenantId,
      });
      const m = result.text.match(/\{[\s\S]*\}/);
      const parsed = JSON.parse(m?.[0] ?? result.text) as {
        summary: string;
        followups: Array<{ text: string; reason?: string }>;
      };
      aiSummary = parsed.summary;
      aiFollowups = parsed.followups;
      aiMeta = { model: 'claude-haiku-4-5', cost_usd: result.cost_usd };
    } catch {
      // ignore
    }
  }

  const rows = (await sql`
    INSERT INTO workforce_coaching_sessions (
      tenant_id, employee_id, manager_id, session_date, session_type, duration_min,
      agenda, notes, action_items, is_private,
      ai_summary, ai_followups, ai_metadata
    ) VALUES (
      ${tenantId}, ${input.employee_id}, ${input.manager_id}, ${input.session_date},
      ${input.session_type ?? '1on1'}, ${input.duration_min ?? null},
      ${input.agenda ?? null}, ${input.notes ?? null},
      ${JSON.stringify(input.action_items ?? [])}, ${input.is_private ?? false},
      ${aiSummary}, ${aiFollowups ? JSON.stringify(aiFollowups) : null}, ${JSON.stringify(aiMeta)}
    )
    RETURNING *
  `) as unknown as CoachingSession[];
  return rows[0];
}

export async function updateSession(
  tenantId: string,
  sessionId: number,
  patch: Partial<Omit<CoachingSession, 'id' | 'tenant_id' | 'created_at' | 'updated_at'>>
): Promise<CoachingSession> {
  const rows = (await sql`
    UPDATE workforce_coaching_sessions SET
      agenda = COALESCE(${patch.agenda ?? null}, agenda),
      notes = COALESCE(${patch.notes ?? null}, notes),
      employee_comments = COALESCE(${patch.employee_comments ?? null}, employee_comments),
      action_items = COALESCE(${patch.action_items ? JSON.stringify(patch.action_items) : null}::jsonb, action_items),
      duration_min = COALESCE(${patch.duration_min ?? null}, duration_min),
      updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${sessionId}
    RETURNING *
  `) as unknown as CoachingSession[];
  return rows[0];
}

export async function listSessions(
  tenantId: string,
  opts: { employee_id?: number; manager_id?: number; since?: string; limit?: number } = {}
): Promise<Array<CoachingSession & { employee_name: string; manager_name: string }>> {
  const limit = opts.limit ?? 50;

  if (opts.employee_id) {
    return (await sql`
      SELECT s.*, (e.first_name || ' ' || e.last_name) AS employee_name,
        (m.first_name || ' ' || m.last_name) AS manager_name
      FROM workforce_coaching_sessions s
      JOIN workforce_employees e ON e.id = s.employee_id
      JOIN workforce_employees m ON m.id = s.manager_id
      WHERE s.tenant_id = ${tenantId} AND s.employee_id = ${opts.employee_id}
      ORDER BY s.session_date DESC LIMIT ${limit}
    `) as unknown as Array<CoachingSession & { employee_name: string; manager_name: string }>;
  }
  if (opts.manager_id) {
    return (await sql`
      SELECT s.*, (e.first_name || ' ' || e.last_name) AS employee_name,
        (m.first_name || ' ' || m.last_name) AS manager_name
      FROM workforce_coaching_sessions s
      JOIN workforce_employees e ON e.id = s.employee_id
      JOIN workforce_employees m ON m.id = s.manager_id
      WHERE s.tenant_id = ${tenantId} AND s.manager_id = ${opts.manager_id}
      ORDER BY s.session_date DESC LIMIT ${limit}
    `) as unknown as Array<CoachingSession & { employee_name: string; manager_name: string }>;
  }
  return (await sql`
    SELECT s.*, (e.first_name || ' ' || e.last_name) AS employee_name,
      (m.first_name || ' ' || m.last_name) AS manager_name
    FROM workforce_coaching_sessions s
    JOIN workforce_employees e ON e.id = s.employee_id
    JOIN workforce_employees m ON m.id = s.manager_id
    WHERE s.tenant_id = ${tenantId}
    ORDER BY s.session_date DESC LIMIT ${limit}
  `) as unknown as Array<CoachingSession & { employee_name: string; manager_name: string }>;
}

/**
 * Generate a suggested agenda for an upcoming 1:1 based on recent data:
 *   - briefings missed or failed
 *   - open cases
 *   - goals at risk
 *   - attendance anomalies
 *   - last session's follow-ups
 */
export async function generateAgenda(
  tenantId: string,
  employeeId: number
): Promise<{ agenda: string; inputs: Record<string, unknown> }> {
  const [emp, missed, openCases, riskGoals, lastSession] = await Promise.all([
    sql`SELECT first_name, last_name, employee_number FROM workforce_employees WHERE tenant_id = ${tenantId} AND id = ${employeeId} LIMIT 1`,
    sql`
      SELECT b.title, b.scheduled_date, bc.interaction_passed
      FROM workforce_briefings b
      LEFT JOIN workforce_briefing_completions bc
        ON bc.briefing_id = b.id AND bc.employee_id = ${employeeId} AND bc.tenant_id = b.tenant_id
      WHERE b.tenant_id = ${tenantId} AND b.status = 'published'
        AND b.scheduled_date >= CURRENT_DATE - INTERVAL '30 days'
        AND (bc.interaction_passed IS NULL OR bc.interaction_passed = false)
      ORDER BY b.scheduled_date DESC LIMIT 10
    `,
    sql`SELECT title, severity, status, created_at FROM workforce_cases
        WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId} AND status IN ('open','in_progress')
        ORDER BY created_at DESC LIMIT 5`,
    sql`SELECT title, status, progress_pct, target_date, ai_risk_score FROM workforce_employee_goals
        WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId}
          AND status IN ('active','at_risk') ORDER BY ai_risk_score DESC NULLS LAST LIMIT 5`,
    sql`SELECT ai_followups, session_date FROM workforce_coaching_sessions
        WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId}
        ORDER BY session_date DESC LIMIT 1`,
  ]);

  const inputs = {
    employee: (emp as any)[0],
    missed_briefings: missed,
    open_cases: openCases,
    at_risk_goals: riskGoals,
    last_session_followups: (lastSession as any)[0]?.ai_followups ?? [],
  };

  const result = await callAnthropic({
    feature: 'workforce.coaching_agenda',
    model: 'claude-sonnet-4-6-20250514',
    max_tokens: 500,
    temperature: 0.4,
    system: `Generate a short 1:1 coaching agenda for a supervisor based on an employee's recent data. Be specific. Tone: supportive but direct. Output a plain text agenda with 3-5 bullet points.`,
    messages: [{ role: 'user', content: JSON.stringify(inputs) }],
    tenantId,
  });

  return { agenda: result.text, inputs };
}
