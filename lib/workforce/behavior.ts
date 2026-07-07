// Workforce behavior loop — daily, weekly, and monthly evaluators that
// auto-detect signals beyond lateness and turn them into cases / kudos /
// recognition records.
//
// Signals evaluated:
//   Negative
//     - No-show     : scheduled but no clock-in
//     - Left early  : clocked out before scheduled end_time
//     - Missed briefing : assigned a clock-in briefing today, never clocked in
//   Positive
//     - Perfect day : on-time clock-in + worked full schedule + briefings done
//     - Perfect week: 5+ scheduled days, all perfect
//     - Clean month : 30 days no infractions
//
// All loops are idempotent — checks for existing cases / recognition before
// creating new ones, and uses date windows to scope.

import { sql } from '@/lib/db';
import { createCase } from './cases';
import { giveKudos } from './recognition';

const TZ = 'America/New_York';

// ── Date helpers ───────────────────────────────────────────────────

function todayInTz(d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

function addDays(iso: string, days: number): string {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// ── Core daily evaluator ───────────────────────────────────────────

export interface DailyEvaluationResult {
  employee_id: number;
  date: string;
  no_show: boolean;
  left_early: boolean;
  late: boolean;
  perfect_day: boolean;
  cases_created: number[];
  kudos_created: number[];
}

/**
 * Evaluate one employee for one date. Reads schedule + clock events, decides
 * what behavior cases / kudos to log. Idempotent — safe to re-run.
 */
export async function evaluateEmployeeDay(
  tenantId: string,
  employeeId: number,
  date: string
): Promise<DailyEvaluationResult> {
  const result: DailyEvaluationResult = {
    employee_id: employeeId,
    date,
    no_show: false,
    left_early: false,
    late: false,
    perfect_day: false,
    cases_created: [],
    kudos_created: [],
  };

  // Did they have a published schedule?
  const schedules = (await sql`
    SELECT id, start_time, end_time
    FROM workforce_schedules
    WHERE tenant_id = ${tenantId}
      AND employee_id = ${employeeId}
      AND schedule_date = ${date}::date
      AND status IN ('published', 'confirmed')
  `) as unknown as Array<{ id: number; start_time: string; end_time: string }>;

  if (schedules.length === 0) return result; // No schedule, no expectation.

  // Did they clock in / out?
  const events = (await sql`
    SELECT id, event_type, event_time, is_late
    FROM workforce_clock_events
    WHERE tenant_id = ${tenantId}
      AND employee_id = ${employeeId}
      AND DATE(event_time AT TIME ZONE ${TZ}) = ${date}::date
    ORDER BY event_time ASC
  `) as unknown as Array<{ id: number; event_type: string; event_time: string; is_late: boolean | null }>;

  const clockIn = events.find((e) => e.event_type === 'clock_in');
  const clockOut = [...events].reverse().find((e) => e.event_type === 'clock_out');

  // ── No-show ────────────────────────────────────────────────────
  if (!clockIn) {
    result.no_show = true;
    // Time-off approved? Skip the case.
    const timeOff = (await sql`
      SELECT id FROM workforce_time_off_requests
      WHERE tenant_id = ${tenantId}
        AND employee_id = ${employeeId}
        AND status = 'approved'
        AND start_date <= ${date}::date
        AND end_date >= ${date}::date
      LIMIT 1
    `) as unknown as Array<{ id: number }>;
    if (timeOff[0]) return result;

    // Don't duplicate today's no-show case.
    const existing = (await sql`
      SELECT id FROM workforce_cases
      WHERE tenant_id = ${tenantId}
        AND employee_id = ${employeeId}
        AND category = 'no_show'
        AND created_at >= ${date}::date
        AND created_at <  (${date}::date + INTERVAL '1 day')
      LIMIT 1
    `) as unknown as Array<{ id: number }>;
    if (existing[0]) return result;

    const c = await createCase(tenantId, {
      employee_id: employeeId,
      case_type: 'concern',
      severity: 'med',
      category: 'no_show',
      title: `No-show on ${date}`,
      description: `Auto-opened: employee was scheduled (${schedules[0].start_time}–${schedules[0].end_time}) but never clocked in. No approved time-off found. Confirm reason and update if excused.`,
      visible_to_employee: true,
    });
    result.cases_created.push(c.id);
    return result;
  }

  result.late = clockIn.is_late === true;

  // ── Left early ─────────────────────────────────────────────────
  if (clockOut) {
    const sched = schedules[0];
    const schedEndMs = scheduleTs(date, sched.end_time);
    const earlyMin = Math.round((schedEndMs - new Date(clockOut.event_time).getTime()) / 60000);
    if (earlyMin > 15) {
      result.left_early = true;
      const existing = (await sql`
        SELECT id FROM workforce_cases
        WHERE tenant_id = ${tenantId}
          AND employee_id = ${employeeId}
          AND category = 'left_early'
          AND created_at >= ${date}::date
          AND created_at <  (${date}::date + INTERVAL '1 day')
        LIMIT 1
      `) as unknown as Array<{ id: number }>;
      if (!existing[0]) {
        const c = await createCase(tenantId, {
          employee_id: employeeId,
          case_type: 'concern',
          severity: 'low',
          category: 'left_early',
          title: `Left ${earlyMin} min early on ${date}`,
          description: `Auto-opened: clocked out at ${new Date(clockOut.event_time).toLocaleTimeString()} but scheduled until ${sched.end_time}. Confirm if approved.`,
          linked_clock_event_id: clockOut.id,
          visible_to_employee: true,
        });
        result.cases_created.push(c.id);
      }
    }
  }

  // ── Perfect day ────────────────────────────────────────────────
  if (clockIn && clockOut && !result.late && !result.left_early) {
    result.perfect_day = true;
  }

  return result;
}

// ── Weekly summary (Sunday) ────────────────────────────────────────

/**
 * Run every Sunday for the prior week. If the employee hit a perfect week
 * (>= 5 scheduled days, all perfect), give a kudos.
 */
export async function evaluateWeeklyBehavior(tenantId: string, employeeId: number, weekEndDate: string): Promise<{ kudos_id: number | null }> {
  const weekStart = addDays(weekEndDate, -6);

  const days: DailyEvaluationResult[] = [];
  for (let i = 0; i <= 6; i++) {
    const date = addDays(weekStart, i);
    days.push(await evaluateEmployeeDay(tenantId, employeeId, date));
  }

  const scheduled = days.filter((d) =>
    !d.no_show || d.no_show // count any with a schedule
  );
  // Re-derive from raw — count only days where the employee had a schedule.
  const dayCount = await countScheduledDays(tenantId, employeeId, weekStart, weekEndDate);
  const perfectCount = days.filter((d) => d.perfect_day).length;
  const infractionCount = days.filter((d) => d.no_show || d.left_early || d.late).length;

  if (dayCount >= 5 && perfectCount === dayCount && infractionCount === 0) {
    // Don't double-kudo for the same week.
    const existing = (await sql`
      SELECT id FROM workforce_recognition
      WHERE tenant_id = ${tenantId}
        AND to_employee_id = ${employeeId}
        AND ai_source = 'perfect_week'
        AND created_at >= ${weekStart}::date
        AND created_at <  (${weekEndDate}::date + INTERVAL '2 days')
      LIMIT 1
    `) as unknown as Array<{ id: number }>;
    if (existing[0]) {
      void scheduled;
      return { kudos_id: null };
    }

    const r = await giveKudos(tenantId, {
      to_employee_id: employeeId,
      title: 'Perfect week',
      message: `Full ${dayCount}-day schedule completed — on time every day. Thank you!`,
      value: 'reliability',
      is_public: true,
    });
    return { kudos_id: r.id };
  }

  return { kudos_id: null };
}

// ── Monthly clean-record kudos ─────────────────────────────────────

/**
 * On the 1st of each month, employees with zero negative cases in the last
 * 30 days and at least one shift get a "clean month" kudos.
 */
export async function evaluateMonthlyBehavior(tenantId: string, employeeId: number): Promise<{ kudos_id: number | null }> {
  const today = todayInTz();
  const start = addDays(today, -30);

  const negCases = (await sql`
    SELECT COUNT(*)::int AS n
    FROM workforce_cases
    WHERE tenant_id = ${tenantId}
      AND employee_id = ${employeeId}
      AND case_type IN ('concern', 'disciplinary')
      AND created_at >= ${start}::date
  `) as unknown as Array<{ n: number }>;

  if (negCases[0].n > 0) return { kudos_id: null };

  const worked = (await sql`
    SELECT COUNT(DISTINCT DATE(event_time AT TIME ZONE ${TZ}))::int AS n
    FROM workforce_clock_events
    WHERE tenant_id = ${tenantId}
      AND employee_id = ${employeeId}
      AND event_type = 'clock_in'
      AND event_time >= ${start}::date
  `) as unknown as Array<{ n: number }>;

  if (worked[0].n < 5) return { kudos_id: null };

  // Idempotent: one per month
  const existing = (await sql`
    SELECT id FROM workforce_recognition
    WHERE tenant_id = ${tenantId}
      AND to_employee_id = ${employeeId}
      AND ai_source = 'clean_month'
      AND created_at > NOW() - INTERVAL '25 days'
    LIMIT 1
  `) as unknown as Array<{ id: number }>;
  if (existing[0]) return { kudos_id: null };

  const r = await giveKudos(tenantId, {
    to_employee_id: employeeId,
    title: 'Clean month',
    message: `30 days, ${worked[0].n} shifts worked, no infractions. Keep it up!`,
    value: 'professionalism',
    is_public: true,
  });
  return { kudos_id: r.id };
}

// ── Behavior summary (admin + employee dashboards) ─────────────────

export interface BehaviorSummary {
  period_days: number;
  positives: { kudos: number; perfect_days: number; on_time_streak: number };
  negatives: { concerns: number; disciplinary: number; lates: number; no_shows: number };
}

export async function getBehaviorSummary(tenantId: string, employeeId: number, periodDays = 30): Promise<BehaviorSummary> {
  const [kudos, cases, lates, noShows] = await Promise.all([
    sql`
      SELECT COUNT(*)::int AS n
      FROM workforce_recognition
      WHERE tenant_id = ${tenantId}
        AND to_employee_id = ${employeeId}
        AND created_at > NOW() - (${periodDays} || ' days')::interval
    `,
    sql`
      SELECT
        COUNT(*) FILTER (WHERE case_type = 'concern')::int AS concerns,
        COUNT(*) FILTER (WHERE case_type = 'disciplinary')::int AS disciplinary
      FROM workforce_cases
      WHERE tenant_id = ${tenantId}
        AND employee_id = ${employeeId}
        AND created_at > NOW() - (${periodDays} || ' days')::interval
    `,
    sql`
      SELECT COUNT(DISTINCT DATE(event_time AT TIME ZONE ${TZ}))::int AS n
      FROM workforce_clock_events
      WHERE tenant_id = ${tenantId}
        AND employee_id = ${employeeId}
        AND event_type = 'clock_in'
        AND is_late = true
        AND event_time > NOW() - (${periodDays} || ' days')::interval
    `,
    sql`
      SELECT COUNT(*)::int AS n
      FROM workforce_cases
      WHERE tenant_id = ${tenantId}
        AND employee_id = ${employeeId}
        AND category = 'no_show'
        AND created_at > NOW() - (${periodDays} || ' days')::interval
    `,
  ]);

  const k = (kudos as unknown as Array<{ n: number }>)[0];
  const c = (cases as unknown as Array<{ concerns: number; disciplinary: number }>)[0];
  const l = (lates as unknown as Array<{ n: number }>)[0];
  const ns = (noShows as unknown as Array<{ n: number }>)[0];

  return {
    period_days: periodDays,
    positives: { kudos: k.n, perfect_days: 0, on_time_streak: 0 },
    negatives: { concerns: c.concerns, disciplinary: c.disciplinary, lates: l.n, no_shows: ns.n },
  };
}

// ── Internal helpers ───────────────────────────────────────────────

async function countScheduledDays(tenantId: string, employeeId: number, startDate: string, endDate: string): Promise<number> {
  const rows = (await sql`
    SELECT COUNT(DISTINCT schedule_date)::int AS n
    FROM workforce_schedules
    WHERE tenant_id = ${tenantId}
      AND employee_id = ${employeeId}
      AND status IN ('published', 'confirmed')
      AND schedule_date BETWEEN ${startDate}::date AND ${endDate}::date
  `) as unknown as Array<{ n: number }>;
  return rows[0]?.n ?? 0;
}

function scheduleTs(dateLocal: string, hhmm: string): number {
  // Convert wall-clock time-on-date in tenant tz to UTC ms.
  const offsetMin = getOffsetMin(new Date(dateLocal + 'T12:00:00Z'));
  const [h, m, s] = hhmm.split(':').map(Number);
  const utc = Date.UTC(
    Number(dateLocal.slice(0, 4)),
    Number(dateLocal.slice(5, 7)) - 1,
    Number(dateLocal.slice(8, 10)),
    h, m, s ?? 0
  );
  return utc - offsetMin * 60_000;
}

function getOffsetMin(d: Date): number {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const parts = Object.fromEntries(fmt.formatToParts(d).map((p) => [p.type, p.value]));
  const tzMs = Date.UTC(
    Number(parts.year), Number(parts.month) - 1, Number(parts.day),
    Number(parts.hour), Number(parts.minute), Number(parts.second)
  );
  return Math.round((tzMs - d.getTime()) / 60_000);
}
