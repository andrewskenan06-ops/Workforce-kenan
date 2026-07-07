// Attendance tracking — lateness detection, on-time streaks, and the
// behavior-loop that auto-creates coaching cases on repeat tardiness and
// kudos cases on positive milestones.
//
// Migration 039 adds: workforce_clock_events.{scheduled_start_at,
// scheduled_schedule_id, tardy_minutes, is_late}.
//
// All date math uses tenant timezone (defaults to America/New_York).

import { sql } from '@/lib/db';
import { createCase } from './cases';
import { awardPoints } from './incentives';
import { renderLatenessTemplate } from './lateness-templates';

// ── Configuration (tunable per-tenant later via settings table) ────

/** Minutes past scheduled start that still count as "on time". */
const GRACE_MINUTES = 5;

/** Lates within rolling window before auto-creating a coaching case. */
const LATE_THRESHOLD_FOR_CASE = 3;
const LATE_WINDOW_DAYS = 30;

/** Consecutive on-time days that triggers an automatic kudos case. */
const STREAK_THRESHOLD_FOR_KUDOS = 5;

// ── Types ───────────────────────────────────────────────────────────

export interface LatenessResult {
  /** True if clock-in was past grace period. */
  is_late: boolean;
  /** Minutes past scheduled_start. Negative = early. Null = no schedule. */
  tardy_minutes: number | null;
  /** ISO timestamp of the matched schedule's start. */
  scheduled_start_at: string | null;
  /** workforce_schedules.id, if matched. */
  schedule_id: number | null;
  /** Human-readable message to show the employee at clock-in. */
  message: string | null;
  /** Tone of the message — kiosk colors it differently. */
  tone: 'on_time' | 'gentle' | 'firm' | 'no_schedule';
}

export interface AttendanceMetrics {
  period_start: string;
  period_end: string;
  scheduled_days: number;
  worked_days: number;
  on_time_days: number;
  late_days: number;
  no_show_days: number;
  total_tardy_minutes: number;
  on_time_pct: number;
  current_streak_days: number;
}

// ── Lateness detection ──────────────────────────────────────────────

/**
 * Match a clock-in event to today's schedule and compute lateness.
 * Returns the metadata to write back onto the clock event.
 */
export async function detectLateness(
  tenantId: string,
  employeeId: number,
  eventTimeIso: string
): Promise<LatenessResult> {
  // Find today's schedule for this employee. Use tenant tz to determine "today".
  // Match the schedule whose start_time is closest to the clock-in time.
  const eventDateLocal = formatDateInTz(new Date(eventTimeIso), 'America/New_York');

  const schedules = (await sql`
    SELECT id, start_time, end_time
    FROM workforce_schedules
    WHERE tenant_id = ${tenantId}
      AND employee_id = ${employeeId}
      AND schedule_date = ${eventDateLocal}::date
      AND status IN ('published', 'confirmed')
    ORDER BY start_time ASC
  `) as unknown as Array<{ id: number; start_time: string; end_time: string }>;

  if (schedules.length === 0) {
    return {
      is_late: false,
      tardy_minutes: null,
      scheduled_start_at: null,
      schedule_id: null,
      message: null,
      tone: 'no_schedule',
    };
  }

  // Pick the schedule whose start is closest to event time (handles split shifts).
  const eventTime = new Date(eventTimeIso).getTime();
  let best = schedules[0];
  let bestDelta = Math.abs(scheduleStartTs(eventDateLocal, best.start_time) - eventTime);
  for (const s of schedules.slice(1)) {
    const ts = scheduleStartTs(eventDateLocal, s.start_time);
    const delta = Math.abs(ts - eventTime);
    if (delta < bestDelta) {
      best = s;
      bestDelta = delta;
    }
  }

  const scheduledStartTs = scheduleStartTs(eventDateLocal, best.start_time);
  const tardyMinutes = Math.round((eventTime - scheduledStartTs) / 60000);
  const isLate = tardyMinutes > GRACE_MINUTES;

  let message: string | null = null;
  let tone: LatenessResult['tone'] = 'on_time';

  if (isLate) {
    // Look at recent late count to choose tone.
    const lateCount = await getLateCount(tenantId, employeeId, LATE_WINDOW_DAYS);
    const newCount = lateCount + 1;
    const vars = { minutes: tardyMinutes, count: newCount, window: LATE_WINDOW_DAYS };
    if (newCount === 1) {
      message = await renderLatenessTemplate(tenantId, 'late_first', vars);
      tone = 'gentle';
    } else if (newCount === 2) {
      message = await renderLatenessTemplate(tenantId, 'late_second', vars);
      tone = 'gentle';
    } else if (newCount < LATE_THRESHOLD_FOR_CASE) {
      message = await renderLatenessTemplate(tenantId, 'late_third', vars);
      tone = 'firm';
    } else {
      message = await renderLatenessTemplate(tenantId, 'late_repeat', vars);
      tone = 'firm';
    }
  } else if (tardyMinutes < -10) {
    message = await renderLatenessTemplate(tenantId, 'early', { minutes_early: Math.abs(tardyMinutes) });
    tone = 'on_time';
  } else {
    message = await renderLatenessTemplate(tenantId, 'on_time', {});
    tone = 'on_time';
  }

  return {
    is_late: isLate,
    tardy_minutes: tardyMinutes,
    scheduled_start_at: new Date(scheduledStartTs).toISOString(),
    schedule_id: best.id,
    message,
    tone,
  };
}

/**
 * Persist lateness fields onto the clock event row.
 */
export async function recordLatenessOnEvent(
  tenantId: string,
  clockEventId: number,
  result: LatenessResult
): Promise<void> {
  if (!result.scheduled_start_at) return;
  await sql`
    UPDATE workforce_clock_events SET
      scheduled_start_at = ${result.scheduled_start_at},
      scheduled_schedule_id = ${result.schedule_id},
      tardy_minutes = ${result.tardy_minutes},
      is_late = ${result.is_late}
    WHERE tenant_id = ${tenantId} AND id = ${clockEventId}
  `;
}

// ── Behavior loop ──────────────────────────────────────────────────

/**
 * After a clock-in, evaluate whether to auto-create a coaching/disciplinary
 * case (repeat lateness) or a kudos case (on-time streak milestone).
 *
 * Idempotent — checks for an existing open case in the same window before
 * creating a new one.
 */
export async function evaluateBehaviorAfterClockIn(
  tenantId: string,
  employeeId: number,
  result: LatenessResult,
  clockEventId: number
): Promise<{ created_case_id: number | null; reason: string | null }> {
  // Award on-time points before the case-creation branches. Fail-soft: never
  // block clock-in on incentive errors (e.g. migration 052 not yet applied).
  if (!result.is_late && result.scheduled_start_at) {
    try {
      await awardPoints(tenantId, {
        employee_id: employeeId,
        trigger: 'on_time_clock_in',
        source_event_id: `clock_event:${clockEventId}`,
        clock_event_id: clockEventId,
        reason: 'On-time clock-in',
        awarded_by_kind: 'system',
      });
    } catch (err) {
      console.warn('[attendance] incentive award skipped:', err);
    }
  }

  if (result.is_late) {
    const lateCount = await getLateCount(tenantId, employeeId, LATE_WINDOW_DAYS);
    if (lateCount >= LATE_THRESHOLD_FOR_CASE) {
      // Don't open a duplicate case if one is already open for this window.
      const existing = (await sql`
        SELECT id FROM workforce_cases
        WHERE tenant_id = ${tenantId}
          AND employee_id = ${employeeId}
          AND category = 'attendance'
          AND status IN ('open', 'in_progress')
        LIMIT 1
      `) as unknown as Array<{ id: number }>;
      if (existing[0]) return { created_case_id: null, reason: 'case_already_open' };

      const c = await createCase(tenantId, {
        employee_id: employeeId,
        case_type: 'coaching',
        severity: 'low',
        category: 'attendance',
        title: `Repeat lateness — ${lateCount} times in ${LATE_WINDOW_DAYS} days`,
        description: `Auto-opened by attendance system. Employee has been late ${lateCount} times in the last ${LATE_WINDOW_DAYS} days. Most recent: ${result.tardy_minutes} minutes late on ${new Date().toLocaleDateString()}. Recommend a coaching conversation about punctuality and any underlying issues.`,
        linked_clock_event_id: clockEventId,
        visible_to_employee: true,
      });
      return { created_case_id: c.id, reason: 'late_threshold_exceeded' };
    }
    return { created_case_id: null, reason: 'late_below_threshold' };
  }

  // On-time path: reward streaks at configured milestones.
  if (result.tardy_minutes !== null && result.tardy_minutes <= GRACE_MINUTES) {
    const streak = await getOnTimeStreak(tenantId, employeeId);
    if (streak === STREAK_THRESHOLD_FOR_KUDOS || (streak > 0 && streak % 20 === 0)) {
      const existing = (await sql`
        SELECT id FROM workforce_cases
        WHERE tenant_id = ${tenantId}
          AND employee_id = ${employeeId}
          AND case_type = 'kudos'
          AND created_at > NOW() - INTERVAL '7 days'
        LIMIT 1
      `) as unknown as Array<{ id: number }>;
      if (existing[0]) return { created_case_id: null, reason: 'kudos_recently_logged' };

      const c = await createCase(tenantId, {
        employee_id: employeeId,
        case_type: 'kudos',
        severity: 'info',
        category: 'punctuality',
        title: `${streak}-day on-time streak`,
        description: `Auto-recognized by attendance system. ${streak} consecutive scheduled days on time. Consider a verbal recognition or thank-you message.`,
        visible_to_employee: true,
      });
      return { created_case_id: c.id, reason: 'on_time_streak_milestone' };
    }
  }

  return { created_case_id: null, reason: null };
}

// ── Streak + metrics queries ────────────────────────────────────────

/** Count of distinct late days in the rolling window. */
export async function getLateCount(
  tenantId: string,
  employeeId: number,
  windowDays: number
): Promise<number> {
  const rows = (await sql`
    SELECT COUNT(DISTINCT DATE(event_time AT TIME ZONE 'America/New_York'))::int AS n
    FROM workforce_clock_events
    WHERE tenant_id = ${tenantId}
      AND employee_id = ${employeeId}
      AND event_type = 'clock_in'
      AND is_late = true
      AND event_time > NOW() - (${windowDays} || ' days')::interval
  `) as unknown as Array<{ n: number }>;
  return rows[0]?.n ?? 0;
}

/** Number of consecutive scheduled days the employee was on time (ending today). */
export async function getOnTimeStreak(
  tenantId: string,
  employeeId: number
): Promise<number> {
  // Walk backwards: for each scheduled day, did they clock in on time?
  // Stop at the first late day (or no clock-in on a scheduled day).
  const rows = (await sql`
    WITH days AS (
      SELECT s.schedule_date,
             ce.is_late,
             ce.id AS clock_event_id
      FROM workforce_schedules s
      LEFT JOIN workforce_clock_events ce
        ON ce.tenant_id = s.tenant_id
        AND ce.employee_id = s.employee_id
        AND ce.event_type = 'clock_in'
        AND DATE(ce.event_time AT TIME ZONE 'America/New_York') = s.schedule_date
      WHERE s.tenant_id = ${tenantId}
        AND s.employee_id = ${employeeId}
        AND s.status IN ('published', 'confirmed')
        AND s.schedule_date <= CURRENT_DATE
      ORDER BY s.schedule_date DESC
      LIMIT 60
    )
    SELECT schedule_date, is_late, clock_event_id FROM days
  `) as unknown as Array<{ schedule_date: string; is_late: boolean | null; clock_event_id: number | null }>;

  // Today in ET, used to decide whether to skip a missing clock-in.
  const todayEt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());

  let streak = 0;
  for (const r of rows) {
    // No clock-in on a scheduled day breaks the streak — unless that day is
    // *literally today* and they may not have clocked in yet. Previously the
    // check used rows.indexOf === 0, which is "most recent past scheduled
    // day". On a Sunday-off / Saturday-no-show, that silently skipped
    // Saturday and inflated the streak.
    const isToday = String(r.schedule_date).slice(0, 10) === todayEt;
    if (!r.clock_event_id) {
      if (isToday) continue;
      break;
    }
    if (r.is_late) break;
    streak++;
  }
  return streak;
}

/** Aggregate attendance metrics for a window (admin scorecard). */
export async function getAttendanceMetrics(
  tenantId: string,
  employeeId: number,
  periodStart: string,
  periodEnd: string
): Promise<AttendanceMetrics> {
  const rows = (await sql`
    SELECT
      COUNT(DISTINCT s.schedule_date)::int AS scheduled_days,
      COUNT(DISTINCT CASE WHEN ce.id IS NOT NULL THEN s.schedule_date END)::int AS worked_days,
      COUNT(DISTINCT CASE WHEN ce.is_late = false AND ce.id IS NOT NULL THEN s.schedule_date END)::int AS on_time_days,
      COUNT(DISTINCT CASE WHEN ce.is_late = true THEN s.schedule_date END)::int AS late_days,
      COUNT(DISTINCT CASE WHEN ce.id IS NULL THEN s.schedule_date END)::int AS no_show_days,
      COALESCE(SUM(CASE WHEN ce.is_late = true THEN ce.tardy_minutes END), 0)::int AS total_tardy_minutes
    FROM workforce_schedules s
    LEFT JOIN workforce_clock_events ce
      ON ce.tenant_id = s.tenant_id
      AND ce.employee_id = s.employee_id
      AND ce.event_type = 'clock_in'
      AND DATE(ce.event_time AT TIME ZONE 'America/New_York') = s.schedule_date
    WHERE s.tenant_id = ${tenantId}
      AND s.employee_id = ${employeeId}
      AND s.schedule_date BETWEEN ${periodStart}::date AND ${periodEnd}::date
      AND s.status IN ('published', 'confirmed')
  `) as unknown as Array<{
    scheduled_days: number; worked_days: number; on_time_days: number;
    late_days: number; no_show_days: number; total_tardy_minutes: number;
  }>;

  const r = rows[0] ?? { scheduled_days: 0, worked_days: 0, on_time_days: 0, late_days: 0, no_show_days: 0, total_tardy_minutes: 0 };
  const onTimePct = r.scheduled_days > 0 ? Math.round((r.on_time_days / r.scheduled_days) * 1000) / 10 : 0;
  const streak = await getOnTimeStreak(tenantId, employeeId);

  return { ...r, on_time_pct: onTimePct, current_streak_days: streak, period_start: periodStart, period_end: periodEnd };
}

// ── Helpers ────────────────────────────────────────────────────────

function formatDateInTz(d: Date, tz: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  return parts; // YYYY-MM-DD
}

/**
 * Convert a date+time in tenant tz (America/New_York) to a UTC timestamp ms.
 * dateLocal: YYYY-MM-DD; startTime: HH:MM[:SS] (24h, tenant-local).
 */
function scheduleStartTs(dateLocal: string, startTime: string): number {
  // Build "YYYY-MM-DD HH:MM:SS America/New_York"-equivalent UTC by figuring out
  // the tz offset for that local date (handles DST automatically).
  const tz = 'America/New_York';
  // First guess: assume EST/EDT offset using the offset for noon on that date.
  const noon = new Date(`${dateLocal}T12:00:00Z`);
  const offsetMin = getTzOffsetMinutes(noon, tz);
  const [h, m, s] = startTime.split(':').map(Number);
  // Local (wall clock) time as UTC:
  const utcMs = Date.UTC(
    Number(dateLocal.slice(0, 4)),
    Number(dateLocal.slice(5, 7)) - 1,
    Number(dateLocal.slice(8, 10)),
    h, m, s ?? 0
  );
  // Wall-clock UTC minus offset (EST = -300, so subtract -300 → add 300 min)
  return utcMs - offsetMin * 60_000;
}

function getTzOffsetMinutes(d: Date, tz: string): number {
  // Compare d formatted in tz vs UTC to derive offset.
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const parts = Object.fromEntries(formatter.formatToParts(d).map((p) => [p.type, p.value]));
  const tzMs = Date.UTC(
    Number(parts.year), Number(parts.month) - 1, Number(parts.day),
    Number(parts.hour), Number(parts.minute), Number(parts.second)
  );
  return Math.round((tzMs - d.getTime()) / 60_000);
}

// ── Historical hours from NetSuite employee_time mirror ───────────

export interface RecentHours {
  last_7_days: number;
  last_30_days: number;
  /** Hours from Sunday → today in tenant tz (America/New_York). */
  this_week_hours: number;
  /** Hours from the prior Sunday → prior Saturday in tenant tz. */
  last_week_hours: number;
  last_paystub_hours: number | null;
  source: 'native' | 'mirror' | 'none';
}

/**
 * Week boundaries in tenant tz (America/New_York), Sunday-start.
 * Returns ISO UTC timestamps suitable for SQL comparison against event_time.
 */
function weekBoundsET(now = new Date()): {
  thisStart: string; thisEnd: string; lastStart: string; lastEnd: string;
  thisStartDate: string; thisEndDate: string; lastStartDate: string; lastEndDate: string;
} {
  const tz = 'America/New_York';
  const todayLocal = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now); // YYYY-MM-DD
  // Day-of-week for noon today in ET (avoids DST midnight wobble).
  const noonProbe = new Date(`${todayLocal}T12:00:00Z`);
  const dowLabel = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' }).format(noonProbe);
  const dowMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const dow = dowMap[dowLabel] ?? 0;

  const baseDate = new Date(`${todayLocal}T00:00:00Z`);
  const isoDate = (d: Date) => d.toISOString().slice(0, 10);

  const thisStartDateObj = new Date(baseDate);
  thisStartDateObj.setUTCDate(baseDate.getUTCDate() - dow);
  const thisStartDate = isoDate(thisStartDateObj);

  const thisEndDate = isoDate(baseDate); // through today

  const lastStartDateObj = new Date(thisStartDateObj);
  lastStartDateObj.setUTCDate(thisStartDateObj.getUTCDate() - 7);
  const lastStartDate = isoDate(lastStartDateObj);

  const lastEndDateObj = new Date(thisStartDateObj);
  lastEndDateObj.setUTCDate(thisStartDateObj.getUTCDate() - 1);
  const lastEndDate = isoDate(lastEndDateObj);

  // Convert each local-midnight boundary to a UTC instant via tz-offset math.
  const toUtc = (dateLocal: string, endOfDay = false): string => {
    const hms = endOfDay ? '23:59:59.999' : '00:00:00.000';
    const wallUtc = Date.parse(`${dateLocal}T${hms}Z`);
    // Offset of ET at that moment
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hour12: false,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    const parts = Object.fromEntries(formatter.formatToParts(new Date(wallUtc)).map((p) => [p.type, p.value]));
    const tzMs = Date.UTC(
      Number(parts.year), Number(parts.month) - 1, Number(parts.day),
      Number(parts.hour), Number(parts.minute), Number(parts.second),
    );
    const offsetMin = Math.round((tzMs - wallUtc) / 60_000);
    return new Date(wallUtc - offsetMin * 60_000).toISOString();
  };

  return {
    thisStart: toUtc(thisStartDate, false),
    thisEnd:   toUtc(thisEndDate,   true),
    lastStart: toUtc(lastStartDate, false),
    lastEnd:   toUtc(lastEndDate,   true),
    thisStartDate, thisEndDate, lastStartDate, lastEndDate,
  };
}

/**
 * Aggregate the employee's recent hours. Prefers native workforce_clock_events;
 * falls back to the NetSuite employee_time mirror so /pay-style history is
 * visible even before TAINDOS-native time tracking has any data.
 *
 * Matches the mirror by `first_name || ' ' || last_name` (NetSuite stores
 * full-display-name in employee_time.employee).
 */
export async function getRecentHours(
  tenantId: string,
  employeeId: number,
  fullName: string
): Promise<RecentHours> {
  const bounds = weekBoundsET();

  // Decide native vs mirror by event count alone — any aggregate computed
  // here would also need pairAndSum to be correct (telescoping epoch-hours
  // across clock_in/clock_out doesn't account for breaks and misbehaves on
  // window edges), so the prior "h7" column was unused dead weight.
  const native = (await sql`
    SELECT COUNT(*) FILTER (WHERE event_type IN ('clock_in','clock_out'))::int AS evts
    FROM workforce_clock_events
    WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId}
      AND event_time > NOW() - INTERVAL '30 days'
  `) as unknown as Array<{ evts: number }>;

  if (native[0]?.evts && native[0].evts > 4) {
    // Has real native data — compute properly via paired events.
    const rows = (await sql`
      SELECT event_type, event_time
      FROM workforce_clock_events
      WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId}
        AND event_time > NOW() - INTERVAL '30 days'
      ORDER BY event_time ASC
    `) as unknown as Array<{ event_type: string; event_time: string }>;
    const sums = pairAndSum(rows, bounds);
    return {
      last_7_days: sums.last7,
      last_30_days: sums.last30,
      this_week_hours: sums.thisWeek,
      last_week_hours: sums.lastWeek,
      last_paystub_hours: null,
      source: 'native',
    };
  }

  // Mirror fallback — sum hours_decimal grouped by date window.
  try {
    const sums = (await sql`
      SELECT
        COALESCE(SUM(CASE WHEN work_date >  CURRENT_DATE - INTERVAL '7 days'  THEN hours_decimal END), 0)::numeric AS h7,
        COALESCE(SUM(CASE WHEN work_date >  CURRENT_DATE - INTERVAL '30 days' THEN hours_decimal END), 0)::numeric AS h30,
        COALESCE(SUM(CASE WHEN work_date BETWEEN ${bounds.thisStartDate}::date AND ${bounds.thisEndDate}::date THEN hours_decimal END), 0)::numeric AS h_this,
        COALESCE(SUM(CASE WHEN work_date BETWEEN ${bounds.lastStartDate}::date AND ${bounds.lastEndDate}::date THEN hours_decimal END), 0)::numeric AS h_last
      FROM employee_time
      WHERE employee = ${fullName}
        AND hours_decimal IS NOT NULL
    `) as unknown as Array<{ h7: number; h30: number; h_this: number; h_last: number }>;

    const last7 = Number(sums[0]?.h7 ?? 0);
    const last30 = Number(sums[0]?.h30 ?? 0);
    const thisWeek = Number(sums[0]?.h_this ?? 0);
    const lastWeek = Number(sums[0]?.h_last ?? 0);

    // Most-recent paystub gross hours as a "last paystub" reference
    const stub = (await sql`
      SELECT COALESCE(SUM(hours_decimal), 0)::numeric AS h
      FROM employee_time
      WHERE employee = ${fullName}
        AND hours_decimal IS NOT NULL
        AND work_date IN (
          SELECT DISTINCT work_date FROM employee_time
          WHERE employee = ${fullName} AND hours_decimal IS NOT NULL
          ORDER BY work_date DESC LIMIT 7
        )
    `) as unknown as Array<{ h: number }>;

    const stubHours = stub[0]?.h ? Number(stub[0].h) : null;
    if (last30 === 0 && last7 === 0 && thisWeek === 0 && lastWeek === 0) {
      return {
        last_7_days: 0, last_30_days: 0,
        this_week_hours: 0, last_week_hours: 0,
        last_paystub_hours: stubHours, source: stubHours ? 'mirror' : 'none',
      };
    }
    return {
      last_7_days: round1(last7), last_30_days: round1(last30),
      this_week_hours: round1(thisWeek), last_week_hours: round1(lastWeek),
      last_paystub_hours: stubHours, source: 'mirror',
    };
  } catch (err) {
    console.warn('[attendance] employee_time fallback unavailable:', err);
    return {
      last_7_days: 0, last_30_days: 0,
      this_week_hours: 0, last_week_hours: 0,
      last_paystub_hours: null, source: 'none',
    };
  }
}

const round1 = (n: number) => Math.round(n * 10) / 10;

function pairAndSum(
  events: Array<{ event_type: string; event_time: string }>,
  bounds: ReturnType<typeof weekBoundsET>,
): { last7: number; last30: number; thisWeek: number; lastWeek: number } {
  let last7 = 0, last30 = 0, thisWeek = 0, lastWeek = 0;
  let inAt: Date | null = null;
  const sevenAgo = Date.now() - 7 * 86400000;
  const thisStartMs = Date.parse(bounds.thisStart);
  const thisEndMs   = Date.parse(bounds.thisEnd);
  const lastStartMs = Date.parse(bounds.lastStart);
  const lastEndMs   = Date.parse(bounds.lastEnd);

  for (const e of events) {
    if (e.event_type === 'clock_in') {
      inAt = new Date(e.event_time);
    } else if (e.event_type === 'clock_out' && inAt) {
      const outAt = new Date(e.event_time);
      const outMs = outAt.getTime();
      const h = (outMs - inAt.getTime()) / 3600000;
      last30 += h;
      if (outMs > sevenAgo) last7 += h;
      // Bucket by the clock-out instant. Most shifts don't cross the Sunday
      // boundary; the rare ones that do get attributed to the day they ended.
      if (outMs >= thisStartMs && outMs <= thisEndMs) thisWeek += h;
      else if (outMs >= lastStartMs && outMs <= lastEndMs) lastWeek += h;
      inAt = null;
    }
  }
  return { last7: round1(last7), last30: round1(last30), thisWeek: round1(thisWeek), lastWeek: round1(lastWeek) };
}

// ── Recent shifts (clock-page activity log) ───────────────────────

export interface RecentShift {
  date: string;
  hours: number;
  category: string | null;
  source: 'native' | 'mirror';
}

/**
 * Last N days of worked shifts for the employee. Native first
 * (paired clock_in/clock_out from workforce_clock_events), fallback to
 * NetSuite employee_time mirror.
 */
export async function getRecentShifts(
  tenantId: string,
  employeeId: number,
  fullName: string,
  days = 14
): Promise<RecentShift[]> {
  // Native: aggregate paired events per local date.
  const events = (await sql`
    SELECT event_type, event_time
    FROM workforce_clock_events
    WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId}
      AND event_time > NOW() - (${days} || ' days')::interval
    ORDER BY event_time ASC
  `) as unknown as Array<{ event_type: string; event_time: string }>;

  if (events.length >= 4) {
    const byDay = new Map<string, number>();
    let inAt: Date | null = null;
    for (const e of events) {
      if (e.event_type === 'clock_in') {
        inAt = new Date(e.event_time);
      } else if (e.event_type === 'clock_out' && inAt) {
        const out = new Date(e.event_time);
        const day = out.toISOString().slice(0, 10);
        const h = (out.getTime() - inAt.getTime()) / 3600000;
        byDay.set(day, (byDay.get(day) ?? 0) + h);
        inAt = null;
      }
    }
    return [...byDay.entries()]
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([date, hours]) => ({
        date,
        hours: Math.round(hours * 10) / 10,
        category: null,
        source: 'native' as const,
      }));
  }

  // Mirror fallback
  try {
    const rows = (await sql`
      SELECT work_date::text AS date, hours_decimal AS hours, payroll_item
      FROM employee_time
      WHERE employee = ${fullName}
        AND hours_decimal IS NOT NULL
        AND work_date > CURRENT_DATE - (${days} || ' days')::interval
      ORDER BY work_date DESC
    `) as unknown as Array<{ date: string; hours: number; payroll_item: string | null }>;
    return rows.map((r) => ({
      date: r.date,
      hours: Number(r.hours),
      category: r.payroll_item,
      source: 'mirror' as const,
    }));
  } catch {
    return [];
  }
}

// ── Live earnings (employee dashboard widget) ──────────────────────

/**
 * Compute today's earnings so far based on hours_today and the employee's pay_rate.
 * Returns null if pay_rate is missing or pay_type is salary.
 */
export async function getEarningsToday(
  tenantId: string,
  employeeId: number,
  hoursToday: number
): Promise<{ earnings_today: number; pay_rate: number; currency: 'USD' } | null> {
  const rows = (await sql`
    SELECT pay_rate, pay_type
    FROM workforce_employees
    WHERE tenant_id = ${tenantId} AND id = ${employeeId}
    LIMIT 1
  `) as unknown as Array<{ pay_rate: number | null; pay_type: string | null }>;
  if (!rows[0] || rows[0].pay_rate == null || rows[0].pay_type !== 'hourly') return null;
  const earnings = Math.round(hoursToday * rows[0].pay_rate * 100) / 100;
  return { earnings_today: earnings, pay_rate: Number(rows[0].pay_rate), currency: 'USD' };
}
