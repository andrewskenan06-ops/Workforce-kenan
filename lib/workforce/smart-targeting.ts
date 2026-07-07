// Smart gap-based briefing targeting.
//
// Instead of "everyone gets this briefing", we pick recipients based on:
//   - Role / department
//   - Last time they completed a briefing on this topic (knowledge graph)
//   - Current mastery score for relevant topics
//   - Due-for-review status (spaced repetition)
//   - Recent near-misses involving their department
//
// This is what Connecteam can't do because they don't own the operational
// data. We DO.

import { sql } from '@/lib/db';

export interface TargetingCriteria {
  /** Restrict to these departments (FK ids) */
  department_ids?: number[];
  /** Restrict to these positions (FK ids) */
  position_ids?: number[];
  /** Restrict to specific employees */
  employee_ids?: number[];
  /** Topic slugs to use for mastery-based filtering */
  topic_slugs?: string[];
  /** Only include employees with mastery_score below this for ANY of the topics */
  min_mastery_threshold?: number;
  /** Only include employees who haven't reviewed the topics in N days */
  stale_days?: number;
  /** Include employees whose topics are overdue per spaced repetition */
  overdue_only?: boolean;
  /** Include employees in departments that had an incident matching these topics recently */
  recent_incident_days?: number;
}

export interface TargetedEmployee {
  id: number;
  first_name: string;
  last_name: string;
  employee_number: string;
  department_id: number | null;
  position_id: number | null;
  reasons: string[];
}

/**
 * Resolve a targeting criteria to a concrete list of employees, with
 * reasons why each was included (for admin transparency).
 */
export async function resolveTargeting(
  tenantId: string,
  criteria: TargetingCriteria
): Promise<TargetedEmployee[]> {
  // Base set: active employees, optionally filtered by dept/position/ids
  const baseRows = (await sql`
    SELECT e.id, e.first_name, e.last_name, e.employee_number, e.department_id, e.position_id
    FROM workforce_employees e
    WHERE e.tenant_id = ${tenantId}
      AND e.employment_status = 'active'
      AND (${criteria.employee_ids?.length ? 'true' : 'false'}::boolean = false
           OR e.id = ANY(${criteria.employee_ids ?? []}::int[]))
      AND (${criteria.department_ids?.length ? 'true' : 'false'}::boolean = false
           OR e.department_id = ANY(${criteria.department_ids ?? []}::int[]))
      AND (${criteria.position_ids?.length ? 'true' : 'false'}::boolean = false
           OR e.position_id = ANY(${criteria.position_ids ?? []}::int[]))
  `) as unknown as Array<{
    id: number;
    first_name: string;
    last_name: string;
    employee_number: string;
    department_id: number | null;
    position_id: number | null;
  }>;

  const result: TargetedEmployee[] = baseRows.map((e) => ({ ...e, reasons: [] }));

  // Topic filters
  if (criteria.topic_slugs?.length) {
    const topicIds = (await sql`
      SELECT id, slug FROM workforce_knowledge_topics
      WHERE tenant_id = ${tenantId} AND slug = ANY(${criteria.topic_slugs}::text[])
    `) as unknown as Array<{ id: number; slug: string }>;

    const ids = topicIds.map((t) => t.id);
    if (ids.length) {
      const masteryRows = (await sql`
        SELECT tm.employee_id, kt.slug, tm.mastery_score, tm.last_reviewed_at, tm.next_review_due
        FROM workforce_topic_mastery tm
        JOIN workforce_knowledge_topics kt ON kt.id = tm.topic_id
        WHERE tm.tenant_id = ${tenantId} AND tm.topic_id = ANY(${ids}::int[])
      `) as unknown as Array<{
        employee_id: number;
        slug: string;
        mastery_score: number;
        last_reviewed_at: string | null;
        next_review_due: string | null;
      }>;

      const byEmp = new Map<number, Array<(typeof masteryRows)[0]>>();
      for (const r of masteryRows) {
        const arr = byEmp.get(r.employee_id) ?? [];
        arr.push(r);
        byEmp.set(r.employee_id, arr);
      }

      // Apply filters per employee
      const filtered: TargetedEmployee[] = [];
      for (const emp of result) {
        const mastery = byEmp.get(emp.id) ?? [];
        const reasons: string[] = [];

        if (criteria.min_mastery_threshold != null) {
          const weak = mastery.filter((m) => m.mastery_score < criteria.min_mastery_threshold!);
          if (weak.length) reasons.push(`weak on: ${weak.map((w) => w.slug).join(', ')}`);
          else if (mastery.length === 0) reasons.push(`never covered: ${criteria.topic_slugs.join(', ')}`);
          else continue; // filter out
        }

        if (criteria.stale_days != null) {
          const cutoff = Date.now() - criteria.stale_days * 86_400_000;
          const stale = mastery.filter(
            (m) => !m.last_reviewed_at || new Date(m.last_reviewed_at).getTime() < cutoff
          );
          const nonCovered = criteria.topic_slugs.filter((s) => !mastery.find((m) => m.slug === s));
          if (stale.length) reasons.push(`not reviewed in ${criteria.stale_days}d`);
          else if (nonCovered.length) reasons.push(`never covered: ${nonCovered.join(', ')}`);
          else continue;
        }

        if (criteria.overdue_only) {
          const overdue = mastery.filter(
            (m) => m.next_review_due && new Date(m.next_review_due).getTime() <= Date.now()
          );
          if (overdue.length) reasons.push(`due for review: ${overdue.map((o) => o.slug).join(', ')}`);
          else continue;
        }

        if (reasons.length || (!criteria.min_mastery_threshold && !criteria.stale_days && !criteria.overdue_only)) {
          filtered.push({ ...emp, reasons });
        }
      }
      result.splice(0, result.length, ...filtered);
    }
  }

  // Recent incidents in employee's department
  if (criteria.recent_incident_days != null) {
    const deptIds = Array.from(new Set(result.map((r) => r.department_id).filter((d): d is number => d != null)));
    if (deptIds.length) {
      const since = new Date(Date.now() - criteria.recent_incident_days * 86_400_000).toISOString();
      const hits = (await sql`
        SELECT DISTINCT department_id
        FROM workforce_safety_incidents
        WHERE tenant_id = ${tenantId} AND department_id = ANY(${deptIds}::int[]) AND occurred_at >= ${since}
      `) as unknown as Array<{ department_id: number }>;
      const hitDepts = new Set(hits.map((h) => h.department_id));
      for (const emp of result) {
        if (emp.department_id && hitDepts.has(emp.department_id)) {
          emp.reasons.push(`dept had incident in last ${criteria.recent_incident_days}d`);
        }
      }
    }
  }

  // Pass-through: add default reason for otherwise-matched employees
  for (const e of result) {
    if (!e.reasons.length) {
      if (criteria.department_ids?.length) e.reasons.push('dept match');
      else if (criteria.position_ids?.length) e.reasons.push('position match');
      else if (criteria.employee_ids?.length) e.reasons.push('explicit target');
      else e.reasons.push('all active');
    }
  }

  return result;
}

/**
 * Apply a targeting criteria to a briefing — updates target_audience/target_ids.
 * Stores the resolved criteria on the briefing for audit.
 */
export async function applyTargetingToBriefing(
  tenantId: string,
  briefingId: number,
  criteria: TargetingCriteria
): Promise<{ employees_matched: number; employee_ids: number[] }> {
  const targeted = await resolveTargeting(tenantId, criteria);
  const ids = targeted.map((t) => t.id);

  await sql`
    UPDATE workforce_briefings SET
      target_audience = 'individual',
      target_ids = ${JSON.stringify(ids)},
      ai_context = ai_context || ${JSON.stringify({ targeting_criteria: criteria, resolved_count: ids.length, resolved_at: new Date().toISOString() })}::jsonb,
      updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${briefingId}
  `;

  return { employees_matched: ids.length, employee_ids: ids };
}
