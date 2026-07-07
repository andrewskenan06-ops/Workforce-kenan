// Daily timesheet — per-employee summary for a single calendar day.
// Walks workforce_clock_events for the date in ET, aggregates each employee's
// shift segments (clock_in → clock_out, with break_start/break_end pauses),
// and joins workforce_employees to surface name + pay rate so the admin
// daily attendance view can show hours and estimated pay in one table.

import { sql } from '@/lib/db';

export interface DailyEmployeeSummary {
  employee_id: number;
  employee_number: string;
  first_name: string;
  last_name: string;
  preferred_name: string | null;
  pay_rate: number | null;
  pay_type: string;
  first_clock_in: string | null;
  last_clock_out: string | null;
  total_hours: number;
  break_hours: number;
  /** Number of distinct calendar days (in ET) the employee punched in within
   *  the queried range. Only meaningful for weekly/monthly views. */
  days_worked: number;
  /** Worked hours classified as regular (≤ 40/wk per Sun→Sat payroll week,
   *  summed across the queried range). */
  regular_hours: number;
  /** Worked hours classified as overtime (> 40/wk per Sun→Sat payroll week,
   *  summed across the queried range). */
  overtime_hours: number;
  /** Approved PTO hours that fall in the queried range, sourced from
   *  workforce_time_off_requests. */
  pto_hours: number;
  is_currently_clocked_in: boolean;
  is_on_break: boolean;
  estimated_pay: number;
}

interface EventRow {
  employee_id: number;
  employee_number: string;
  first_name: string;
  last_name: string;
  preferred_name: string | null;
  pay_rate: number | null;
  pay_type: string;
  event_type: 'clock_in' | 'clock_out' | 'break_start' | 'break_end';
  event_time: string;
}

// ── PTO + OT helpers ─────────────────────────────────────────────────

/**
 * Approved PTO hours per employee in [startDate, endDate]. Sums
 * hours_requested when set; falls back to days × 8h for legacy "full day"
 * requests. Result is keyed by employee_id.
 */
async function getPtoHoursInRange(
  tenantId: string,
  startDate: string,
  endDate: string,
): Promise<Map<number, number>> {
  const rows = (await sql`
    SELECT employee_id, start_date, end_date, hours_requested
    FROM workforce_time_off_requests
    WHERE tenant_id = ${tenantId}
      AND status = 'approved'
      AND start_date::date <= ${endDate}::date
      AND end_date::date   >= ${startDate}::date
  `) as Array<{
    employee_id: number;
    start_date: string | Date;
    end_date: string | Date;
    hours_requested: string | number | null;
  }>;

  const map = new Map<number, number>();
  for (const r of rows) {
    let hours: number;
    if (r.hours_requested != null) {
      hours = Number(r.hours_requested);
    } else {
      // Full-day default: 8h × overlap days within [startDate, endDate].
      const reqStart = String(r.start_date).slice(0, 10);
      const reqEnd = String(r.end_date).slice(0, 10);
      const overlapStart = reqStart > startDate ? reqStart : startDate;
      const overlapEnd = reqEnd < endDate ? reqEnd : endDate;
      const a = new Date(overlapStart + 'T12:00:00Z').getTime();
      const b = new Date(overlapEnd + 'T12:00:00Z').getTime();
      const days = Math.max(1, Math.round((b - a) / 86_400_000) + 1);
      hours = days * 8;
    }
    map.set(r.employee_id, (map.get(r.employee_id) ?? 0) + hours);
  }
  return map;
}

// Sun→Sat week start (in ET) for a given timestamp. Returns YYYY-MM-DD.
// Must match weekPeriodFor() in daily-approvals.ts — that's the boundary the
// parent workforce_timesheets rows (and therefore payroll) use. Diverging
// would split a week's OT across two payroll periods.
function weekKeyET(t: Date): string {
  const etDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(t);
  const [y, m, d] = etDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12));
  dt.setUTCDate(dt.getUTCDate() - dt.getUTCDay()); // back up to Sunday
  return dt.toISOString().slice(0, 10);
}

/** Apply the weekly OT rule (>40h/wk = OT) to a {weekStart → ms} bag. */
function splitRegularOTFromWeeks(weekMsByKey: Map<string, number>): {
  regular_hours: number;
  overtime_hours: number;
} {
  let regularH = 0;
  let otH = 0;
  for (const ms of weekMsByKey.values()) {
    const h = Math.max(0, ms / 3_600_000);
    regularH += Math.min(h, 40);
    otH += Math.max(0, h - 40);
  }
  return {
    regular_hours: Math.round(regularH * 100) / 100,
    overtime_hours: Math.round(otH * 100) / 100,
  };
}

/**
 * Date is YYYY-MM-DD in ET. Returns one row per employee who had any clock
 * event that day, sorted by first clock-in time (earliest first), with
 * still-on-the-clock employees pinned to the top.
 */
export async function getDailyTimesheet(
  tenantId: string,
  date: string,
): Promise<DailyEmployeeSummary[]> {
  const events = (await sql`
    SELECT c.employee_id,
           e.employee_number, e.first_name, e.last_name, e.preferred_name,
           e.pay_rate, e.pay_type,
           c.event_type, c.event_time
    FROM workforce_clock_events c
    JOIN workforce_employees e ON e.id = c.employee_id AND e.tenant_id = c.tenant_id
    WHERE c.tenant_id = ${tenantId}
      AND ((c.event_time AT TIME ZONE 'America/New_York')::date) = ${date}::date
    ORDER BY c.employee_id, c.event_time
  `) as EventRow[];

  // PTO is independent of clock events — fetch in parallel and merge below.
  const ptoMap = await getPtoHoursInRange(tenantId, date, date);

  if (events.length === 0 && ptoMap.size === 0) return [];

  // Group by employee then aggregate.
  const byEmployee = new Map<number, EventRow[]>();
  for (const e of events) {
    const arr = byEmployee.get(e.employee_id) ?? [];
    arr.push(e);
    byEmployee.set(e.employee_id, arr);
  }

  const now = Date.now();
  const summaries: DailyEmployeeSummary[] = [];

  for (const [employeeId, evts] of byEmployee) {
    const head = evts[0];

    let firstClockIn: string | null = null;
    let lastClockOut: string | null = null;
    let workMs = 0;
    let breakMs = 0;
    let segmentStart: Date | null = null; // on-clock segment
    let breakStart: Date | null = null;   // currently-on-break

    for (const evt of evts) {
      const t = new Date(evt.event_time);
      if (evt.event_type === 'clock_in') {
        if (!firstClockIn) firstClockIn = evt.event_time;
        segmentStart = t;
        breakStart = null;
      } else if (evt.event_type === 'break_end') {
        if (breakStart) {
          breakMs += t.getTime() - breakStart.getTime();
          breakStart = null;
        }
        segmentStart = t;
      } else if (evt.event_type === 'break_start' && segmentStart) {
        workMs += t.getTime() - segmentStart.getTime();
        segmentStart = null;
        breakStart = t;
      } else if (evt.event_type === 'clock_out' && segmentStart) {
        workMs += t.getTime() - segmentStart.getTime();
        segmentStart = null;
        lastClockOut = evt.event_time;
      }
    }

    // Still on the clock — count time up to now toward today's hours.
    const isCurrentlyClockedIn = segmentStart != null;
    const isOnBreak = breakStart != null;
    if (segmentStart) workMs += now - segmentStart.getTime();
    if (breakStart) breakMs += now - breakStart.getTime();

    const totalHours = Math.max(0, workMs / 3_600_000);
    const breakHours = Math.max(0, breakMs / 3_600_000);
    const payRate = head.pay_rate != null ? Number(head.pay_rate) : null;
    // Hourly: hours × rate. Salaried: rate is annual/biweekly etc.; show null
    // and let the UI fall back to "—" instead of guessing.
    const estimatedPay = payRate != null && head.pay_type === 'hourly'
      ? totalHours * payRate
      : 0;

    // Single-day view: there's no weekly OT signal in scope, so all worked
    // hours fall under "regular". OT only kicks in on Week/Month views.
    summaries.push({
      employee_id: employeeId,
      employee_number: head.employee_number,
      first_name: head.first_name,
      last_name: head.last_name,
      preferred_name: head.preferred_name,
      pay_rate: payRate,
      days_worked: 1,
      pay_type: head.pay_type,
      first_clock_in: firstClockIn,
      last_clock_out: lastClockOut,
      total_hours: Math.round(totalHours * 100) / 100,
      break_hours: Math.round(breakHours * 100) / 100,
      regular_hours: Math.round(totalHours * 100) / 100,
      overtime_hours: 0,
      pto_hours: Math.round((ptoMap.get(employeeId) ?? 0) * 100) / 100,
      is_currently_clocked_in: isCurrentlyClockedIn,
      is_on_break: isOnBreak,
      estimated_pay: Math.round(estimatedPay * 100) / 100,
    });
  }

  // Surface PTO-only days too (employee took PTO but didn't punch in).
  for (const [employeeId, hours] of ptoMap) {
    if (summaries.some((s) => s.employee_id === employeeId)) continue;
    // Need a join hit for the name; do it inline. Cheap because PTO-only
    // employees in a single day are rare.
    const empRows = (await sql`
      SELECT id, employee_number, first_name, last_name, preferred_name, pay_rate, pay_type
      FROM workforce_employees
      WHERE tenant_id = ${tenantId} AND id = ${employeeId}
      LIMIT 1
    `) as Array<{
      id: number; employee_number: string; first_name: string; last_name: string;
      preferred_name: string | null; pay_rate: string | number | null; pay_type: string;
    }>;
    const e = empRows[0];
    if (!e) continue;
    summaries.push({
      employee_id: e.id,
      employee_number: e.employee_number,
      first_name: e.first_name,
      last_name: e.last_name,
      preferred_name: e.preferred_name,
      pay_rate: e.pay_rate != null ? Number(e.pay_rate) : null,
      pay_type: e.pay_type,
      days_worked: 0,
      first_clock_in: null,
      last_clock_out: null,
      total_hours: 0,
      break_hours: 0,
      regular_hours: 0,
      overtime_hours: 0,
      pto_hours: Math.round(hours * 100) / 100,
      is_currently_clocked_in: false,
      is_on_break: false,
      estimated_pay: 0,
    });
  }

  // On-clock employees first, then by earliest clock-in.
  summaries.sort((a, b) => {
    if (a.is_currently_clocked_in !== b.is_currently_clocked_in) {
      return a.is_currently_clocked_in ? -1 : 1;
    }
    const aT = a.first_clock_in ? new Date(a.first_clock_in).getTime() : Infinity;
    const bT = b.first_clock_in ? new Date(b.first_clock_in).getTime() : Infinity;
    return aT - bT;
  });

  return summaries;
}

/**
 * Same per-employee summary as getDailyTimesheet but aggregated across an
 * arbitrary [start, end] range in ET. Used by the Daily Timesheet page's
 * Week / Month views. first_clock_in / last_clock_out are the earliest /
 * latest punches across the range. days_worked is the count of distinct
 * ET calendar days the employee punched in.
 */
export async function getTimesheetForRange(
  tenantId: string,
  startDate: string,
  endDate: string,
): Promise<DailyEmployeeSummary[]> {
  const events = (await sql`
    SELECT c.employee_id,
           e.employee_number, e.first_name, e.last_name, e.preferred_name,
           e.pay_rate, e.pay_type,
           c.event_type, c.event_time
    FROM workforce_clock_events c
    JOIN workforce_employees e ON e.id = c.employee_id AND e.tenant_id = c.tenant_id
    WHERE c.tenant_id = ${tenantId}
      AND ((c.event_time AT TIME ZONE 'America/New_York')::date) BETWEEN ${startDate}::date AND ${endDate}::date
    ORDER BY c.employee_id, c.event_time
  `) as EventRow[];

  // PTO is independent of clock events; fetched separately and merged in.
  const ptoMap = await getPtoHoursInRange(tenantId, startDate, endDate);

  if (events.length === 0 && ptoMap.size === 0) return [];

  const byEmployee = new Map<number, EventRow[]>();
  for (const e of events) {
    const arr = byEmployee.get(e.employee_id) ?? [];
    arr.push(e);
    byEmployee.set(e.employee_id, arr);
  }

  const now = Date.now();
  const summaries: DailyEmployeeSummary[] = [];

  for (const [employeeId, evts] of byEmployee) {
    const head = evts[0];
    const daysWorked = new Set<string>();
    // Track ms-per-week so we can apply the >40h/wk OT rule at the end.
    const weekMs = new Map<string, number>();

    let firstClockIn: string | null = null;
    let lastClockOut: string | null = null;
    let workMs = 0;
    let breakMs = 0;
    let segmentStart: Date | null = null;
    let breakStart: Date | null = null;

    function addToWeek(start: Date, end: Date) {
      const ms = end.getTime() - start.getTime();
      if (ms <= 0) return;
      const key = weekKeyET(start);
      weekMs.set(key, (weekMs.get(key) ?? 0) + ms);
    }

    for (const evt of evts) {
      const t = new Date(evt.event_time);
      if (evt.event_type === 'clock_in') {
        if (!firstClockIn) firstClockIn = evt.event_time;
        // Track distinct ET calendar days the employee actually punched in.
        const etDay = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'America/New_York',
          year: 'numeric', month: '2-digit', day: '2-digit',
        }).format(t);
        daysWorked.add(etDay);
        segmentStart = t;
        breakStart = null;
      } else if (evt.event_type === 'break_end') {
        if (breakStart) {
          breakMs += t.getTime() - breakStart.getTime();
          breakStart = null;
        }
        segmentStart = t;
      } else if (evt.event_type === 'break_start' && segmentStart) {
        workMs += t.getTime() - segmentStart.getTime();
        addToWeek(segmentStart, t);
        breakStart = t;
        segmentStart = null;
      } else if (evt.event_type === 'clock_out' && segmentStart) {
        workMs += t.getTime() - segmentStart.getTime();
        addToWeek(segmentStart, t);
        segmentStart = null;
        lastClockOut = evt.event_time;
      }
    }

    const isCurrentlyClockedIn = segmentStart != null;
    const isOnBreak = breakStart != null;
    if (segmentStart) {
      const nowDate = new Date(now);
      workMs += now - segmentStart.getTime();
      addToWeek(segmentStart, nowDate);
    }
    if (breakStart) breakMs += now - breakStart.getTime();

    const totalHours = Math.max(0, workMs / 3_600_000);
    const breakHours = Math.max(0, breakMs / 3_600_000);
    const { regular_hours, overtime_hours } = splitRegularOTFromWeeks(weekMs);
    const payRate = head.pay_rate != null ? Number(head.pay_rate) : null;
    // Hourly pay = regular × rate + OT × rate × 1.5.
    const estimatedPay = payRate != null && head.pay_type === 'hourly'
      ? regular_hours * payRate + overtime_hours * payRate * 1.5
      : 0;

    summaries.push({
      employee_id: employeeId,
      employee_number: head.employee_number,
      first_name: head.first_name,
      last_name: head.last_name,
      preferred_name: head.preferred_name,
      pay_rate: payRate,
      days_worked: daysWorked.size,
      pay_type: head.pay_type,
      first_clock_in: firstClockIn,
      last_clock_out: lastClockOut,
      total_hours: Math.round(totalHours * 100) / 100,
      break_hours: Math.round(breakHours * 100) / 100,
      regular_hours,
      overtime_hours,
      pto_hours: Math.round((ptoMap.get(employeeId) ?? 0) * 100) / 100,
      is_currently_clocked_in: isCurrentlyClockedIn,
      is_on_break: isOnBreak,
      estimated_pay: Math.round(estimatedPay * 100) / 100,
    });
  }

  // PTO-only employees (took PTO in the range but never punched in).
  for (const [employeeId, hours] of ptoMap) {
    if (summaries.some((s) => s.employee_id === employeeId)) continue;
    const empRows = (await sql`
      SELECT id, employee_number, first_name, last_name, preferred_name, pay_rate, pay_type
      FROM workforce_employees
      WHERE tenant_id = ${tenantId} AND id = ${employeeId}
      LIMIT 1
    `) as Array<{
      id: number; employee_number: string; first_name: string; last_name: string;
      preferred_name: string | null; pay_rate: string | number | null; pay_type: string;
    }>;
    const e = empRows[0];
    if (!e) continue;
    summaries.push({
      employee_id: e.id,
      employee_number: e.employee_number,
      first_name: e.first_name,
      last_name: e.last_name,
      preferred_name: e.preferred_name,
      pay_rate: e.pay_rate != null ? Number(e.pay_rate) : null,
      pay_type: e.pay_type,
      days_worked: 0,
      first_clock_in: null,
      last_clock_out: null,
      total_hours: 0,
      break_hours: 0,
      regular_hours: 0,
      overtime_hours: 0,
      pto_hours: Math.round(hours * 100) / 100,
      is_currently_clocked_in: false,
      is_on_break: false,
      estimated_pay: 0,
    });
  }

  // Most hours first — admins usually want the heaviest hitters at the top.
  summaries.sort((a, b) => {
    if (a.is_currently_clocked_in !== b.is_currently_clocked_in) {
      return a.is_currently_clocked_in ? -1 : 1;
    }
    return b.total_hours - a.total_hours;
  });

  return summaries;
}

// ── Range aggregation (used by /api/workforce/analytics/hours) ─────

export interface RangeLiveHours {
  employee_id: number;
  live_hours: number;
  is_currently_clocked_in: boolean;
  is_on_break: boolean;
}

/**
 * Walk every clock event in [start, end] (ET inclusive) and aggregate hours
 * per employee directly from workforce_clock_events. Handles in-progress
 * shifts (still clocked in / on break) by counting time up to NOW. Used to
 * surface live hours on the analytics views before a workforce_timesheets
 * row exists.
 */
export async function getRangeLiveHours(
  tenantId: string,
  start: string,
  end: string,
): Promise<Map<number, RangeLiveHours>> {
  const events = (await sql`
    SELECT employee_id, event_type, event_time
    FROM workforce_clock_events
    WHERE tenant_id = ${tenantId}
      AND ((event_time AT TIME ZONE 'America/New_York')::date) BETWEEN ${start}::date AND ${end}::date
    ORDER BY employee_id, event_time
  `) as Array<{ employee_id: number; event_type: string; event_time: string }>;

  const byEmployee = new Map<number, typeof events>();
  for (const e of events) {
    const arr = byEmployee.get(e.employee_id) ?? [];
    arr.push(e);
    byEmployee.set(e.employee_id, arr);
  }

  const now = Date.now();
  const result = new Map<number, RangeLiveHours>();

  for (const [employeeId, evts] of byEmployee) {
    let workMs = 0;
    let segmentStart: Date | null = null;
    let breakStart: Date | null = null;

    for (const evt of evts) {
      const t = new Date(evt.event_time);
      if (evt.event_type === 'clock_in') {
        segmentStart = t;
        breakStart = null;
      } else if (evt.event_type === 'break_end' && segmentStart !== null) {
        // already on the clock conceptually; just close the break
        breakStart = null;
        segmentStart = t;
      } else if (evt.event_type === 'break_end') {
        // ended a break with no preceding clock_in in range — start a segment
        segmentStart = t;
        breakStart = null;
      } else if (evt.event_type === 'break_start' && segmentStart) {
        workMs += t.getTime() - segmentStart.getTime();
        segmentStart = null;
        breakStart = t;
      } else if (evt.event_type === 'clock_out' && segmentStart) {
        workMs += t.getTime() - segmentStart.getTime();
        segmentStart = null;
        breakStart = null;
      }
    }
    if (segmentStart) workMs += now - segmentStart.getTime();

    result.set(employeeId, {
      employee_id: employeeId,
      live_hours: Math.max(0, workMs / 3_600_000),
      is_currently_clocked_in: segmentStart !== null,
      is_on_break: breakStart !== null,
    });
  }

  return result;
}

// ── Per-day punch detail (for analytics drill-down) ───────────────────

export interface PunchEvent {
  type: 'clock_in' | 'clock_out' | 'break_start' | 'break_end';
  time: string;
}

export interface PunchDay {
  date: string; // YYYY-MM-DD in ET
  first_clock_in: string | null;
  last_clock_out: string | null;
  lunch_start: string | null;
  lunch_end: string | null;
  work_hours: number;
  break_hours: number;
  is_open: boolean; // employee still on clock at end of day's events
  events: PunchEvent[];
}

/**
 * Per-day punch detail for a single employee across [start, end] (ET).
 * Each day lists the raw events plus the derived shift bounds and totals.
 * Used by the Hours analytics drill-down so admins can spot bad punches
 * before approving a timesheet.
 */
export async function getEmployeePunchDetail(
  tenantId: string,
  employeeId: number,
  startDate: string,
  endDate: string,
): Promise<PunchDay[]> {
  const events = (await sql`
    SELECT event_type, event_time,
           (event_time AT TIME ZONE 'America/New_York')::date::text AS et_date
    FROM workforce_clock_events
    WHERE tenant_id = ${tenantId}
      AND employee_id = ${employeeId}
      AND ((event_time AT TIME ZONE 'America/New_York')::date) BETWEEN ${startDate}::date AND ${endDate}::date
    ORDER BY event_time
  `) as Array<{ event_type: PunchEvent['type']; event_time: string; et_date: string }>;

  if (events.length === 0) return [];

  const byDay = new Map<string, typeof events>();
  for (const e of events) {
    const arr = byDay.get(e.et_date) ?? [];
    arr.push(e);
    byDay.set(e.et_date, arr);
  }

  const now = Date.now();
  const days: PunchDay[] = [];

  for (const [date, evts] of byDay) {
    let firstClockIn: string | null = null;
    let lastClockOut: string | null = null;
    let lunchStart: string | null = null;
    let lunchEnd: string | null = null;
    let workMs = 0;
    let breakMs = 0;
    let segmentStart: Date | null = null;
    let breakStart: Date | null = null;

    for (const evt of evts) {
      const t = new Date(evt.event_time);
      if (evt.event_type === 'clock_in') {
        if (!firstClockIn) firstClockIn = evt.event_time;
        segmentStart = t;
        breakStart = null;
      } else if (evt.event_type === 'break_start' && segmentStart) {
        workMs += t.getTime() - segmentStart.getTime();
        if (!lunchStart) lunchStart = evt.event_time;
        breakStart = t;
        segmentStart = null;
      } else if (evt.event_type === 'break_end') {
        if (breakStart) {
          breakMs += t.getTime() - breakStart.getTime();
          lunchEnd = evt.event_time;
          breakStart = null;
        }
        segmentStart = t;
      } else if (evt.event_type === 'clock_out' && segmentStart) {
        workMs += t.getTime() - segmentStart.getTime();
        lastClockOut = evt.event_time;
        segmentStart = null;
      }
    }

    const isOpen = segmentStart != null || breakStart != null;
    if (segmentStart) workMs += now - segmentStart.getTime();
    if (breakStart) breakMs += now - breakStart.getTime();

    days.push({
      date,
      first_clock_in: firstClockIn,
      last_clock_out: lastClockOut,
      lunch_start: lunchStart,
      lunch_end: lunchEnd,
      work_hours: Math.round(Math.max(0, workMs / 3_600_000) * 100) / 100,
      break_hours: Math.round(Math.max(0, breakMs / 3_600_000) * 100) / 100,
      is_open: isOpen,
      events: evts.map((e) => ({ type: e.event_type, time: e.event_time })),
    });
  }

  days.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return days;
}
