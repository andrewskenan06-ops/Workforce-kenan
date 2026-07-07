import { sql } from '@/lib/db';

// ── Types ───────────────────────────────────────────────────────────

export interface Briefing {
  id: number;
  tenant_id: string;
  training_program_id: number | null;
  sequence_order: number;
  title: string;
  description: string | null;
  content_type: 'video' | 'audio' | 'text' | 'mixed';
  video_url: string | null;
  video_playback_id: string | null;
  video_duration_sec: number | null;
  audio_url: string | null;
  audio_duration_sec: number | null;
  text_content: string | null;
  thumbnail_url: string | null;
  interaction_required: boolean;
  interaction_type: 'acknowledge' | 'quiz' | 'checklist' | 'response';
  interaction_prompt: string | null;
  interaction_config: Record<string, unknown>;
  min_watch_pct: number;
  briefing_type: 'daily' | 'one_time' | 'recurring' | 'on_demand';
  scheduled_date: string | null;
  target_audience: string;
  target_ids: number[] | null;
  gates_clock_in: boolean;
  gates_clock_out: boolean;
  briefing_category: 'culture' | 'safety' | 'operational' | 'equipment' | 'compliance' | 'custom';
  always_show: boolean;
  ai_generated: boolean;
  ai_model: string | null;
  ai_prompt: string | null;
  ai_confidence: number | null;
  ai_context: Record<string, unknown>;
  status: 'draft' | 'published' | 'archived';
  published_at: string | null;
  created_by: number | null;
  custom_fields: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface BriefingCompletion {
  id: number;
  tenant_id: string;
  briefing_id: number;
  employee_id: number;
  started_at: string;
  completed_at: string | null;
  watch_duration_sec: number | null;
  watch_pct: number | null;
  interaction_response: Record<string, unknown> | null;
  interaction_passed: boolean | null;
  attempts: number;
  device_type: string | null;
  ai_engagement_score: number | null;
}

export interface CreateBriefingInput {
  title: string;
  description?: string;
  content_type: 'video' | 'audio' | 'text' | 'mixed';
  video_url?: string;
  video_playback_id?: string;
  video_duration_sec?: number;
  audio_url?: string;
  audio_duration_sec?: number;
  text_content?: string;
  thumbnail_url?: string;
  interaction_required?: boolean;
  interaction_type?: 'acknowledge' | 'quiz' | 'checklist' | 'response';
  interaction_prompt?: string;
  interaction_config?: Record<string, unknown>;
  min_watch_pct?: number;
  briefing_type?: 'daily' | 'one_time' | 'recurring' | 'on_demand';
  scheduled_date?: string;
  target_audience?: string;
  target_ids?: number[];
  gates_clock_in?: boolean;
  gates_clock_out?: boolean;
  briefing_category?: 'culture' | 'safety' | 'operational' | 'equipment' | 'compliance' | 'custom';
  always_show?: boolean;
  training_program_id?: number;
  sequence_order?: number;
  created_by?: number;
}

// ── Admin: CRUD ─────────────────────────────────────────────────────

export async function createBriefing(tenantId: string, input: CreateBriefingInput): Promise<Briefing> {
  const rows = (await sql`
    INSERT INTO workforce_briefings (
      tenant_id, title, description, content_type,
      video_url, video_playback_id, video_duration_sec,
      audio_url, audio_duration_sec,
      text_content, thumbnail_url,
      interaction_required, interaction_type, interaction_prompt, interaction_config,
      min_watch_pct, briefing_type, scheduled_date,
      target_audience, target_ids, gates_clock_in,
      gates_clock_out, briefing_category, always_show,
      training_program_id, sequence_order, created_by,
      status
    ) VALUES (
      ${tenantId}, ${input.title}, ${input.description ?? null}, ${input.content_type},
      ${input.video_url ?? null}, ${input.video_playback_id ?? null}, ${input.video_duration_sec ?? null},
      ${input.audio_url ?? null}, ${input.audio_duration_sec ?? null},
      ${input.text_content ?? null}, ${input.thumbnail_url ?? null},
      ${input.interaction_required ?? true}, ${input.interaction_type ?? 'acknowledge'}, ${input.interaction_prompt ?? null}, ${JSON.stringify(input.interaction_config ?? {})},
      ${input.min_watch_pct ?? 80}, ${input.briefing_type ?? 'daily'}, ${input.scheduled_date ?? null},
      ${input.target_audience ?? 'all'}, ${input.target_ids ? JSON.stringify(input.target_ids) : null}, ${input.gates_clock_in ?? true},
      ${input.gates_clock_out ?? false}, ${input.briefing_category ?? 'culture'}, ${input.always_show ?? false},
      ${input.training_program_id ?? null}, ${input.sequence_order ?? 0}, ${input.created_by ?? null},
      'draft'
    ) RETURNING *
  `) as unknown as Briefing[];
  return rows[0];
}

export async function publishBriefing(tenantId: string, briefingId: number): Promise<Briefing | null> {
  const rows = (await sql`
    UPDATE workforce_briefings SET
      status = 'published', published_at = NOW(), updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${briefingId} AND status = 'draft'
    RETURNING *
  `) as unknown as Briefing[];
  return rows[0] ?? null;
}

export interface UpdateBriefingInput {
  title?: string;
  description?: string | null;
  content_type?: 'video' | 'audio' | 'text' | 'mixed';
  video_url?: string | null;
  video_playback_id?: string | null;
  video_duration_sec?: number | null;
  audio_url?: string | null;
  audio_duration_sec?: number | null;
  text_content?: string | null;
  thumbnail_url?: string | null;
  interaction_required?: boolean;
  interaction_type?: 'acknowledge' | 'quiz' | 'checklist' | 'response';
  interaction_prompt?: string | null;
  interaction_config?: Record<string, unknown>;
  min_watch_pct?: number;
  briefing_type?: 'daily' | 'one_time' | 'recurring' | 'on_demand';
  scheduled_date?: string | null;
  target_audience?: string;
  target_ids?: number[] | null;
  gates_clock_in?: boolean;
  gates_clock_out?: boolean;
  briefing_category?: 'culture' | 'safety' | 'operational' | 'equipment' | 'compliance' | 'custom';
  always_show?: boolean;
  sequence_order?: number;
}

export async function updateBriefing(
  tenantId: string,
  briefingId: number,
  patch: UpdateBriefingInput
): Promise<Briefing | null> {
  // COALESCE pattern: undefined fields → keep existing value.
  // We pass `null` only for fields the caller actually wants to clear.
  const p = patch;
  const rows = (await sql`
    UPDATE workforce_briefings SET
      title              = COALESCE(${p.title ?? null}, title),
      description        = CASE WHEN ${p.description !== undefined} THEN ${p.description ?? null} ELSE description END,
      content_type       = COALESCE(${p.content_type ?? null}, content_type),
      video_url          = CASE WHEN ${p.video_url !== undefined} THEN ${p.video_url ?? null} ELSE video_url END,
      video_playback_id  = CASE WHEN ${p.video_playback_id !== undefined} THEN ${p.video_playback_id ?? null} ELSE video_playback_id END,
      video_duration_sec = CASE WHEN ${p.video_duration_sec !== undefined} THEN ${p.video_duration_sec ?? null} ELSE video_duration_sec END,
      audio_url          = CASE WHEN ${p.audio_url !== undefined} THEN ${p.audio_url ?? null} ELSE audio_url END,
      audio_duration_sec = CASE WHEN ${p.audio_duration_sec !== undefined} THEN ${p.audio_duration_sec ?? null} ELSE audio_duration_sec END,
      text_content       = CASE WHEN ${p.text_content !== undefined} THEN ${p.text_content ?? null} ELSE text_content END,
      thumbnail_url      = CASE WHEN ${p.thumbnail_url !== undefined} THEN ${p.thumbnail_url ?? null} ELSE thumbnail_url END,
      interaction_required = COALESCE(${p.interaction_required ?? null}, interaction_required),
      interaction_type   = COALESCE(${p.interaction_type ?? null}, interaction_type),
      interaction_prompt = CASE WHEN ${p.interaction_prompt !== undefined} THEN ${p.interaction_prompt ?? null} ELSE interaction_prompt END,
      interaction_config = CASE WHEN ${p.interaction_config !== undefined} THEN ${JSON.stringify(p.interaction_config ?? {})}::jsonb ELSE interaction_config END,
      min_watch_pct      = COALESCE(${p.min_watch_pct ?? null}, min_watch_pct),
      briefing_type      = COALESCE(${p.briefing_type ?? null}, briefing_type),
      scheduled_date     = CASE WHEN ${p.scheduled_date !== undefined} THEN ${p.scheduled_date ?? null}::date ELSE scheduled_date END,
      target_audience    = COALESCE(${p.target_audience ?? null}, target_audience),
      target_ids         = CASE WHEN ${p.target_ids !== undefined} THEN ${p.target_ids ? JSON.stringify(p.target_ids) : null}::jsonb ELSE target_ids END,
      gates_clock_in     = COALESCE(${p.gates_clock_in ?? null}, gates_clock_in),
      gates_clock_out    = COALESCE(${p.gates_clock_out ?? null}, gates_clock_out),
      briefing_category  = COALESCE(${p.briefing_category ?? null}, briefing_category),
      always_show        = COALESCE(${p.always_show ?? null}, always_show),
      sequence_order     = COALESCE(${p.sequence_order ?? null}, sequence_order),
      updated_at         = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${briefingId}
    RETURNING *
  `) as unknown as Briefing[];
  return rows[0] ?? null;
}

/** Toggle a briefing between published (active) and archived (inactive). Promotes drafts to published. */
export async function setBriefingActive(tenantId: string, briefingId: number, active: boolean): Promise<Briefing | null> {
  if (active) {
    const rows = (await sql`
      UPDATE workforce_briefings SET
        status = 'published',
        published_at = COALESCE(published_at, NOW()),
        archived_at = NULL,
        updated_at = NOW()
      WHERE tenant_id = ${tenantId} AND id = ${briefingId}
      RETURNING *
    `) as unknown as Briefing[];
    return rows[0] ?? null;
  }
  const rows = (await sql`
    UPDATE workforce_briefings SET
      status = 'archived',
      archived_at = NOW(),
      updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${briefingId}
    RETURNING *
  `) as unknown as Briefing[];
  return rows[0] ?? null;
}

/**
 * Hard-delete a briefing. Completions and other CASCADE-linked rows go with
 * it. Cases and safety incidents reference the briefing without a cascade
 * rule, so we null those out first to keep the FK happy.
 *
 * Returns true if a row was deleted.
 */
export async function deleteBriefing(tenantId: string, briefingId: number): Promise<boolean> {
  await sql`
    UPDATE workforce_safety_incidents
       SET briefing_id = NULL
     WHERE tenant_id = ${tenantId} AND briefing_id = ${briefingId}
  `;
  await sql`
    UPDATE workforce_cases
       SET linked_briefing_id = NULL
     WHERE tenant_id = ${tenantId} AND linked_briefing_id = ${briefingId}
  `;
  const result = (await sql`
    DELETE FROM workforce_briefings
    WHERE tenant_id = ${tenantId} AND id = ${briefingId}
  `) as unknown as { rowCount?: number };
  return (result.rowCount ?? 0) > 0;
}

export async function archiveBriefing(tenantId: string, briefingId: number): Promise<Briefing | null> {
  const rows = (await sql`
    UPDATE workforce_briefings SET
      status = 'archived', archived_at = NOW(), updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${briefingId}
    RETURNING *
  `) as unknown as Briefing[];
  return rows[0] ?? null;
}

export async function getBriefing(tenantId: string, briefingId: number): Promise<Briefing | null> {
  const rows = (await sql`
    SELECT * FROM workforce_briefings
    WHERE tenant_id = ${tenantId} AND id = ${briefingId}
    LIMIT 1
  `) as unknown as Briefing[];
  return rows[0] ?? null;
}

export async function listBriefings(
  tenantId: string,
  opts: { status?: string; type?: string; date?: string; limit?: number } = {}
): Promise<Briefing[]> {
  const { status, type, date, limit = 50 } = opts;

  if (date) {
    return (await sql`
      SELECT * FROM workforce_briefings
      WHERE tenant_id = ${tenantId}
        AND status = 'published'
        AND (scheduled_date = ${date} OR briefing_type = 'recurring')
      ORDER BY sequence_order, created_at DESC
      LIMIT ${limit}
    `) as unknown as Briefing[];
  }

  if (status) {
    return (await sql`
      SELECT * FROM workforce_briefings
      WHERE tenant_id = ${tenantId} AND status = ${status}
      ORDER BY created_at DESC
      LIMIT ${limit}
    `) as unknown as Briefing[];
  }

  return (await sql`
    SELECT * FROM workforce_briefings
    WHERE tenant_id = ${tenantId}
    ORDER BY created_at DESC
    LIMIT ${limit}
  `) as unknown as Briefing[];
}

// ── Employee: today's briefings + completion ────────────────────────

/** Get today's briefings an employee needs to complete before clock-in */
export async function getTodaysBriefings(
  tenantId: string,
  employeeId: number,
  today: string
): Promise<(Briefing & { completion: BriefingCompletion | null })[]> {
  // Get published briefings for today that gate clock-in. The employee LEFT
  // JOIN lets the audience predicate compare against this employee's
  // department / position without an extra round-trip.
  const briefings = (await sql`
    SELECT b.*,
      bc.id AS bc_id, bc.started_at AS bc_started_at, bc.completed_at AS bc_completed_at,
      bc.watch_pct AS bc_watch_pct, bc.interaction_passed AS bc_interaction_passed,
      bc.watch_duration_sec AS bc_watch_duration_sec, bc.attempts AS bc_attempts,
      bc.interaction_response AS bc_interaction_response
    FROM workforce_briefings b
    LEFT JOIN workforce_employees e
      ON e.id = ${employeeId} AND e.tenant_id = ${tenantId}
    LEFT JOIN workforce_briefing_completions bc
      ON bc.briefing_id = b.id AND bc.employee_id = ${employeeId} AND bc.tenant_id = ${tenantId}
      -- For recurring briefings, only count completions from today (otherwise
      -- "Daily Equipment Checkout" stops popping up after the first time ever).
      -- always_show: completion never counts (briefing pops up every clock action).
      -- Date-bound briefings (scheduled_date set, non-recurring): any completion counts.
      -- Always-on briefings (recurring or no scheduled_date): only today's completion counts.
      AND b.always_show = false
      AND (
        (b.scheduled_date IS NOT NULL AND b.briefing_type <> 'recurring')
        OR DATE(bc.completed_at AT TIME ZONE 'America/New_York') = ${today}::date
      )
    WHERE b.tenant_id = ${tenantId}
      AND b.status = 'published'
      -- Visibility window: scheduled for today, recurring, or no date (always-on).
      AND (b.scheduled_date = ${today} OR b.briefing_type = 'recurring' OR b.scheduled_date IS NULL)
      AND (
        b.target_audience = 'all'
        OR (b.target_audience = 'individual' AND b.target_ids @> jsonb_build_array(${employeeId}::int))
        OR (b.target_audience = 'department' AND e.department_id IS NOT NULL AND b.target_ids @> jsonb_build_array(e.department_id))
        OR (b.target_audience = 'position'   AND e.position_id   IS NOT NULL AND b.target_ids @> jsonb_build_array(e.position_id))
      )
    ORDER BY b.gates_clock_in DESC, b.sequence_order
  `) as unknown as any[];

  return briefings.map((row) => ({
    ...row,
    completion: row.bc_id
      ? {
          id: row.bc_id,
          tenant_id: tenantId,
          briefing_id: row.id,
          employee_id: employeeId,
          started_at: row.bc_started_at,
          completed_at: row.bc_completed_at,
          watch_duration_sec: row.bc_watch_duration_sec,
          watch_pct: row.bc_watch_pct,
          interaction_response: row.bc_interaction_response,
          interaction_passed: row.bc_interaction_passed,
          attempts: row.bc_attempts,
          device_type: null,
          ai_engagement_score: null,
        }
      : null,
  }));
}

/** Check if employee has completed all gate briefings for today */
export async function hasCompletedGateBriefings(
  tenantId: string,
  employeeId: number,
  today: string
): Promise<{ complete: boolean; pending: number; total: number }> {
  const rows = (await sql`
    SELECT
      COUNT(*) FILTER (WHERE b.gates_clock_in = true)::int AS total,
      COUNT(*) FILTER (WHERE b.gates_clock_in = true AND bc.interaction_passed = true)::int AS completed
    FROM workforce_briefings b
    LEFT JOIN workforce_employees e
      ON e.id = ${employeeId} AND e.tenant_id = ${tenantId}
    LEFT JOIN workforce_briefing_completions bc
      ON bc.briefing_id = b.id AND bc.employee_id = ${employeeId} AND bc.tenant_id = ${tenantId}
      -- For gating purposes a completion counts if it happened today OR if the
      -- briefing is date-bound (non-recurring with a scheduled date). Unlike
      -- the listing query we DO count today's completion even for
      -- always_show=true briefings — otherwise an always_show gating briefing
      -- can never be cleared and the employee can never clock in.
      AND (
        (b.scheduled_date IS NOT NULL AND b.briefing_type <> 'recurring')
        OR DATE(bc.completed_at AT TIME ZONE 'America/New_York') = ${today}::date
      )
    WHERE b.tenant_id = ${tenantId}
      AND b.status = 'published'
      -- Visibility window: scheduled for today, recurring, or no date (always-on).
      AND (b.scheduled_date = ${today} OR b.briefing_type = 'recurring' OR b.scheduled_date IS NULL)
      AND (
        b.target_audience = 'all'
        OR (b.target_audience = 'individual' AND b.target_ids @> jsonb_build_array(${employeeId}::int))
        OR (b.target_audience = 'department' AND e.department_id IS NOT NULL AND b.target_ids @> jsonb_build_array(e.department_id))
        OR (b.target_audience = 'position'   AND e.position_id   IS NOT NULL AND b.target_ids @> jsonb_build_array(e.position_id))
      )
  `) as unknown as Array<{ total: number; completed: number }>;

  const { total, completed } = rows[0];
  return { complete: total === 0 || completed >= total, pending: total - completed, total };
}

/** Check if employee has completed all clock-OUT gate briefings for today */
export async function hasCompletedClockOutBriefings(
  tenantId: string,
  employeeId: number,
  today: string
): Promise<{ complete: boolean; pending: number; total: number }> {
  const rows = (await sql`
    SELECT
      COUNT(*) FILTER (WHERE b.gates_clock_out = true)::int AS total,
      COUNT(*) FILTER (WHERE b.gates_clock_out = true AND bc.interaction_passed = true AND bc.gate_context = 'clock_out')::int AS completed
    FROM workforce_briefings b
    LEFT JOIN workforce_employees e
      ON e.id = ${employeeId} AND e.tenant_id = ${tenantId}
    LEFT JOIN workforce_briefing_completions bc
      ON bc.briefing_id = b.id AND bc.employee_id = ${employeeId} AND bc.tenant_id = ${tenantId}
      AND bc.gate_context = 'clock_out'
      -- For gating purposes a completion counts if it's today's OR if the
      -- briefing is date-bound. We DO count today's completion even for
      -- always_show=true rows — otherwise such a briefing can never be
      -- cleared and the employee can never clock out.
      AND (
        (b.scheduled_date IS NOT NULL AND b.briefing_type <> 'recurring')
        OR DATE(bc.completed_at AT TIME ZONE 'America/New_York') = ${today}::date
      )
    WHERE b.tenant_id = ${tenantId}
      AND b.status = 'published'
      -- Visibility window: scheduled for today, recurring, or no date (always-on).
      AND (b.scheduled_date = ${today} OR b.briefing_type = 'recurring' OR b.scheduled_date IS NULL)
      AND (
        b.target_audience = 'all'
        OR (b.target_audience = 'individual' AND b.target_ids @> jsonb_build_array(${employeeId}::int))
        OR (b.target_audience = 'department' AND e.department_id IS NOT NULL AND b.target_ids @> jsonb_build_array(e.department_id))
        OR (b.target_audience = 'position'   AND e.position_id   IS NOT NULL AND b.target_ids @> jsonb_build_array(e.position_id))
      )
  `) as unknown as Array<{ total: number; completed: number }>;

  const { total, completed } = rows[0];
  return { complete: total === 0 || completed >= total, pending: total - completed, total };
}

/** Get clock-out briefings an employee needs to complete */
export async function getClockOutBriefings(
  tenantId: string,
  employeeId: number,
  today: string
): Promise<(Briefing & { completion: BriefingCompletion | null })[]> {
  const briefings = (await sql`
    SELECT b.*,
      bc.id AS bc_id, bc.started_at AS bc_started_at, bc.completed_at AS bc_completed_at,
      bc.watch_pct AS bc_watch_pct, bc.interaction_passed AS bc_interaction_passed,
      bc.watch_duration_sec AS bc_watch_duration_sec, bc.attempts AS bc_attempts,
      bc.interaction_response AS bc_interaction_response
    FROM workforce_briefings b
    LEFT JOIN workforce_employees e
      ON e.id = ${employeeId} AND e.tenant_id = ${tenantId}
    LEFT JOIN workforce_briefing_completions bc
      ON bc.briefing_id = b.id AND bc.employee_id = ${employeeId} AND bc.tenant_id = ${tenantId}
      AND bc.gate_context = 'clock_out'
      -- For gating purposes a completion counts if it's today's OR if the
      -- briefing is date-bound. We DO count today's completion even for
      -- always_show=true rows — otherwise such a briefing can never be
      -- cleared and the employee can never clock out.
      AND (
        (b.scheduled_date IS NOT NULL AND b.briefing_type <> 'recurring')
        OR DATE(bc.completed_at AT TIME ZONE 'America/New_York') = ${today}::date
      )
    WHERE b.tenant_id = ${tenantId}
      AND b.status = 'published'
      AND b.gates_clock_out = true
      -- Visibility window: scheduled for today, recurring, or no date (always-on).
      AND (b.scheduled_date = ${today} OR b.briefing_type = 'recurring' OR b.scheduled_date IS NULL)
      AND (
        b.target_audience = 'all'
        OR (b.target_audience = 'individual' AND b.target_ids @> jsonb_build_array(${employeeId}::int))
        OR (b.target_audience = 'department' AND e.department_id IS NOT NULL AND b.target_ids @> jsonb_build_array(e.department_id))
        OR (b.target_audience = 'position'   AND e.position_id   IS NOT NULL AND b.target_ids @> jsonb_build_array(e.position_id))
      )
    ORDER BY b.sequence_order
  `) as unknown as any[];

  return briefings.map((row) => ({
    ...row,
    completion: row.bc_id
      ? {
          id: row.bc_id,
          tenant_id: tenantId,
          briefing_id: row.id,
          employee_id: employeeId,
          started_at: row.bc_started_at,
          completed_at: row.bc_completed_at,
          watch_duration_sec: row.bc_watch_duration_sec,
          watch_pct: row.bc_watch_pct,
          interaction_response: row.bc_interaction_response,
          interaction_passed: row.bc_interaction_passed,
          attempts: row.bc_attempts,
          device_type: null,
          ai_engagement_score: null,
        }
      : null,
  }));
}

// ── Completion tracking ─────────────────────────────────────────────

/** Start watching/listening to a briefing — creates or updates the completion record */
export async function startBriefing(
  tenantId: string,
  briefingId: number,
  employeeId: number,
  deviceInfo: { device_type?: string; ip_address?: string; user_agent?: string; gate_context?: 'clock_in' | 'clock_out' }
): Promise<BriefingCompletion> {
  const rows = (await sql`
    INSERT INTO workforce_briefing_completions (
      tenant_id, briefing_id, employee_id, started_at,
      device_type, ip_address, user_agent, gate_context
    ) VALUES (
      ${tenantId}, ${briefingId}, ${employeeId}, NOW(),
      ${deviceInfo.device_type ?? null}, ${deviceInfo.ip_address ?? null}, ${deviceInfo.user_agent ?? null},
      ${deviceInfo.gate_context ?? 'clock_in'}
    )
    ON CONFLICT (tenant_id, briefing_id, employee_id) DO UPDATE SET
      attempts = workforce_briefing_completions.attempts + 1,
      started_at = NOW(),
      gate_context = EXCLUDED.gate_context,
      updated_at = NOW()
    RETURNING *
  `) as unknown as BriefingCompletion[];
  return rows[0];
}

/** Update watch progress (called periodically while employee watches) */
export async function updateWatchProgress(
  tenantId: string,
  briefingId: number,
  employeeId: number,
  watchDurationSec: number,
  watchPct: number
): Promise<void> {
  await sql`
    UPDATE workforce_briefing_completions SET
      watch_duration_sec = ${watchDurationSec},
      watch_pct = ${watchPct},
      updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND briefing_id = ${briefingId} AND employee_id = ${employeeId}
  `;
}

/** Complete the interaction gate (acknowledge, quiz answer, checklist, response) */
export async function completeBriefingInteraction(
  tenantId: string,
  briefingId: number,
  employeeId: number,
  response: Record<string, unknown>,
  passed: boolean
): Promise<BriefingCompletion> {
  const rows = (await sql`
    UPDATE workforce_briefing_completions SET
      interaction_response = ${JSON.stringify(response)},
      interaction_passed = ${passed},
      completed_at = CASE WHEN ${passed} THEN NOW() ELSE completed_at END,
      updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND briefing_id = ${briefingId} AND employee_id = ${employeeId}
    RETURNING *
  `) as unknown as BriefingCompletion[];

  // Reward briefing completion. Fail-soft so a missing migration / rule
  // doesn't block the briefing gate. Idempotent on the completion row.
  if (passed && rows[0]) {
    try {
      const { awardPoints } = await import('./incentives');
      await awardPoints(tenantId, {
        employee_id: employeeId,
        trigger: 'briefing_on_time',
        source_event_id: `briefing_completion:${rows[0].id}`,
        briefing_completion_id: rows[0].id,
        reason: 'Briefing completed',
        awarded_by_kind: 'system',
      });
    } catch (err) {
      console.warn('[briefings] incentive award skipped:', err);
    }
  }

  return rows[0];
}

// ── AI briefing generation ──────────────────────────────────────────

export interface AiBriefingInput {
  title: string;
  text_content: string;
  content_type: 'text' | 'mixed';
  ai_model: string;
  ai_prompt: string;
  ai_confidence: number;
  ai_context: Record<string, unknown>;
  scheduled_date: string;
  interaction_type?: 'acknowledge' | 'quiz' | 'checklist' | 'response';
  interaction_prompt?: string;
  interaction_config?: Record<string, unknown>;
  created_by?: number;
}

/** Create an AI-generated briefing (draft — admin must review and publish) */
export async function createAiBriefing(tenantId: string, input: AiBriefingInput): Promise<Briefing> {
  const rows = (await sql`
    INSERT INTO workforce_briefings (
      tenant_id, title, text_content, content_type,
      interaction_required, interaction_type, interaction_prompt, interaction_config,
      briefing_type, scheduled_date, gates_clock_in,
      ai_generated, ai_model, ai_prompt, ai_confidence, ai_context,
      created_by, status
    ) VALUES (
      ${tenantId}, ${input.title}, ${input.text_content}, ${input.content_type},
      true, ${input.interaction_type ?? 'acknowledge'}, ${input.interaction_prompt ?? null}, ${JSON.stringify(input.interaction_config ?? {})},
      'daily', ${input.scheduled_date}, true,
      true, ${input.ai_model}, ${input.ai_prompt}, ${input.ai_confidence}, ${JSON.stringify(input.ai_context)},
      ${input.created_by ?? null}, 'draft'
    ) RETURNING *
  `) as unknown as Briefing[];
  return rows[0];
}

// ── Stats ───────────────────────────────────────────────────────────

export async function getBriefingCompletionStats(
  tenantId: string,
  briefingId: number
): Promise<{ total_employees: number; started: number; completed: number; passed: number; avg_watch_pct: number }> {
  const rows = (await sql`
    SELECT
      (SELECT COUNT(*)::int FROM workforce_employees WHERE tenant_id = ${tenantId} AND employment_status = 'active') AS total_employees,
      COUNT(*)::int AS started,
      COUNT(*) FILTER (WHERE completed_at IS NOT NULL)::int AS completed,
      COUNT(*) FILTER (WHERE interaction_passed = true)::int AS passed,
      COALESCE(AVG(watch_pct), 0)::int AS avg_watch_pct
    FROM workforce_briefing_completions
    WHERE tenant_id = ${tenantId} AND briefing_id = ${briefingId}
  `) as unknown as Array<{ total_employees: number; started: number; completed: number; passed: number; avg_watch_pct: number }>;
  return rows[0];
}
