// Time Off API
//
// GET  → list requests (employee: own, admin: pending for review)
// POST → create request (employee), approve/deny (admin), cancel (employee)

import { NextRequest, NextResponse } from 'next/server';
import { getSession, getEmployeeSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';

// Time-off serves both portals: employees use the personal-portal cookie
// (cao_employee_session), admins use the staff cookie (cao_session). Try
// employee first so an admin who's also signed in to the employee portal in
// the same browser still gets the right session for "my own requests".
async function getEitherSession() {
  return (await getEmployeeSession()) ?? (await getSession());
}
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import {
  createTimeOffRequest,
  getEmployeeTimeOffRequests,
  getPendingTimeOffRequests,
  getOverlapsForPendingRequests,
  getApprovedOverlapForRange,
  getUpcomingApprovedTimeOff,
  getRecentDecidedTimeOffRequests,
  approveTimeOff,
  denyTimeOff,
  cancelTimeOff,
  adminDeleteTimeOffRequest,
  revokeApprovedTimeOff,
  adminGrantTimeOff,
  getEmployeeAccruals,
} from '@/lib/workforce/time-off';
import { sql } from '@/lib/db';

export async function GET(req: NextRequest) {
  // Admin approvals view — explicit so an admin who's also signed into the
  // employee portal in the same browser still gets the pending list (and not
  // their own requests by accident, which getEitherSession would prefer).
  const view = new URL(req.url).searchParams.get('view');

  if (view === 'admin') {
    const session = await getSession();
    if (!session || session.role === 'employee') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const ctx = await requireTenantContext(session);
    // Coverage-conflict overlay: for each pending request, surface the
    // already-approved PTO that overlaps the same dates so the admin can
    // see "Sue is already off Tue–Thu" before they approve a second
    // person off the same window. Cheaper than per-row queries from the UI.
    // `approved` powers the side panel: who is (or will be) off in the
    // next 60 days.
    const [pending, overlaps, approved, decided] = await Promise.all([
      getPendingTimeOffRequests(ctx.tenant.id),
      getOverlapsForPendingRequests(ctx.tenant.id),
      getUpcomingApprovedTimeOff(ctx.tenant.id, 60),
      // Recent approve/deny history — drives the "Recent decisions" table
      // under the pending queue so the admin can see who got what status.
      getRecentDecidedTimeOffRequests(ctx.tenant.id, { daysBack: 60, limit: 100 }),
    ]);
    return NextResponse.json({ pending, overlaps, approved, decided });
  }

  const session = await getEitherSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const ctx = await requireTenantContext(session);

  // Employee personal view (own requests + accruals). When the only session
  // available is staff (admin signed in directly), still try to pull their
  // own data if they happen to have an employee record linked.
  if (session.role === 'employee' || session.employeeId) {
    const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
    if (!employee) return NextResponse.json({ error: 'No employee record' }, { status: 404 });

    const [requests, accruals] = await Promise.all([
      getEmployeeTimeOffRequests(ctx.tenant.id, employee.id),
      getEmployeeAccruals(ctx.tenant.id, employee.id),
    ]);
    return NextResponse.json({ requests, accruals });
  }

  // Staff session, no view param → default to admin pending list (existing
  // behavior so the admin tab keeps working without the query param).
  const pending = await getPendingTimeOffRequests(ctx.tenant.id);
  return NextResponse.json({ pending });
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const { action } = body;

  // Admin actions: ALWAYS use the staff session, never the employee cookie.
  // Otherwise an admin who's also signed into the employee portal in the
  // same browser gets bounced as Unauthorized when they hit Approve/Deny.
  if (action === 'approve' || action === 'deny') {
    const session = await getSession();
    if (!session || session.role === 'employee') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const ctx = await requireTenantContext(session);
    const adminEmployee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
    const reviewerId = adminEmployee?.id ?? ctx.userId;

    // Coverage-confirmation gate: when approving a request that overlaps
    // already-approved PTO from another employee, require the admin to
    // explicitly acknowledge coverage. The UI surfaces who else is off
    // and asks for the checkbox before it sends coverage_confirmed=true.
    if (action === 'approve') {
      const reqRows = (await sql`
        SELECT employee_id, start_date, end_date
        FROM workforce_time_off_requests
        WHERE tenant_id = ${ctx.tenant.id} AND id = ${body.request_id} AND status = 'pending'
        LIMIT 1
      `) as Array<{ employee_id: number; start_date: string | Date; end_date: string | Date }>;
      const r = reqRows[0];
      if (r) {
        const ymd = (v: string | Date) => v instanceof Date
          ? v.toISOString().slice(0, 10)
          : String(v).slice(0, 10);
        const overlaps = await getApprovedOverlapForRange(
          ctx.tenant.id,
          r.employee_id,
          ymd(r.start_date),
          ymd(r.end_date),
        );
        if (overlaps.length > 0 && body.coverage_confirmed !== true) {
          return NextResponse.json({
            error: 'coverage_conflict',
            message: 'Other employees are already approved off during these dates. Confirm coverage to proceed.',
            overlaps,
          }, { status: 409 });
        }
      }
    }

    const result = action === 'approve'
      ? await approveTimeOff(ctx.tenant.id, body.request_id, reviewerId, body.notes)
      : await denyTimeOff(ctx.tenant.id, body.request_id, reviewerId, body.notes);
    if (!result) {
      return NextResponse.json({ error: 'Request not found or already processed' }, { status: 404 });
    }
    return NextResponse.json({ request: result });
  }

  // Admin grant — create a request already in 'approved' state and deduct
  // hours in one step. Staff session only.
  if (action === 'grant') {
    const session = await getSession();
    if (!session || session.role === 'employee') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const ctx = await requireTenantContext(session);
    const adminEmployee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
    const adminId = adminEmployee?.id ?? ctx.userId;
    if (!body.employee_id || !body.leave_type || !body.start_date || !body.end_date) {
      return NextResponse.json(
        { error: 'employee_id, leave_type, start_date, end_date required' },
        { status: 400 },
      );
    }
    try {
      const result = await adminGrantTimeOff(ctx.tenant.id, adminId, {
        employee_id: body.employee_id,
        leave_type: body.leave_type,
        start_date: body.start_date,
        end_date: body.end_date,
        hours_requested: typeof body.hours_requested === 'number' ? body.hours_requested : undefined,
        notes: body.notes,
      });
      return NextResponse.json({ request: result });
    } catch (err) {
      console.error('[time-off] admin grant failed:', err);
      return NextResponse.json({ error: 'Grant failed' }, { status: 500 });
    }
  }

  // Admin delete — hard-remove a terminal-state request from history. Admin
  // only: employees cancel (which keeps the audit trail), they don't delete.
  if (action === 'delete') {
    const session = await getSession();
    if (!session || session.role === 'employee') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const ctx = await requireTenantContext(session);
    if (typeof body.request_id !== 'number') {
      return NextResponse.json({ error: 'request_id required' }, { status: 400 });
    }
    const ok = await adminDeleteTimeOffRequest(ctx.tenant.id, body.request_id);
    if (!ok) {
      return NextResponse.json(
        { error: 'Request not found or still active. Deny or revoke it first.' },
        { status: 400 },
      );
    }
    return NextResponse.json({ deleted: true });
  }

  // Admin revoke — pulls a previously-approved request back to 'cancelled'
  // and refunds the hours to the employee's bucket. Staff-session only.
  if (action === 'revoke') {
    const session = await getSession();
    if (!session || session.role === 'employee') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const ctx = await requireTenantContext(session);
    const adminEmployee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
    const adminId = adminEmployee?.id ?? ctx.userId;
    if (!body.request_id) {
      return NextResponse.json({ error: 'request_id required' }, { status: 400 });
    }
    const result = await revokeApprovedTimeOff(ctx.tenant.id, body.request_id, adminId, body.notes);
    if (!result) {
      return NextResponse.json({ error: 'Request not found or not currently approved' }, { status: 404 });
    }
    return NextResponse.json({ request: result });
  }

  // Employee actions (create / cancel) — try employee session first.
  const session = await getEitherSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const ctx = await requireTenantContext(session);
  const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);

  if (!action || action === 'create') {
    if (!employee) return NextResponse.json({ error: 'No employee record' }, { status: 404 });
    if (!body.leave_type || !body.start_date || !body.end_date) {
      return NextResponse.json({ error: 'leave_type, start_date, end_date required' }, { status: 400 });
    }

    // Reject PTO requests the employee can't actually fund. Unpaid requests
    // are exempt (they don't touch a bucket). Weekdays × 8h, mirroring the
    // server-side computeRequestedHours used at approval time.
    if (body.leave_type !== 'unpaid') {
      const requested = typeof body.hours_requested === 'number' && body.hours_requested > 0
        ? body.hours_requested
        : (() => {
            const s = new Date(body.start_date + 'T12:00:00Z');
            const e = new Date(body.end_date + 'T12:00:00Z');
            if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || e < s) return 0;
            let workdays = 0;
            for (const d = new Date(s); d <= e; d.setUTCDate(d.getUTCDate() + 1)) {
              const dow = d.getUTCDay();
              if (dow !== 0 && dow !== 6) workdays += 1;
            }
            return Math.max(workdays, 1) * 8;
          })();
      const accruals = await getEmployeeAccruals(ctx.tenant.id, employee.id);
      const ptoBalance = accruals
        .filter((a) => ['pto', 'vacation', 'sick', 'personal'].includes(a.accrual_type))
        .reduce((s, a) => s + (Number(a.balance_hours) || 0), 0);
      if (ptoBalance <= 0) {
        return NextResponse.json(
          { error: 'You have no PTO available. Submit as Unpaid instead.' },
          { status: 400 },
        );
      }
      if (requested > ptoBalance) {
        return NextResponse.json(
          {
            error: `Requested ${requested}h exceeds your PTO balance (${ptoBalance.toFixed(1)}h). Reduce the dates or submit as Unpaid.`,
          },
          { status: 400 },
        );
      }
    }

    const request = await createTimeOffRequest(ctx.tenant.id, employee.id, body);
    return NextResponse.json({ request }, { status: 201 });
  }

  if (action === 'cancel') {
    if (!employee) return NextResponse.json({ error: 'No employee record' }, { status: 404 });
    const request = await cancelTimeOff(ctx.tenant.id, body.request_id, employee.id);
    if (!request) return NextResponse.json({ error: 'Request not found or already processed' }, { status: 404 });
    return NextResponse.json({ request });
  }

  return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
}
