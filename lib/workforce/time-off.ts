import { sql } from '@/lib/db';
import { notifyTimeOffDecision } from './notifications';

// ── Date helpers (used in SMS body) ────────────────────────────────

function fmtSmsDate(d: Date | string | null): string {
  if (!d) return '';
  const date = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-US', {
    month: 'long', day: 'numeric', year: 'numeric',
    timeZone: 'America/New_York',
  });
}

function fmtSmsRange(start: Date | string | null, end: Date | string | null): string {
  const s = fmtSmsDate(start);
  const e = fmtSmsDate(end);
  if (!s) return e;
  if (!e) return s;
  return s === e ? s : `${s} – ${e}`;
}

/** Pull a YYYY-MM-DD slice from any DATE-ish value (Postgres returns full ISO). */
function ymd(value: Date | string | null): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const m = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

const HOURS_PER_WORKDAY = 8;
// CLS yard runs a half-day on Saturday (7:30 AM – 11:00 AM = 3.5h), so PTO
// covering a Saturday should only deduct 3.5h from the bucket. Sundays
// remain closed → zero. Weekday hours default to a full 8h shift.
const HOURS_PER_SATURDAY = 3.5;

/** Hours that should be drawn from PTO for the given inclusive date range —
 *  weekdays × 8h, since PTO covers working time, not 24h calendar days.
 *  An explicit override (e.g. 4 for a half day) short-circuits the math. */
export function computeRequestedHours(
  startDate: Date | string,
  endDate: Date | string,
  override?: number | null,
): number {
  if (override != null && override > 0) return override;

  const startKey = ymd(startDate);
  const endKey = ymd(endDate);
  if (!startKey || !endKey) return HOURS_PER_WORKDAY;

  const start = new Date(startKey + 'T12:00:00Z');
  const end = new Date(endKey + 'T12:00:00Z');
  if (end < start) return HOURS_PER_WORKDAY;

  // Sum hours per covered day: Mon–Fri = full workday, Sat = half day,
  // Sun = 0 (yard closed). A Saturday-only request costs 3.5h, not 8h.
  let hours = 0;
  for (const d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const dow = d.getUTCDay(); // 0 = Sun, 6 = Sat
    if (dow === 0) continue;
    if (dow === 6) hours += HOURS_PER_SATURDAY;
    else hours += HOURS_PER_WORKDAY;
  }
  // Floor at the Saturday half-day so a Sunday-only request still consumes
  // *something* rather than zero (the request shouldn't be free PTO just
  // because the yard is closed).
  return Math.max(hours, HOURS_PER_SATURDAY);
}

// ── Types ───────────────────────────────────────────────────────────

export interface TimeOffRequest {
  id: number;
  tenant_id: string;
  employee_id: number;
  leave_type: string;
  start_date: string;
  end_date: string;
  hours_requested: number | null;
  reason: string | null;
  status: 'pending' | 'approved' | 'denied' | 'cancelled';
  reviewed_by: number | null;
  reviewed_at: string | null;
  review_notes: string | null;
  created_at: string;
  /** Ties together multiple rows submitted as a single mixed PTO/Unpaid
   *  intent. NULL when the request was submitted on its own. */
  group_id: string | null;
  // Joined
  employee_first_name?: string;
  employee_last_name?: string;
  reviewer_name?: string;
}

export interface TimeAccrual {
  id: number;
  tenant_id: string;
  employee_id: number;
  accrual_type: string;
  balance_hours: number;
  accrued_ytd: number;
  used_ytd: number;
  max_balance: number | null;
  accrual_rate: number | null;
  last_accrual_date: string | null;
}

export interface AccrualLedgerEntry {
  id: number;
  tenant_id: string;
  accrual_id: number;
  employee_id: number;
  entry_type: string;
  hours: number;
  balance_after: number;
  effective_date: string;
  reference_type: string | null;
  reference_id: number | null;
  notes: string | null;
  entered_by: number | null;
  created_at: string;
}

// ── Time Off Requests ───────────────────────────────────────────────

export async function createTimeOffRequest(
  tenantId: string,
  employeeId: number,
  input: { leave_type: string; start_date: string; end_date: string; hours_requested?: number; reason?: string; group_id?: string | null }
): Promise<TimeOffRequest> {
  // Always pin a concrete hours number on the row so the admin can see it
  // before approving and the deduction is straightforward. Weekdays × 8h
  // unless the employee specified their own (e.g. 4 for a half day).
  const hours = computeRequestedHours(input.start_date, input.end_date, input.hours_requested);

  const rows = (await sql`
    INSERT INTO workforce_time_off_requests (
      tenant_id, employee_id, leave_type, start_date, end_date,
      hours_requested, reason, status, group_id
    ) VALUES (
      ${tenantId}, ${employeeId}, ${input.leave_type},
      ${input.start_date}, ${input.end_date},
      ${hours}, ${input.reason ?? null}, 'pending', ${input.group_id ?? null}
    ) RETURNING *
  `) as unknown as TimeOffRequest[];
  return rows[0];
}

/** Approved time-off entries that overlap the given inclusive range —
 *  used by the employee schedule view to dim/replace scheduled shifts on
 *  days they're out. Returns dates as bare YYYY-MM-DD strings. */
export async function getApprovedTimeOffInRange(
  tenantId: string,
  employeeId: number,
  startDate: string,
  endDate: string,
): Promise<Array<{ id: number; leave_type: string; start_date: string; end_date: string; hours_requested: number | null }>> {
  const rows = (await sql`
    SELECT id, leave_type, start_date, end_date, hours_requested
    FROM workforce_time_off_requests
    WHERE tenant_id = ${tenantId}
      AND employee_id = ${employeeId}
      AND status = 'approved'
      AND start_date <= ${endDate}::date
      AND end_date   >= ${startDate}::date
    ORDER BY start_date
  `) as Array<{ id: number; leave_type: string; start_date: string | Date; end_date: string | Date; hours_requested: number | string | null }>;

  const ymd = (v: string | Date) => v instanceof Date
    ? v.toISOString().slice(0, 10)
    : String(v).slice(0, 10);

  return rows.map((r) => ({
    id: r.id,
    leave_type: r.leave_type,
    start_date: ymd(r.start_date),
    end_date: ymd(r.end_date),
    hours_requested: r.hours_requested == null ? null : Number(r.hours_requested),
  }));
}

/** Tenant-wide approved PTO overlapping a date window. Powers the
 *  schedule-builder grid so PTO days can replace the shift tile.
 *  ADMIN-ONLY — returns cross-employee data. */
export async function getApprovedTimeOffForTenantInRange(
  tenantId: string,
  startDate: string,
  endDate: string,
): Promise<Array<{
  id: number;
  employee_id: number;
  employee_first_name: string;
  employee_last_name: string;
  leave_type: string;
  start_date: string;
  end_date: string;
  hours_requested: number | null;
}>> {
  const rows = (await sql`
    SELECT r.id, r.employee_id, r.leave_type, r.start_date, r.end_date,
           r.hours_requested,
           e.first_name AS employee_first_name,
           e.last_name  AS employee_last_name
    FROM workforce_time_off_requests r
    JOIN workforce_employees e ON e.id = r.employee_id AND e.tenant_id = r.tenant_id
    WHERE r.tenant_id = ${tenantId}
      AND r.status = 'approved'
      AND r.start_date <= ${endDate}::date
      AND r.end_date   >= ${startDate}::date
    ORDER BY e.last_name, r.start_date
  `) as Array<{
    id: number; employee_id: number; leave_type: string;
    start_date: string | Date; end_date: string | Date;
    hours_requested: number | string | null;
    employee_first_name: string; employee_last_name: string;
  }>;

  const ymd = (v: string | Date) => v instanceof Date
    ? v.toISOString().slice(0, 10)
    : String(v).slice(0, 10);

  return rows.map((r) => ({
    id: r.id,
    employee_id: r.employee_id,
    employee_first_name: r.employee_first_name,
    employee_last_name: r.employee_last_name,
    leave_type: r.leave_type,
    start_date: ymd(r.start_date),
    end_date: ymd(r.end_date),
    hours_requested: r.hours_requested == null ? null : Number(r.hours_requested),
  }));
}

/** Recent approve/deny decisions across the tenant, newest first. Powers
 *  the "history" section under the pending queue so admins can see who's
 *  been approved and who's been denied without leaving the page.
 *  ADMIN-ONLY. */
export async function getRecentDecidedTimeOffRequests(
  tenantId: string,
  opts: { daysBack?: number; limit?: number } = {},
): Promise<TimeOffRequest[]> {
  const daysBack = opts.daysBack ?? 60;
  const limit = opts.limit ?? 100;
  return (await sql`
    SELECT r.*, e.first_name AS employee_first_name, e.last_name AS employee_last_name
    FROM workforce_time_off_requests r
    JOIN workforce_employees e ON e.id = r.employee_id AND e.tenant_id = r.tenant_id
    WHERE r.tenant_id = ${tenantId}
      AND r.status IN ('approved', 'denied')
      AND r.reviewed_at > NOW() - (${daysBack} || ' days')::interval
    ORDER BY r.reviewed_at DESC NULLS LAST
    LIMIT ${limit}
  `) as unknown as TimeOffRequest[];
}

export async function getEmployeeTimeOffRequests(
  tenantId: string,
  employeeId: number,
  opts: { status?: string; year?: number; limit?: number } = {}
): Promise<TimeOffRequest[]> {
  const { status, year, limit = 50 } = opts;

  if (status && year) {
    return (await sql`
      SELECT * FROM workforce_time_off_requests
      WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId}
        AND status = ${status}
        AND EXTRACT(YEAR FROM start_date) = ${year}
      ORDER BY start_date DESC
      LIMIT ${limit}
    `) as unknown as TimeOffRequest[];
  }

  return (await sql`
    SELECT * FROM workforce_time_off_requests
    WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId}
    ORDER BY start_date DESC
    LIMIT ${limit}
  `) as unknown as TimeOffRequest[];
}

export async function getPendingTimeOffRequests(tenantId: string): Promise<TimeOffRequest[]> {
  return (await sql`
    SELECT r.*, e.first_name AS employee_first_name, e.last_name AS employee_last_name
    FROM workforce_time_off_requests r
    JOIN workforce_employees e ON e.id = r.employee_id AND e.tenant_id = r.tenant_id
    WHERE r.tenant_id = ${tenantId} AND r.status = 'pending'
    ORDER BY r.start_date ASC
  `) as unknown as TimeOffRequest[];
}

/** Tenant-wide approved time-off that's either currently happening or
 *  starts within `lookaheadDays` from today. Powers the "who's off"
 *  side panel on the admin Approvals screen.
 *  ADMIN-ONLY — returns cross-employee PTO data. */
export async function getUpcomingApprovedTimeOff(
  tenantId: string,
  lookaheadDays = 60,
): Promise<TimeOffRequest[]> {
  const today = new Date().toISOString().slice(0, 10);
  const horizon = new Date(Date.now() + lookaheadDays * 86_400_000).toISOString().slice(0, 10);
  return (await sql`
    SELECT r.*, e.first_name AS employee_first_name, e.last_name AS employee_last_name
    FROM workforce_time_off_requests r
    JOIN workforce_employees e ON e.id = r.employee_id AND e.tenant_id = r.tenant_id
    WHERE r.tenant_id = ${tenantId}
      AND r.status = 'approved'
      AND r.end_date >= ${today}::date
      AND r.start_date <= ${horizon}::date
    ORDER BY r.start_date ASC, e.last_name ASC
  `) as unknown as TimeOffRequest[];
}

// ── Coverage conflict detection ─────────────────────────────────────
// Surfaces "who else is already off these days" so the approval queue
// can warn the admin before they put a 2nd or 3rd person off the same
// day. A 50-person field crew that loses 2 people on one day will miss
// routes; the approval screen is the only chokepoint that catches it.
//
// ADMIN-ONLY. These helpers return PTO data about *other* employees and
// must never be reachable from an employee session — privacy + HR risk.
// Today's only callers are the time-off route's `view=admin` branch and
// the approve-action 409 gate, both of which reject employee sessions.
// If you add a new caller, gate it the same way.

export interface ApprovedOverlap {
  request_id: number;
  employee_id: number;
  employee_first_name: string;
  employee_last_name: string;
  start_date: string;
  end_date: string;
  leave_type: string;
}

/** Approved time-off entries from *other* employees that overlap the
 *  given inclusive date range. Used to flag coverage gaps when an admin
 *  is about to approve a new PTO request. */
export async function getApprovedOverlapForRange(
  tenantId: string,
  excludeEmployeeId: number,
  startDate: string,
  endDate: string,
): Promise<ApprovedOverlap[]> {
  const rows = (await sql`
    SELECT r.id AS request_id, r.employee_id, r.leave_type,
      r.start_date, r.end_date,
      e.first_name AS employee_first_name, e.last_name AS employee_last_name
    FROM workforce_time_off_requests r
    JOIN workforce_employees e ON e.id = r.employee_id AND e.tenant_id = r.tenant_id
    WHERE r.tenant_id = ${tenantId}
      AND r.employee_id <> ${excludeEmployeeId}
      AND r.status = 'approved'
      AND r.start_date <= ${endDate}::date
      AND r.end_date   >= ${startDate}::date
    ORDER BY r.start_date ASC, e.last_name ASC
  `) as Array<{
    request_id: number;
    employee_id: number;
    leave_type: string;
    start_date: string | Date;
    end_date: string | Date;
    employee_first_name: string;
    employee_last_name: string;
  }>;

  const ymdStr = (v: string | Date) => v instanceof Date
    ? v.toISOString().slice(0, 10)
    : String(v).slice(0, 10);

  return rows.map((r) => ({
    request_id: r.request_id,
    employee_id: r.employee_id,
    employee_first_name: r.employee_first_name,
    employee_last_name: r.employee_last_name,
    start_date: ymdStr(r.start_date),
    end_date: ymdStr(r.end_date),
    leave_type: r.leave_type,
  }));
}

/** Bulk variant — returns a map of {request_id → overlapping approved PTO}
 *  for all pending requests. One query instead of N round-trips so the
 *  approval queue loads fast. */
export async function getOverlapsForPendingRequests(
  tenantId: string,
): Promise<Record<number, ApprovedOverlap[]>> {
  const rows = (await sql`
    SELECT p.id AS pending_id,
      a.id AS request_id, a.employee_id, a.leave_type,
      a.start_date, a.end_date,
      ae.first_name AS employee_first_name, ae.last_name AS employee_last_name
    FROM workforce_time_off_requests p
    JOIN workforce_time_off_requests a
      ON a.tenant_id = p.tenant_id
     AND a.employee_id <> p.employee_id
     AND a.status = 'approved'
     AND a.start_date <= p.end_date
     AND a.end_date   >= p.start_date
    JOIN workforce_employees ae
      ON ae.id = a.employee_id AND ae.tenant_id = a.tenant_id
    WHERE p.tenant_id = ${tenantId} AND p.status = 'pending'
    ORDER BY p.id, a.start_date ASC, ae.last_name ASC
  `) as Array<{
    pending_id: number;
    request_id: number;
    employee_id: number;
    leave_type: string;
    start_date: string | Date;
    end_date: string | Date;
    employee_first_name: string;
    employee_last_name: string;
  }>;

  const ymdStr = (v: string | Date) => v instanceof Date
    ? v.toISOString().slice(0, 10)
    : String(v).slice(0, 10);

  const out: Record<number, ApprovedOverlap[]> = {};
  for (const r of rows) {
    (out[r.pending_id] ??= []).push({
      request_id: r.request_id,
      employee_id: r.employee_id,
      employee_first_name: r.employee_first_name,
      employee_last_name: r.employee_last_name,
      start_date: ymdStr(r.start_date),
      end_date: ymdStr(r.end_date),
      leave_type: r.leave_type,
    });
  }
  return out;
}

export async function approveTimeOff(
  tenantId: string,
  requestId: number,
  reviewerId: number,
  notes?: string
): Promise<TimeOffRequest | null> {
  // Get the request
  const reqRows = (await sql`
    SELECT * FROM workforce_time_off_requests
    WHERE tenant_id = ${tenantId} AND id = ${requestId} AND status = 'pending'
  `) as unknown as TimeOffRequest[];
  if (!reqRows[0]) return null;

  const request = reqRows[0];

  // Update status
  const rows = (await sql`
    UPDATE workforce_time_off_requests SET
      status = 'approved', reviewed_by = ${reviewerId}, reviewed_at = NOW(),
      review_notes = ${notes ?? null}, updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${requestId}
    RETURNING *
  `) as unknown as TimeOffRequest[];

  // Deduct from PTO bucket. Compute hours if the row didn't have any (legacy
  // requests pre-dating the always-store change above).
  // Unpaid leave skips the deduction — no PTO bucket touched, no negative
  // 'unpaid' accrual row created.
  if (request.leave_type !== 'unpaid') {
    const hoursToDeduct = Number(request.hours_requested) > 0
      ? Number(request.hours_requested)
      : computeRequestedHours(request.start_date, request.end_date);
    await deductAccrualBalance(
      tenantId,
      request.employee_id,
      request.leave_type,
      hoursToDeduct,
      'time_off_request',
      requestId,
      reviewerId
    );
  }

  // SMS the employee — fail-soft so a Twilio outage never blocks approval.
  try {
    await notifyTimeOffDecision(
      tenantId,
      request.employee_id,
      'approved',
      fmtSmsRange(request.start_date, request.end_date),
      notes,
      requestId,
    );
    await sql`UPDATE workforce_time_off_requests SET notify_sms_sent = TRUE WHERE id = ${requestId}`;
  } catch (err) {
    console.warn('[time-off] approval SMS failed:', err);
  }

  return rows[0] ?? null;
}

export async function denyTimeOff(
  tenantId: string,
  requestId: number,
  reviewerId: number,
  notes?: string
): Promise<TimeOffRequest | null> {
  const rows = (await sql`
    UPDATE workforce_time_off_requests SET
      status = 'denied', reviewed_by = ${reviewerId}, reviewed_at = NOW(),
      review_notes = ${notes ?? null}, updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${requestId} AND status = 'pending'
    RETURNING *
  `) as unknown as TimeOffRequest[];

  const request = rows[0];
  if (!request) return null;

  // SMS the employee — fail-soft so a Twilio outage never blocks the denial.
  try {
    await notifyTimeOffDecision(
      tenantId,
      request.employee_id,
      'denied',
      fmtSmsRange(request.start_date, request.end_date),
      notes,
      requestId,
    );
    await sql`UPDATE workforce_time_off_requests SET notify_sms_sent = TRUE WHERE id = ${requestId}`;
  } catch (err) {
    console.warn('[time-off] denial SMS failed:', err);
  }

  return request;
}

export async function cancelTimeOff(tenantId: string, requestId: number, employeeId: number): Promise<TimeOffRequest | null> {
  // Read the row first so we know whether hours were already deducted (and
  // therefore need refunding). Approved → refund. Pending → no-op deduction.
  const existing = (await sql`
    SELECT * FROM workforce_time_off_requests
    WHERE tenant_id = ${tenantId} AND id = ${requestId} AND employee_id = ${employeeId}
    LIMIT 1
  `) as unknown as TimeOffRequest[];
  const req = existing[0];
  if (!req || (req.status !== 'pending' && req.status !== 'approved')) return null;

  const wasApproved = req.status === 'approved';

  const rows = (await sql`
    UPDATE workforce_time_off_requests SET
      status = 'cancelled', updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${requestId} AND employee_id = ${employeeId}
      AND status IN ('pending', 'approved')
    RETURNING *
  `) as unknown as TimeOffRequest[];
  if (!rows[0]) return null;

  // Refund only paid leave. Unpaid never deducted, so nothing to give back.
  if (wasApproved && req.leave_type !== 'unpaid') {
    const hours = Number(req.hours_requested) > 0
      ? Number(req.hours_requested)
      : computeRequestedHours(req.start_date, req.end_date);
    await refundAccrualBalance(
      tenantId,
      employeeId,
      req.leave_type,
      hours,
      'time_off_cancellation',
      requestId,
      employeeId,
    );
  }

  return rows[0];
}

/** Hard-delete a request the employee owns. Only permitted on terminal
 *  states (denied / cancelled, or approved whose end_date is in the past) —
 *  i.e. things that already sit in "History" with no remaining accrual
 *  impact. Pending and future-approved rows must be cancelled, not deleted,
 *  so the audit trail + refund path runs. Returns true if a row was deleted. */
export async function deleteTimeOffRequest(
  tenantId: string,
  requestId: number,
  employeeId: number,
): Promise<boolean> {
  const todayIso = new Date().toISOString().slice(0, 10);
  const rows = (await sql`
    DELETE FROM workforce_time_off_requests
    WHERE tenant_id = ${tenantId}
      AND id = ${requestId}
      AND employee_id = ${employeeId}
      AND (
        status = 'denied'
        OR status = 'cancelled'
        OR (status = 'approved' AND end_date < ${todayIso}::date)
      )
    RETURNING id
  `) as Array<{ id: number }>;
  return rows.length > 0;
}

/** Admin hard-delete — same terminal-state guard as the employee version
 *  (denied / cancelled / past-approved only), but not scoped to a single
 *  employee so an admin can clean up any worker's history. Pending and
 *  future-approved rows must be denied / revoked, not deleted, so the
 *  refund + audit path still runs. */
export async function adminDeleteTimeOffRequest(
  tenantId: string,
  requestId: number,
): Promise<boolean> {
  const todayIso = new Date().toISOString().slice(0, 10);
  const rows = (await sql`
    DELETE FROM workforce_time_off_requests
    WHERE tenant_id = ${tenantId}
      AND id = ${requestId}
      AND (
        status = 'denied'
        OR status = 'cancelled'
        OR (status = 'approved' AND end_date < ${todayIso}::date)
      )
    RETURNING id
  `) as Array<{ id: number }>;
  return rows.length > 0;
}

/** Admin-side grant: create a PTO request already in 'approved' state and
 *  deduct the hours from the bucket in one step. Used when the admin wants
 *  to give an employee time off without waiting on a self-request. */
export async function adminGrantTimeOff(
  tenantId: string,
  adminId: number,
  input: {
    employee_id: number;
    leave_type: string;
    start_date: string;
    end_date: string;
    hours_requested?: number;
    notes?: string;
  },
): Promise<TimeOffRequest> {
  const hours = computeRequestedHours(input.start_date, input.end_date, input.hours_requested);
  const noteText = input.notes && input.notes.trim().length > 0
    ? `[Granted by admin] ${input.notes.trim()}`
    : '[Granted by admin]';

  const rows = (await sql`
    INSERT INTO workforce_time_off_requests (
      tenant_id, employee_id, leave_type, start_date, end_date,
      hours_requested, reason, status,
      reviewed_by, reviewed_at, review_notes
    ) VALUES (
      ${tenantId}, ${input.employee_id}, ${input.leave_type},
      ${input.start_date}, ${input.end_date},
      ${hours}, ${input.notes ?? null}, 'approved',
      ${adminId}, NOW(), ${noteText}
    ) RETURNING *
  `) as unknown as TimeOffRequest[];
  const req = rows[0];

  // Deduct from the bucket. Same path as the normal approval flow.
  await deductAccrualBalance(
    tenantId,
    input.employee_id,
    input.leave_type,
    hours,
    'time_off_admin_grant',
    req.id,
    adminId,
  );

  // SMS the employee. Fail-soft so Twilio outages don't block the grant.
  try {
    await notifyTimeOffDecision(
      tenantId,
      input.employee_id,
      'approved',
      fmtSmsRange(input.start_date, input.end_date),
      input.notes,
      req.id,
    );
    await sql`UPDATE workforce_time_off_requests SET notify_sms_sent = TRUE WHERE id = ${req.id}`;
  } catch (err) {
    console.warn('[time-off] admin-grant SMS failed:', err);
  }

  return req;
}

/** Admin-side revoke of a previously-approved PTO request. Sets status to
 *  'cancelled' (same terminal state as employee-self-cancellation) and
 *  refunds the deducted hours so the bucket is whole again. Distinct from
 *  cancelTimeOff() because the actor here is the admin, not the employee,
 *  so we don't require an employee_id match. */
export async function revokeApprovedTimeOff(
  tenantId: string,
  requestId: number,
  adminId: number,
  notes?: string,
): Promise<TimeOffRequest | null> {
  const existing = (await sql`
    SELECT * FROM workforce_time_off_requests
    WHERE tenant_id = ${tenantId} AND id = ${requestId} AND status = 'approved'
    LIMIT 1
  `) as unknown as TimeOffRequest[];
  const req = existing[0];
  if (!req) return null;

  const noteText = notes && notes.trim().length > 0
    ? `[Revoked by admin] ${notes.trim()}`
    : '[Revoked by admin]';

  const rows = (await sql`
    UPDATE workforce_time_off_requests SET
      status = 'cancelled',
      review_notes = COALESCE(review_notes || E'\n', '') || ${noteText},
      updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${requestId} AND status = 'approved'
    RETURNING *
  `) as unknown as TimeOffRequest[];
  if (!rows[0]) return null;

  const hours = Number(req.hours_requested) > 0
    ? Number(req.hours_requested)
    : computeRequestedHours(req.start_date, req.end_date);

  await refundAccrualBalance(
    tenantId,
    req.employee_id,
    req.leave_type,
    hours,
    'time_off_admin_revoke',
    requestId,
    adminId,
  );

  return rows[0];
}

/** Inverse of deductAccrualBalance — adds hours back to the bucket and
 *  records a 'refund' ledger entry so the audit trail is symmetric.
 *  Capped at max_balance so a refund can never push the employee above
 *  whatever the admin authorized. */
async function refundAccrualBalance(
  tenantId: string,
  employeeId: number,
  leaveType: string,
  hours: number,
  referenceType: string,
  referenceId: number,
  enteredBy: number,
): Promise<void> {
  const accrualType = accrualTypeForLeave(leaveType);
  const accrual = await getAccrualBalance(tenantId, employeeId, accrualType)
    ?? await initAccrual(tenantId, employeeId, accrualType, { balance: 0 });

  let newBalance = Number(accrual.balance_hours) + hours;
  if (accrual.max_balance != null && newBalance > Number(accrual.max_balance)) {
    newBalance = Number(accrual.max_balance);
  }
  const today = new Date().toISOString().split('T')[0];

  await sql`
    UPDATE workforce_time_accruals SET
      balance_hours = ${newBalance},
      used_ytd = GREATEST(used_ytd - ${hours}, 0),
      updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${accrual.id}
  `;

  await sql`
    INSERT INTO workforce_time_accrual_ledger (
      tenant_id, accrual_id, employee_id, entry_type, hours,
      balance_after, effective_date, reference_type, reference_id,
      entered_by
    ) VALUES (
      ${tenantId}, ${accrual.id}, ${employeeId}, 'refund', ${hours},
      ${newBalance}, ${today}, ${referenceType}, ${referenceId},
      ${enteredBy}
    )
  `;
}

// ── Accruals ────────────────────────────────────────────────────────

export async function getEmployeeAccruals(tenantId: string, employeeId: number): Promise<TimeAccrual[]> {
  // Lazy: if a hire-date anniversary has passed since the last reset,
  // snap PTO back to the cap before we hand the values to the UI.
  // Idempotent + safe even if the daily cron didn't fire.
  await resetPtoIfAnniversaryDue(tenantId, employeeId);

  return (await sql`
    SELECT * FROM workforce_time_accruals
    WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId}
    ORDER BY accrual_type
  `) as unknown as TimeAccrual[];
}

// ── PTO anniversary reset ───────────────────────────────────────────
// Policy: PTO does not stack year-over-year. On each hire-date
// anniversary, balance is reset to max_balance (the cap the admin set).
// Implementation is idempotent: a reset for a given anniversary date is
// only written once, identified by the most recent 'reset' ledger entry.

/** Most recent past anniversary date (YYYY-MM-DD) for a given hire_date,
 *  or null if today is the hire day itself or earlier. */
function mostRecentPastAnniversary(hireDateIso: string, todayIso: string): string | null {
  const hire = new Date(hireDateIso + 'T12:00:00Z');
  const today = new Date(todayIso + 'T12:00:00Z');
  if (Number.isNaN(hire.getTime()) || Number.isNaN(today.getTime())) return null;
  if (today <= hire) return null;

  // Try this year's anniversary; if it's still in the future, use last year's.
  // The Date constructor auto-clamps Feb 29 → Mar 1 in non-leap years; treat
  // those hires as resetting on Feb 28 of common years instead.
  function anniversaryFor(year: number): Date {
    const d = new Date(Date.UTC(year, hire.getUTCMonth(), hire.getUTCDate(), 12));
    if (d.getUTCMonth() !== hire.getUTCMonth()) {
      // Day rolled over (Feb 29 → Mar 1). Pull back to Feb 28.
      return new Date(Date.UTC(year, hire.getUTCMonth(), 28, 12));
    }
    return d;
  }

  let anniversary = anniversaryFor(today.getUTCFullYear());
  if (anniversary > today) anniversary = anniversaryFor(today.getUTCFullYear() - 1);
  if (anniversary <= hire) return null; // Hired this year — no anniversary yet.
  return anniversary.toISOString().slice(0, 10);
}

/** Reset the employee's PTO bucket to max_balance if a hire-date
 *  anniversary has passed since the last reset. Returns true if a reset
 *  was written, false otherwise. */
export async function resetPtoIfAnniversaryDue(
  tenantId: string,
  employeeId: number,
): Promise<boolean> {
  const empRows = (await sql`
    SELECT hire_date FROM workforce_employees
    WHERE tenant_id = ${tenantId} AND id = ${employeeId}
    LIMIT 1
  `) as Array<{ hire_date: string | Date | null }>;
  const rawHire = empRows[0]?.hire_date;
  if (!rawHire) return false;

  const hireKey = rawHire instanceof Date
    ? rawHire.toISOString().slice(0, 10)
    : String(rawHire).slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  const annivDate = mostRecentPastAnniversary(hireKey, today);
  if (!annivDate) return false;

  const accrual = await getAccrualBalance(tenantId, employeeId, 'pto');
  if (!accrual || accrual.max_balance == null) return false;

  // Has there already been a reset for this anniversary?
  const lastResetRows = (await sql`
    SELECT MAX(effective_date) AS d
    FROM workforce_time_accrual_ledger
    WHERE tenant_id = ${tenantId} AND accrual_id = ${accrual.id} AND entry_type = 'reset'
  `) as Array<{ d: string | Date | null }>;
  const rawLast = lastResetRows[0]?.d;
  const lastResetKey = !rawLast
    ? hireKey
    : rawLast instanceof Date
      ? rawLast.toISOString().slice(0, 10)
      : String(rawLast).slice(0, 10);
  if (lastResetKey >= annivDate) return false;

  const cap = Number(accrual.max_balance);
  const delta = cap - Number(accrual.balance_hours);

  await sql`
    UPDATE workforce_time_accruals SET
      balance_hours = ${cap},
      used_ytd      = 0,
      accrued_ytd   = 0,
      updated_at    = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${accrual.id}
  `;

  await sql`
    INSERT INTO workforce_time_accrual_ledger (
      tenant_id, accrual_id, employee_id, entry_type, hours,
      balance_after, effective_date, reference_type, notes
    ) VALUES (
      ${tenantId}, ${accrual.id}, ${employeeId}, 'reset', ${delta},
      ${cap}, ${annivDate}, 'anniversary',
      ${`Annual reset to cap on hire-date anniversary (${annivDate})`}
    )
  `;

  return true;
}

export async function getAccrualBalance(tenantId: string, employeeId: number, accrualType: string): Promise<TimeAccrual | null> {
  const rows = (await sql`
    SELECT * FROM workforce_time_accruals
    WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId} AND accrual_type = ${accrualType}
    LIMIT 1
  `) as unknown as TimeAccrual[];
  return rows[0] ?? null;
}

export async function initAccrual(
  tenantId: string,
  employeeId: number,
  accrualType: string,
  opts: { balance?: number; maxBalance?: number; accrualRate?: number } = {}
): Promise<TimeAccrual> {
  const rows = (await sql`
    INSERT INTO workforce_time_accruals (
      tenant_id, employee_id, accrual_type,
      balance_hours, max_balance, accrual_rate
    ) VALUES (
      ${tenantId}, ${employeeId}, ${accrualType},
      ${opts.balance ?? 0}, ${opts.maxBalance ?? null}, ${opts.accrualRate ?? null}
    )
    ON CONFLICT (tenant_id, employee_id, accrual_type) DO NOTHING
    RETURNING *
  `) as unknown as TimeAccrual[];
  // If conflict (already exists), fetch it
  if (!rows[0]) {
    return (await getAccrualBalance(tenantId, employeeId, accrualType))!;
  }
  return rows[0];
}

export async function addAccrualHours(
  tenantId: string,
  employeeId: number,
  accrualType: string,
  hours: number,
  referenceType: string,
  referenceId: number | null,
  enteredBy: number | null,
  notes?: string
): Promise<AccrualLedgerEntry> {
  // Get current balance
  const accrual = await getAccrualBalance(tenantId, employeeId, accrualType);
  if (!accrual) throw new Error(`No accrual record for ${accrualType}`);

  let newBalance = accrual.balance_hours + hours;
  // Enforce max balance cap
  if (accrual.max_balance != null && newBalance > accrual.max_balance) {
    newBalance = accrual.max_balance;
  }

  // Update balance
  await sql`
    UPDATE workforce_time_accruals SET
      balance_hours = ${newBalance},
      accrued_ytd = accrued_ytd + ${Math.max(hours, 0)},
      last_accrual_date = CURRENT_DATE,
      updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${accrual.id}
  `;

  // Write ledger entry
  const today = new Date().toISOString().split('T')[0];
  const rows = (await sql`
    INSERT INTO workforce_time_accrual_ledger (
      tenant_id, accrual_id, employee_id, entry_type, hours,
      balance_after, effective_date, reference_type, reference_id,
      notes, entered_by
    ) VALUES (
      ${tenantId}, ${accrual.id}, ${employeeId}, 'accrual', ${hours},
      ${newBalance}, ${today}, ${referenceType}, ${referenceId},
      ${notes ?? null}, ${enteredBy}
    ) RETURNING *
  `) as unknown as AccrualLedgerEntry[];
  return rows[0];
}

/** Map any leave_type to the single consolidated 'pto' accrual bucket.
 *  Legacy values (vacation/sick/personal) all roll up here. Genuinely
 *  separate types (e.g. 'bereavement') still get deducted from a bucket
 *  named after themselves so the audit trail stays accurate. */
function accrualTypeForLeave(leaveType: string): string {
  if (!leaveType) return 'pto';
  if (['pto', 'vacation', 'sick', 'personal'].includes(leaveType)) return 'pto';
  return leaveType;
}

async function deductAccrualBalance(
  tenantId: string,
  employeeId: number,
  leaveType: string,
  hours: number,
  referenceType: string,
  referenceId: number,
  enteredBy: number
): Promise<void> {
  const accrualType = accrualTypeForLeave(leaveType);

  // Auto-create the bucket if missing so the deduction always records,
  // even for an employee whose admin hasn't seeded their balance yet.
  // The resulting negative balance is intentional — surfaces the gap to
  // the admin instead of silently dropping the deduction.
  const accrual = await getAccrualBalance(tenantId, employeeId, accrualType)
    ?? await initAccrual(tenantId, employeeId, accrualType, { balance: 0 });

  const newBalance = Number(accrual.balance_hours) - hours;
  const today = new Date().toISOString().split('T')[0];

  await sql`
    UPDATE workforce_time_accruals SET
      balance_hours = ${newBalance},
      used_ytd = used_ytd + ${hours},
      updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${accrual.id}
  `;

  await sql`
    INSERT INTO workforce_time_accrual_ledger (
      tenant_id, accrual_id, employee_id, entry_type, hours,
      balance_after, effective_date, reference_type, reference_id,
      entered_by
    ) VALUES (
      ${tenantId}, ${accrual.id}, ${employeeId}, 'usage', ${-hours},
      ${newBalance}, ${today}, ${referenceType}, ${referenceId},
      ${enteredBy}
    )
  `;
}

export async function getAccrualLedger(
  tenantId: string,
  employeeId: number,
  accrualType?: string,
  limit = 50
): Promise<AccrualLedgerEntry[]> {
  if (accrualType) {
    const accrual = await getAccrualBalance(tenantId, employeeId, accrualType);
    if (!accrual) return [];
    return (await sql`
      SELECT * FROM workforce_time_accrual_ledger
      WHERE tenant_id = ${tenantId} AND accrual_id = ${accrual.id}
      ORDER BY created_at DESC
      LIMIT ${limit}
    `) as unknown as AccrualLedgerEntry[];
  }

  return (await sql`
    SELECT * FROM workforce_time_accrual_ledger
    WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId}
    ORDER BY created_at DESC
    LIMIT ${limit}
  `) as unknown as AccrualLedgerEntry[];
}

// ── Manual accrual set (admin) ──────────────────────────────────────
// Set an employee's balance to a specific value (not a delta). Creates the
// accrual row if it does not yet exist, and writes a ledger entry for audit.

export async function setAccrualBalance(
  tenantId: string,
  employeeId: number,
  accrualType: string,
  newBalance: number,
  enteredBy: number,
  notes?: string,
): Promise<TimeAccrual> {
  let accrual = await getAccrualBalance(tenantId, employeeId, accrualType);
  if (!accrual) {
    accrual = await initAccrual(tenantId, employeeId, accrualType, { balance: 0 });
  }

  const delta = newBalance - Number(accrual.balance_hours);
  const today = new Date().toISOString().split('T')[0];

  // The admin-set value also becomes the cap — refunds and credits can't
  // push the employee above whatever the admin authorized for them. Flip
  // manual_max_override so a future PTO-policy "apply" skips this row.
  await sql`
    UPDATE workforce_time_accruals SET
      balance_hours       = ${newBalance},
      max_balance         = ${newBalance},
      manual_max_override = true,
      updated_at          = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${accrual.id}
  `;

  await sql`
    INSERT INTO workforce_time_accrual_ledger (
      tenant_id, accrual_id, employee_id, entry_type, hours,
      balance_after, effective_date, reference_type,
      notes, entered_by
    ) VALUES (
      ${tenantId}, ${accrual.id}, ${employeeId}, 'adjustment', ${delta},
      ${newBalance}, ${today}, 'manual',
      ${notes ?? 'Admin set balance'}, ${enteredBy}
    )
  `;

  return (await getAccrualBalance(tenantId, employeeId, accrualType))!;
}

// ── Manual accrual adjustment (admin) ───────────────────────────────

export async function adjustAccrual(
  tenantId: string,
  employeeId: number,
  accrualType: string,
  hours: number,
  notes: string,
  enteredBy: number
): Promise<AccrualLedgerEntry> {
  const accrual = await getAccrualBalance(tenantId, employeeId, accrualType);
  if (!accrual) throw new Error(`No accrual record for ${accrualType}`);

  // Cap positive adjustments at max_balance so we don't drift above the
  // admin-authorized ceiling. Negative adjustments (write-downs) pass through.
  let newBalance = Number(accrual.balance_hours) + hours;
  if (hours > 0 && accrual.max_balance != null && newBalance > Number(accrual.max_balance)) {
    newBalance = Number(accrual.max_balance);
  }
  const today = new Date().toISOString().split('T')[0];

  await sql`
    UPDATE workforce_time_accruals SET
      balance_hours = ${newBalance},
      updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${accrual.id}
  `;

  const rows = (await sql`
    INSERT INTO workforce_time_accrual_ledger (
      tenant_id, accrual_id, employee_id, entry_type, hours,
      balance_after, effective_date, reference_type,
      notes, entered_by
    ) VALUES (
      ${tenantId}, ${accrual.id}, ${employeeId}, 'adjustment', ${newBalance - Number(accrual.balance_hours)},
      ${newBalance}, ${today}, 'manual',
      ${notes}, ${enteredBy}
    ) RETURNING *
  `) as unknown as AccrualLedgerEntry[];
  return rows[0];
}
