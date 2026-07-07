import { sql } from '@/lib/db';
import {
  notifySchedulePublished,
  notifyScheduleUpdated,
  notifyScheduleCancelled,
} from './notifications';
import { getScheduleSmsSettings, shouldNotifyForSchedule } from './schedule-sms-settings';

// Cheap per-call cache for the SMS filter. Schedule operations often hit
// many rows in one request; reading the settings row once per call is
// enough and avoids hammering the DB inside fireAndForget chains.
async function loadEmployeeDepartments(
  tenantId: string,
  employeeIds: number[],
): Promise<Map<number, number | null>> {
  if (employeeIds.length === 0) return new Map();
  const rows = (await sql`
    SELECT id, department_id FROM workforce_employees
    WHERE tenant_id = ${tenantId} AND id = ANY(${employeeIds})
  `) as Array<{ id: number; department_id: number | null }>;
  return new Map(rows.map((r) => [r.id, r.department_id]));
}

// Helper: short HH:MM (drop seconds) for SMS body readability.
function hm(t: string | null | undefined): string {
  if (!t) return '';
  return t.length >= 5 ? t.slice(0, 5) : t;
}

// Notification dispatch is best-effort — Twilio outages or missing employee
// phones must not block schedule mutations. All failures are swallowed and
// logged; the workforce_notifications row still records the attempt.
function fireAndForget(p: Promise<unknown>) {
  p.catch((err) => console.warn('[schedules] notify failed:', err));
}

// ── Types ───────────────────────────────────────────────────────────

export interface Schedule {
  id: number;
  tenant_id: string;
  employee_id: number;
  schedule_date: string;
  start_time: string;
  end_time: string;
  break_minutes: number;
  location_id: number | null;
  position_id: number | null;
  status: 'draft' | 'published' | 'confirmed' | 'cancelled';
  published_at: string | null;
  confirmed_by_emp: boolean;
  confirmed_at: string | null;
  dispatched_at: string | null;
  dispatch_method: string | null;
  ai_suggested: boolean;
  ai_optimization_score: number | null;
  ai_rationale: string | null;
  notes: string | null;
  custom_fields: Record<string, unknown>;
  created_by: number | null;
  created_at: string;
  updated_at: string;
  // Joined fields
  payroll_item_id: number | null;
  employee_first_name?: string;
  employee_last_name?: string;
  location_name?: string;
  position_title?: string;
  payroll_item_name?: string | null;
}

export interface ShiftSwap {
  id: number;
  tenant_id: string;
  requester_id: number;
  target_id: number;
  requester_schedule_id: number;
  target_schedule_id: number;
  reason: string | null;
  status: 'pending' | 'target_accepted' | 'approved' | 'denied' | 'cancelled';
  target_responded_at: string | null;
  target_accepted: boolean | null;
  reviewed_by: number | null;
  reviewed_at: string | null;
  review_notes: string | null;
  created_at: string;
}

export interface CreateScheduleInput {
  employee_id: number;
  schedule_date: string;
  start_time: string;
  end_time: string;
  break_minutes?: number;
  location_id?: number;
  position_id?: number;
  notes?: string;
  created_by?: number;
  payroll_item_id?: number | null;
}

export interface BulkScheduleInput {
  entries: CreateScheduleInput[];
  auto_publish?: boolean;
}

// ── Scheduling conflict detection ───────────────────────────────────
// Two flavors of conflict admins need to see before bulk-creating shifts:
//   1. PTO conflict — employee has an approved time-off request that
//      covers the target date. Scheduling them anyway is sometimes valid
//      (e.g. they offered to work part of their day off) so it's a warn,
//      not a block.
//   2. Shift overlap — employee already has a non-cancelled shift whose
//      time window intersects the candidate. Double-booking the same
//      person.
//
// ADMIN-ONLY. The returned conflicts include PTO and shift data for any
// employee passed in — never expose this to an employee session. Today's
// only caller is the schedules route's `check_conflicts` action, which
// rejects employee sessions before reaching here. If you wire up a new
// caller, gate it the same way.

export interface ScheduleConflictCandidate {
  employee_id: number;
  schedule_date: string;
  start_time: string; // HH:MM or HH:MM:SS
  end_time: string;
}

export interface ScheduleConflict {
  employee_id: number;
  employee_name: string;
  schedule_date: string;
  type: 'pto' | 'shift_overlap';
  // For 'pto': existing approved time-off request details.
  pto?: {
    request_id: number;
    leave_type: string;
    start_date: string;
    end_date: string;
  };
  // For 'shift_overlap': the conflicting shift.
  shift?: {
    schedule_id: number;
    start_time: string;
    end_time: string;
    status: string;
  };
}

/** Check a batch of candidate shifts against approved PTO and existing
 *  non-cancelled schedules. Returns one entry per (candidate, conflict).
 *  Empty array = clean batch. */
export async function findScheduleConflicts(
  tenantId: string,
  candidates: ScheduleConflictCandidate[],
): Promise<ScheduleConflict[]> {
  if (candidates.length === 0) return [];

  // Pull the union of (employee_id, date) pairs we need to check, then
  // run two queries (one for PTO, one for existing shifts) over the
  // bounding window. Cheaper than a per-candidate query when an admin is
  // dropping 200+ shifts at once.
  const employeeIds = Array.from(new Set(candidates.map((c) => c.employee_id)));
  const dates = candidates.map((c) => c.schedule_date).sort();
  const minDate = dates[0];
  const maxDate = dates[dates.length - 1];

  // Normalize HH:MM → HH:MM:00 for overlap math
  const norm = (t: string) => (t.length === 5 ? `${t}:00` : t);

  // Index existing rows by (employee_id|date) for O(1) lookup per candidate.
  const ptoRows = (await sql`
    SELECT id, employee_id, leave_type, start_date, end_date
    FROM workforce_time_off_requests
    WHERE tenant_id = ${tenantId}
      AND status = 'approved'
      AND employee_id = ANY(${employeeIds}::int[])
      AND start_date <= ${maxDate}::date
      AND end_date   >= ${minDate}::date
  `) as Array<{
    id: number;
    employee_id: number;
    leave_type: string;
    start_date: string | Date;
    end_date: string | Date;
  }>;

  const shiftRows = (await sql`
    SELECT s.id, s.employee_id, s.schedule_date, s.start_time, s.end_time, s.status
    FROM workforce_schedules s
    WHERE s.tenant_id = ${tenantId}
      AND s.status != 'cancelled'
      AND s.employee_id = ANY(${employeeIds}::int[])
      AND s.schedule_date >= ${minDate}::date
      AND s.schedule_date <= ${maxDate}::date
  `) as Array<{
    id: number;
    employee_id: number;
    schedule_date: string | Date;
    start_time: string;
    end_time: string;
    status: string;
  }>;

  const empRows = (await sql`
    SELECT id, first_name, last_name
    FROM workforce_employees
    WHERE tenant_id = ${tenantId} AND id = ANY(${employeeIds}::int[])
  `) as Array<{ id: number; first_name: string; last_name: string }>;
  const nameById = new Map(empRows.map((e) => [e.id, `${e.first_name} ${e.last_name}`]));

  const ymdStr = (v: string | Date) => v instanceof Date
    ? v.toISOString().slice(0, 10)
    : String(v).slice(0, 10);

  const conflicts: ScheduleConflict[] = [];

  for (const c of candidates) {
    const cStart = norm(c.start_time);
    const cEnd = norm(c.end_time);
    const cDate = c.schedule_date;
    const empName = nameById.get(c.employee_id) ?? `Employee #${c.employee_id}`;

    // PTO conflict — any approved request whose range includes cDate.
    for (const p of ptoRows) {
      if (p.employee_id !== c.employee_id) continue;
      const ps = ymdStr(p.start_date);
      const pe = ymdStr(p.end_date);
      if (ps <= cDate && pe >= cDate) {
        conflicts.push({
          employee_id: c.employee_id,
          employee_name: empName,
          schedule_date: cDate,
          type: 'pto',
          pto: { request_id: p.id, leave_type: p.leave_type, start_date: ps, end_date: pe },
        });
      }
    }

    // Shift overlap — existing non-cancelled shift on the same day whose
    // time window intersects [cStart, cEnd).
    for (const s of shiftRows) {
      if (s.employee_id !== c.employee_id) continue;
      const sDate = ymdStr(s.schedule_date);
      if (sDate !== cDate) continue;
      const sStart = norm(s.start_time);
      const sEnd = norm(s.end_time);
      // Half-open overlap: [a,b) ∩ [c,d) ≠ ∅ ↔ a < d AND c < b
      if (cStart < sEnd && sStart < cEnd) {
        conflicts.push({
          employee_id: c.employee_id,
          employee_name: empName,
          schedule_date: cDate,
          type: 'shift_overlap',
          shift: {
            schedule_id: s.id,
            start_time: sStart,
            end_time: sEnd,
            status: s.status,
          },
        });
      }
    }
  }

  return conflicts;
}

// ── Schedule CRUD ───────────────────────────────────────────────────

export async function createSchedule(tenantId: string, input: CreateScheduleInput): Promise<Schedule> {
  const rows = (await sql`
    INSERT INTO workforce_schedules (
      tenant_id, employee_id, schedule_date, start_time, end_time,
      break_minutes, location_id, position_id, notes, created_by, status,
      payroll_item_id
    ) VALUES (
      ${tenantId}, ${input.employee_id}, ${input.schedule_date},
      ${input.start_time}, ${input.end_time},
      ${input.break_minutes ?? 0}, ${input.location_id ?? null},
      ${input.position_id ?? null}, ${input.notes ?? null},
      ${input.created_by ?? null}, 'draft',
      ${input.payroll_item_id ?? null}
    ) RETURNING *
  `) as unknown as Schedule[];
  return rows[0];
}

export async function createBulkSchedules(tenantId: string, input: BulkScheduleInput): Promise<Schedule[]> {
  const schedules: Schedule[] = [];
  for (const entry of input.entries) {
    const s = await createSchedule(tenantId, entry);
    schedules.push(s);
  }
  // Auto-publish if requested
  if (input.auto_publish) {
    for (const s of schedules) {
      await publishSchedule(tenantId, s.id);
    }
  }
  return schedules;
}

export async function publishSchedule(tenantId: string, scheduleId: number): Promise<Schedule | null> {
  const rows = (await sql`
    UPDATE workforce_schedules SET
      status = 'published', published_at = NOW(), updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${scheduleId} AND status = 'draft'
    RETURNING *
  `) as unknown as Schedule[];
  const row = rows[0];
  if (row) {
    const [settings, deptMap] = await Promise.all([
      getScheduleSmsSettings(tenantId),
      loadEmployeeDepartments(tenantId, [row.employee_id]),
    ]);
    if (shouldNotifyForSchedule(settings, 'publish', row.schedule_date, deptMap.get(row.employee_id) ?? null, row.employee_id)) {
      fireAndForget(notifySchedulePublished(
        tenantId, row.employee_id, row.schedule_date, hm(row.start_time), hm(row.end_time),
      ));
    }
  }
  return row ?? null;
}

export async function publishWeekSchedules(tenantId: string, weekStart: string, weekEnd: string): Promise<number> {
  const result = (await sql`
    UPDATE workforce_schedules SET
      status = 'published', published_at = NOW(), updated_at = NOW()
    WHERE tenant_id = ${tenantId}
      AND status = 'draft'
      AND schedule_date >= ${weekStart}
      AND schedule_date <= ${weekEnd}
    RETURNING id, employee_id, schedule_date::text AS schedule_date,
              start_time::text AS start_time, end_time::text AS end_time
  `) as unknown as Array<{
    id: number; employee_id: number; schedule_date: string;
    start_time: string; end_time: string;
  }>;
  if (result.length > 0) {
    const [settings, deptMap] = await Promise.all([
      getScheduleSmsSettings(tenantId),
      loadEmployeeDepartments(tenantId, result.map((r) => r.employee_id)),
    ]);
    for (const r of result) {
      if (shouldNotifyForSchedule(settings, 'publish', r.schedule_date, deptMap.get(r.employee_id) ?? null, r.employee_id)) {
        fireAndForget(notifySchedulePublished(
          tenantId, r.employee_id, r.schedule_date, hm(r.start_time), hm(r.end_time),
        ));
      }
    }
  }
  return result.length;
}

export async function updateSchedule(
  tenantId: string,
  scheduleId: number,
  patch: {
    schedule_date?: string;
    start_time?: string;
    end_time?: string;
    break_minutes?: number;
    payroll_item_id?: number | null;
  },
): Promise<Schedule | null> {
  // payroll_item_id is a 3-way patch: undefined = leave alone, null = clear,
  // number = set. The sentinel pattern below distinguishes "not provided"
  // (keep current value) from "explicitly cleared".
  const payrollProvided = Object.prototype.hasOwnProperty.call(patch, 'payroll_item_id');
  const rows = (await sql`
    UPDATE workforce_schedules SET
      schedule_date  = COALESCE(${patch.schedule_date  ?? null}, schedule_date),
      start_time     = COALESCE(${patch.start_time     ?? null}, start_time),
      end_time       = COALESCE(${patch.end_time       ?? null}, end_time),
      break_minutes  = COALESCE(${patch.break_minutes ?? null}, break_minutes),
      payroll_item_id = CASE WHEN ${payrollProvided}::boolean THEN ${patch.payroll_item_id ?? null} ELSE payroll_item_id END,
      confirmed_by_emp = false,
      confirmed_at = NULL,
      updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${scheduleId}
    RETURNING *
  `) as unknown as Schedule[];
  const row = rows[0];
  if (row && row.status === 'published') {
    // Only notify when an already-published shift is edited. Draft edits
    // happen during build-out and shouldn't ping employees.
    const [settings, deptMap] = await Promise.all([
      getScheduleSmsSettings(tenantId),
      loadEmployeeDepartments(tenantId, [row.employee_id]),
    ]);
    if (shouldNotifyForSchedule(settings, 'update', row.schedule_date, deptMap.get(row.employee_id) ?? null, row.employee_id)) {
      fireAndForget(notifyScheduleUpdated(
        tenantId, row.employee_id, row.schedule_date, hm(row.start_time), hm(row.end_time), row.id,
      ));
    }
  }
  return row ?? null;
}

// Rewrite future Mon–Fri shifts for an employee to a new start/end window.
// Used when the admin updates per-employee default shift times and wants
// the change to propagate to already-scheduled future weekdays. Skips
// Saturday/Sunday (the per-employee defaults are weekday-oriented), skips
// cancelled rows, and never touches past dates. Clears employee
// confirmation since the times changed. Returns the count updated.
//
// Deliberately bypasses updateSchedule's per-row SMS notification — a
// bulk forward rewrite shouldn't fan out one text per affected day.
export async function applyEmployeeDefaultsForward(
  tenantId: string,
  employeeId: number,
  defaultStart: string,
  defaultEnd: string,
  fromDate: string,
): Promise<number> {
  const rows = (await sql`
    UPDATE workforce_schedules
    SET start_time = ${defaultStart},
        end_time = ${defaultEnd},
        confirmed_by_emp = false,
        confirmed_at = NULL,
        updated_at = NOW()
    WHERE tenant_id = ${tenantId}
      AND employee_id = ${employeeId}
      AND schedule_date >= ${fromDate}
      AND status <> 'cancelled'
      AND EXTRACT(DOW FROM schedule_date) BETWEEN 1 AND 5
      AND (start_time <> ${defaultStart} OR end_time <> ${defaultEnd})
    RETURNING id
  `) as unknown as Array<{ id: number }>;
  return rows.length;
}

export async function cancelSchedule(tenantId: string, scheduleId: number): Promise<Schedule | null> {
  const rows = (await sql`
    UPDATE workforce_schedules SET
      status = 'cancelled', updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${scheduleId}
    RETURNING *
  `) as unknown as Schedule[];
  const row = rows[0];
  if (row) {
    const [settings, deptMap] = await Promise.all([
      getScheduleSmsSettings(tenantId),
      loadEmployeeDepartments(tenantId, [row.employee_id]),
    ]);
    if (shouldNotifyForSchedule(settings, 'cancel', row.schedule_date, deptMap.get(row.employee_id) ?? null, row.employee_id)) {
      fireAndForget(notifyScheduleCancelled(
        tenantId, row.employee_id, row.schedule_date, row.id,
      ));
    }
  }
  return row ?? null;
}

export async function confirmSchedule(tenantId: string, scheduleId: number, employeeId: number): Promise<Schedule | null> {
  const rows = (await sql`
    UPDATE workforce_schedules SET
      confirmed_by_emp = true, confirmed_at = NOW(), updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${scheduleId} AND employee_id = ${employeeId}
    RETURNING *
  `) as unknown as Schedule[];
  return rows[0] ?? null;
}

// Admin-side: mark every published, unconfirmed shift for an employee within
// a date window as confirmed. Used when the employee verbally confirmed
// in person but never tapped the button in the portal.
export async function adminConfirmEmployeeShifts(
  tenantId: string,
  employeeId: number,
  weekStart: string,
  weekEnd: string,
): Promise<number> {
  const rows = (await sql`
    UPDATE workforce_schedules SET
      confirmed_by_emp = true, confirmed_at = NOW(), updated_at = NOW()
    WHERE tenant_id = ${tenantId}
      AND employee_id = ${employeeId}
      AND schedule_date >= ${weekStart}
      AND schedule_date <= ${weekEnd}
      AND status = 'published'
      AND confirmed_by_emp = false
    RETURNING id
  `) as unknown as { id: number }[];
  return rows.length;
}

// Admin-side bulk: confirm every published, unconfirmed shift in the week.
// Optional employeeIds narrows to a subset (e.g. only the department tab
// currently shown in the UI) so the button matches what the admin sees.
export async function adminConfirmWeekShifts(
  tenantId: string,
  weekStart: string,
  weekEnd: string,
  employeeIds?: number[],
): Promise<number> {
  const rows = (employeeIds && employeeIds.length > 0
    ? await sql`
        UPDATE workforce_schedules SET
          confirmed_by_emp = true, confirmed_at = NOW(), updated_at = NOW()
        WHERE tenant_id = ${tenantId}
          AND schedule_date >= ${weekStart}
          AND schedule_date <= ${weekEnd}
          AND status = 'published'
          AND confirmed_by_emp = false
          AND employee_id = ANY(${employeeIds}::int[])
        RETURNING id
      `
    : await sql`
        UPDATE workforce_schedules SET
          confirmed_by_emp = true, confirmed_at = NOW(), updated_at = NOW()
        WHERE tenant_id = ${tenantId}
          AND schedule_date >= ${weekStart}
          AND schedule_date <= ${weekEnd}
          AND status = 'published'
          AND confirmed_by_emp = false
        RETURNING id
      `) as unknown as { id: number }[];
  return rows.length;
}

// ── Schedule queries ────────────────────────────────────────────────

export async function getWeekSchedules(
  tenantId: string,
  weekStart: string,
  weekEnd: string,
  opts: { employeeId?: number; locationId?: number; status?: string } = {}
): Promise<Schedule[]> {
  const { employeeId, locationId, status } = opts;

  if (employeeId) {
    return (await sql`
      SELECT s.*, e.first_name AS employee_first_name, e.last_name AS employee_last_name,
        l.name AS location_name, p.title AS position_title,
        pi.name AS payroll_item_name
      FROM workforce_schedules s
      LEFT JOIN workforce_employees e ON e.id = s.employee_id AND e.tenant_id = s.tenant_id
      LEFT JOIN locations l ON l.id = s.location_id
      LEFT JOIN workforce_positions p ON p.id = s.position_id
      LEFT JOIN netsuite_payroll_items pi ON pi.internal_id = s.payroll_item_id
      WHERE s.tenant_id = ${tenantId}
        AND s.employee_id = ${employeeId}
        AND s.schedule_date >= ${weekStart}
        AND s.schedule_date <= ${weekEnd}
        AND s.status != 'cancelled'
        AND COALESCE(e.employment_status, 'active') <> 'terminated'
      ORDER BY s.schedule_date, s.start_time
    `) as unknown as Schedule[];
  }

  return (await sql`
    SELECT s.*, e.first_name AS employee_first_name, e.last_name AS employee_last_name,
      l.name AS location_name, p.title AS position_title,
      pi.name AS payroll_item_name
    FROM workforce_schedules s
    LEFT JOIN workforce_employees e ON e.id = s.employee_id AND e.tenant_id = s.tenant_id
    LEFT JOIN locations l ON l.id = s.location_id
    LEFT JOIN workforce_positions p ON p.id = s.position_id
    LEFT JOIN netsuite_payroll_items pi ON pi.internal_id = s.payroll_item_id
    WHERE s.tenant_id = ${tenantId}
      AND s.schedule_date >= ${weekStart}
      AND s.schedule_date <= ${weekEnd}
      AND s.status != 'cancelled'
      AND COALESCE(e.employment_status, 'active') <> 'terminated'
    ORDER BY s.schedule_date, s.start_time, e.last_name
  `) as unknown as Schedule[];
}

export async function getEmployeeSchedule(
  tenantId: string,
  employeeId: number,
  startDate: string,
  endDate: string
): Promise<Schedule[]> {
  // Always include employee_first_name / employee_last_name aliases so any
  // caller that renders these (admin builder included, defensively) never
  // shows "undefined undefined" if it accidentally lands on this code path.
  return (await sql`
    SELECT s.*, e.first_name AS employee_first_name, e.last_name AS employee_last_name,
      l.name AS location_name, p.title AS position_title,
      pi.name AS payroll_item_name
    FROM workforce_schedules s
    LEFT JOIN workforce_employees e ON e.id = s.employee_id AND e.tenant_id = s.tenant_id
    LEFT JOIN locations l ON l.id = s.location_id
    LEFT JOIN workforce_positions p ON p.id = s.position_id
    LEFT JOIN netsuite_payroll_items pi ON pi.internal_id = s.payroll_item_id
    WHERE s.tenant_id = ${tenantId}
      AND s.employee_id = ${employeeId}
      AND s.schedule_date >= ${startDate}
      AND s.schedule_date <= ${endDate}
      AND s.status != 'cancelled'
    ORDER BY s.schedule_date, s.start_time
  `) as unknown as Schedule[];
}

/**
 * Coworkers scheduled on the same day as the given employee, in [start, end].
 * Returns first-name + last-initial only — never full last names, contact
 * info, or other PII (per the platform privacy spec for employee views).
 * Cancelled shifts are excluded; the requesting employee is excluded.
 *
 * Returned as a map keyed by 'YYYY-MM-DD' so the client can attach the list
 * to each day cell without an extra round-trip per date.
 */
export async function getCoworkersByDate(
  tenantId: string,
  employeeId: number,
  startDate: string,
  endDate: string,
): Promise<Record<string, { first_name: string; last_initial: string }[]>> {
  const rows = (await sql`
    SELECT s.schedule_date, e.first_name, e.last_name
    FROM workforce_schedules s
    JOIN workforce_employees e ON e.id = s.employee_id AND e.tenant_id = s.tenant_id
    WHERE s.tenant_id = ${tenantId}
      AND s.employee_id <> ${employeeId}
      AND s.schedule_date >= ${startDate}
      AND s.schedule_date <= ${endDate}
      AND s.status != 'cancelled'
    ORDER BY s.schedule_date, e.first_name, e.last_name
  `) as Array<{ schedule_date: string | Date; first_name: string; last_name: string }>;

  const out: Record<string, { first_name: string; last_initial: string }[]> = {};
  // De-dupe per (date, person) so an employee with two shifts the same day
  // only shows up once in the coworker list.
  const seen = new Set<string>();
  for (const r of rows) {
    const dateKey = r.schedule_date instanceof Date
      ? r.schedule_date.toISOString().slice(0, 10)
      : String(r.schedule_date).slice(0, 10);
    const lastInitial = (r.last_name?.[0] ?? '').toUpperCase();
    const dedupeKey = `${dateKey}|${r.first_name}|${lastInitial}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    (out[dateKey] ??= []).push({ first_name: r.first_name, last_initial: lastInitial });
  }
  return out;
}

export async function getTodaySchedule(tenantId: string, employeeId: number, today: string): Promise<Schedule | null> {
  const rows = (await sql`
    SELECT s.*, l.name AS location_name, p.title AS position_title
    FROM workforce_schedules s
    LEFT JOIN locations l ON l.id = s.location_id
    LEFT JOIN workforce_positions p ON p.id = s.position_id
    WHERE s.tenant_id = ${tenantId}
      AND s.employee_id = ${employeeId}
      AND s.schedule_date = ${today}
      AND s.status IN ('published', 'confirmed')
    LIMIT 1
  `) as unknown as Schedule[];
  return rows[0] ?? null;
}

// ── Scheduled-shift reminder (clock-in confirmation prompt) ────────

export interface ScheduledShiftReminder {
  schedule_id: number;
  scheduled_start_at: string; // ISO UTC
  scheduled_end_at: string;   // ISO UTC
  start_time: string;         // HH:MM:SS, tenant-local
  end_time: string;           // HH:MM:SS, tenant-local
  location_id: number | null;
  location_name: string | null;
}

export interface ClockPunchFlags {
  unscheduled: boolean;
  early_punch: boolean;
  late_punch: boolean;
}

const REMINDER_WINDOW_MS = 24 * 60 * 60 * 1000;      // ±24h match window — any of today's shifts
const PUNCH_DRIFT_MS    = 30 * 60 * 1000;            // ±30m → early/late flag

/**
 * Find the scheduled shift to show on the clock-in confirmation prompt.
 * Returns the published/confirmed shift for today whose start is closest to
 * `now`, but only if within ±4 hours. Returns null otherwise (caller treats
 * that as "no shift today" and flags the punch as unscheduled).
 *
 * Note: timezone is currently hardcoded to America/New_York to match the
 * attendance loop. When per-tenant tz is wired up everywhere, this should
 * accept it as an argument.
 */
export async function getScheduledShiftReminder(
  tenantId: string,
  employeeId: number,
  now: Date = new Date(),
): Promise<ScheduledShiftReminder | null> {
  const tz = 'America/New_York';
  const today = formatDateInTz(now, tz);

  const rows = (await sql`
    SELECT s.id, s.start_time, s.end_time, s.location_id, l.name AS location_name
    FROM workforce_schedules s
    LEFT JOIN locations l ON l.id = s.location_id
    WHERE s.tenant_id = ${tenantId}
      AND s.employee_id = ${employeeId}
      AND s.schedule_date = ${today}::date
      AND s.status IN ('published', 'confirmed')
    ORDER BY s.start_time ASC
  `) as unknown as Array<{
    id: number;
    start_time: string;
    end_time: string;
    location_id: number | null;
    location_name: string | null;
  }>;

  if (rows.length === 0) return null;

  const nowMs = now.getTime();
  let best = rows[0];
  let bestStartTs = scheduleTs(today, best.start_time, tz);
  let bestDelta = Math.abs(bestStartTs - nowMs);
  for (const r of rows.slice(1)) {
    const ts = scheduleTs(today, r.start_time, tz);
    const delta = Math.abs(ts - nowMs);
    if (delta < bestDelta) {
      best = r;
      bestStartTs = ts;
      bestDelta = delta;
    }
  }

  if (bestDelta > REMINDER_WINDOW_MS) return null;

  return {
    schedule_id: best.id,
    scheduled_start_at: new Date(bestStartTs).toISOString(),
    scheduled_end_at: new Date(scheduleTs(today, best.end_time, tz)).toISOString(),
    start_time: best.start_time,
    end_time: best.end_time,
    location_id: best.location_id,
    location_name: best.location_name,
  };
}

/**
 * Compute the admin-review flags persisted on a clock-in event:
 *   unscheduled  → no matched shift
 *   early_punch  → >30 min before scheduled start
 *   late_punch   → >30 min after scheduled start
 *
 * These never block clock-in.
 */
export function computeClockPunchFlags(
  reminder: ScheduledShiftReminder | null,
  eventTime: Date,
): ClockPunchFlags {
  if (!reminder) {
    return { unscheduled: true, early_punch: false, late_punch: false };
  }
  const delta = eventTime.getTime() - new Date(reminder.scheduled_start_at).getTime();
  return {
    unscheduled: false,
    early_punch: delta < -PUNCH_DRIFT_MS,
    late_punch:  delta >  PUNCH_DRIFT_MS,
  };
}

// ── tz helpers (local; mirrors lib/workforce/attendance.ts) ────────

function formatDateInTz(d: Date, tz: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d);
}

function scheduleTs(dateLocal: string, hms: string, tz: string): number {
  const [h, m, s] = hms.split(':').map(Number);
  const wallUtc = Date.UTC(
    Number(dateLocal.slice(0, 4)),
    Number(dateLocal.slice(5, 7)) - 1,
    Number(dateLocal.slice(8, 10)),
    h, m, s ?? 0,
  );
  // Offset of `tz` at this wall-clock moment (handles DST).
  const probe = new Date(wallUtc);
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const parts = Object.fromEntries(formatter.formatToParts(probe).map((p) => [p.type, p.value]));
  const tzMs = Date.UTC(
    Number(parts.year), Number(parts.month) - 1, Number(parts.day),
    Number(parts.hour), Number(parts.minute), Number(parts.second),
  );
  const offsetMin = Math.round((tzMs - probe.getTime()) / 60_000);
  return wallUtc - offsetMin * 60_000;
}

// ── Shift swap workflow ─────────────────────────────────────────────

export async function requestShiftSwap(
  tenantId: string,
  requesterId: number,
  targetId: number,
  requesterScheduleId: number,
  targetScheduleId: number,
  reason?: string
): Promise<ShiftSwap> {
  const rows = (await sql`
    INSERT INTO workforce_shift_swaps (
      tenant_id, requester_id, target_id,
      requester_schedule_id, target_schedule_id,
      reason, status
    ) VALUES (
      ${tenantId}, ${requesterId}, ${targetId},
      ${requesterScheduleId}, ${targetScheduleId},
      ${reason ?? null}, 'pending'
    ) RETURNING *
  `) as unknown as ShiftSwap[];
  return rows[0];
}

export async function respondToSwap(
  tenantId: string,
  swapId: number,
  targetEmployeeId: number,
  accepted: boolean
): Promise<ShiftSwap | null> {
  const rows = (await sql`
    UPDATE workforce_shift_swaps SET
      target_accepted = ${accepted},
      target_responded_at = NOW(),
      status = CASE WHEN ${accepted} THEN 'target_accepted' ELSE 'denied' END,
      updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${swapId} AND target_id = ${targetEmployeeId} AND status = 'pending'
    RETURNING *
  `) as unknown as ShiftSwap[];
  return rows[0] ?? null;
}

export async function approveSwap(tenantId: string, swapId: number, reviewerId: number, notes?: string): Promise<ShiftSwap | null> {
  // Get swap details
  const swapRows = (await sql`
    SELECT * FROM workforce_shift_swaps WHERE tenant_id = ${tenantId} AND id = ${swapId} AND status = 'target_accepted'
  `) as unknown as ShiftSwap[];
  if (!swapRows[0]) return null;

  const swap = swapRows[0];

  // Swap the employee_ids on the two schedules
  await sql`
    UPDATE workforce_schedules SET
      employee_id = CASE
        WHEN id = ${swap.requester_schedule_id} THEN ${swap.target_id}
        WHEN id = ${swap.target_schedule_id} THEN ${swap.requester_id}
      END,
      updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id IN (${swap.requester_schedule_id}, ${swap.target_schedule_id})
  `;

  // Update swap status
  const rows = (await sql`
    UPDATE workforce_shift_swaps SET
      status = 'approved', reviewed_by = ${reviewerId}, reviewed_at = NOW(),
      review_notes = ${notes ?? null}, updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${swapId}
    RETURNING *
  `) as unknown as ShiftSwap[];
  return rows[0] ?? null;
}

export async function denySwap(tenantId: string, swapId: number, reviewerId: number, notes?: string): Promise<ShiftSwap | null> {
  const rows = (await sql`
    UPDATE workforce_shift_swaps SET
      status = 'denied', reviewed_by = ${reviewerId}, reviewed_at = NOW(),
      review_notes = ${notes ?? null}, updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${swapId}
    RETURNING *
  `) as unknown as ShiftSwap[];
  return rows[0] ?? null;
}

export async function getEmployeeSwaps(tenantId: string, employeeId: number): Promise<ShiftSwap[]> {
  return (await sql`
    SELECT * FROM workforce_shift_swaps
    WHERE tenant_id = ${tenantId}
      AND (requester_id = ${employeeId} OR target_id = ${employeeId})
    ORDER BY created_at DESC
    LIMIT 20
  `) as unknown as ShiftSwap[];
}

export async function getPendingSwaps(tenantId: string): Promise<ShiftSwap[]> {
  return (await sql`
    SELECT * FROM workforce_shift_swaps
    WHERE tenant_id = ${tenantId} AND status IN ('pending', 'target_accepted')
    ORDER BY created_at ASC
  `) as unknown as ShiftSwap[];
}

// ── Copy week / templates ───────────────────────────────────────────

/** Copy an entire week's schedule to a target week */
export async function copyWeekSchedule(
  tenantId: string,
  sourceWeekStart: string,
  targetWeekStart: string,
  copiedBy: number
): Promise<{ created: number }> {
  const sourceEnd = getSunday(sourceWeekStart);

  // Get all schedules from source week
  const sourceSchedules = (await sql`
    SELECT employee_id, schedule_date, start_time, end_time, break_minutes,
      location_id, position_id, notes, payroll_item_id
    FROM workforce_schedules
    WHERE tenant_id = ${tenantId}
      AND schedule_date >= ${sourceWeekStart}
      AND schedule_date <= ${sourceEnd}
      AND status != 'cancelled'
  `) as unknown as Array<{
    employee_id: number;
    schedule_date: string;
    start_time: string;
    end_time: string;
    break_minutes: number;
    location_id: number | null;
    position_id: number | null;
    notes: string | null;
  }>;

  if (sourceSchedules.length === 0) return { created: 0 };

  // Calculate day offset
  const sourceStart = new Date(sourceWeekStart);
  const targetStart = new Date(targetWeekStart);
  const dayOffset = Math.round((targetStart.getTime() - sourceStart.getTime()) / 86400000);

  let created = 0;
  for (const s of sourceSchedules) {
    const targetDate = new Date(s.schedule_date);
    targetDate.setDate(targetDate.getDate() + dayOffset);
    const targetDateStr = targetDate.toISOString().split('T')[0];

    await sql`
      INSERT INTO workforce_schedules (
        tenant_id, employee_id, schedule_date, start_time, end_time,
        break_minutes, location_id, position_id, notes, created_by, status,
        payroll_item_id
      ) VALUES (
        ${tenantId}, ${s.employee_id}, ${targetDateStr}, ${s.start_time}, ${s.end_time},
        ${s.break_minutes}, ${s.location_id}, ${s.position_id}, ${s.notes}, ${copiedBy}, 'draft',
        ${(s as { payroll_item_id?: number | null }).payroll_item_id ?? null}
      ) ON CONFLICT DO NOTHING
    `;
    created++;
  }

  // Log the copy
  await sql`
    INSERT INTO workforce_schedule_copy_log (
      tenant_id, source_type, source_week_start, target_week_start, schedules_created, copied_by
    ) VALUES (${tenantId}, 'week', ${sourceWeekStart}, ${targetWeekStart}, ${created}, ${copiedBy})
  `;

  return { created };
}

/** Copy a month of schedules (4 weeks) */
export async function copyMonthSchedule(
  tenantId: string,
  sourceMonthStart: string,
  targetMonthStart: string,
  copiedBy: number
): Promise<{ created: number }> {
  let totalCreated = 0;

  // Copy 4-5 weeks
  const sourceStart = new Date(sourceMonthStart);
  const targetStart = new Date(targetMonthStart);
  const dayOffset = Math.round((targetStart.getTime() - sourceStart.getTime()) / 86400000);

  // Get all schedules for the source month
  const sourceEnd = new Date(sourceStart);
  sourceEnd.setMonth(sourceEnd.getMonth() + 1);
  sourceEnd.setDate(0); // last day of source month

  const sourceSchedules = (await sql`
    SELECT employee_id, schedule_date, start_time, end_time, break_minutes,
      location_id, position_id, notes, payroll_item_id
    FROM workforce_schedules
    WHERE tenant_id = ${tenantId}
      AND schedule_date >= ${sourceMonthStart}
      AND schedule_date <= ${sourceEnd.toISOString().split('T')[0]}
      AND status != 'cancelled'
  `) as unknown as Array<{
    employee_id: number;
    schedule_date: string;
    start_time: string;
    end_time: string;
    break_minutes: number;
    location_id: number | null;
    position_id: number | null;
    notes: string | null;
    payroll_item_id: number | null;
  }>;

  for (const s of sourceSchedules) {
    const targetDate = new Date(s.schedule_date);
    targetDate.setDate(targetDate.getDate() + dayOffset);
    const targetDateStr = targetDate.toISOString().split('T')[0];

    await sql`
      INSERT INTO workforce_schedules (
        tenant_id, employee_id, schedule_date, start_time, end_time,
        break_minutes, location_id, position_id, notes, created_by, status,
        payroll_item_id
      ) VALUES (
        ${tenantId}, ${s.employee_id}, ${targetDateStr}, ${s.start_time}, ${s.end_time},
        ${s.break_minutes}, ${s.location_id}, ${s.position_id}, ${s.notes}, ${copiedBy}, 'draft',
        ${s.payroll_item_id}
      ) ON CONFLICT DO NOTHING
    `;
    totalCreated++;
  }

  return { created: totalCreated };
}

/** Apply a saved schedule template to a target week */
export async function applyScheduleTemplate(
  tenantId: string,
  templateId: number,
  targetWeekStart: string,
  copiedBy: number
): Promise<{ created: number }> {
  const tplRows = (await sql`
    SELECT pattern FROM workforce_schedule_templates
    WHERE tenant_id = ${tenantId} AND id = ${templateId} AND is_active = true
  `) as unknown as Array<{ pattern: Array<{ employee_id: number; day_of_week: number; shift_template_id?: number; start_time: string; end_time: string; break_minutes?: number }> }>;

  if (!tplRows[0]?.pattern?.length) return { created: 0 };

  let created = 0;
  for (const entry of tplRows[0].pattern) {
    const targetDate = new Date(targetWeekStart);
    targetDate.setDate(targetDate.getDate() + entry.day_of_week);
    const dateStr = targetDate.toISOString().split('T')[0];

    await sql`
      INSERT INTO workforce_schedules (
        tenant_id, employee_id, schedule_date, start_time, end_time,
        break_minutes, created_by, status
      ) VALUES (
        ${tenantId}, ${entry.employee_id}, ${dateStr},
        ${entry.start_time}, ${entry.end_time},
        ${entry.break_minutes ?? 30}, ${copiedBy}, 'draft'
      ) ON CONFLICT DO NOTHING
    `;
    created++;
  }

  // Log
  await sql`
    INSERT INTO workforce_schedule_copy_log (
      tenant_id, source_type, source_template_id, target_week_start, schedules_created, copied_by
    ) VALUES (${tenantId}, 'template', ${templateId}, ${targetWeekStart}, ${created}, ${copiedBy})
  `;

  return { created };
}

/** Save the current week as a reusable template */
export async function saveWeekAsTemplate(
  tenantId: string,
  weekStart: string,
  name: string,
  departmentId: number | null,
  createdBy: number
): Promise<{ templateId: number }> {
  const weekEnd = getSunday(weekStart);
  const weekStartDate = new Date(weekStart);

  const schedules = (await sql`
    SELECT employee_id, schedule_date, start_time, end_time, break_minutes
    FROM workforce_schedules
    WHERE tenant_id = ${tenantId}
      AND schedule_date >= ${weekStart}
      AND schedule_date <= ${weekEnd}
      AND status != 'cancelled'
    ORDER BY schedule_date, start_time
  `) as unknown as Array<{
    employee_id: number;
    schedule_date: string;
    start_time: string;
    end_time: string;
    break_minutes: number;
  }>;

  const pattern = schedules.map((s) => ({
    employee_id: s.employee_id,
    day_of_week: Math.round((new Date(s.schedule_date).getTime() - weekStartDate.getTime()) / 86400000),
    start_time: s.start_time,
    end_time: s.end_time,
    break_minutes: s.break_minutes,
  }));

  const rows = (await sql`
    INSERT INTO workforce_schedule_templates (tenant_id, name, department_id, pattern, created_by)
    VALUES (${tenantId}, ${name}, ${departmentId}, ${JSON.stringify(pattern)}, ${createdBy})
    RETURNING id
  `) as Array<{ id: number }>;

  return { templateId: rows[0].id };
}

/** List saved schedule templates */
export async function listScheduleTemplates(tenantId: string, departmentId?: number): Promise<Array<{ id: number; name: string; department_id: number | null; pattern_count: number; created_at: string }>> {
  if (departmentId) {
    return (await sql`
      SELECT id, name, department_id, jsonb_array_length(pattern) AS pattern_count, created_at
      FROM workforce_schedule_templates
      WHERE tenant_id = ${tenantId} AND (department_id = ${departmentId} OR department_id IS NULL) AND is_active = true
      ORDER BY name
    `) as unknown as any[];
  }
  return (await sql`
    SELECT id, name, department_id, jsonb_array_length(pattern) AS pattern_count, created_at
    FROM workforce_schedule_templates
    WHERE tenant_id = ${tenantId} AND is_active = true
    ORDER BY name
  `) as unknown as any[];
}

/** List shift templates */
export async function listShiftTemplates(tenantId: string): Promise<Array<{ id: number; name: string; code: string; start_time: string; end_time: string; break_minutes: number; color: string | null; department_id: number | null }>> {
  return (await sql`
    SELECT id, name, code, start_time, end_time, break_minutes, color, department_id
    FROM workforce_shift_templates
    WHERE tenant_id = ${tenantId} AND is_active = true
    ORDER BY start_time
  `) as unknown as any[];
}

function getSunday(mondayStr: string): string {
  const d = new Date(mondayStr);
  d.setDate(d.getDate() + 6);
  return d.toISOString().split('T')[0];
}
