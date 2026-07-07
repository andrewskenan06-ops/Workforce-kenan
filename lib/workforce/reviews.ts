// Review cycles + performance reviews.
//
// A review cycle (e.g. "2026-Q2") issues a review per employee in its
// audience, tied to a template. The review has:
//   - self_answers (employee fills in)
//   - manager_answers (reviewer fills in)
//   - peer_answers (optional 360)
//   - ai_draft_review (Claude drafts the manager's narrative from data)
//   - ai_summary { strengths, growth_areas, risk_flags, trend_vs_prior }

import { sql } from '@/lib/db';
import { callAnthropic } from '@/lib/anthropic/client';

const REVIEW_AI_MODEL = 'claude-sonnet-4-6-20250514';

export type CycleStatus = 'draft' | 'open' | 'closed' | 'archived';
export type CycleType = 'quarterly' | 'annual' | 'probationary' | 'custom';

export interface ReviewCycle {
  id: number;
  tenant_id: string;
  cycle_code: string;
  name: string;
  cycle_type: CycleType;
  period_start: string;
  period_end: string;
  self_review_due: string | null;
  manager_review_due: string | null;
  peer_review_due: string | null;
  calibration_date: string | null;
  published_at: string | null;
  target_audience: string;
  target_ids: number[] | null;
  template_id: number | null;
  status: CycleStatus;
  ai_draft_enabled: boolean;
  ai_metadata: Record<string, unknown>;
  created_by: number | null;
  created_at: string;
  updated_at: string;
}

export interface ReviewTemplate {
  id: number;
  tenant_id: string;
  code: string;
  name: string;
  description: string | null;
  template_type: string;
  sections: Array<{
    title: string;
    weight: number;
    questions: Array<{
      id: string;
      type: 'rating' | 'text' | 'multi';
      prompt: string;
      options?: string[];
      required?: boolean;
      ai_score_rubric?: string;
    }>;
  }>;
  include_self_review: boolean;
  include_peer_review: boolean;
  peer_min: number;
  peer_max: number;
  include_goal_review: boolean;
  is_active: boolean;
  ai_generated: boolean;
}

export async function createCycle(
  tenantId: string,
  input: Omit<ReviewCycle, 'id' | 'tenant_id' | 'status' | 'published_at' | 'ai_metadata' | 'created_at' | 'updated_at'> & {
    status?: CycleStatus;
  }
): Promise<ReviewCycle> {
  const rows = (await sql`
    INSERT INTO workforce_review_cycles (
      tenant_id, cycle_code, name, cycle_type,
      period_start, period_end,
      self_review_due, manager_review_due, peer_review_due, calibration_date,
      target_audience, target_ids, template_id, ai_draft_enabled,
      created_by, status
    ) VALUES (
      ${tenantId}, ${input.cycle_code}, ${input.name}, ${input.cycle_type},
      ${input.period_start}, ${input.period_end},
      ${input.self_review_due}, ${input.manager_review_due}, ${input.peer_review_due}, ${input.calibration_date},
      ${input.target_audience}, ${input.target_ids ? JSON.stringify(input.target_ids) : null},
      ${input.template_id}, ${input.ai_draft_enabled},
      ${input.created_by}, ${input.status ?? 'draft'}
    )
    RETURNING *
  `) as unknown as ReviewCycle[];
  return rows[0];
}

/** Open a cycle: creates one performance_review row per target employee. */
export async function openCycle(tenantId: string, cycleId: number): Promise<{ created: number }> {
  const cycleRows = (await sql`
    SELECT * FROM workforce_review_cycles
    WHERE tenant_id = ${tenantId} AND id = ${cycleId} LIMIT 1
  `) as unknown as ReviewCycle[];
  if (!cycleRows[0]) throw new Error('Cycle not found');
  const cycle = cycleRows[0];

  // Resolve audience
  let employeeIds: number[] = [];
  if (cycle.target_audience === 'all') {
    const rows = (await sql`
      SELECT id FROM workforce_employees WHERE tenant_id = ${tenantId} AND employment_status = 'active'
    `) as unknown as Array<{ id: number }>;
    employeeIds = rows.map((r) => r.id);
  } else if (cycle.target_audience === 'individual' && cycle.target_ids?.length) {
    employeeIds = cycle.target_ids;
  } else if (cycle.target_audience === 'department' && cycle.target_ids?.length) {
    const rows = (await sql`
      SELECT id FROM workforce_employees
      WHERE tenant_id = ${tenantId} AND employment_status = 'active'
        AND department_id = ANY(${cycle.target_ids}::int[])
    `) as unknown as Array<{ id: number }>;
    employeeIds = rows.map((r) => r.id);
  }

  let created = 0;
  for (const employeeId of employeeIds) {
    const empRows = (await sql`
      SELECT manager_id FROM workforce_employees WHERE tenant_id = ${tenantId} AND id = ${employeeId} LIMIT 1
    `) as unknown as Array<{ manager_id: number | null }>;
    const reviewerId = empRows[0]?.manager_id ?? employeeId;

    await sql`
      INSERT INTO workforce_performance_reviews (
        tenant_id, employee_id, reviewer_id,
        review_period, review_type, scheduled_date,
        cycle_id, template_id, status
      ) VALUES (
        ${tenantId}, ${employeeId}, ${reviewerId},
        ${cycle.cycle_code}, ${cycle.cycle_type}, ${cycle.manager_review_due},
        ${cycleId}, ${cycle.template_id}, 'scheduled'
      )
      ON CONFLICT DO NOTHING
    `;
    created++;
  }

  await sql`
    UPDATE workforce_review_cycles SET status = 'open', published_at = NOW(), updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${cycleId}
  `;
  return { created };
}

/**
 * Generate an AI draft review for a manager by pulling the employee's data
 * corpus (briefings completed, cases opened, goals status, attendance,
 * recognition received). Manager edits from the draft.
 */
export async function generateAiDraftReview(
  tenantId: string,
  reviewId: number
): Promise<{ draft: string; summary: Record<string, unknown>; cost_usd: number }> {
  const rows = (await sql`
    SELECT pr.*, e.first_name, e.last_name, e.employee_number, e.hire_date,
      p.title AS position_title, d.name AS department_name
    FROM workforce_performance_reviews pr
    JOIN workforce_employees e ON e.id = pr.employee_id
    LEFT JOIN workforce_positions p ON p.id = e.position_id
    LEFT JOIN workforce_departments d ON d.id = e.department_id
    WHERE pr.tenant_id = ${tenantId} AND pr.id = ${reviewId}
    LIMIT 1
  `) as unknown as Array<{
    id: number;
    employee_id: number;
    review_period: string;
    first_name: string;
    last_name: string;
    position_title: string | null;
    department_name: string | null;
    hire_date: string;
  }>;
  if (!rows[0]) throw new Error('Review not found');
  const r = rows[0];

  const [briefings, cases, goals, recognition, priorReview] = await Promise.all([
    sql`SELECT COUNT(*)::int AS passed,
        COUNT(*) FILTER (WHERE completed_at IS NULL)::int AS missed
      FROM workforce_briefing_completions
      WHERE tenant_id = ${tenantId} AND employee_id = ${r.employee_id}
        AND started_at >= NOW() - INTERVAL '1 year'`,
    sql`SELECT case_type, severity, title, resolution FROM workforce_cases
      WHERE tenant_id = ${tenantId} AND employee_id = ${r.employee_id}
        AND created_at >= NOW() - INTERVAL '1 year' ORDER BY created_at DESC LIMIT 20`,
    sql`SELECT title, status, progress_pct, ai_risk_score FROM workforce_employee_goals
      WHERE tenant_id = ${tenantId} AND employee_id = ${r.employee_id}
        AND target_date >= NOW() - INTERVAL '1 year' ORDER BY target_date DESC LIMIT 20`,
    sql`SELECT message, value, created_at FROM workforce_recognition
      WHERE tenant_id = ${tenantId} AND to_employee_id = ${r.employee_id}
        AND created_at >= NOW() - INTERVAL '1 year' ORDER BY created_at DESC LIMIT 10`,
    sql`SELECT overall_score, ai_summary FROM workforce_performance_reviews
      WHERE tenant_id = ${tenantId} AND employee_id = ${r.employee_id}
        AND status = 'completed' ORDER BY completed_at DESC NULLS LAST LIMIT 1`,
  ]);

  const corpus = {
    employee: { name: `${r.first_name} ${r.last_name}`, position: r.position_title, department: r.department_name, hire_date: r.hire_date },
    period: r.review_period,
    briefings: (briefings as any)[0],
    cases,
    goals,
    recognition,
    prior_review: (priorReview as any)[0] ?? null,
  };

  const result = await callAnthropic({
    feature: 'workforce.review_draft',
    model: REVIEW_AI_MODEL,
    max_tokens: 1800,
    temperature: 0.4,
    system: `You draft a balanced performance review narrative for a manager. Use only facts from the data provided; do NOT invent events. Structure:
1) Summary (2-3 sentences)
2) Strengths (3 bullets with evidence)
3) Growth areas (2-3 bullets with evidence)
4) Recommended goals for next period
5) Overall rating suggestion (1-5 with one-line justification)

Also output a JSON summary block at the end inside <summary> tags:
<summary>{"strengths":["..."],"growth_areas":["..."],"risk_flags":["..."],"trend_vs_prior":"improving|flat|declining|unknown"}</summary>`,
    messages: [{ role: 'user', content: JSON.stringify(corpus, null, 2) }],
    tenantId,
  });

  const text = result.text;
  let summary: Record<string, unknown> = {};
  const m = text.match(/<summary>([\s\S]*?)<\/summary>/);
  if (m) {
    try {
      summary = JSON.parse(m[1]);
    } catch {
      // ignore
    }
  }
  const draft = text.replace(/<summary>[\s\S]*?<\/summary>/, '').trim();

  await sql`
    UPDATE workforce_performance_reviews SET
      ai_draft_review = ${draft},
      ai_summary = ${JSON.stringify(summary)},
      ai_model = ${REVIEW_AI_MODEL},
      ai_draft_cost_usd = ${result.cost_usd},
      ai_reviewed_at = NOW(),
      updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${reviewId}
  `;

  return { draft, summary, cost_usd: result.cost_usd };
}

export async function createTemplate(
  tenantId: string,
  input: Omit<ReviewTemplate, 'id' | 'tenant_id'>
): Promise<ReviewTemplate> {
  const rows = (await sql`
    INSERT INTO workforce_review_templates (
      tenant_id, code, name, description, template_type,
      sections, include_self_review, include_peer_review,
      peer_min, peer_max, include_goal_review, is_active, ai_generated
    ) VALUES (
      ${tenantId}, ${input.code}, ${input.name}, ${input.description}, ${input.template_type},
      ${JSON.stringify(input.sections)},
      ${input.include_self_review}, ${input.include_peer_review},
      ${input.peer_min}, ${input.peer_max}, ${input.include_goal_review},
      ${input.is_active}, ${input.ai_generated}
    )
    RETURNING *
  `) as unknown as ReviewTemplate[];
  return rows[0];
}

export async function listCycles(tenantId: string): Promise<ReviewCycle[]> {
  return (await sql`
    SELECT * FROM workforce_review_cycles
    WHERE tenant_id = ${tenantId} ORDER BY period_end DESC
  `) as unknown as ReviewCycle[];
}

export async function listTemplates(tenantId: string): Promise<ReviewTemplate[]> {
  return (await sql`
    SELECT * FROM workforce_review_templates
    WHERE tenant_id = ${tenantId} AND is_active = true ORDER BY created_at DESC
  `) as unknown as ReviewTemplate[];
}

export async function listReviewsForCycle(
  tenantId: string,
  cycleId: number
): Promise<Array<{
  id: number;
  employee_id: number;
  employee_name: string;
  reviewer_id: number;
  reviewer_name: string;
  status: string;
  overall_score: number | null;
  ai_draft_review: string | null;
}>> {
  return (await sql`
    SELECT pr.id, pr.employee_id, pr.reviewer_id, pr.status, pr.overall_score, pr.ai_draft_review,
      (e.first_name || ' ' || e.last_name) AS employee_name,
      (r.first_name || ' ' || r.last_name) AS reviewer_name
    FROM workforce_performance_reviews pr
    JOIN workforce_employees e ON e.id = pr.employee_id
    JOIN workforce_employees r ON r.id = pr.reviewer_id
    WHERE pr.tenant_id = ${tenantId} AND pr.cycle_id = ${cycleId}
    ORDER BY e.last_name ASC
  `) as unknown as Array<{
    id: number;
    employee_id: number;
    employee_name: string;
    reviewer_id: number;
    reviewer_name: string;
    status: string;
    overall_score: number | null;
    ai_draft_review: string | null;
  }>;
}
