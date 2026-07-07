// Recognition wall + streaks.
//
// Two things:
//   1. Kudos — peer-to-peer or manager-to-peer public recognition. Optional
//      company value tag. Reactions from other employees allowed.
//   2. Streaks — derived counters we update on qualifying events (briefings
//      on time, safety-clean days, kudos given, etc.).
//
// System-generated kudos fire when a streak hits a milestone (e.g.
// "30 day on-time briefing streak"). Kept tasteful — one per milestone,
// not a daily drip.

import { sql } from '@/lib/db';

export type RecognitionType = 'kudos' | 'milestone' | 'streak' | 'award';
export type StreakType = 'briefings_on_time' | 'attendance' | 'safety_clean' | 'kudos_given';

export interface Recognition {
  id: number;
  tenant_id: string;
  from_employee_id: number | null;
  to_employee_id: number;
  recognition_type: RecognitionType;
  title: string | null;
  message: string;
  value: string | null;
  is_public: boolean;
  reactions: Record<string, string>;
  ai_generated: boolean;
  ai_source: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface Streak {
  id: number;
  tenant_id: string;
  employee_id: number;
  streak_type: StreakType;
  current_days: number;
  longest_days: number;
  last_event_date: string | null;
  last_broken_date: string | null;
  updated_at: string;
}

export async function giveKudos(
  tenantId: string,
  input: {
    from_employee_id?: number;
    to_employee_id: number;
    message: string;
    title?: string;
    value?: string;
    is_public?: boolean;
  }
): Promise<Recognition> {
  const rows = (await sql`
    INSERT INTO workforce_recognition (
      tenant_id, from_employee_id, to_employee_id,
      recognition_type, title, message, value, is_public
    ) VALUES (
      ${tenantId}, ${input.from_employee_id ?? null}, ${input.to_employee_id},
      'kudos', ${input.title ?? null}, ${input.message}, ${input.value ?? null},
      ${input.is_public ?? true}
    )
    RETURNING *
  `) as unknown as Recognition[];

  // Reward both sides — receiver gets the bigger bump, giver a smaller one
  // (to encourage giving without making it gameable). Idempotent on the
  // recognition row id. Fail-soft if migration 052 isn't applied.
  try {
    const { awardPoints } = await import('./incentives');
    await awardPoints(tenantId, {
      employee_id: input.to_employee_id,
      trigger: 'kudos_received',
      source_event_id: `recognition:${rows[0].id}:to`,
      recognition_id: rows[0].id,
      awarded_by: input.from_employee_id,
      awarded_by_kind: input.from_employee_id ? 'peer' : 'system',
      reason: 'Received kudos',
    });
    if (input.from_employee_id) {
      await awardPoints(tenantId, {
        employee_id: input.from_employee_id,
        trigger: 'kudos_given',
        source_event_id: `recognition:${rows[0].id}:from`,
        recognition_id: rows[0].id,
        awarded_by_kind: 'system',
        reason: 'Gave kudos',
      });
    }
  } catch (err) {
    console.warn('[recognition] kudos incentive skipped:', err);
  }

  return rows[0];
}

export async function listRecognitionFeed(
  tenantId: string,
  limit = 50
): Promise<Array<Recognition & { from_name: string | null; to_name: string }>> {
  return (await sql`
    SELECT r.*,
      CASE WHEN f.id IS NULL THEN NULL ELSE (f.first_name || ' ' || f.last_name) END AS from_name,
      (t.first_name || ' ' || t.last_name) AS to_name
    FROM workforce_recognition r
    LEFT JOIN workforce_employees f ON f.id = r.from_employee_id
    JOIN workforce_employees t ON t.id = r.to_employee_id
    WHERE r.tenant_id = ${tenantId} AND r.is_public = true
    ORDER BY r.created_at DESC LIMIT ${limit}
  `) as unknown as Array<Recognition & { from_name: string | null; to_name: string }>;
}

export async function addReaction(
  tenantId: string,
  recognitionId: number,
  employeeId: number,
  emoji: string
): Promise<void> {
  await sql`
    UPDATE workforce_recognition SET
      reactions = reactions || ${JSON.stringify({ [employeeId]: emoji })}::jsonb
    WHERE tenant_id = ${tenantId} AND id = ${recognitionId}
  `;
}

/**
 * Register a qualifying event for a streak. If this extends the streak, we
 * may fire a milestone kudos at 7/30/90/180/365 days.
 */
export async function registerStreakEvent(
  tenantId: string,
  employeeId: number,
  streakType: StreakType,
  eventDate: string
): Promise<Streak> {
  const current = (await sql`
    SELECT * FROM workforce_employee_streaks
    WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId} AND streak_type = ${streakType}
    LIMIT 1
  `) as unknown as Streak[];

  const prior = current[0];
  const prevDate = prior?.last_event_date ? new Date(prior.last_event_date) : null;
  const newDate = new Date(eventDate);

  let newDays = 1;
  if (prevDate) {
    const diff = Math.round((newDate.getTime() - prevDate.getTime()) / 86_400_000);
    if (diff === 0) return prior; // same day, no change
    if (diff === 1) newDays = prior.current_days + 1;
    // diff > 1 → streak broken, start over
  }

  const longest = Math.max(prior?.longest_days ?? 0, newDays);

  const rows = (await sql`
    INSERT INTO workforce_employee_streaks (
      tenant_id, employee_id, streak_type,
      current_days, longest_days, last_event_date,
      last_broken_date
    ) VALUES (
      ${tenantId}, ${employeeId}, ${streakType},
      ${newDays}, ${longest}, ${eventDate},
      ${newDays === 1 && prior?.current_days ? eventDate : prior?.last_broken_date ?? null}
    )
    ON CONFLICT (tenant_id, employee_id, streak_type) DO UPDATE SET
      current_days = EXCLUDED.current_days,
      longest_days = GREATEST(workforce_employee_streaks.longest_days, EXCLUDED.longest_days),
      last_event_date = EXCLUDED.last_event_date,
      last_broken_date = EXCLUDED.last_broken_date,
      updated_at = NOW()
    RETURNING *
  `) as unknown as Streak[];

  // Milestone recognition
  const milestones = [7, 30, 90, 180, 365];
  if (milestones.includes(newDays)) {
    await sql`
      INSERT INTO workforce_recognition (
        tenant_id, to_employee_id, recognition_type, title, message,
        ai_generated, ai_source
      ) VALUES (
        ${tenantId}, ${employeeId}, 'streak',
        ${`${newDays}-day ${streakType.replace(/_/g, ' ')} streak!`},
        ${`Hit a ${newDays}-day streak on ${streakType.replace(/_/g, ' ')}. Keep it going.`},
        true, ${`${streakType}_${newDays}`}
      )
      ON CONFLICT DO NOTHING
    `;

    try {
      const { awardPoints } = await import('./incentives');
      await awardPoints(tenantId, {
        employee_id: employeeId,
        trigger: 'streak_milestone',
        source_event_id: `streak:${streakType}:${newDays}`,
        reason: `${newDays}-day ${streakType.replace(/_/g, ' ')} streak`,
        awarded_by_kind: 'system',
        metadata: { streak_type: streakType, days: newDays },
      });
    } catch (err) {
      console.warn('[recognition] streak milestone incentive skipped:', err);
    }
  }

  return rows[0];
}

export async function getEmployeeStreaks(tenantId: string, employeeId: number): Promise<Streak[]> {
  return (await sql`
    SELECT * FROM workforce_employee_streaks
    WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId}
    ORDER BY current_days DESC
  `) as unknown as Streak[];
}

export async function topStreaks(
  tenantId: string,
  streakType: StreakType,
  limit = 10
): Promise<Array<Streak & { employee_name: string }>> {
  return (await sql`
    SELECT s.*, (e.first_name || ' ' || e.last_name) AS employee_name
    FROM workforce_employee_streaks s
    JOIN workforce_employees e ON e.id = s.employee_id
    WHERE s.tenant_id = ${tenantId} AND s.streak_type = ${streakType}
    ORDER BY s.current_days DESC LIMIT ${limit}
  `) as unknown as Array<Streak & { employee_name: string }>;
}
