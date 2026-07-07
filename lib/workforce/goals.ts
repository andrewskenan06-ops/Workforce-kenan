// SMART goals per employee.
//
// A goal has a measurable target (value + unit + source). Sources like
// "briefings" or "incidents" are auto-tracked: we re-read the underlying
// data and update current_value without the employee/manager doing anything.
//
// AI: on save, optionally generate an ai_risk_score + assessment based on
// trajectory to target_date. Re-runs on every check-in.

import { sql } from '@/lib/db';
import { callAnthropic } from '@/lib/anthropic/client';

export type GoalStatus = 'draft' | 'active' | 'at_risk' | 'achieved' | 'missed' | 'cancelled';
export type GoalSource = 'briefings' | 'incidents' | 'attendance' | 'sales' | 'manual' | 'ai_assessed';

export interface EmployeeGoal {
  id: number;
  tenant_id: string;
  employee_id: number;
  title: string;
  description: string | null;
  category: string | null;
  target_metric: string | null;
  target_value: number | null;
  current_value: number | null;
  unit: string | null;
  measurement_source: GoalSource | null;
  start_date: string;
  target_date: string;
  cadence: 'weekly' | 'biweekly' | 'monthly' | 'quarterly';
  status: GoalStatus;
  progress_pct: number;
  last_checkin_at: string | null;
  manager_id: number | null;
  review_cycle_id: number | null;
  parent_goal_id: number | null;
  ai_suggested: boolean;
  ai_auto_track: boolean;
  ai_risk_score: number | null;
  ai_last_assessment: Record<string, unknown> | null;
  ai_metadata: Record<string, unknown>;
  custom_fields: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export async function createGoal(
  tenantId: string,
  input: {
    employee_id: number;
    title: string;
    description?: string;
    category?: string;
    target_metric?: string;
    target_value?: number;
    unit?: string;
    measurement_source?: GoalSource;
    start_date: string;
    target_date: string;
    cadence?: EmployeeGoal['cadence'];
    manager_id?: number;
    review_cycle_id?: number;
    parent_goal_id?: number;
    ai_auto_track?: boolean;
  }
): Promise<EmployeeGoal> {
  const rows = (await sql`
    INSERT INTO workforce_employee_goals (
      tenant_id, employee_id, title, description, category,
      target_metric, target_value, unit, measurement_source,
      start_date, target_date, cadence,
      manager_id, review_cycle_id, parent_goal_id,
      ai_auto_track, status
    ) VALUES (
      ${tenantId}, ${input.employee_id}, ${input.title}, ${input.description ?? null},
      ${input.category ?? null},
      ${input.target_metric ?? null}, ${input.target_value ?? null}, ${input.unit ?? null},
      ${input.measurement_source ?? 'manual'},
      ${input.start_date}, ${input.target_date}, ${input.cadence ?? 'monthly'},
      ${input.manager_id ?? null}, ${input.review_cycle_id ?? null}, ${input.parent_goal_id ?? null},
      ${input.ai_auto_track ?? false}, 'active'
    )
    RETURNING *
  `) as unknown as EmployeeGoal[];
  return rows[0];
}

export async function addCheckin(
  tenantId: string,
  goalId: number,
  input: { new_value?: number; status_note?: string; blockers?: string; ai_analyze?: boolean }
): Promise<{ goal: EmployeeGoal; risk_score: number | null }> {
  const goalRows = (await sql`
    SELECT * FROM workforce_employee_goals
    WHERE tenant_id = ${tenantId} AND id = ${goalId}
    LIMIT 1
  `) as unknown as EmployeeGoal[];
  if (!goalRows[0]) throw new Error(`Goal ${goalId} not found`);
  const goal = goalRows[0];

  const newVal = input.new_value ?? goal.current_value ?? 0;
  const target = goal.target_value ?? 0;
  const pct = target > 0 ? Math.min(100, Math.max(0, Math.round((newVal / target) * 100))) : goal.progress_pct;

  // AI risk
  let riskScore: number | null = goal.ai_risk_score;
  let aiAssessment: Record<string, unknown> | null = goal.ai_last_assessment;
  if (input.ai_analyze) {
    try {
      const daysRemaining = Math.max(
        0,
        Math.round((new Date(goal.target_date).getTime() - Date.now()) / 86_400_000)
      );
      const daysElapsed = Math.max(
        1,
        Math.round((Date.now() - new Date(goal.start_date).getTime()) / 86_400_000)
      );
      const result = await callAnthropic({
        feature: 'workforce.goal_risk',
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 300,
        temperature: 0.2,
        system: `Score a SMART goal's risk of being missed. Output strict JSON:
{
  "risk_score": 0.35,
  "assessment": "short explanation",
  "suggested_actions": ["..."]
}`,
        messages: [{
          role: 'user',
          content: `Goal: ${goal.title}
Target: ${target} ${goal.unit ?? ''} by ${goal.target_date}
Current: ${newVal} ${goal.unit ?? ''}
Days elapsed: ${daysElapsed}, days remaining: ${daysRemaining}
Progress %: ${pct}
Latest note: ${input.status_note ?? '(none)'}
Blockers: ${input.blockers ?? '(none)'}`,
        }],
        tenantId,
      });
      const m = result.text.match(/\{[\s\S]*\}/);
      const parsed = JSON.parse(m?.[0] ?? result.text) as {
        risk_score: number;
        assessment: string;
        suggested_actions: string[];
      };
      riskScore = parsed.risk_score;
      aiAssessment = parsed;
    } catch {
      // ignore
    }
  }

  await sql`
    INSERT INTO workforce_goal_checkins (
      tenant_id, goal_id, employee_id, checkin_date,
      new_value, progress_pct, status_note, blockers,
      ai_generated, ai_risk_change
    ) VALUES (
      ${tenantId}, ${goalId}, ${goal.employee_id}, CURRENT_DATE,
      ${newVal}, ${pct}, ${input.status_note ?? null}, ${input.blockers ?? null},
      ${!!input.ai_analyze},
      ${riskScore != null && goal.ai_risk_score != null ? riskScore - goal.ai_risk_score : null}
    )
  `;

  const newStatus: GoalStatus = riskScore != null && riskScore >= 0.6 ? 'at_risk' : goal.status;
  const updated = (await sql`
    UPDATE workforce_employee_goals SET
      current_value = ${newVal},
      progress_pct = ${pct},
      last_checkin_at = NOW(),
      ai_risk_score = ${riskScore},
      ai_last_assessment = ${aiAssessment ? JSON.stringify(aiAssessment) : null}::jsonb,
      status = ${newStatus},
      updated_at = NOW()
    WHERE id = ${goalId}
    RETURNING *
  `) as unknown as EmployeeGoal[];

  return { goal: updated[0], risk_score: riskScore };
}

/** Auto-track goals whose measurement_source is derivable. Call nightly. */
export async function autoTrackGoals(tenantId: string): Promise<Array<{ goal_id: number; new_value: number }>> {
  const goals = (await sql`
    SELECT id, employee_id, measurement_source, target_metric, start_date
    FROM workforce_employee_goals
    WHERE tenant_id = ${tenantId}
      AND status IN ('active', 'at_risk')
      AND ai_auto_track = true
      AND measurement_source IN ('briefings', 'incidents', 'attendance')
  `) as unknown as Array<{
    id: number;
    employee_id: number;
    measurement_source: GoalSource;
    target_metric: string | null;
    start_date: string;
  }>;

  const results: Array<{ goal_id: number; new_value: number }> = [];
  for (const g of goals) {
    let newValue = 0;
    if (g.measurement_source === 'briefings') {
      const r = (await sql`
        SELECT COUNT(*)::int AS n FROM workforce_briefing_completions
        WHERE tenant_id = ${tenantId} AND employee_id = ${g.employee_id}
          AND interaction_passed = true AND completed_at >= ${g.start_date}
      `) as unknown as Array<{ n: number }>;
      newValue = r[0].n;
    } else if (g.measurement_source === 'incidents') {
      const r = (await sql`
        SELECT COUNT(*)::int AS n FROM workforce_safety_incidents
        WHERE tenant_id = ${tenantId} AND occurred_at >= ${g.start_date}
          AND involved_employee_ids @> ${JSON.stringify([g.employee_id])}::jsonb
      `) as unknown as Array<{ n: number }>;
      newValue = r[0].n;
    } else if (g.measurement_source === 'attendance') {
      const r = (await sql`
        SELECT COUNT(DISTINCT event_time::date)::int AS n FROM workforce_clock_events
        WHERE tenant_id = ${tenantId} AND employee_id = ${g.employee_id}
          AND event_type = 'clock_in' AND event_time >= ${g.start_date}
      `) as unknown as Array<{ n: number }>;
      newValue = r[0].n;
    }
    await addCheckin(tenantId, g.id, { new_value: newValue, status_note: 'auto-tracked', ai_analyze: true });
    results.push({ goal_id: g.id, new_value: newValue });
  }
  return results;
}

export async function listGoals(
  tenantId: string,
  opts: { employee_id?: number; status?: GoalStatus; limit?: number } = {}
): Promise<Array<EmployeeGoal & { employee_name: string }>> {
  const limit = opts.limit ?? 100;
  if (opts.employee_id) {
    return (await sql`
      SELECT g.*, (e.first_name || ' ' || e.last_name) AS employee_name
      FROM workforce_employee_goals g
      JOIN workforce_employees e ON e.id = g.employee_id
      WHERE g.tenant_id = ${tenantId} AND g.employee_id = ${opts.employee_id}
      ORDER BY g.target_date ASC LIMIT ${limit}
    `) as unknown as Array<EmployeeGoal & { employee_name: string }>;
  }
  if (opts.status) {
    return (await sql`
      SELECT g.*, (e.first_name || ' ' || e.last_name) AS employee_name
      FROM workforce_employee_goals g
      JOIN workforce_employees e ON e.id = g.employee_id
      WHERE g.tenant_id = ${tenantId} AND g.status = ${opts.status}
      ORDER BY g.ai_risk_score DESC NULLS LAST, g.target_date ASC LIMIT ${limit}
    `) as unknown as Array<EmployeeGoal & { employee_name: string }>;
  }
  return (await sql`
    SELECT g.*, (e.first_name || ' ' || e.last_name) AS employee_name
    FROM workforce_employee_goals g
    JOIN workforce_employees e ON e.id = g.employee_id
    WHERE g.tenant_id = ${tenantId}
    ORDER BY g.target_date ASC LIMIT ${limit}
  `) as unknown as Array<EmployeeGoal & { employee_name: string }>;
}
