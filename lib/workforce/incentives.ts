// Workforce incentives — points-based behavior reward system.
//
// Design: rules-as-data + ledger-as-truth.
//   - Rules live in workforce_incentive_rules and are tuned from the admin UI.
//   - Every award/redeem writes one row to workforce_incentive_ledger.
//   - Balance = SUM(points). Idempotency: (tenant_id, employee_id, reason_code,
//     source_event_id) is unique, so retries (clock-in webhook fires twice,
//     agent retries an award) cannot double-credit.
//
// Triggers wired elsewhere:
//   - on_time_clock_in     → evaluateBehaviorAfterClockIn() in attendance.ts
//   - briefing_on_time     → completeBriefingInteraction() in briefings.ts
//   - kudos_received/given → giveKudos() in recognition.ts
//   - manager_award        → admin UI / agent tool
//   - agent_award          → agent tool
//   - no_incident_week     → sweepWeeklyNoIncident() (call from cron or agent)
//   - streak_milestone     → registerStreakEvent() in recognition.ts
//
// All functions take tenantId first. Employee-facing functions also take
// employeeId, mirroring the rest of the workforce module.

import { sql } from '@/lib/db';

// ── Types ───────────────────────────────────────────────────────────

export type IncentiveTrigger =
  | 'on_time_clock_in'
  | 'briefing_on_time'
  | 'no_incident_week'
  | 'no_case_month'
  | 'kudos_received'
  | 'kudos_given'
  | 'manager_award'
  | 'agent_award'
  | 'streak_milestone';

export type RewardType = 'gift_card' | 'pto_hours' | 'lunch' | 'cash_bonus' | 'swag' | 'custom';

export type RedemptionStatus = 'pending' | 'approved' | 'fulfilled' | 'rejected' | 'cancelled';

export type AwardedByKind = 'system' | 'manager' | 'peer' | 'agent' | 'employee_redeem';

export interface IncentiveRule {
  id: number;
  tenant_id: string;
  rule_code: string;
  trigger_type: IncentiveTrigger;
  label: string;
  points: number;
  cooldown_sec: number;
  active: boolean;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface LedgerEntry {
  id: number;
  tenant_id: string;
  employee_id: number;
  points: number;
  reason_code: string;
  reason: string | null;
  source_event_id: string | null;
  rule_id: number | null;
  reward_id: number | null;
  redemption_id: number | null;
  clock_event_id: number | null;
  briefing_completion_id: number | null;
  recognition_id: number | null;
  case_id: number | null;
  awarded_by: number | null;
  awarded_by_kind: AwardedByKind;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface Reward {
  id: number;
  tenant_id: string;
  slug: string;
  name: string;
  description: string | null;
  reward_type: RewardType;
  points_cost: number;
  cash_value: number | null;
  pto_hours: number | null;
  per_employee_limit: number | null;
  per_employee_limit_days: number | null;
  total_stock: number | null;
  active: boolean;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface Redemption {
  id: number;
  tenant_id: string;
  employee_id: number;
  reward_id: number;
  points_cost: number;
  status: RedemptionStatus;
  ledger_id: number | null;
  notes: string | null;
  decided_by: number | null;
  decided_at: string | null;
  fulfilled_at: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

// ── Rules ──────────────────────────────────────────────────────────

export async function listRules(tenantId: string): Promise<IncentiveRule[]> {
  return (await sql`
    SELECT * FROM workforce_incentive_rules
    WHERE tenant_id = ${tenantId}
    ORDER BY trigger_type, rule_code
  `) as unknown as IncentiveRule[];
}

export async function getRuleByTrigger(
  tenantId: string,
  trigger: IncentiveTrigger
): Promise<IncentiveRule | null> {
  const rows = (await sql`
    SELECT * FROM workforce_incentive_rules
    WHERE tenant_id = ${tenantId} AND trigger_type = ${trigger} AND active = true
    ORDER BY id ASC LIMIT 1
  `) as unknown as IncentiveRule[];
  return rows[0] ?? null;
}

export async function upsertRule(
  tenantId: string,
  input: {
    rule_code: string;
    trigger_type: IncentiveTrigger;
    label: string;
    points: number;
    cooldown_sec?: number;
    active?: boolean;
  }
): Promise<IncentiveRule> {
  const rows = (await sql`
    INSERT INTO workforce_incentive_rules (
      tenant_id, rule_code, trigger_type, label, points, cooldown_sec, active
    ) VALUES (
      ${tenantId}, ${input.rule_code}, ${input.trigger_type}, ${input.label},
      ${input.points}, ${input.cooldown_sec ?? 0}, ${input.active ?? true}
    )
    ON CONFLICT (tenant_id, rule_code) DO UPDATE SET
      trigger_type = EXCLUDED.trigger_type,
      label = EXCLUDED.label,
      points = EXCLUDED.points,
      cooldown_sec = EXCLUDED.cooldown_sec,
      active = EXCLUDED.active,
      updated_at = NOW()
    RETURNING *
  `) as unknown as IncentiveRule[];
  return rows[0];
}

// ── Balance + ledger ───────────────────────────────────────────────

export async function getBalance(tenantId: string, employeeId: number): Promise<number> {
  const rows = (await sql`
    SELECT COALESCE(SUM(points), 0)::int AS balance
    FROM workforce_incentive_ledger
    WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId}
  `) as unknown as Array<{ balance: number }>;
  return rows[0]?.balance ?? 0;
}

export async function getLedger(
  tenantId: string,
  employeeId: number,
  limit = 50
): Promise<LedgerEntry[]> {
  return (await sql`
    SELECT * FROM workforce_incentive_ledger
    WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId}
    ORDER BY created_at DESC LIMIT ${limit}
  `) as unknown as LedgerEntry[];
}

export interface LeaderboardEntry {
  employee_id: number;
  employee_name: string;
  total_points: number;
  earned_this_period: number;
  rank: number;
}

export async function getLeaderboard(
  tenantId: string,
  opts: { period_days?: number; limit?: number } = {}
): Promise<LeaderboardEntry[]> {
  const days = opts.period_days ?? 30;
  const limit = opts.limit ?? 10;
  return (await sql`
    WITH totals AS (
      SELECT
        l.employee_id,
        COALESCE(SUM(l.points), 0)::int AS total_points,
        COALESCE(SUM(CASE WHEN l.created_at > NOW() - (${days} || ' days')::interval AND l.points > 0
                         THEN l.points END), 0)::int AS earned_this_period
      FROM workforce_incentive_ledger l
      WHERE l.tenant_id = ${tenantId}
      GROUP BY l.employee_id
    )
    SELECT
      t.employee_id,
      (e.first_name || ' ' || e.last_name) AS employee_name,
      t.total_points,
      t.earned_this_period,
      RANK() OVER (ORDER BY t.earned_this_period DESC)::int AS rank
    FROM totals t
    JOIN workforce_employees e ON e.id = t.employee_id AND e.tenant_id = ${tenantId}
    WHERE e.employment_status = 'active'
    ORDER BY t.earned_this_period DESC, t.total_points DESC
    LIMIT ${limit}
  `) as unknown as LeaderboardEntry[];
}

// ── Award ──────────────────────────────────────────────────────────

export interface AwardInput {
  employee_id: number;
  trigger: IncentiveTrigger;
  /** Override the rule's default points (e.g. for manager_award/agent_award). */
  points?: number;
  reason?: string;
  /** Idempotency key — e.g. `clock_event:${id}` or `briefing_completion:${id}`. */
  source_event_id?: string;
  awarded_by?: number;
  awarded_by_kind?: AwardedByKind;
  rule_id?: number;
  clock_event_id?: number;
  briefing_completion_id?: number;
  recognition_id?: number;
  case_id?: number;
  metadata?: Record<string, unknown>;
}

export interface AwardResult {
  awarded: boolean;
  points: number;
  ledger_id: number | null;
  reason: 'awarded' | 'rule_inactive' | 'cooldown' | 'duplicate' | 'zero_points';
}

/**
 * Award points for a triggered behavior. Idempotent — if `source_event_id` is
 * provided and a row already exists for (tenant, employee, reason, source),
 * returns awarded=false / reason='duplicate' without inserting.
 *
 * Honors the rule's cooldown_sec (skips if last accrual for this rule was too
 * recent). Returns awarded=false / reason='rule_inactive' if no active rule
 * matches the trigger (and no points override was supplied).
 */
export async function awardPoints(tenantId: string, input: AwardInput): Promise<AwardResult> {
  const rule = await getRuleByTrigger(tenantId, input.trigger);
  if (!rule && input.points == null) {
    return { awarded: false, points: 0, ledger_id: null, reason: 'rule_inactive' };
  }

  const points = input.points ?? rule!.points;
  if (points === 0) {
    return { awarded: false, points: 0, ledger_id: null, reason: 'zero_points' };
  }

  const reasonCode = rule?.rule_code ?? input.trigger;

  // Cooldown check (positive accruals only).
  if (rule && rule.cooldown_sec > 0 && points > 0) {
    const recent = (await sql`
      SELECT 1 FROM workforce_incentive_ledger
      WHERE tenant_id = ${tenantId} AND employee_id = ${input.employee_id}
        AND reason_code = ${reasonCode}
        AND created_at > NOW() - (${rule.cooldown_sec} || ' seconds')::interval
      LIMIT 1
    `) as unknown as Array<{ '?column?': number }>;
    if (recent[0]) {
      return { awarded: false, points: 0, ledger_id: null, reason: 'cooldown' };
    }
  }

  try {
    const rows = (await sql`
      INSERT INTO workforce_incentive_ledger (
        tenant_id, employee_id, points, reason_code, reason, source_event_id,
        rule_id, clock_event_id, briefing_completion_id, recognition_id, case_id,
        awarded_by, awarded_by_kind, metadata
      ) VALUES (
        ${tenantId}, ${input.employee_id}, ${points}, ${reasonCode},
        ${input.reason ?? null}, ${input.source_event_id ?? null},
        ${rule?.id ?? input.rule_id ?? null},
        ${input.clock_event_id ?? null}, ${input.briefing_completion_id ?? null},
        ${input.recognition_id ?? null}, ${input.case_id ?? null},
        ${input.awarded_by ?? null}, ${input.awarded_by_kind ?? 'system'},
        ${JSON.stringify(input.metadata ?? {})}::jsonb
      )
      RETURNING id
    `) as unknown as Array<{ id: number }>;
    return { awarded: true, points, ledger_id: rows[0].id, reason: 'awarded' };
  } catch (err: unknown) {
    // Idempotency hit on uq_incentive_ledger_idem.
    if (err && typeof err === 'object' && 'code' in err && (err as { code: string }).code === '23505') {
      return { awarded: false, points: 0, ledger_id: null, reason: 'duplicate' };
    }
    throw err;
  }
}

// ── Rewards ────────────────────────────────────────────────────────

export async function listRewards(
  tenantId: string,
  opts: { active_only?: boolean } = {}
): Promise<Reward[]> {
  if (opts.active_only) {
    return (await sql`
      SELECT * FROM workforce_incentive_rewards
      WHERE tenant_id = ${tenantId} AND active = true
      ORDER BY points_cost ASC
    `) as unknown as Reward[];
  }
  return (await sql`
    SELECT * FROM workforce_incentive_rewards
    WHERE tenant_id = ${tenantId}
    ORDER BY active DESC, points_cost ASC
  `) as unknown as Reward[];
}

export async function upsertReward(
  tenantId: string,
  input: {
    slug: string;
    name: string;
    description?: string;
    reward_type: RewardType;
    points_cost: number;
    cash_value?: number;
    pto_hours?: number;
    per_employee_limit?: number;
    per_employee_limit_days?: number;
    total_stock?: number;
    active?: boolean;
  }
): Promise<Reward> {
  const rows = (await sql`
    INSERT INTO workforce_incentive_rewards (
      tenant_id, slug, name, description, reward_type, points_cost,
      cash_value, pto_hours, per_employee_limit, per_employee_limit_days,
      total_stock, active
    ) VALUES (
      ${tenantId}, ${input.slug}, ${input.name}, ${input.description ?? null},
      ${input.reward_type}, ${input.points_cost},
      ${input.cash_value ?? null}, ${input.pto_hours ?? null},
      ${input.per_employee_limit ?? null}, ${input.per_employee_limit_days ?? null},
      ${input.total_stock ?? null}, ${input.active ?? true}
    )
    ON CONFLICT (tenant_id, slug) DO UPDATE SET
      name = EXCLUDED.name,
      description = EXCLUDED.description,
      reward_type = EXCLUDED.reward_type,
      points_cost = EXCLUDED.points_cost,
      cash_value = EXCLUDED.cash_value,
      pto_hours = EXCLUDED.pto_hours,
      per_employee_limit = EXCLUDED.per_employee_limit,
      per_employee_limit_days = EXCLUDED.per_employee_limit_days,
      total_stock = EXCLUDED.total_stock,
      active = EXCLUDED.active,
      updated_at = NOW()
    RETURNING *
  `) as unknown as Reward[];
  return rows[0];
}

// ── Redemptions ────────────────────────────────────────────────────

export interface RedeemResult {
  ok: boolean;
  redemption?: Redemption;
  error?: 'unknown_reward' | 'inactive_reward' | 'insufficient_balance' | 'limit_reached' | 'out_of_stock';
  current_balance?: number;
  points_needed?: number;
}

/**
 * Employee requests a redemption. Goes into 'pending' status until admin
 * approves. Points are NOT debited until approval (preventing race conditions
 * + accidental balance drains during rejection).
 */
export async function requestRedemption(
  tenantId: string,
  employeeId: number,
  rewardId: number,
  notes?: string
): Promise<RedeemResult> {
  const rewardRows = (await sql`
    SELECT * FROM workforce_incentive_rewards
    WHERE tenant_id = ${tenantId} AND id = ${rewardId}
    LIMIT 1
  `) as unknown as Reward[];
  if (!rewardRows[0]) return { ok: false, error: 'unknown_reward' };
  const reward = rewardRows[0];
  if (!reward.active) return { ok: false, error: 'inactive_reward' };

  const balance = await getBalance(tenantId, employeeId);
  if (balance < reward.points_cost) {
    return {
      ok: false,
      error: 'insufficient_balance',
      current_balance: balance,
      points_needed: reward.points_cost - balance,
    };
  }

  // Per-employee limit window.
  if (reward.per_employee_limit && reward.per_employee_limit_days) {
    const used = (await sql`
      SELECT COUNT(*)::int AS n FROM workforce_incentive_redemptions
      WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId}
        AND reward_id = ${rewardId}
        AND status IN ('pending','approved','fulfilled')
        AND created_at > NOW() - (${reward.per_employee_limit_days} || ' days')::interval
    `) as unknown as Array<{ n: number }>;
    if ((used[0]?.n ?? 0) >= reward.per_employee_limit) {
      return { ok: false, error: 'limit_reached' };
    }
  }

  // Global stock cap.
  if (reward.total_stock != null) {
    const taken = (await sql`
      SELECT COUNT(*)::int AS n FROM workforce_incentive_redemptions
      WHERE tenant_id = ${tenantId} AND reward_id = ${rewardId}
        AND status IN ('approved','fulfilled')
    `) as unknown as Array<{ n: number }>;
    if ((taken[0]?.n ?? 0) >= reward.total_stock) {
      return { ok: false, error: 'out_of_stock' };
    }
  }

  const rows = (await sql`
    INSERT INTO workforce_incentive_redemptions (
      tenant_id, employee_id, reward_id, points_cost, status, notes
    ) VALUES (
      ${tenantId}, ${employeeId}, ${rewardId}, ${reward.points_cost}, 'pending',
      ${notes ?? null}
    ) RETURNING *
  `) as unknown as Redemption[];

  return { ok: true, redemption: rows[0] };
}

export async function listRedemptions(
  tenantId: string,
  opts: { status?: RedemptionStatus; employee_id?: number; limit?: number } = {}
): Promise<Array<Redemption & { employee_name: string; reward_name: string }>> {
  const limit = opts.limit ?? 100;
  if (opts.status && opts.employee_id) {
    return (await sql`
      SELECT r.*, (e.first_name || ' ' || e.last_name) AS employee_name, w.name AS reward_name
      FROM workforce_incentive_redemptions r
      JOIN workforce_employees e ON e.id = r.employee_id
      JOIN workforce_incentive_rewards w ON w.id = r.reward_id
      WHERE r.tenant_id = ${tenantId} AND r.status = ${opts.status}
        AND r.employee_id = ${opts.employee_id}
      ORDER BY r.created_at DESC LIMIT ${limit}
    `) as unknown as Array<Redemption & { employee_name: string; reward_name: string }>;
  }
  if (opts.status) {
    return (await sql`
      SELECT r.*, (e.first_name || ' ' || e.last_name) AS employee_name, w.name AS reward_name
      FROM workforce_incentive_redemptions r
      JOIN workforce_employees e ON e.id = r.employee_id
      JOIN workforce_incentive_rewards w ON w.id = r.reward_id
      WHERE r.tenant_id = ${tenantId} AND r.status = ${opts.status}
      ORDER BY r.created_at DESC LIMIT ${limit}
    `) as unknown as Array<Redemption & { employee_name: string; reward_name: string }>;
  }
  if (opts.employee_id) {
    return (await sql`
      SELECT r.*, (e.first_name || ' ' || e.last_name) AS employee_name, w.name AS reward_name
      FROM workforce_incentive_redemptions r
      JOIN workforce_employees e ON e.id = r.employee_id
      JOIN workforce_incentive_rewards w ON w.id = r.reward_id
      WHERE r.tenant_id = ${tenantId} AND r.employee_id = ${opts.employee_id}
      ORDER BY r.created_at DESC LIMIT ${limit}
    `) as unknown as Array<Redemption & { employee_name: string; reward_name: string }>;
  }
  return (await sql`
    SELECT r.*, (e.first_name || ' ' || e.last_name) AS employee_name, w.name AS reward_name
    FROM workforce_incentive_redemptions r
    JOIN workforce_employees e ON e.id = r.employee_id
    JOIN workforce_incentive_rewards w ON w.id = r.reward_id
    WHERE r.tenant_id = ${tenantId}
    ORDER BY r.created_at DESC LIMIT ${limit}
  `) as unknown as Array<Redemption & { employee_name: string; reward_name: string }>;
}

/**
 * Admin approves a pending redemption. Debits points (negative ledger entry)
 * and links it back to the redemption row. Idempotent via the redemption id
 * → source_event_id mapping.
 */
export async function approveRedemption(
  tenantId: string,
  redemptionId: number,
  decidedBy: number
): Promise<{ ok: boolean; error?: string; redemption?: Redemption }> {
  const rows = (await sql`
    SELECT * FROM workforce_incentive_redemptions
    WHERE tenant_id = ${tenantId} AND id = ${redemptionId} LIMIT 1
  `) as unknown as Redemption[];
  if (!rows[0]) return { ok: false, error: 'not_found' };
  const redemption = rows[0];
  if (redemption.status !== 'pending') return { ok: false, error: 'not_pending' };

  // Re-check balance at approval time — guard against an employee who spent
  // points on something else in between.
  const balance = await getBalance(tenantId, redemption.employee_id);
  if (balance < redemption.points_cost) {
    return { ok: false, error: 'insufficient_balance' };
  }

  // Debit via ledger. source_event_id ties the debit to the redemption row.
  const ledger = await awardPoints(tenantId, {
    employee_id: redemption.employee_id,
    trigger: 'manager_award', // not used as a rule lookup — overridden below
    points: -redemption.points_cost,
    reason: `Redemption: ${redemption.id}`,
    source_event_id: `redemption:${redemption.id}`,
    awarded_by: decidedBy,
    awarded_by_kind: 'employee_redeem',
  });

  const updated = (await sql`
    UPDATE workforce_incentive_redemptions SET
      status = 'approved',
      decided_by = ${decidedBy},
      decided_at = NOW(),
      ledger_id = ${ledger.ledger_id},
      updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${redemptionId}
    RETURNING *
  `) as unknown as Redemption[];

  return { ok: true, redemption: updated[0] };
}

export async function rejectRedemption(
  tenantId: string,
  redemptionId: number,
  decidedBy: number,
  notes?: string
): Promise<{ ok: boolean; redemption?: Redemption }> {
  const rows = (await sql`
    UPDATE workforce_incentive_redemptions SET
      status = 'rejected',
      decided_by = ${decidedBy},
      decided_at = NOW(),
      notes = COALESCE(${notes ?? null}, notes),
      updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${redemptionId} AND status = 'pending'
    RETURNING *
  `) as unknown as Redemption[];
  return { ok: !!rows[0], redemption: rows[0] };
}

export async function markRedemptionFulfilled(
  tenantId: string,
  redemptionId: number
): Promise<{ ok: boolean; redemption?: Redemption }> {
  const rows = (await sql`
    UPDATE workforce_incentive_redemptions SET
      status = 'fulfilled',
      fulfilled_at = NOW(),
      updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${redemptionId} AND status = 'approved'
    RETURNING *
  `) as unknown as Redemption[];
  return { ok: !!rows[0], redemption: rows[0] };
}

// ── Periodic sweeps ────────────────────────────────────────────────

export interface SweepResult {
  trigger: IncentiveTrigger;
  awarded_count: number;
  skipped_count: number;
  total_points: number;
}

/**
 * Award `no_incident_week` to every active employee with zero open safety
 * incidents AND zero open disciplinary cases in the last 7 days. Idempotent
 * per ISO week via source_event_id = `no_incident:YYYY-Www`.
 *
 * Safe to call from cron (e.g. every Monday morning) or via the agent tool.
 */
export async function sweepWeeklyNoIncident(tenantId: string): Promise<SweepResult> {
  const weekKey = isoWeekKey(new Date());
  const rule = await getRuleByTrigger(tenantId, 'no_incident_week');
  if (!rule) {
    return { trigger: 'no_incident_week', awarded_count: 0, skipped_count: 0, total_points: 0 };
  }

  const eligible = (await sql`
    SELECT e.id
    FROM workforce_employees e
    WHERE e.tenant_id = ${tenantId}
      AND e.employment_status = 'active'
      AND NOT EXISTS (
        SELECT 1 FROM workforce_safety_incidents i
        WHERE i.tenant_id = e.tenant_id
          AND i.reporter_employee_id = e.id
          AND i.occurred_at > NOW() - INTERVAL '7 days'
          AND i.severity IN ('serious','critical')
      )
      AND NOT EXISTS (
        SELECT 1 FROM workforce_cases c
        WHERE c.tenant_id = e.tenant_id
          AND c.employee_id = e.id
          AND c.case_type IN ('disciplinary','concern','near_miss')
          AND c.status IN ('open','in_progress')
          AND c.created_at > NOW() - INTERVAL '7 days'
      )
  `) as unknown as Array<{ id: number }>;

  let awarded = 0;
  let skipped = 0;
  for (const e of eligible) {
    const res = await awardPoints(tenantId, {
      employee_id: e.id,
      trigger: 'no_incident_week',
      source_event_id: `no_incident:${weekKey}`,
      reason: `Incident-free week ${weekKey}`,
      awarded_by_kind: 'system',
    });
    if (res.awarded) awarded++;
    else skipped++;
  }

  return {
    trigger: 'no_incident_week',
    awarded_count: awarded,
    skipped_count: skipped,
    total_points: awarded * rule.points,
  };
}

function isoWeekKey(d: Date): string {
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - dayNum + 3);
  const firstThursday = new Date(Date.UTC(date.getUTCFullYear(), 0, 4));
  const weekNum = 1 + Math.round(((date.getTime() - firstThursday.getTime()) / 86_400_000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
  return `${date.getUTCFullYear()}-W${String(weekNum).padStart(2, '0')}`;
}
