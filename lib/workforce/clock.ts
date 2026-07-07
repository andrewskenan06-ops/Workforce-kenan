import { sql } from '@/lib/db';
import { hasCompletedGateBriefings, hasCompletedClockOutBriefings } from './briefings';
import { checkClockInApprovalGate, type ApprovalGateResult } from './daily-approvals';
import { detectLateness, recordLatenessOnEvent, evaluateBehaviorAfterClockIn, type LatenessResult } from './attendance';
import { getScheduledShiftReminder, computeClockPunchFlags, type ScheduledShiftReminder, type ClockPunchFlags } from './schedules';

// ── Types ───────────────────────────────────────────────────────────

export interface ClockEvent {
  id: number;
  tenant_id: string;
  employee_id: number;
  event_type: 'clock_in' | 'clock_out' | 'break_start' | 'break_end';
  event_time: string;
  latitude: number | null;
  longitude: number | null;
  geo_accuracy_m: number | null;
  geo_verified: boolean | null;
  geo_distance_m: number | null;
  location_id: number | null;
  ip_address: string | null;
  device_type: string | null;
  briefing_completed: boolean | null;
  briefing_completion_id: number | null;
  is_manual_entry: boolean;
  ai_anomaly_flag: boolean;
  ai_anomaly_type: string | null;
  ai_anomaly_score: number | null;
  notes: string | null;
  created_at: string;
}

export interface ClockStatus {
  is_clocked_in: boolean;
  is_on_break: boolean;
  last_event: ClockEvent | null;
  /** First clock_in of the day. Used for the "Clocked in at 8:00am" line. */
  clock_in_time: string | null;
  /** Cumulative hours across every on-clock segment today. */
  hours_today: number;
  // ── Current-shift fields (a "shift" is from clock_in to clock_out) ──
  /** Timestamp of the clock_in that started the current shift. Null between
   *  shifts. Used to derive a live, lunch-aware "hours clocked in" timer. */
  current_shift_started_at: string | null;
  /** Total break milliseconds already completed in the current shift. */
  current_shift_break_ms: number;
  /** When the current break started, if currently on break. Null otherwise. */
  current_break_started_at: string | null;
}

export interface ClockInInput {
  latitude?: number;
  longitude?: number;
  geo_accuracy_m?: number;
  ip_address?: string;
  device_type?: string;
  user_agent?: string;
  notes?: string;
  // Position chosen at the terminal when the employee has multiple roles.
  // Null/undefined ⇒ fall back to the employee's primary at payroll-export time.
  payroll_item_regular_id?: number | null;
  payroll_item_overtime_id?: number | null;
}

// ── Geo verification ────────────────────────────────────────────────

/** Calculate distance between two lat/lng points in meters (Haversine) */
function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000; // Earth radius in meters
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

interface LocationRow {
  latitude: number | null;
  longitude: number | null;
}

async function verifyGeo(
  tenantId: string,
  locationId: number | null,
  lat: number | undefined,
  lng: number | undefined,
  fenceRadius: number
): Promise<{ verified: boolean | null; distance: number | null }> {
  if (!locationId || lat == null || lng == null) return { verified: null, distance: null };

  const rows = (await sql`
    SELECT latitude, longitude FROM locations
    WHERE tenant_id = ${tenantId} AND id = ${locationId}
    LIMIT 1
  `) as unknown as LocationRow[];

  if (!rows[0]?.latitude || !rows[0]?.longitude) return { verified: null, distance: null };

  const distance = haversineMeters(lat, lng, rows[0].latitude, rows[0].longitude);
  return { verified: distance <= fenceRadius, distance: Math.round(distance * 100) / 100 };
}

// ── Clock status ────────────────────────────────────────────────────

export async function getClockStatus(tenantId: string, employeeId: number): Promise<ClockStatus> {
  // "Today" is Eastern, not server-local. On Vercel `new Date().setHours(0,…)`
  // is UTC midnight, so an employee working an evening shift sees hours_today
  // reset at 8 PM ET, and a session opened pre-UTC-midnight looks invisible
  // to clockIn's dangling-session check (which could then auto-close a real
  // in-progress overnight session).
  const events = (await sql`
    SELECT * FROM workforce_clock_events
    WHERE tenant_id = ${tenantId}
      AND employee_id = ${employeeId}
      AND (event_time AT TIME ZONE 'America/New_York')::date = (NOW() AT TIME ZONE 'America/New_York')::date
    ORDER BY event_time ASC
  `) as unknown as ClockEvent[];

  if (events.length === 0) {
    return {
      is_clocked_in: false,
      is_on_break: false,
      last_event: null,
      clock_in_time: null,
      hours_today: 0,
      current_shift_started_at: null,
      current_shift_break_ms: 0,
      current_break_started_at: null,
    };
  }

  const lastEvent = events[events.length - 1];
  const isClockedIn = lastEvent.event_type === 'clock_in' || lastEvent.event_type === 'break_end';
  const isOnBreak = lastEvent.event_type === 'break_start';

  // Walk events to compute: total day hours (across every shift), the start of
  // the *current* shift (most recent clock_in not followed by clock_out), the
  // total break ms completed within that shift, and — if currently on break —
  // when the break started.
  let totalMs = 0;
  let clockInTime: string | null = null;
  let segmentStart: Date | null = null;
  let currentShiftStart: Date | null = null;
  let currentShiftBreakMs = 0;
  let currentBreakStart: Date | null = null;

  for (const evt of events) {
    const t = new Date(evt.event_time);
    if (evt.event_type === 'clock_in') {
      segmentStart = t;
      currentShiftStart = t;
      currentShiftBreakMs = 0;
      currentBreakStart = null;
      if (!clockInTime) clockInTime = evt.event_time;
    } else if (evt.event_type === 'break_end' && segmentStart) {
      // End of break — close the break interval and start a new on-clock segment.
      if (currentBreakStart) {
        currentShiftBreakMs += t.getTime() - currentBreakStart.getTime();
        currentBreakStart = null;
      }
      segmentStart = t;
    } else if (evt.event_type === 'break_start' && segmentStart) {
      totalMs += t.getTime() - segmentStart.getTime();
      currentBreakStart = t;
      segmentStart = null;
    } else if (evt.event_type === 'clock_out' && segmentStart) {
      totalMs += t.getTime() - segmentStart.getTime();
      segmentStart = null;
      currentShiftStart = null;
      currentShiftBreakMs = 0;
      currentBreakStart = null;
    }
  }
  // Still on the clock → add elapsed time to the day total.
  if (segmentStart) {
    totalMs += Date.now() - segmentStart.getTime();
  }

  return {
    is_clocked_in: isClockedIn,
    is_on_break: isOnBreak,
    last_event: lastEvent,
    clock_in_time: clockInTime,
    hours_today: Math.round((totalMs / 3600000) * 100) / 100,
    current_shift_started_at: currentShiftStart ? currentShiftStart.toISOString() : null,
    current_shift_break_ms: currentShiftBreakMs,
    current_break_started_at: currentBreakStart ? currentBreakStart.toISOString() : null,
  };
}

// ── Clock in ────────────────────────────────────────────────────────

export interface ClockInResult {
  success: boolean;
  event?: ClockEvent;
  error?: string;
  briefing_gate?: { complete: boolean; pending: number; total: number };
  geo_result?: { verified: boolean | null; distance: number | null };
  approval_gate?: ApprovalGateResult;
  lateness?: LatenessResult;
  /** Set if a behavior case (coaching or kudos) was auto-opened. */
  case_id?: number | null;
  /** Admin-review flags persisted on the clock-in event. */
  punch_flags?: ClockPunchFlags;
  /** The scheduled shift that matched (within ±4h of clock-in), if any. */
  matched_shift?: ScheduledShiftReminder | null;
  /** Set when a prior-day session was never closed. The UI should prompt the
   *  employee for the actual clock-out time and call resolveMissedClockOut
   *  before retrying the clock-in. */
  missed_clock_out?: {
    open_event_id: number;
    open_clock_in_time: string;
    open_event_date: string; // Eastern YYYY-MM-DD of the open clock_in
  };
}

// Find the clock_in anchoring an open session (no clock_out after it). If
// any session is open AND it looks "missed" (prior Eastern day OR older than
// 14 hours), return the structured payload for the missed-clock-out prompt.
// Returns null if no open session, or if the open session looks like a
// legitimate in-progress shift (same day, <14h old).
export async function detectMissedClockOut(
  tenantId: string,
  employeeId: number,
): Promise<ClockInResult['missed_clock_out'] | null> {
  try {
    // Mirror the atomic NOT-EXISTS guard exactly. Any clock_in / break_start /
    // break_end with event_time strictly greater than the most recent
    // clock_out anchors an "open session" the guard will reject. That
    // includes the subtle case where a trailing break_end is ~µs newer than
    // the clock_out we tried to close it with (postgres µs vs JS ms
    // precision — Karla's case). Walk back to the clock_in that started
    // the session for display; if none exists in window, anchor on the
    // open event itself so the UI still has something to show.
    const openRows = (await sql`
      WITH last_close AS (
        SELECT MAX(event_time) AS t
        FROM workforce_clock_events
        WHERE tenant_id = ${tenantId}
          AND employee_id = ${employeeId}
          AND event_type = 'clock_out'
      ),
      open_evt AS (
        SELECT id, event_time, event_type
        FROM workforce_clock_events
        WHERE tenant_id = ${tenantId}
          AND employee_id = ${employeeId}
          AND event_type IN ('clock_in', 'break_start', 'break_end')
          AND event_time > NOW() - INTERVAL '14 days'
          AND event_time > COALESCE((SELECT t FROM last_close), '1970-01-01'::timestamptz)
        ORDER BY event_time ASC
        LIMIT 1
      )
      SELECT
        COALESCE(ci.id, oe.id) AS id,
        COALESCE(ci.event_time, oe.event_time) AS event_time
      FROM open_evt oe
      LEFT JOIN LATERAL (
        SELECT id, event_time
        FROM workforce_clock_events
        WHERE tenant_id = ${tenantId}
          AND employee_id = ${employeeId}
          AND event_type = 'clock_in'
          AND event_time <= oe.event_time
          AND event_time > COALESCE((SELECT t FROM last_close), '1970-01-01'::timestamptz)
        ORDER BY event_time DESC
        LIMIT 1
      ) ci ON true
    `) as unknown as Array<{ id: number; event_time: string }>;
    if (!openRows[0]) return null;
    const openTime = new Date(openRows[0].event_time);
    const easternDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/New_York',
      year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(openTime);
    const todayEastern = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/New_York',
      year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date());
    const ageHours = (Date.now() - openTime.getTime()) / 3_600_000;
    const STALE_HOURS = 14;
    if (easternDate !== todayEastern || ageHours > STALE_HOURS) {
      return {
        open_event_id: openRows[0].id,
        open_clock_in_time: openRows[0].event_time,
        open_event_date: easternDate,
      };
    }
    return null;
  } catch (err) {
    console.warn('[detectMissedClockOut] skipped:', err);
    return null;
  }
}

export async function clockIn(
  tenantId: string,
  employeeId: number,
  input: ClockInInput
): Promise<ClockInResult> {
  // 1. Already on the clock today? Block. is_on_break also blocks: a clock-in
  //    while on lunch would stack a new open session on top of an unended break.
  const status = await getClockStatus(tenantId, employeeId);
  if (status.is_on_break) {
    return { success: false, error: 'You\'re on lunch — tap END LUNCH to come back on the clock.' };
  }

  // 1b. Detect a missed clock-out (open session that should have been closed).
  //     We used to silently auto-close it at the original clock-in timestamp,
  //     which hid the problem and could leave employees stuck on the bare
  //     "Already clocked in" error. Now we surface a structured payload to
  //     the UI so the employee can enter the actual clock-out time.
  const missed = await detectMissedClockOut(tenantId, employeeId);
  if (missed) {
    return {
      success: false,
      error: `You didn't clock out on ${missed.open_event_date}. Tap to enter the time you left.`,
      missed_clock_out: missed,
    };
  }

  if (status.is_clocked_in) {
    return { success: false, error: 'Already clocked in' };
  }

  // 2. Get employee for geo-fence settings
  const empRows = (await sql`
    SELECT geo_fence_enabled, geo_fence_radius_m, primary_location_id, allow_mobile_clock
    FROM workforce_employees
    WHERE tenant_id = ${tenantId} AND id = ${employeeId}
    LIMIT 1
  `) as unknown as Array<{
    geo_fence_enabled: boolean;
    geo_fence_radius_m: number;
    primary_location_id: number | null;
    allow_mobile_clock: boolean;
  }>;

  if (!empRows[0]) return { success: false, error: 'Employee not found' };
  const emp = empRows[0];

  // 3. Geo verification
  let geoResult: { verified: boolean | null; distance: number | null } = { verified: null, distance: null };
  if (emp.geo_fence_enabled && emp.primary_location_id) {
    geoResult = await verifyGeo(tenantId, emp.primary_location_id, input.latitude, input.longitude, emp.geo_fence_radius_m);
    if (geoResult.verified === false) {
      return {
        success: false,
        error: `Outside geo-fence. You are ${Math.round(geoResult.distance!)}m from your assigned location (limit: ${emp.geo_fence_radius_m}m).`,
        geo_result: geoResult,
      };
    }
  }

  // 4. Briefing gate — check if all required briefings are completed.
  // IMPORTANT: use the tenant-local date (Eastern), not the server's UTC date.
  // The kiosk pending-list query and this gate query MUST agree on "today",
  // otherwise across the UTC-midnight boundary the kiosk shows zero pending
  // briefings while the gate still blocks the punch.
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  const briefingGate = await hasCompletedGateBriefings(tenantId, employeeId, today);
  if (!briefingGate.complete) {
    return {
      success: false,
      error: `Complete ${briefingGate.pending} remaining briefing(s) before clocking in.`,
      briefing_gate: briefingGate,
    };
  }

  // 5. Daily-approval gate — yesterday's hours must be approved (or any
  //    dispute resolved) before clocking in today. Fail-soft: if migration 037
  //    hasn't been applied yet (missing columns), don't block clock-in.
  try {
    const approvalGate = await checkClockInApprovalGate(tenantId, employeeId);
    if (!approvalGate.approved) {
      const msg = approvalGate.reason === 'disputed_unresolved'
        ? 'Your last shift is disputed — your manager will resolve it before you can clock in.'
        : 'Approve your last shift before clocking in.';
      return { success: false, error: msg, approval_gate: approvalGate };
    }
  } catch (err) {
    console.warn('[clockIn] daily-approval gate skipped (likely missing migration 037):', err);
  }

  // 6. Compute scheduled-shift reminder flags (admin-review only — never block).
  //    Fail-soft: if migration 047 hasn't been applied yet, the columns are
  //    missing and the INSERT below would fail; in that case we silently drop
  //    the flag columns and write the legacy shape.
  let matchedShift: ScheduledShiftReminder | null = null;
  let punchFlags: ClockPunchFlags = { unscheduled: false, early_punch: false, late_punch: false };
  try {
    matchedShift = await getScheduledShiftReminder(tenantId, employeeId);
    punchFlags = computeClockPunchFlags(matchedShift, new Date());
  } catch (err) {
    console.warn('[clockIn] shift-reminder lookup skipped:', err);
  }

  // 7. Create clock-in event — atomically. INSERT ... SELECT ... WHERE NOT
  //    EXISTS lets Postgres serialize the check-and-write so two concurrent
  //    clock_in POSTs can't both succeed. The NOT-EXISTS subquery asks: is
  //    there any open session right now (a clock_in / break_start / break_end
  //    after the most recent clock_out)? If yes, the INSERT does nothing and
  //    we return "already clocked in".
  let rows: ClockEvent[];
  try {
    rows = (await sql`
      INSERT INTO workforce_clock_events (
        tenant_id, employee_id, event_type, event_time,
        latitude, longitude, geo_accuracy_m,
        geo_verified, geo_distance_m, location_id,
        ip_address, device_type, user_agent,
        briefing_completed, notes,
        unscheduled, early_punch, late_punch,
        payroll_item_regular_id, payroll_item_overtime_id
      )
      SELECT
        ${tenantId}, ${employeeId}, 'clock_in', NOW(),
        ${input.latitude ?? null}, ${input.longitude ?? null}, ${input.geo_accuracy_m ?? null},
        ${geoResult.verified}, ${geoResult.distance}, ${emp.primary_location_id},
        ${input.ip_address ?? null}, ${input.device_type ?? null}, ${input.user_agent ?? null},
        true, ${input.notes ?? null},
        ${punchFlags.unscheduled}, ${punchFlags.early_punch}, ${punchFlags.late_punch},
        ${input.payroll_item_regular_id ?? null}, ${input.payroll_item_overtime_id ?? null}
      WHERE NOT EXISTS (
        SELECT 1 FROM workforce_clock_events oe
        WHERE oe.tenant_id = ${tenantId}
          AND oe.employee_id = ${employeeId}
          AND oe.event_type IN ('clock_in', 'break_start', 'break_end')
          AND oe.event_time > COALESCE(
            (SELECT MAX(event_time) FROM workforce_clock_events
              WHERE tenant_id = ${tenantId}
                AND employee_id = ${employeeId}
                AND event_type = 'clock_out'),
            '1970-01-01'::timestamptz
          )
      )
      RETURNING *
    `) as unknown as ClockEvent[];
    if (rows.length === 0) {
      // Atomic guard rejected. Check whether the open session looks like a
      // missed clock-out so the UI can pop the resolve modal instead of a
      // dead-end error.
      const m = await detectMissedClockOut(tenantId, employeeId);
      if (m) {
        return {
          success: false,
          error: `You didn't clock out on ${m.open_event_date}. Tap to enter the time you left.`,
          missed_clock_out: m,
        };
      }
      return { success: false, error: 'Already clocked in' };
    }
  } catch (err) {
    // Pre-migration-047 fallback: retry without the new columns. Same atomic
    // NOT-EXISTS guard so the race protection still holds on older schemas.
    console.warn('[clockIn] punch-flag columns unavailable (likely missing migration 047), retrying without:', err);
    rows = (await sql`
      INSERT INTO workforce_clock_events (
        tenant_id, employee_id, event_type, event_time,
        latitude, longitude, geo_accuracy_m,
        geo_verified, geo_distance_m, location_id,
        ip_address, device_type, user_agent,
        briefing_completed, notes
      )
      SELECT
        ${tenantId}, ${employeeId}, 'clock_in', NOW(),
        ${input.latitude ?? null}, ${input.longitude ?? null}, ${input.geo_accuracy_m ?? null},
        ${geoResult.verified}, ${geoResult.distance}, ${emp.primary_location_id},
        ${input.ip_address ?? null}, ${input.device_type ?? null}, ${input.user_agent ?? null},
        true, ${input.notes ?? null}
      WHERE NOT EXISTS (
        SELECT 1 FROM workforce_clock_events oe
        WHERE oe.tenant_id = ${tenantId}
          AND oe.employee_id = ${employeeId}
          AND oe.event_type IN ('clock_in', 'break_start', 'break_end')
          AND oe.event_time > COALESCE(
            (SELECT MAX(event_time) FROM workforce_clock_events
              WHERE tenant_id = ${tenantId}
                AND employee_id = ${employeeId}
                AND event_type = 'clock_out'),
            '1970-01-01'::timestamptz
          )
      )
      RETURNING *
    `) as unknown as ClockEvent[];
    if (rows.length === 0) {
      // Atomic guard rejected. Check whether the open session looks like a
      // missed clock-out so the UI can pop the resolve modal instead of a
      // dead-end error.
      const m = await detectMissedClockOut(tenantId, employeeId);
      if (m) {
        return {
          success: false,
          error: `You didn't clock out on ${m.open_event_date}. Tap to enter the time you left.`,
          missed_clock_out: m,
        };
      }
      return { success: false, error: 'Already clocked in' };
    }
  }

  // 8. Lateness detection + behavior loop. Fail-soft: missing migration 039
  //    or no schedule shouldn't block the clock-in.
  let lateness: LatenessResult | undefined;
  let caseId: number | null = null;
  try {
    lateness = await detectLateness(tenantId, employeeId, rows[0].event_time);
    await recordLatenessOnEvent(tenantId, rows[0].id, lateness);
    const behavior = await evaluateBehaviorAfterClockIn(tenantId, employeeId, lateness, rows[0].id);
    caseId = behavior.created_case_id;
  } catch (err) {
    console.warn('[clockIn] attendance tracking skipped:', err);
  }

  return {
    success: true,
    event: rows[0],
    briefing_gate: briefingGate,
    geo_result: geoResult,
    lateness,
    case_id: caseId,
    punch_flags: punchFlags,
    matched_shift: matchedShift,
  };
}

// ── Resolve a missed clock-out ──────────────────────────────────────
//
// Employee forgot to clock out at the end of a prior shift. The kiosk/clock
// page detects the open session (see clockIn step 1b) and prompts for the
// time they actually left. This inserts the clock_out at that time, flags
// the entry as a manager-reviewable dispute (so the manager can confirm or
// adjust), and ensures a daily timesheet entry exists for the affected day.
export interface ResolveMissedClockOutResult {
  success: boolean;
  error?: string;
  /** The clock-out event that was inserted. */
  event?: ClockEvent;
}

export async function resolveMissedClockOut(
  tenantId: string,
  employeeId: number,
  openEventId: number,
  /** Eastern-local "YYYY-MM-DD HH:MM" (24h). Converted to TIMESTAMPTZ via the
   *  America/New_York zone so the wall-clock time the employee typed is the
   *  one stored. */
  clockOutLocalEastern: string,
): Promise<ResolveMissedClockOutResult> {
  // Verify the referenced open clock_in still exists, belongs to this
  // employee, and is genuinely unclosed. Prevents a stale UI from inserting
  // a clock_out for a session that was already closed by another path.
  const openRows = (await sql`
    SELECT id, event_time, event_type
    FROM workforce_clock_events
    WHERE tenant_id = ${tenantId}
      AND employee_id = ${employeeId}
      AND id = ${openEventId}
    LIMIT 1
  `) as unknown as Array<{ id: number; event_time: string; event_type: string }>;
  if (!openRows[0]) return { success: false, error: 'Open clock-in not found' };
  if (!['clock_in', 'break_start', 'break_end'].includes(openRows[0].event_type)) {
    return { success: false, error: 'Referenced event is not part of an open session' };
  }
  // Accept "YYYY-MM-DD HH:MM" or "YYYY-MM-DDTHH:MM". Strict regex so we don't
  // silently coerce garbage to NULL in the cast below.
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::\d{2})?$/.exec(clockOutLocalEastern);
  if (!m) return { success: false, error: 'Invalid clock-out time format' };
  const localStr = `${m[1]} ${m[2]}:00`;

  // Convert Eastern-local wall time → TIMESTAMPTZ, validate, and capture the
  // value we'll insert in a single round-trip.
  const converted = (await sql`
    SELECT (${localStr}::timestamp AT TIME ZONE 'America/New_York')::timestamptz AS ts
  `) as unknown as Array<{ ts: string }>;
  const closeTime = new Date(converted[0].ts);
  const openTime = new Date(openRows[0].event_time);
  if (closeTime.getTime() <= openTime.getTime()) {
    return { success: false, error: 'Clock-out time must be after your clock-in time.' };
  }
  if (closeTime.getTime() > Date.now() + 60_000) {
    return { success: false, error: 'Clock-out time cannot be in the future.' };
  }
  const already = (await sql`
    SELECT 1 FROM workforce_clock_events
    WHERE tenant_id = ${tenantId}
      AND employee_id = ${employeeId}
      AND event_type = 'clock_out'
      AND event_time > ${openRows[0].event_time}::timestamptz
    LIMIT 1
  `) as unknown as Array<{ '?column?': number }>;
  if (already[0]) {
    return { success: false, error: 'This session was already closed.' };
  }

  const inserted = (await sql`
    INSERT INTO workforce_clock_events (
      tenant_id, employee_id, event_type, event_time,
      is_manual_entry, notes
    ) VALUES (
      ${tenantId}, ${employeeId}, 'clock_out',
      (${localStr}::timestamp AT TIME ZONE 'America/New_York'),
      true, 'Employee-reported missed clock-out — needs manager review'
    )
    RETURNING *
  `) as unknown as ClockEvent[];

  // Surface the day as a manager-reviewable dispute so the manager sees and
  // confirms the self-reported time. Fail-soft: if migration 037 isn't
  // applied yet, the clock-out itself still landed.
  try {
    const { reportMissedPunch } = await import('./daily-approvals');
    const easternDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/New_York',
      year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(openTime);
    await reportMissedPunch(
      tenantId,
      employeeId,
      easternDate,
      { clock_in: openRows[0].event_time, clock_out: closeTime.toISOString() },
      'Employee reported missed clock-out at next clock-in',
    );
  } catch (err) {
    console.warn('[resolveMissedClockOut] dispute-entry creation skipped:', err);
  }

  return { success: true, event: inserted[0] };
}

// ── Clock out ───────────────────────────────────────────────────────

export async function clockOut(
  tenantId: string,
  employeeId: number,
  input: ClockInInput
): Promise<ClockInResult> {
  const status = await getClockStatus(tenantId, employeeId);
  if (!status.is_clocked_in && !status.is_on_break) {
    return { success: false, error: 'Not currently clocked in' };
  }

  // Clock-out briefing gate — check if all required clock-out briefings are done.
  // Use tenant-local (Eastern) today, not server UTC, so this agrees with the
  // kiosk's pending list across the UTC-midnight boundary.
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  const clockOutGate = await hasCompletedClockOutBriefings(tenantId, employeeId, today);
  if (!clockOutGate.complete) {
    return {
      success: false,
      error: `Complete ${clockOutGate.pending} end-of-day briefing(s) before clocking out.`,
      briefing_gate: clockOutGate,
    };
  }

  // Capture which completion(s) satisfied the gate so the audit trail links
  // the clock_out event to the briefing completion. Pick the most recent
  // today's clock_out completion for this employee.
  const completionRows = (await sql`
    SELECT id FROM workforce_briefing_completions
    WHERE tenant_id = ${tenantId}
      AND employee_id = ${employeeId}
      AND gate_context = 'clock_out'
      AND interaction_passed = true
      AND DATE(completed_at AT TIME ZONE 'America/New_York') = ${today}::date
    ORDER BY completed_at DESC
    LIMIT 1
  `) as unknown as Array<{ id: number }>;
  const completionId = completionRows[0]?.id ?? null;

  const rows = (await sql`
    INSERT INTO workforce_clock_events (
      tenant_id, employee_id, event_type, event_time,
      latitude, longitude, geo_accuracy_m,
      ip_address, device_type, user_agent, notes,
      clockout_briefing_completed, clockout_briefing_completion_id
    ) VALUES (
      ${tenantId}, ${employeeId}, 'clock_out', NOW(),
      ${input.latitude ?? null}, ${input.longitude ?? null}, ${input.geo_accuracy_m ?? null},
      ${input.ip_address ?? null}, ${input.device_type ?? null}, ${input.user_agent ?? null},
      ${input.notes ?? null},
      true, ${completionId}
    ) RETURNING *
  `) as unknown as ClockEvent[];

  return { success: true, event: rows[0] };
}

// ── Break management ────────────────────────────────────────────────

export async function startBreak(tenantId: string, employeeId: number): Promise<ClockInResult> {
  const status = await getClockStatus(tenantId, employeeId);
  if (!status.is_clocked_in) return { success: false, error: 'Not clocked in' };
  if (status.is_on_break) return { success: false, error: 'Already on break' };

  const rows = (await sql`
    INSERT INTO workforce_clock_events (tenant_id, employee_id, event_type, event_time)
    VALUES (${tenantId}, ${employeeId}, 'break_start', NOW())
    RETURNING *
  `) as unknown as ClockEvent[];

  return { success: true, event: rows[0] };
}

export async function endBreak(tenantId: string, employeeId: number): Promise<ClockInResult> {
  const status = await getClockStatus(tenantId, employeeId);
  if (!status.is_on_break) return { success: false, error: 'Not on break' };

  const rows = (await sql`
    INSERT INTO workforce_clock_events (tenant_id, employee_id, event_type, event_time)
    VALUES (${tenantId}, ${employeeId}, 'break_end', NOW())
    RETURNING *
  `) as unknown as ClockEvent[];

  return { success: true, event: rows[0] };
}

// ── History ─────────────────────────────────────────────────────────

export async function getClockHistory(
  tenantId: string,
  employeeId: number,
  opts: { startDate?: string; endDate?: string; limit?: number } = {}
): Promise<ClockEvent[]> {
  const { startDate, endDate, limit = 100 } = opts;

  if (startDate && endDate) {
    return (await sql`
      SELECT * FROM workforce_clock_events
      WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId}
        AND event_time >= ${startDate} AND event_time <= ${endDate + 'T23:59:59Z'}
      ORDER BY event_time DESC
      LIMIT ${limit}
    `) as unknown as ClockEvent[];
  }

  return (await sql`
    SELECT * FROM workforce_clock_events
    WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId}
    ORDER BY event_time DESC
    LIMIT ${limit}
  `) as unknown as ClockEvent[];
}
