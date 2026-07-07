// Knowledge graph + spaced repetition.
//
// Every briefing is tagged with topics ("lockout-tagout", "ladder-safety").
// Per-employee mastery is updated whenever they complete a briefing that
// covers those topics. If they fail or haven't seen it in N days, it
// resurfaces as a "due for review" item the scheduler can use to pick the
// next briefing or build a remediation plan.
//
// Mastery update rules (simple Leitner-style):
//   - pass + fresh: mastery += 0.1 (max 1.0), next_review_due = +topic.default_refresh_days
//   - pass + overdue: mastery += 0.05
//   - fail: mastery -= 0.15 (min 0.0), next_review_due = +3 days (retry soon)
//   - every update stores streak (consecutive passes)

import { sql } from '@/lib/db';

export interface KnowledgeTopic {
  id: number;
  tenant_id: string;
  slug: string;
  label: string;
  category: string | null;
  description: string | null;
  parent_id: number | null;
  default_refresh_days: number;
  ai_generated: boolean;
}

export interface TopicMastery {
  id: number;
  tenant_id: string;
  employee_id: number;
  topic_id: number;
  mastery_score: number;
  attempts: number;
  passes: number;
  last_reviewed_at: string | null;
  last_passed_at: string | null;
  next_review_due: string | null;
  streak: number;
  ai_metadata: Record<string, unknown>;
}

export async function ensureTopic(
  tenantId: string,
  slug: string,
  label: string,
  opts: { category?: string; defaultRefreshDays?: number; aiGenerated?: boolean } = {}
): Promise<KnowledgeTopic> {
  const rows = (await sql`
    INSERT INTO workforce_knowledge_topics (tenant_id, slug, label, category, default_refresh_days, ai_generated)
    VALUES (${tenantId}, ${slug}, ${label}, ${opts.category ?? null}, ${opts.defaultRefreshDays ?? 90}, ${opts.aiGenerated ?? false})
    ON CONFLICT (tenant_id, slug) DO UPDATE SET label = EXCLUDED.label
    RETURNING *
  `) as unknown as KnowledgeTopic[];
  return rows[0];
}

export async function tagBriefingWithTopics(
  tenantId: string,
  briefingId: number,
  topicSlugs: Array<{ slug: string; weight?: number }>,
  aiSuggested = false
): Promise<void> {
  for (const { slug, weight = 1 } of topicSlugs) {
    const t = await ensureTopic(tenantId, slug, slug.replace(/-/g, ' '));
    await sql`
      INSERT INTO workforce_briefing_topics (tenant_id, briefing_id, topic_id, weight, ai_suggested)
      VALUES (${tenantId}, ${briefingId}, ${t.id}, ${weight}, ${aiSuggested})
      ON CONFLICT (tenant_id, briefing_id, topic_id) DO UPDATE SET weight = EXCLUDED.weight
    `;
  }
}

/**
 * Apply a completion to every topic this briefing covers. Called from the
 * briefing completion endpoint after interaction_passed is set.
 */
export async function applyCompletionToMastery(
  tenantId: string,
  briefingId: number,
  employeeId: number,
  passed: boolean
): Promise<void> {
  const topicRows = (await sql`
    SELECT bt.topic_id, bt.weight, kt.default_refresh_days
    FROM workforce_briefing_topics bt
    JOIN workforce_knowledge_topics kt ON kt.id = bt.topic_id
    WHERE bt.tenant_id = ${tenantId} AND bt.briefing_id = ${briefingId}
  `) as unknown as Array<{ topic_id: number; weight: number; default_refresh_days: number }>;

  for (const t of topicRows) {
    const current = (await sql`
      SELECT * FROM workforce_topic_mastery
      WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId} AND topic_id = ${t.topic_id}
      LIMIT 1
    `) as unknown as TopicMastery[];

    const prior = current[0];
    let mastery = prior?.mastery_score ?? 0.5;
    let streak = prior?.streak ?? 0;
    const attempts = (prior?.attempts ?? 0) + 1;
    let passes = prior?.passes ?? 0;

    if (passed) {
      passes += 1;
      streak += 1;
      // Weighted add — heavier-weighted briefings boost mastery more
      mastery = Math.min(1.0, mastery + 0.1 * t.weight);
    } else {
      streak = 0;
      mastery = Math.max(0.0, mastery - 0.15 * t.weight);
    }

    const nextDueDays = passed ? t.default_refresh_days : 3;
    const nextDue = new Date(Date.now() + nextDueDays * 86_400_000).toISOString();

    await sql`
      INSERT INTO workforce_topic_mastery (
        tenant_id, employee_id, topic_id,
        mastery_score, attempts, passes,
        last_reviewed_at, last_passed_at, next_review_due, streak
      ) VALUES (
        ${tenantId}, ${employeeId}, ${t.topic_id},
        ${mastery}, ${attempts}, ${passes},
        NOW(), ${passed ? new Date().toISOString() : prior?.last_passed_at ?? null},
        ${nextDue}, ${streak}
      )
      ON CONFLICT (tenant_id, employee_id, topic_id) DO UPDATE SET
        mastery_score = EXCLUDED.mastery_score,
        attempts = EXCLUDED.attempts,
        passes = EXCLUDED.passes,
        last_reviewed_at = EXCLUDED.last_reviewed_at,
        last_passed_at = COALESCE(EXCLUDED.last_passed_at, workforce_topic_mastery.last_passed_at),
        next_review_due = EXCLUDED.next_review_due,
        streak = EXCLUDED.streak,
        updated_at = NOW()
    `;
  }
}

/**
 * Due topics for an employee — topics whose next_review_due is in the past.
 * Use when auto-picking which briefings to put in front of them.
 */
export async function getDueTopics(
  tenantId: string,
  employeeId: number,
  limit = 10
): Promise<Array<TopicMastery & { slug: string; label: string; category: string | null }>> {
  return (await sql`
    SELECT tm.*, kt.slug, kt.label, kt.category
    FROM workforce_topic_mastery tm
    JOIN workforce_knowledge_topics kt ON kt.id = tm.topic_id
    WHERE tm.tenant_id = ${tenantId} AND tm.employee_id = ${employeeId}
      AND (tm.next_review_due IS NULL OR tm.next_review_due <= NOW())
    ORDER BY tm.mastery_score ASC, tm.next_review_due ASC NULLS FIRST
    LIMIT ${limit}
  `) as unknown as Array<TopicMastery & { slug: string; label: string; category: string | null }>;
}

/** Employee-level knowledge summary (used by manager views + admin copilot). */
export async function getEmployeeKnowledgeSummary(
  tenantId: string,
  employeeId: number
): Promise<{
  topics_total: number;
  topics_strong: number;
  topics_weak: number;
  topics_due: number;
  avg_mastery: number;
  weak_topics: Array<{ slug: string; label: string; mastery_score: number }>;
}> {
  const rows = (await sql`
    SELECT
      COUNT(*)::int AS topics_total,
      COUNT(*) FILTER (WHERE mastery_score >= 0.8)::int AS topics_strong,
      COUNT(*) FILTER (WHERE mastery_score < 0.5)::int AS topics_weak,
      COUNT(*) FILTER (WHERE next_review_due IS NULL OR next_review_due <= NOW())::int AS topics_due,
      COALESCE(AVG(mastery_score), 0)::numeric(3,2) AS avg_mastery
    FROM workforce_topic_mastery
    WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId}
  `) as unknown as Array<{
    topics_total: number;
    topics_strong: number;
    topics_weak: number;
    topics_due: number;
    avg_mastery: string;
  }>;
  const summary = rows[0];

  const weakTopics = (await sql`
    SELECT kt.slug, kt.label, tm.mastery_score
    FROM workforce_topic_mastery tm
    JOIN workforce_knowledge_topics kt ON kt.id = tm.topic_id
    WHERE tm.tenant_id = ${tenantId} AND tm.employee_id = ${employeeId} AND tm.mastery_score < 0.5
    ORDER BY tm.mastery_score ASC
    LIMIT 5
  `) as unknown as Array<{ slug: string; label: string; mastery_score: number }>;

  return {
    topics_total: summary.topics_total,
    topics_strong: summary.topics_strong,
    topics_weak: summary.topics_weak,
    topics_due: summary.topics_due,
    avg_mastery: Number(summary.avg_mastery),
    weak_topics: weakTopics,
  };
}

/** Fleet-level weak spots — for the admin dashboard. */
export async function getFleetWeakTopics(
  tenantId: string,
  limit = 10
): Promise<Array<{
  slug: string;
  label: string;
  employees_weak: number;
  avg_mastery: number;
}>> {
  return (await sql`
    SELECT kt.slug, kt.label,
      COUNT(*) FILTER (WHERE tm.mastery_score < 0.5)::int AS employees_weak,
      COALESCE(AVG(tm.mastery_score), 0)::numeric(3,2) AS avg_mastery
    FROM workforce_knowledge_topics kt
    LEFT JOIN workforce_topic_mastery tm ON tm.topic_id = kt.id AND tm.tenant_id = ${tenantId}
    WHERE kt.tenant_id = ${tenantId}
    GROUP BY kt.id, kt.slug, kt.label
    HAVING COUNT(*) FILTER (WHERE tm.mastery_score < 0.5) > 0
    ORDER BY employees_weak DESC
    LIMIT ${limit}
  `) as unknown as Array<{
    slug: string;
    label: string;
    employees_weak: number;
    avg_mastery: number;
  }>;
}
