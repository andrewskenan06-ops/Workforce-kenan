// Daily Time Approval — employees approve the hours from their most recent
// past shift before clocking in again. The gate looks back at the last
// calendar day they actually had clock activity (not strictly "yesterday"),
// so taking time off doesn't let an unapproved shift slip through.
//
// Two-button flow per day:
//   Approve  → employee_approved_at = NOW()
//   Dispute  → disputed_at = NOW(), dispute_reason set; manager resolves later.
//
// Gate model (matches the user's selection: "Yesterday only, gate today's clock-in"):
//   Only YESTERDAY's entry blocks clock-in. Older un-approved days appear in the
//   employee's pending list as a nag but don't gate. Migration 037 added the
//   approval columns and a partial index for fast pending lookups.
//
// All dates are in America/New_York (or the employee's tenant tz).

import { sql } from '@/lib/db';
import { getTenantTimezone, todayInTimezone } from './pin-auth';
import { formatEasternTime } from './dispute-format';

// ── Types ───────────────────────────────────────────────────────────

export interface DailyApprovalEntry {
  id: number;
  tenant_id: string;
  employee_id: number;
  timesheet_id: number;
  entry_date: string;
  regular_hours: number;
  overtime_hours: number;
  break_hours: number;
  total_hours: number;
  clock_in_id: number | null;
  clock_out_id: number | null;
  employee_approved_at: string | null;
  disputed_at: string | null;
  dispute_reason: string | null;
  dispute_resolved_at: string | null;
  dispute_resolved_by: number | null;
  dispute_resolution_notes: string | null;
  is_manual: boolean;
  manual_reason: string | null;
  // Admin approval (separate from the employee approval + dispute flow).
  admin_approved_at: string | null;
  admin_approved_by: number | null;
  admin_review_notes: string | null;
  // NetSuite Time Bill sync state (migration 067).
  ns_time_id: string | null;
  ns_synced_at: string | null;
  ns_sync_error: string | null;
  // Per-entry NetSuite payroll item override (migration 071). NULL means
  // fall back to the employee's default at push time.
  payroll_item_id: number | null;
  payroll_item_overtime_id: number | null;
  payroll_item_name?: string | null;
  // Joined for admin views
  employee_first_name?: string;
  employee_last_name?: string;
  // Joined from workforce_clock_events when the consumer needs the actual
  // punch timestamps (used by the inline-approval Timesheet UI).
  clock_in_time?: string | null;
  clock_out_time?: string | null;
  /** Set when the day's clock events are unbalanced (more clock_ins than
   *  clock_outs) — i.e. a missed clock-out. Hours shown will be undercount. */
  is_incomplete?: boolean;
  /** Closed lunch/break intervals on this day, oldest first. Used by the
   *  approval card to render a timeline (Clock In → Lunch → Back → Clock Out)
   *  so the employee sees lunch is accounted for, even though it isn't paid. */
  break_segments?: Array<{ start: string; end: string }>;
}

export interface ApprovalGateResult {
  /** True if the employee may clock in. */
  approved: boolean;
  /** Why the gate is/isn't blocking — for UI copy. */
  reason: 'no_work_yesterday' | 'approved' | 'dispute_resolved' | 'pending_approval' | 'disputed_unresolved';
  /** The blocking (or yesterday's) entry, if any. */
  entry: DailyApprovalEntry | null;
  /** Yesterday's date in ET (YYYY-MM-DD). */
  yesterday: string;
}

// ── Date helpers ────────────────────────────────────────────────────

/** Yesterday's ISO date (YYYY-MM-DD) in the given timezone. */
function yesterdayInTimezone(timezone: string): string {
  const today = todayInTimezone(timezone);
  // YYYY-MM-DD → subtract one day at noon UTC to avoid DST edge cases
  const d = new Date(today + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - 1);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Sunday→Saturday week period containing the given date. */
function weekPeriodFor(dateIso: string): { start: string; end: string } {
  const d = new Date(dateIso + 'T12:00:00Z');
  const dow = d.getUTCDay(); // 0 = Sunday
  const start = new Date(d);
  start.setUTCDate(d.getUTCDate() - dow);
  const end = new Date(start);
  end.setUTCDate(start.getUTCDate() + 6);
  const fmt = (x: Date) => `${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, '0')}-${String(x.getUTCDate()).padStart(2, '0')}`;
  return { start: fmt(start), end: fmt(end) };
}

// ── Weekly reg/OT split ─────────────────────────────────────────────
//
// Federal FLSA: hours beyond 40 in the Sun–Sat week are overtime. We store
// the split on each daily entry so the NetSuite sync can ship a separate OT
// Time Bill (regular vs. overtime payroll items). Without this, every daily
// entry would land in NS as regular hours and OT premium would be lost.
//
// Manual rows (is_manual = true — admin overrides, dispute resolutions) are
// left alone: the admin explicitly set reg/ot, so respect that. Their total
// still counts toward the running weekly sum for downstream auto rows.
async function recomputeWeekOTSplit(
  tenantId: string,
  employeeId: number,
  dateIso: string,
): Promise<void> {
  const period = weekPeriodFor(dateIso);
  const rows = (await sql`
    SELECT id, regular_hours, overtime_hours, total_hours, is_manual
    FROM workforce_timesheet_entries
    WHERE tenant_id = ${tenantId}
      AND employee_id = ${employeeId}
      AND entry_date BETWEEN ${period.start}::date AND ${period.end}::date
    ORDER BY entry_date ASC
  `) as unknown as Array<{
    id: number;
    regular_hours: number | string;
    overtime_hours: number | string;
    total_hours: number | string;
    is_manual: boolean;
  }>;

  let priorWeekTotal = 0;
  for (const row of rows) {
    const reg = typeof row.regular_hours === 'number' ? row.regular_hours : parseFloat(String(row.regular_hours)) || 0;
    const ot  = typeof row.overtime_hours === 'number' ? row.overtime_hours : parseFloat(String(row.overtime_hours)) || 0;
    const total = reg + ot;

    if (row.is_manual) {
      priorWeekTotal += total;
      continue;
    }

    const room = Math.max(0, 40 - priorWeekTotal);
    const newReg = Math.round(Math.min(total, room) * 100) / 100;
    const newOt  = Math.round((total - newReg) * 100) / 100;

    if (newReg !== reg || newOt !== ot) {
      await sql`
        UPDATE workforce_timesheet_entries SET
          regular_hours  = ${newReg},
          overtime_hours = ${newOt},
          total_hours    = ${newReg + newOt},
          ns_synced_at   = NULL,
          ns_sync_error  = NULL,
          updated_at     = NOW()
        WHERE tenant_id = ${tenantId} AND id = ${row.id}
      `;
    }
    priorWeekTotal += total;
  }
}

// ── Entry generation (idempotent, lazy) ─────────────────────────────

/**
 * Ensure an entry exists for (employee, date). Returns null if the employee
 * had no clock activity that day (no work → nothing to approve → no gate).
 *
 * Creates the parent timesheet for the containing week if needed.
 */
async function ensureEntryForDate(
  tenantId: string,
  employeeId: number,
  dateIso: string
): Promise<DailyApprovalEntry | null> {
  // Existing entry? Join the actual punch timestamps so the approval card
  // can show "11:00 AM → 6:00 PM" instead of just hours.
  const existing = (await sql`
    SELECT
      e.*,
      ci.event_time AS clock_in_time,
      co.event_time AS clock_out_time
    FROM workforce_timesheet_entries e
    LEFT JOIN workforce_clock_events ci ON ci.id = e.clock_in_id
    LEFT JOIN workforce_clock_events co ON co.id = e.clock_out_id
    WHERE e.tenant_id = ${tenantId} AND e.employee_id = ${employeeId} AND e.entry_date = ${dateIso}
    LIMIT 1
  `) as unknown as DailyApprovalEntry[];

  // Always read the events — we need to count clock_ins vs clock_outs to
  // detect an unbalanced day (missed clock-out). Caching the row based on a
  // non-null clock_out_id was buggy: in a multi-segment day where the FIRST
  // segment closed cleanly but a later one didn't, clock_out_id was set from
  // the first close and the dangling segment never showed up.
  // Filter by Eastern-time day, not UTC. Otherwise an employee who clocks
  // out after ~7 PM ET has their clock_out land in the next UTC day and
  // falls outside the window — the day looks unbalanced (is_incomplete)
  // and hours undercount.
  const events = (await sql`
    SELECT id, event_type, event_time, is_manual_entry, notes,
           payroll_item_regular_id, payroll_item_overtime_id
    FROM workforce_clock_events
    WHERE tenant_id = ${tenantId}
      AND employee_id = ${employeeId}
      AND (event_time AT TIME ZONE 'America/New_York')::date = ${dateIso}::date
    ORDER BY event_time ASC
  `) as unknown as Array<{
    id: number;
    event_type: string;
    event_time: string;
    is_manual_entry: boolean | null;
    notes: string | null;
    payroll_item_regular_id: number | null;
    payroll_item_overtime_id: number | null;
  }>;

  if (events.length === 0) {
    return existing[0] ?? null;
  }

  // No clock_in for the day = nothing to approve. A stray clock_out or
  // break-only day used to insert a 0h, not-incomplete row that the gate
  // then treated as "pending_approval" forever, blocking every future
  // clock-in. Leave the events visible for admin cleanup via the punch
  // detail view, but don't create/refresh an entry.
  const hasClockIn = events.some((e) => e.event_type === 'clock_in');
  if (!hasClockIn) {
    return existing[0] ?? null;
  }

  // Compute hours from clock events.
  let workMs = 0;
  let breakMs = 0;
  let clockInId: number | null = null;
  let clockOutId: number | null = null;
  let segmentStart: Date | null = null;
  let breakStart: Date | null = null;
  const breakSegments: Array<{ start: string; end: string }> = [];
  for (const evt of events) {
    if (evt.event_type === 'clock_in') {
      segmentStart = new Date(evt.event_time);
      if (!clockInId) clockInId = evt.id;
    } else if (evt.event_type === 'clock_out') {
      // Always record the latest clock_out's id so the entry's clock_out_id
      // reflects the punch even when it's unpaired (e.g. admin added a
      // clock-out to a day where the clock-in is missing). Without this the
      // card renders "→ —" despite the punch being in the DB.
      clockOutId = evt.id;
      if (segmentStart) {
        workMs += new Date(evt.event_time).getTime() - segmentStart.getTime();
        segmentStart = null;
      }
    } else if (evt.event_type === 'break_start') {
      breakStart = new Date(evt.event_time);
    } else if (evt.event_type === 'break_end' && breakStart) {
      breakMs += new Date(evt.event_time).getTime() - breakStart.getTime();
      breakSegments.push({ start: breakStart.toISOString(), end: evt.event_time });
      breakStart = null;
    }
  }

  // "Incomplete" means the walker ended with an open segment — a clock-in
  // that was never closed. Count-based comparisons (inCount > outCount) are
  // wrong when an employee bounces the clock-in button: each extra clock_in
  // overwrites segmentStart without leaving the day unclosed, but the count
  // still goes up. That made admin-inserted clock_outs disappear because
  // clockOutId got nulled even though segmentStart was null after the close.
  const isIncomplete = segmentStart !== null;
  if (isIncomplete) clockOutId = null;

  // If a complete row already exists and the day is balanced, return as-is.
  // We still attach the walked break_segments so the approval card timeline
  // can render lunch even when the row was cached.
  if (existing[0] && existing[0].clock_out_id != null && !isIncomplete) {
    return { ...existing[0], break_segments: breakSegments };
  }
  // Admin manually overrode hours — preserve them even if the day is
  // unbalanced. Without this, every page refresh re-walks events and
  // clobbers the admin's edits.
  if (existing[0] && existing[0].is_manual) {
    const firstIn0 = events.find((e) => e.event_type === 'clock_in')?.event_time ?? null;
    const lastOut0 = [...events].reverse().find((e) => e.event_type === 'clock_out')?.event_time ?? null;
    return { ...existing[0], clock_in_time: firstIn0, clock_out_time: lastOut0, break_segments: breakSegments };
  }
  const refreshFromEvents = !!existing[0];

  const workHours = Math.round((workMs / 3600000) * 100) / 100;
  const breakHours = Math.round((breakMs / 3600000) * 100) / 100;
  const netHours = Math.max(workHours - breakHours, 0);

  // Attach the actual punch timestamps from the events we just walked, so
  // the approval card can render "11:00 AM → 6:00 PM" without an extra query.
  const firstIn = events.find((e) => e.id === clockInId)?.event_time ?? null;
  const lastOut = events.find((e) => e.id === clockOutId)?.event_time ?? null;

  // Carry the role the employee clocked in under (kiosk picker) onto the
  // timesheet entry so the NS sync uses the right payroll items. NULL keeps
  // the existing fallback to the employee's primary items at sync time.
  const clockInEvent = clockInId != null ? events.find((e) => e.id === clockInId) : undefined;
  const entryRegularItem = clockInEvent?.payroll_item_regular_id ?? null;
  const entryOvertimeItem = clockInEvent?.payroll_item_overtime_id ?? null;

  // Refresh path — row already exists but either had a missing clock_out_id
  // or we just detected an unbalanced day. Update it with the freshly-walked
  // totals and return. We do NOT auto-dispute here: the kiosk needs the gate
  // to stay 'pending_approval' so the user sees the warning banner and
  // explicitly disputes (or, if it really is right, approves).
  if (refreshFromEvents) {
    const updated = (await sql`
      UPDATE workforce_timesheet_entries SET
        clock_in_id = COALESCE(clock_in_id, ${clockInId}),
        clock_out_id = ${clockOutId},
        regular_hours = ${netHours},
        break_hours = ${breakHours},
        total_hours = ${netHours},
        is_incomplete = ${isIncomplete},
        payroll_item_id = COALESCE(payroll_item_id, ${entryRegularItem}),
        payroll_item_overtime_id = COALESCE(payroll_item_overtime_id, ${entryOvertimeItem}),
        updated_at = NOW()
      WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId} AND entry_date = ${dateIso}
      RETURNING *
    `) as unknown as DailyApprovalEntry[];
    await recomputeWeekOTSplit(tenantId, employeeId, dateIso);
    const refreshed = (await sql`
      SELECT * FROM workforce_timesheet_entries WHERE tenant_id = ${tenantId} AND id = ${updated[0].id}
    `) as unknown as DailyApprovalEntry[];
    return { ...refreshed[0], clock_in_time: firstIn, clock_out_time: lastOut, is_incomplete: isIncomplete, break_segments: breakSegments };
  }

  // Find or create parent timesheet for the containing week.
  const period = weekPeriodFor(dateIso);
  const tsExisting = (await sql`
    SELECT id FROM workforce_timesheets
    WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId} AND period_start = ${period.start}
    LIMIT 1
  `) as unknown as Array<{ id: number }>;

  let timesheetId: number;
  if (tsExisting[0]) {
    timesheetId = tsExisting[0].id;
  } else {
    const tsRows = (await sql`
      INSERT INTO workforce_timesheets (tenant_id, employee_id, period_start, period_end, status)
      VALUES (${tenantId}, ${employeeId}, ${period.start}, ${period.end}, 'open')
      RETURNING id
    `) as unknown as Array<{ id: number }>;
    timesheetId = tsRows[0].id;
  }

  const inserted = (await sql`
    INSERT INTO workforce_timesheet_entries (
      tenant_id, employee_id, timesheet_id, entry_date,
      clock_in_id, clock_out_id,
      regular_hours, overtime_hours, break_hours, total_hours,
      is_incomplete,
      payroll_item_id, payroll_item_overtime_id
    ) VALUES (
      ${tenantId}, ${employeeId}, ${timesheetId}, ${dateIso},
      ${clockInId}, ${clockOutId},
      ${netHours}, 0, ${breakHours}, ${netHours},
      ${isIncomplete},
      ${entryRegularItem}, ${entryOvertimeItem}
    )
    RETURNING *
  `) as unknown as DailyApprovalEntry[];

  await recomputeWeekOTSplit(tenantId, employeeId, dateIso);
  const refreshed = (await sql`
    SELECT * FROM workforce_timesheet_entries WHERE tenant_id = ${tenantId} AND id = ${inserted[0].id}
  `) as unknown as DailyApprovalEntry[];
  return { ...refreshed[0], clock_in_time: firstIn, clock_out_time: lastOut, is_incomplete: isIncomplete, break_segments: breakSegments };
}

// ── Gate check (used by clockIn) ────────────────────────────────────

/**
 * Is the employee allowed to clock in today, given the approval state of
 * their **most recent past day with clock activity**?
 *
 * "Past" means strictly before today (tenant tz). The lookup walks the
 * clock-event log back to find the most recent worked date — yesterday if
 * they worked yesterday, otherwise the last day they actually punched in,
 * even if that was a week ago. This guarantees an employee never skips an
 * approval just because they didn't work the prior calendar day.
 */
export async function checkClockInApprovalGate(
  tenantId: string,
  employeeId: number
): Promise<ApprovalGateResult> {
  const tz = await getTenantTimezone(tenantId);
  const today = todayInTimezone(tz);
  const yesterday = yesterdayInTimezone(tz);

  // Find the most recent past day this employee actually clocked in/out, in
  // tenant tz. Limit to the last 60 days as a safety bound — entries older
  // than that should be handled by admin, not the gate.
  //
  // Both the "before today" filter AND the returned day are in tenant tz.
  // Previously `event_time < ${today}T00:00:00Z` was a UTC anchor, which
  // misses events between (e.g.) 7 PM yesterday ET and UTC midnight — the
  // gate could then target the wrong work date. Casting to ::text avoids
  // any JS Date/UTC-getter normalization on the way back.
  const lastWorkRows = (await sql`
    SELECT (event_time AT TIME ZONE ${tz})::date::text AS work_date
    FROM workforce_clock_events
    WHERE tenant_id = ${tenantId}
      AND employee_id = ${employeeId}
      AND event_type IN ('clock_in', 'clock_out')
      AND (event_time AT TIME ZONE ${tz})::date
          < (NOW()        AT TIME ZONE ${tz})::date
      AND event_time > NOW() - INTERVAL '60 days'
    ORDER BY event_time DESC
    LIMIT 1
  `) as unknown as Array<{ work_date: string }>;

  // No recent activity — nothing to approve.
  if (!lastWorkRows[0]) {
    return { approved: true, reason: 'no_work_yesterday', entry: null, yesterday };
  }

  const lastWorkDate = lastWorkRows[0].work_date;

  const entry = await ensureEntryForDate(tenantId, employeeId, lastWorkDate);

  // The ensureEntryForDate function may return null if the row's clock
  // events were all breaks (no clock_in). Treat that as nothing to approve.
  if (!entry) {
    return { approved: true, reason: 'no_work_yesterday', entry: null, yesterday: lastWorkDate };
  }
  if (entry.employee_approved_at) {
    return { approved: true, reason: 'approved', entry, yesterday: lastWorkDate };
  }
  if (entry.disputed_at && entry.dispute_resolved_at) {
    return { approved: true, reason: 'dispute_resolved', entry, yesterday: lastWorkDate };
  }
  if (entry.disputed_at) {
    // Employee has flagged it for manager review — that counts as
    // "addressed". Don't block clock-in; manager will resolve out of band.
    return { approved: true, reason: 'disputed_unresolved', entry, yesterday: lastWorkDate };
  }
  return { approved: false, reason: 'pending_approval', entry, yesterday: lastWorkDate };
}

// ── Pending list (for nag UI; includes older missed days) ───────────

/** All un-approved, un-resolved past-day entries for this employee. Oldest first. */
export async function getPendingDailyApprovals(
  tenantId: string,
  employeeId: number
): Promise<DailyApprovalEntry[]> {
  const tz = await getTenantTimezone(tenantId);
  const today = todayInTimezone(tz);
  // Make sure yesterday's entry has been generated if there were clock events.
  const yesterday = yesterdayInTimezone(tz);
  await ensureEntryForDate(tenantId, employeeId, yesterday);

  return (await sql`
    SELECT
      e.*,
      ci.event_time AS clock_in_time,
      co.event_time AS clock_out_time
    FROM workforce_timesheet_entries e
    LEFT JOIN workforce_clock_events ci ON ci.id = e.clock_in_id
    LEFT JOIN workforce_clock_events co ON co.id = e.clock_out_id
    WHERE e.tenant_id = ${tenantId}
      AND e.employee_id = ${employeeId}
      AND e.entry_date < ${today}
      AND e.employee_approved_at IS NULL
      AND e.dispute_resolved_at IS NULL
    ORDER BY e.entry_date ASC
  `) as unknown as DailyApprovalEntry[];
}

// ── Employee actions ────────────────────────────────────────────────

export async function approveDay(
  tenantId: string,
  employeeId: number,
  entryId: number
): Promise<DailyApprovalEntry | null> {
  const rows = (await sql`
    UPDATE workforce_timesheet_entries SET
      employee_approved_at = NOW(),
      updated_at = NOW()
    WHERE tenant_id = ${tenantId}
      AND id = ${entryId}
      AND employee_id = ${employeeId}
      AND employee_approved_at IS NULL
      AND (disputed_at IS NULL OR dispute_resolved_at IS NOT NULL)
    RETURNING *
  `) as unknown as DailyApprovalEntry[];
  return rows[0] ?? null;
}

/**
 * Report a missed punch — employee worked but forgot to clock in/out.
 * Creates (or updates) the day's entry in a disputed state with the claimed
 * times so a manager can review and decide. Doesn't block clock-in.
 *
 * If an entry already exists, this becomes a dispute on it. If not, a new
 * entry is created with is_manual=true and the claimed times stored as
 * the description in dispute_reason (the manager will set the real times
 * when resolving).
 */
export async function reportMissedPunch(
  tenantId: string,
  employeeId: number,
  entryDate: string,
  claimed: { clock_in?: string; clock_out?: string },
  reason: string
): Promise<DailyApprovalEntry> {
  // Find or create entry
  let entry = (await sql`
    SELECT * FROM workforce_timesheet_entries
    WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId} AND entry_date = ${entryDate}
    LIMIT 1
  `) as unknown as DailyApprovalEntry[];

  let entryId: number;
  if (entry[0]) {
    entryId = entry[0].id;
  } else {
    // Need a parent timesheet for the week containing entryDate
    const period = weekPeriodFor(entryDate);
    const tsExisting = (await sql`
      SELECT id FROM workforce_timesheets
      WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId} AND period_start = ${period.start}
      LIMIT 1
    `) as unknown as Array<{ id: number }>;
    let timesheetId: number;
    if (tsExisting[0]) {
      timesheetId = tsExisting[0].id;
    } else {
      const tsRows = (await sql`
        INSERT INTO workforce_timesheets (tenant_id, employee_id, period_start, period_end, status)
        VALUES (${tenantId}, ${employeeId}, ${period.start}, ${period.end}, 'open')
        RETURNING id
      `) as unknown as Array<{ id: number }>;
      timesheetId = tsRows[0].id;
    }
    const inserted = (await sql`
      INSERT INTO workforce_timesheet_entries (
        tenant_id, employee_id, timesheet_id, entry_date,
        regular_hours, overtime_hours, break_hours, total_hours,
        is_manual, manual_reason
      ) VALUES (
        ${tenantId}, ${employeeId}, ${timesheetId}, ${entryDate},
        0, 0, 0, 0,
        true, ${'employee_reported_missed_punch'}
      )
      RETURNING *
    `) as unknown as DailyApprovalEntry[];
    entryId = inserted[0].id;
  }

  // Build a structured reason that captures the claimed times. Format the
  // timestamps as Eastern time so the dispute UI doesn't surface UTC strings.
  const claimedParts: string[] = [];
  if (claimed.clock_in) claimedParts.push(`In: ${formatEasternTime(claimed.clock_in)}`);
  if (claimed.clock_out) claimedParts.push(`Out: ${formatEasternTime(claimed.clock_out)}`);
  const fullReason = claimedParts.length > 0
    ? `${reason} [Claimed — ${claimedParts.join(' / ')}]`
    : reason;

  const rows = (await sql`
    UPDATE workforce_timesheet_entries SET
      disputed_at = NOW(),
      dispute_reason = ${fullReason},
      dispute_resolved_at = NULL,
      dispute_resolved_by = NULL,
      dispute_resolution_notes = NULL,
      employee_approved_at = NULL,
      updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${entryId} AND employee_id = ${employeeId}
    RETURNING *
  `) as unknown as DailyApprovalEntry[];
  return rows[0];
}

export async function disputeDay(
  tenantId: string,
  employeeId: number,
  entryId: number,
  reason: string
): Promise<DailyApprovalEntry | null> {
  const rows = (await sql`
    UPDATE workforce_timesheet_entries SET
      disputed_at = NOW(),
      dispute_reason = ${reason},
      dispute_resolved_at = NULL,
      dispute_resolved_by = NULL,
      dispute_resolution_notes = NULL,
      employee_approved_at = NULL,
      updated_at = NOW()
    WHERE tenant_id = ${tenantId}
      AND id = ${entryId}
      AND employee_id = ${employeeId}
    RETURNING *
  `) as unknown as DailyApprovalEntry[];
  return rows[0] ?? null;
}

// ── Admin: per-employee day breakdown for the Timesheet drawer ─────

/** All entries for an employee in a date range (ET inclusive). Ensures any
 *  day with clock activity but no entry yet gets generated lazily. */
export async function getEmployeeEntriesInRange(
  tenantId: string,
  employeeId: number,
  startIso: string,
  endIso: string,
): Promise<DailyApprovalEntry[]> {
  // Generate any missing entries for days the employee actually clocked in
  // (so admin can approve them even if the daily-approvals cron hasn't run).
  const dates = (await sql`
    SELECT DISTINCT ((event_time AT TIME ZONE 'America/New_York')::date)::text AS d
    FROM workforce_clock_events
    WHERE tenant_id = ${tenantId}
      AND employee_id = ${employeeId}
      AND ((event_time AT TIME ZONE 'America/New_York')::date) BETWEEN ${startIso}::date AND ${endIso}::date
  `) as Array<{ d: string }>;
  for (const row of dates) {
    await ensureEntryForDate(tenantId, employeeId, row.d);
  }

  return (await sql`
    SELECT * FROM workforce_timesheet_entries
    WHERE tenant_id = ${tenantId}
      AND employee_id = ${employeeId}
      AND entry_date BETWEEN ${startIso}::date AND ${endIso}::date
    ORDER BY entry_date DESC
  `) as unknown as DailyApprovalEntry[];
}

/** Batched version of getEmployeeEntriesInRange — fetches entries for many
 *  employees in one round-trip. Used by the inline-approval Timesheet UI so
 *  the admin doesn't have to drill into each employee. */
export async function getEntriesForEmployeesInRange(
  tenantId: string,
  employeeIds: number[],
  startIso: string,
  endIso: string,
): Promise<DailyApprovalEntry[]> {
  if (employeeIds.length === 0) return [];

  // Generate any missing entries for days the employees actually clocked in.
  const dates = (await sql`
    SELECT DISTINCT employee_id, ((event_time AT TIME ZONE 'America/New_York')::date)::text AS d
    FROM workforce_clock_events
    WHERE tenant_id = ${tenantId}
      AND employee_id = ANY(${employeeIds as unknown as number[]})
      AND ((event_time AT TIME ZONE 'America/New_York')::date) BETWEEN ${startIso}::date AND ${endIso}::date
  `) as Array<{ employee_id: number; d: string }>;
  for (const row of dates) {
    await ensureEntryForDate(tenantId, row.employee_id, row.d);
  }

  const entries = (await sql`
    SELECT
      e.*,
      ci.event_time AS clock_in_time,
      co.event_time AS clock_out_time,
      pi.name AS payroll_item_name
    FROM workforce_timesheet_entries e
    LEFT JOIN workforce_clock_events ci ON ci.id = e.clock_in_id
    LEFT JOIN workforce_clock_events co ON co.id = e.clock_out_id
    LEFT JOIN netsuite_payroll_items pi ON pi.internal_id = e.payroll_item_id
    WHERE e.tenant_id = ${tenantId}
      AND e.employee_id = ANY(${employeeIds as unknown as number[]})
      AND e.entry_date BETWEEN ${startIso}::date AND ${endIso}::date
    ORDER BY e.employee_id, e.entry_date ASC
  `) as unknown as DailyApprovalEntry[];

  // Attach lunch/break segments by walking each day's break events.
  // ensureEntryForDate already does this for single-day fetches but the
  // batched read above only returns persisted columns.
  const breakEvents = (await sql`
    SELECT
      employee_id,
      ((event_time AT TIME ZONE 'America/New_York')::date)::text AS d,
      event_type,
      event_time
    FROM workforce_clock_events
    WHERE tenant_id = ${tenantId}
      AND employee_id = ANY(${employeeIds as unknown as number[]})
      AND event_type IN ('break_start', 'break_end')
      AND ((event_time AT TIME ZONE 'America/New_York')::date) BETWEEN ${startIso}::date AND ${endIso}::date
    ORDER BY event_time ASC
  `) as unknown as Array<{ employee_id: number; d: string; event_type: string; event_time: string }>;

  const segmentsByKey = new Map<string, Array<{ start: string; end: string }>>();
  const openByKey = new Map<string, string>();
  for (const evt of breakEvents) {
    const k = `${evt.employee_id}|${evt.d}`;
    if (evt.event_type === 'break_start') {
      openByKey.set(k, evt.event_time);
    } else if (evt.event_type === 'break_end') {
      const start = openByKey.get(k);
      if (start) {
        const list = segmentsByKey.get(k) ?? [];
        list.push({ start, end: evt.event_time });
        segmentsByKey.set(k, list);
        openByKey.delete(k);
      }
    }
  }

  for (const entry of entries) {
    // entry_date may come back as a JS Date (neon) or a "YYYY-MM-DD" string —
    // normalize to ISO YYYY-MM-DD so the key matches the events query.
    const raw = entry.entry_date as unknown;
    const dateOnly = raw instanceof Date
      ? raw.toISOString().slice(0, 10)
      : String(raw).slice(0, 10);
    const k = `${entry.employee_id}|${dateOnly}`;
    entry.break_segments = segmentsByKey.get(k) ?? [];
  }

  return entries;
}

// ── Admin approval (Timesheet → click employee → Approve a day) ────

export async function adminApproveEntry(
  tenantId: string,
  entryId: number,
  adminUserId: number,
  notes?: string,
): Promise<DailyApprovalEntry | null> {
  const rows = (await sql`
    UPDATE workforce_timesheet_entries SET
      admin_approved_at  = NOW(),
      admin_approved_by  = ${adminUserId},
      admin_review_notes = ${notes ?? null},
      updated_at         = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${entryId}
    RETURNING *
  `) as unknown as DailyApprovalEntry[];
  return rows[0] ?? null;
}

/**
 * Admin stamps the employee-side approval on the employee's behalf. Used
 * when the employee has been told the hours are correct but hasn't clicked
 * Approve themselves. Refuses to stamp a day sitting in an unresolved
 * dispute — that has to go through the dispute flow first.
 */
export async function adminApproveEntryForEmployee(
  tenantId: string,
  entryId: number,
): Promise<DailyApprovalEntry | null> {
  const rows = (await sql`
    UPDATE workforce_timesheet_entries SET
      employee_approved_at = NOW(),
      updated_at           = NOW()
    WHERE tenant_id = ${tenantId}
      AND id = ${entryId}
      AND employee_approved_at IS NULL
      AND (disputed_at IS NULL OR dispute_resolved_at IS NOT NULL)
    RETURNING *
  `) as unknown as DailyApprovalEntry[];
  return rows[0] ?? null;
}

/**
 * Bulk admin-approve every still-unapproved entry for an employee in a date
 * range. Only touches the admin side. Returns the updated entries.
 */
export async function adminApproveAllForEmployee(
  tenantId: string,
  employeeId: number,
  startIso: string,
  endIso: string,
  adminUserId: number,
): Promise<DailyApprovalEntry[]> {
  return (await sql`
    UPDATE workforce_timesheet_entries SET
      admin_approved_at = NOW(),
      admin_approved_by = ${adminUserId},
      updated_at        = NOW()
    WHERE tenant_id = ${tenantId}
      AND employee_id = ${employeeId}
      AND entry_date BETWEEN ${startIso}::date AND ${endIso}::date
      AND admin_approved_at IS NULL
    RETURNING *
  `) as unknown as DailyApprovalEntry[];
}

export async function adminUnapproveEntry(
  tenantId: string,
  entryId: number,
): Promise<DailyApprovalEntry | null> {
  const rows = (await sql`
    UPDATE workforce_timesheet_entries SET
      admin_approved_at  = NULL,
      admin_approved_by  = NULL,
      admin_review_notes = NULL,
      updated_at         = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${entryId}
    RETURNING *
  `) as unknown as DailyApprovalEntry[];
  return rows[0] ?? null;
}

// ── Admin: edit punch times / override hours ───────────────────────
//
// "Employee forgot to clock in" — admin sets the in/out time for a day from
// the Timesheet. Implemented as upserts into workforce_clock_events tagged
// `is_manual_entry = true` + correction metadata, then we re-run
// ensureEntryForDate so the totals reflect the new punches.

/** Build a TIMESTAMPTZ for the given ET wall-clock time on the given date. */
function etTimestamp(entryDate: string, hhmm: string): string {
  // 'YYYY-MM-DD HH:MM:00-04:00' is ambiguous around DST; instead let Postgres
  // do the conversion via AT TIME ZONE. We return a string the caller can
  // splice in via sql tag in a `(${...}::timestamp AT TIME ZONE 'America/New_York')` expression.
  return `${entryDate} ${hhmm}:00`;
}

export interface EditPunchInput {
  employee_id: number;
  entry_date: string;          // YYYY-MM-DD (ET)
  event_type: 'clock_in' | 'clock_out' | 'break_start' | 'break_end';
  event_time_hhmm: string;     // HH:MM (24h, ET wall clock)
  reason?: string;
}

/**
 * Upsert a clock_in or clock_out punch for (employee, date). If a punch of
 * that type already exists on that ET date, its time is updated and the
 * prior value is preserved in `original_time`. Otherwise a new manual punch
 * is inserted. Returns the refreshed timesheet entry.
 */
export async function adminEditPunch(
  tenantId: string,
  adminEmployeeId: number | null,
  input: EditPunchInput,
): Promise<DailyApprovalEntry | null> {
  const naive = etTimestamp(input.entry_date, input.event_time_hhmm);

  // Find an existing event of this type on this ET date for this employee.
  // For clock_in / break_start pick the earliest; for clock_out / break_end
  // pick the latest — matches how ensureEntryForDate bookends the day.
  const pickEarliest = input.event_type === 'clock_in' || input.event_type === 'break_start';
  const existing = pickEarliest
    ? (await sql`
        SELECT id, event_time FROM workforce_clock_events
        WHERE tenant_id = ${tenantId}
          AND employee_id = ${input.employee_id}
          AND event_type = ${input.event_type}
          AND (event_time AT TIME ZONE 'America/New_York')::date = ${input.entry_date}::date
        ORDER BY event_time ASC LIMIT 1
      `) as unknown as Array<{ id: number; event_time: string }>
    : (await sql`
        SELECT id, event_time FROM workforce_clock_events
        WHERE tenant_id = ${tenantId}
          AND employee_id = ${input.employee_id}
          AND event_type = ${input.event_type}
          AND (event_time AT TIME ZONE 'America/New_York')::date = ${input.entry_date}::date
        ORDER BY event_time DESC LIMIT 1
      `) as unknown as Array<{ id: number; event_time: string }>;

  if (existing[0]) {
    await sql`
      UPDATE workforce_clock_events SET
        event_time        = (${naive}::timestamp AT TIME ZONE 'America/New_York'),
        is_manual_entry   = true,
        original_time     = COALESCE(original_time, event_time),
        corrected_by      = ${adminEmployeeId},
        correction_reason = ${input.reason ?? null},
        notes             = CASE
                              WHEN notes LIKE 'Auto-closed missed clock-out%'
                              THEN 'Admin-corrected clock-out (was auto-closed)'
                              ELSE notes
                            END
      WHERE id = ${existing[0].id} AND tenant_id = ${tenantId}
    `;
  } else {
    await sql`
      INSERT INTO workforce_clock_events (
        tenant_id, employee_id, event_type, event_time,
        is_manual_entry, corrected_by, correction_reason, notes
      ) VALUES (
        ${tenantId}, ${input.employee_id}, ${input.event_type},
        (${naive}::timestamp AT TIME ZONE 'America/New_York'),
        true, ${adminEmployeeId}, ${input.reason ?? null},
        ${'Admin-entered punch (employee missed clock-in/out)'}
      )
    `;
  }

  // Wipe out any leftover synthetic auto-close punches of the same type on
  // the same ET day — they collide with the admin's real punch by closing
  // the segment early in the hour-walker (which then ignores the corrected
  // event). Only applies to clock_out / break_end (the auto-close types).
  if (input.event_type === 'clock_out' || input.event_type === 'break_end') {
    await sql`
      DELETE FROM workforce_clock_events
      WHERE tenant_id = ${tenantId}
        AND employee_id = ${input.employee_id}
        AND event_type = ${input.event_type}
        AND is_manual_entry = true
        AND notes LIKE 'Auto-closed missed clock-out%'
        AND (event_time AT TIME ZONE 'America/New_York')::date = ${input.entry_date}::date
    `;
  }

  // The admin is explicitly setting punches → recompute hours from events.
  // Clear is_manual so ensureEntryForDate's "preserve overrides" short-circuit
  // doesn't keep the stale totals around. Also null clock_out_id so the
  // "balanced day, return cached" short-circuit is bypassed and totals are
  // re-derived from the (now-modified) clock events.
  //
  // Wipe both approvals: an admin punch edit changes the numbers the employee
  // (or a prior admin) signed off on, so the prior approval no longer applies
  // — make somebody re-affirm the new totals.
  await sql`
    UPDATE workforce_timesheet_entries SET
      is_manual = false,
      clock_out_id = NULL,
      employee_approved_at = NULL,
      admin_approved_at = NULL,
      admin_approved_by = NULL,
      admin_review_notes = NULL,
      ns_synced_at = NULL,
      ns_sync_error = NULL
    WHERE tenant_id = ${tenantId}
      AND employee_id = ${input.employee_id}
      AND entry_date = ${input.entry_date}
  `;

  return ensureEntryForDate(tenantId, input.employee_id, input.entry_date);
}

/**
 * Set (or clear) the per-entry NetSuite payroll item override.
 * NULL clears the override and the NS push falls back to the employee's
 * default payroll_item_regular_id. Resets ns_sync state so the next push
 * picks up the new value.
 */
export async function adminSetEntryPayrollItem(
  tenantId: string,
  entryId: number,
  payrollItemId: number | null,
): Promise<DailyApprovalEntry | null> {
  const rows = (await sql`
    UPDATE workforce_timesheet_entries SET
      payroll_item_id = ${payrollItemId},
      ns_synced_at    = NULL,
      ns_sync_error   = NULL,
      updated_at      = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${entryId}
    RETURNING *
  `) as unknown as DailyApprovalEntry[];
  return rows[0] ?? null;
}

export interface OverrideHoursInput {
  entry_id: number;
  regular_hours?: number;
  overtime_hours?: number;
  break_hours?: number;
  reason?: string;
}

/**
 * Directly override the hours on a timesheet entry without touching punches.
 * Marks the entry `is_manual = true` so it's visibly admin-edited.
 */
export async function adminOverrideHours(
  tenantId: string,
  input: OverrideHoursInput,
): Promise<DailyApprovalEntry | null> {
  const reg = input.regular_hours ?? null;
  const ot  = input.overtime_hours ?? null;
  const brk = input.break_hours ?? null;
  const rows = (await sql`
    UPDATE workforce_timesheet_entries SET
      regular_hours        = COALESCE(${reg}, regular_hours),
      overtime_hours       = COALESCE(${ot},  overtime_hours),
      break_hours          = COALESCE(${brk}, break_hours),
      total_hours          = COALESCE(${reg}, regular_hours) + COALESCE(${ot}, overtime_hours),
      is_manual            = true,
      manual_reason        = COALESCE(${input.reason ?? null}, manual_reason, 'admin_override'),
      employee_approved_at = NULL,
      admin_approved_at    = NULL,
      admin_approved_by    = NULL,
      admin_review_notes   = NULL,
      ns_synced_at         = NULL,
      ns_sync_error        = NULL,
      updated_at           = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${input.entry_id}
    RETURNING *
  `) as unknown as DailyApprovalEntry[];
  if (rows[0]) {
    // Roll the parent timesheet's aggregates so payroll picks up the override.
    // Without this, createPayrollRun reads stale ts.regular_hours/overtime_hours
    // and the admin's correction silently never reaches the pay stub.
    await sql`
      UPDATE workforce_timesheets ts SET
        regular_hours  = COALESCE((SELECT SUM(regular_hours)  FROM workforce_timesheet_entries WHERE tenant_id = ts.tenant_id AND timesheet_id = ts.id), 0),
        overtime_hours = COALESCE((SELECT SUM(overtime_hours) FROM workforce_timesheet_entries WHERE tenant_id = ts.tenant_id AND timesheet_id = ts.id), 0),
        break_hours    = COALESCE((SELECT SUM(break_hours)    FROM workforce_timesheet_entries WHERE tenant_id = ts.tenant_id AND timesheet_id = ts.id), 0),
        total_hours    = COALESCE((SELECT SUM(total_hours)    FROM workforce_timesheet_entries WHERE tenant_id = ts.tenant_id AND timesheet_id = ts.id), 0),
        updated_at     = NOW()
      WHERE ts.tenant_id = ${tenantId} AND ts.id = ${rows[0].timesheet_id}
    `;
  }
  return rows[0] ?? null;
}

/**
 * Hard-delete a single timesheet entry and its underlying clock events
 * (clock_in, clock_out, and any break punches on the same ET date). Used
 * when an admin wants to wipe a bad punch entirely rather than edit it.
 */
export async function adminDeleteEntry(
  tenantId: string,
  entryId: number,
): Promise<{ employee_id: number; entry_date: string } | null> {
  const rows = (await sql`
    SELECT employee_id, entry_date, clock_in_id, clock_out_id
    FROM workforce_timesheet_entries
    WHERE tenant_id = ${tenantId} AND id = ${entryId}
    LIMIT 1
  `) as unknown as Array<{
    employee_id: number;
    entry_date: string;
    clock_in_id: number | null;
    clock_out_id: number | null;
  }>;
  const row = rows[0];
  if (!row) return null;

  // Drop the entry first so its FKs into workforce_clock_events release,
  // then nuke every clock event for that employee on that ET day.
  await sql`
    DELETE FROM workforce_timesheet_entries
    WHERE tenant_id = ${tenantId} AND id = ${entryId}
  `;
  await sql`
    DELETE FROM workforce_clock_events
    WHERE tenant_id = ${tenantId}
      AND employee_id = ${row.employee_id}
      AND (event_time AT TIME ZONE 'America/New_York')::date = ${row.entry_date}::date
  `;
  return { employee_id: row.employee_id, entry_date: row.entry_date };
}

// ── Admin: dispute queue + resolve ──────────────────────────────────

export async function getDisputedEntries(tenantId: string): Promise<DailyApprovalEntry[]> {
  return (await sql`
    SELECT e.*, emp.first_name AS employee_first_name, emp.last_name AS employee_last_name
    FROM workforce_timesheet_entries e
    JOIN workforce_employees emp ON emp.id = e.employee_id AND emp.tenant_id = e.tenant_id
    WHERE e.tenant_id = ${tenantId}
      AND e.disputed_at IS NOT NULL
      AND e.dispute_resolved_at IS NULL
    ORDER BY e.disputed_at ASC
  `) as unknown as DailyApprovalEntry[];
}

export interface ResolveDisputeInput {
  /** New regular hours (optional override). */
  regular_hours?: number;
  overtime_hours?: number;
  break_hours?: number;
  notes?: string;
  /** Auto-approve on the employee's behalf after resolving. */
  auto_approve?: boolean;
}

export async function resolveDispute(
  tenantId: string,
  entryId: number,
  resolverId: number,
  input: ResolveDisputeInput
): Promise<DailyApprovalEntry | null> {
  const newReg = input.regular_hours ?? null;
  const newOt = input.overtime_hours ?? null;
  const newBreak = input.break_hours ?? null;

  // Update hours (if provided), mark resolved, optionally auto-approve.
  const hoursChanged = newReg !== null || newOt !== null;
  const rows = (await sql`
    UPDATE workforce_timesheet_entries SET
      regular_hours = COALESCE(${newReg}, regular_hours),
      overtime_hours = COALESCE(${newOt}, overtime_hours),
      break_hours = COALESCE(${newBreak}, break_hours),
      total_hours = COALESCE(${newReg}, regular_hours) + COALESCE(${newOt}, overtime_hours),
      is_manual = CASE WHEN ${hoursChanged} THEN TRUE ELSE is_manual END,
      manual_reason = CASE WHEN ${hoursChanged}
                           THEN COALESCE(manual_reason, 'dispute_resolution')
                           ELSE manual_reason END,
      dispute_resolved_at = NOW(),
      dispute_resolved_by = ${resolverId},
      dispute_resolution_notes = ${input.notes ?? null},
      employee_approved_at = CASE WHEN ${input.auto_approve ?? false}
                                  THEN NOW() ELSE employee_approved_at END,
      ns_synced_at = CASE WHEN ${hoursChanged} THEN NULL ELSE ns_synced_at END,
      ns_sync_error = CASE WHEN ${hoursChanged} THEN NULL ELSE ns_sync_error END,
      updated_at = NOW()
    WHERE tenant_id = ${tenantId}
      AND id = ${entryId}
      AND disputed_at IS NOT NULL
      AND dispute_resolved_at IS NULL
    RETURNING *
  `) as unknown as DailyApprovalEntry[];

  return rows[0] ?? null;
}

// ── Reminder targets (for SMS cron) ─────────────────────────────────

/**
 * Active employees whose yesterday entry is unapproved (and who haven't been
 * reminded in the last 12 hours). Used by the daily-approvals SMS cron.
 */
export async function getReminderTargets(tenantId: string): Promise<Array<{
  employee_id: number;
  entry_id: number;
  entry_date: string;
  total_hours: number;
  first_name: string;
  phone: string | null;
}>> {
  const tz = await getTenantTimezone(tenantId);
  const yesterday = yesterdayInTimezone(tz);

  return (await sql`
    SELECT
      e.id AS entry_id,
      e.entry_date,
      e.total_hours,
      e.employee_id,
      emp.first_name,
      emp.phone
    FROM workforce_timesheet_entries e
    JOIN workforce_employees emp
      ON emp.id = e.employee_id AND emp.tenant_id = e.tenant_id
    WHERE e.tenant_id = ${tenantId}
      AND e.entry_date = ${yesterday}
      AND e.employee_approved_at IS NULL
      AND (e.disputed_at IS NULL OR e.dispute_resolved_at IS NOT NULL)
      AND emp.employment_status = 'active'
      AND (e.approval_reminder_sent_at IS NULL
           OR e.approval_reminder_sent_at < NOW() - INTERVAL '12 hours')
  `) as unknown as Array<{
    employee_id: number;
    entry_id: number;
    entry_date: string;
    total_hours: number;
    first_name: string;
    phone: string | null;
  }>;
}

export async function markReminderSent(tenantId: string, entryId: number): Promise<void> {
  await sql`
    UPDATE workforce_timesheet_entries
    SET approval_reminder_sent_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${entryId}
  `;
}
