// Clock Terminal API — PIN-based authentication for shared devices.
//
// This endpoint does NOT require a user session. It's designed to run on
// a shared tablet where employees walk up, enter their PIN, and clock in/out.
// Authentication is via the PIN itself. The tenant is resolved from the
// default tenant (for now) or a terminal_id cookie (future).
//
// POST { action: "verify_pin", pin: "1234" }           → verify employee
// POST { action: "clock_in", employee_id, lat, lng }   → clock in (after briefings)
// POST { action: "clock_out", employee_id, lat, lng }  → clock out (after briefings)
// POST { action: "set_pin", employee_id, pin }         → set/change PIN (admin only — requires session)
// GET  ?employee_id=X                                   → get status + briefings for employee

import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { getSession, getEmployeeSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import { sql } from '@/lib/db';
import { verifyPin, setEmployeePin, getTenantTimezone, todayInTimezone } from '@/lib/workforce/pin-auth';
import { requestPinReset, verifyPinResetCode, completePinReset } from '@/lib/workforce/pin-reset';
import { getClockStatus, clockIn, clockOut, startBreak, endBreak, resolveMissedClockOut, detectMissedClockOut } from '@/lib/workforce/clock';
import { hasCompletedGateBriefings, getTodaysBriefings, startBriefing, completeBriefingInteraction, getBriefing } from '@/lib/workforce/briefings';
import { hasCompletedClockOutBriefings, getClockOutBriefings } from '@/lib/workforce/briefings';
import { checkClockInApprovalGate, approveDay, disputeDay, reportMissedPunch } from '@/lib/workforce/daily-approvals';
import { listPendingTasksForEmployee, completeAssignment } from '@/lib/workforce/personal-tasks';
import { getScheduledShiftReminder } from '@/lib/workforce/schedules';
import { detectLateness } from '@/lib/workforce/attendance';
import { logClockAttempt } from '@/lib/workforce/clock-attempts';
import { listClockInPositions, lastUsedPositionId } from '@/lib/workforce/employees';

// Terminal endpoints must always hit the DB — never cache.
export const dynamic = 'force-dynamic';
export const revalidate = 0;

// Resolve the default tenant for terminal mode (no session required)
async function getDefaultTenantId(): Promise<string> {
  const rows = (await sql`SELECT id FROM tenants WHERE status = 'active' ORDER BY created_at LIMIT 1`) as Array<{ id: string }>;
  if (!rows[0]) throw new Error('No active tenant found');
  return rows[0].id;
}

export async function GET(req: NextRequest) {
  const tenantId = await getDefaultTenantId();
  const { searchParams } = new URL(req.url);
  const employeeId = parseInt(searchParams.get('employee_id') ?? '0');
  if (!employeeId) return NextResponse.json({ error: 'employee_id required' }, { status: 400 });

  const tz = await getTenantTimezone(tenantId);
  const today = todayInTimezone(tz);

  const [clockStatus, clockInGate, clockOutGate, todaysBriefings, clockOutBriefings] = await Promise.all([
    getClockStatus(tenantId, employeeId),
    hasCompletedGateBriefings(tenantId, employeeId, today),
    hasCompletedClockOutBriefings(tenantId, employeeId, today),
    getTodaysBriefings(tenantId, employeeId, today),
    getClockOutBriefings(tenantId, employeeId, today),
  ]);

  // Server-computed pending lists — the kiosk should display exactly these.
  // Mirrors the gate's "completed" definition (interaction_passed = true) so
  // there's no way for the page filter to disagree with the gate.
  const pendingClockIn = todaysBriefings.filter(
    (b) => b.gates_clock_in && !b.completion?.interaction_passed
  );
  const pendingClockOut = clockOutBriefings.filter(
    (b) => b.gates_clock_out && !b.completion?.interaction_passed
  );

  return NextResponse.json({
    clock: clockStatus,
    briefings: {
      clock_in_gate: clockInGate,
      clock_out_gate: clockOutGate,
      today: todaysBriefings,
      clock_out: clockOutBriefings,
      pending_clock_in: pendingClockIn,
      pending_clock_out: pendingClockOut,
    },
    timezone: tz,
    today,
  });
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const { action } = body;

  // set_pin requires admin session
  if (action === 'set_pin') {
    const session = await getSession();
    if (!session || (session.role !== 'owner' && session.role !== 'admin')) {
      return NextResponse.json({ error: 'Unauthorized — admin session required' }, { status: 401 });
    }
    const tenantId = await getDefaultTenantId();
    const { employee_id, pin } = body;
    if (!employee_id || !pin) return NextResponse.json({ error: 'employee_id and pin required' }, { status: 400 });
    const result = await setEmployeePin(tenantId, employee_id, pin);
    return NextResponse.json(result, { status: result.success ? 200 : 400 });
  }

  // Employee changing their own PIN — derive employee from session, never trust body.
  if (action === 'change_own_pin') {
    const empSession = (await getEmployeeSession()) ?? (await getSession());
    if (!empSession) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    const ctx = await requireTenantContext(empSession);
    const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
    if (!employee) return NextResponse.json({ success: false, error: 'No employee record' }, { status: 404 });

    const { current_pin, new_pin } = body;
    if (!current_pin || !new_pin) return NextResponse.json({ success: false, error: 'current_pin and new_pin required' }, { status: 400 });

    const currentHash = crypto.createHash('sha256').update(String(current_pin)).digest('hex');
    const rows = (await sql`
      SELECT pin_hash FROM workforce_employees
      WHERE tenant_id = ${ctx.tenant.id} AND id = ${employee.id}
      LIMIT 1
    `) as Array<{ pin_hash: string | null }>;
    if (!rows[0] || rows[0].pin_hash !== currentHash) {
      return NextResponse.json({ success: false, error: 'Current PIN is incorrect' }, { status: 401 });
    }

    const result = await setEmployeePin(ctx.tenant.id, employee.id, String(new_pin));
    return NextResponse.json(result, { status: result.success ? 200 : 400 });
  }

  // All other actions work without session — PIN is the auth
  const tenantId = await getDefaultTenantId();
  const tz = await getTenantTimezone(tenantId);

  // ── Self-serve PIN reset (no session — employee forgot PIN at kiosk) ──
  if (action === 'request_pin_reset') {
    const { phone } = body;
    if (!phone) return NextResponse.json({ success: false, error: 'phone required' }, { status: 400 });
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null;
    const result = await requestPinReset(tenantId, String(phone), ip);
    return NextResponse.json(result);
  }
  if (action === 'verify_pin_reset_code') {
    const { phone, code } = body;
    if (!phone || !code) return NextResponse.json({ success: false, error: 'phone and code required' }, { status: 400 });
    const result = await verifyPinResetCode(tenantId, String(phone), String(code));
    return NextResponse.json(result, { status: result.success ? 200 : 400 });
  }
  if (action === 'complete_pin_reset') {
    const { reset_token, new_pin } = body;
    if (!reset_token || !new_pin) return NextResponse.json({ success: false, error: 'reset_token and new_pin required' }, { status: 400 });
    const result = await completePinReset(tenantId, String(reset_token), String(new_pin));
    return NextResponse.json(result, { status: result.success ? 200 : 400 });
  }

  // Verify PIN
  if (action === 'verify_pin') {
    const { pin } = body;
    if (!pin) return NextResponse.json({ error: 'pin required' }, { status: 400 });

    const result = await verifyPin(tenantId, pin);
    if (!result.success) {
      return NextResponse.json(result, { status: 401 });
    }

    const today = todayInTimezone(tz);
    const [clockStatus, clockInGate, clockOutGate, approvalGate, pendingTasks, shiftReminder, missedClockOut, positions, lastPositionId] = await Promise.all([
      getClockStatus(tenantId, result.employee!.id),
      hasCompletedGateBriefings(tenantId, result.employee!.id, today),
      hasCompletedClockOutBriefings(tenantId, result.employee!.id, today),
      // Fail-soft: if migration 037 isn't applied yet, just don't surface the gate.
      checkClockInApprovalGate(tenantId, result.employee!.id).catch(() => null),
      // Personal tasks are clock-in gates (clock-out is unaffected). Fail-soft
      // in case migration 042 hasn't run on the target tenant yet.
      listPendingTasksForEmployee(tenantId, result.employee!.id).catch(() => []),
      // Scheduled-shift reminder — drives the clock-in confirmation prompt.
      getScheduledShiftReminder(tenantId, result.employee!.id).catch(() => null),
      // Open prior-shift session needing resolution. When set, the kiosk
      // pops the "what time did you leave?" modal immediately after PIN.
      detectMissedClockOut(tenantId, result.employee!.id).catch(() => null),
      // Multi-position picker. Empty list when allow_multiple_positions = false,
      // in which case the terminal skips the picker. Fail-soft against missing
      // migration 076.
      listClockInPositions(tenantId, result.employee!.id).catch(() => []),
      lastUsedPositionId(tenantId, result.employee!.id).catch(() => null),
    ]);

    // Lateness preview: if employee is about to clock in (not yet clocked in)
    // and would be late against today's schedule, surface it now so the kiosk
    // can show the coaching screen BEFORE the punch commits.
    // Only fire on the day's first clock-in. Coming back from lunch ALSO
    // looks like "not clocked in" (getClockStatus returns is_clocked_in=false
    // during a break), so we additionally skip when is_on_break is true.
    let latenessPreview = null;
    if (!clockStatus.is_clocked_in && !clockStatus.is_on_break) {
      latenessPreview = await detectLateness(
        tenantId,
        result.employee!.id,
        new Date().toISOString(),
      ).catch(() => null);
    }

    return NextResponse.json({
      ...result,
      clock: clockStatus,
      briefings: { clock_in_gate: clockInGate, clock_out_gate: clockOutGate },
      daily_approval: approvalGate,
      pending_tasks: pendingTasks,
      shift_reminder: shiftReminder,
      missed_clock_out: missedClockOut,
      lateness_preview: latenessPreview,
      positions,
      last_position_id: lastPositionId,
      timezone: tz,
      today,
    });
  }

  // Clock in
  if (action === 'clock_in') {
    const { employee_id, latitude, longitude, geo_accuracy_m, payroll_item_regular_id, payroll_item_overtime_id } = body;
    if (!employee_id) return NextResponse.json({ error: 'employee_id required' }, { status: 400 });

    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null;
    const userAgent = req.headers.get('user-agent') ?? null;
    const result = await clockIn(tenantId, employee_id, {
      latitude, longitude, geo_accuracy_m,
      ip_address: ip ?? undefined,
      device_type: 'terminal',
      payroll_item_regular_id: payroll_item_regular_id ?? undefined,
      payroll_item_overtime_id: payroll_item_overtime_id ?? undefined,
    });
    await logClockAttempt({
      tenantId, employeeId: employee_id, action: 'clock_in',
      ip, device_type: 'terminal', user_agent: userAgent,
      latitude, longitude,
    }, result);
    return NextResponse.json(result, { status: result.success ? 200 : 400 });
  }

  // Approve yesterday's time (PIN-authed terminal flow).
  if (action === 'approve_day') {
    const { employee_id, entry_id } = body;
    if (!employee_id || !entry_id) {
      return NextResponse.json({ success: false, error: 'employee_id and entry_id required' }, { status: 400 });
    }
    const entry = await approveDay(tenantId, employee_id, entry_id);
    if (!entry) {
      return NextResponse.json({ success: false, error: 'Entry not found, not yours, or already approved' }, { status: 404 });
    }
    return NextResponse.json({ success: true, entry });
  }

  // Resolve a missed clock-out from a prior shift. Triggered when clockIn()
  // returns missed_clock_out and the employee enters the time they actually
  // left. Inserts the clock_out event and flags the day for manager review.
  if (action === 'resolve_missed_clock_out') {
    const { employee_id, open_event_id, clock_out_time } = body;
    if (!employee_id || !open_event_id || !clock_out_time) {
      return NextResponse.json(
        { success: false, error: 'employee_id, open_event_id, and clock_out_time required' },
        { status: 400 },
      );
    }
    const result = await resolveMissedClockOut(tenantId, employee_id, open_event_id, clock_out_time);
    return NextResponse.json(result, { status: result.success ? 200 : 400 });
  }

  // Report a missed punch (PIN-authed terminal flow). Doesn't block clock-in.
  // Creates or flags the day's entry as disputed, with the claimed times in
  // the reason so a manager can review and resolve.
  if (action === 'report_missed_punch') {
    const { employee_id, entry_date, claimed_clock_in, claimed_clock_out, reason } = body;
    if (!employee_id || !entry_date) {
      return NextResponse.json({ success: false, error: 'employee_id and entry_date required' }, { status: 400 });
    }
    if (!claimed_clock_in && !claimed_clock_out) {
      return NextResponse.json({ success: false, error: 'At least one of claimed_clock_in or claimed_clock_out required' }, { status: 400 });
    }
    const entry = await reportMissedPunch(
      tenantId,
      employee_id,
      entry_date,
      { clock_in: claimed_clock_in, clock_out: claimed_clock_out },
      String(reason ?? 'Employee reported missed punch').trim() || 'Employee reported missed punch',
    );
    return NextResponse.json({ success: true, entry });
  }

  // Dispute yesterday's time (PIN-authed terminal flow).
  if (action === 'dispute_day') {
    const { employee_id, entry_id, reason } = body;
    if (!employee_id || !entry_id) {
      return NextResponse.json({ success: false, error: 'employee_id and entry_id required' }, { status: 400 });
    }
    const reasonText = String(reason ?? '').trim();
    if (!reasonText) {
      return NextResponse.json({ success: false, error: 'reason required' }, { status: 400 });
    }
    const entry = await disputeDay(tenantId, employee_id, entry_id, reasonText);
    if (!entry) {
      return NextResponse.json({ success: false, error: 'Entry not found or not yours' }, { status: 404 });
    }
    return NextResponse.json({ success: true, entry });
  }

  // Complete briefing (terminal flow — no session, employee_id passed explicitly).
  // Mirrors POST /api/workforce/briefings/[id]/complete but skips the session
  // requirement and accepts a gate context so the completion is tagged correctly.
  if (action === 'complete_briefing') {
    const { employee_id, briefing_id, context, response: respBody, passed } = body;
    if (!employee_id || !briefing_id) {
      return NextResponse.json({ success: false, error: 'employee_id and briefing_id required' }, { status: 400 });
    }
    const briefing = await getBriefing(tenantId, briefing_id);
    if (!briefing || briefing.status !== 'published') {
      return NextResponse.json({ success: false, error: 'Briefing not found' }, { status: 404 });
    }

    const gateContext: 'clock_in' | 'clock_out' = context === 'clock_out' ? 'clock_out' : 'clock_in';
    const userAgent = req.headers.get('user-agent') ?? null;

    await startBriefing(tenantId, briefing_id, employee_id, {
      device_type: 'terminal',
      user_agent: userAgent ?? undefined,
      gate_context: gateContext,
    });

    const isAck = briefing.interaction_type === 'acknowledge' || !briefing.interaction_required;
    const completion = await completeBriefingInteraction(
      tenantId,
      briefing_id,
      employee_id,
      respBody ?? { acknowledged: true },
      passed ?? isAck,
    );

    return NextResponse.json({ success: true, completion });
  }

  // Clock out
  if (action === 'clock_out') {
    const { employee_id, latitude, longitude, geo_accuracy_m } = body;
    if (!employee_id) return NextResponse.json({ error: 'employee_id required' }, { status: 400 });

    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null;
    const userAgent = req.headers.get('user-agent') ?? null;
    const result = await clockOut(tenantId, employee_id, {
      latitude, longitude, geo_accuracy_m,
      ip_address: ip ?? undefined,
      device_type: 'terminal',
    });
    await logClockAttempt({
      tenantId, employeeId: employee_id, action: 'clock_out',
      ip, device_type: 'terminal', user_agent: userAgent,
      latitude, longitude,
    }, result);
    return NextResponse.json(result, { status: result.success ? 200 : 400 });
  }

  // Lunch / break — pause and resume the clock without clocking out.
  if (action === 'break_start') {
    const { employee_id } = body;
    if (!employee_id) return NextResponse.json({ error: 'employee_id required' }, { status: 400 });
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null;
    const userAgent = req.headers.get('user-agent') ?? null;
    const result = await startBreak(tenantId, employee_id);
    await logClockAttempt({
      tenantId, employeeId: employee_id, action: 'break_start',
      ip, device_type: 'terminal', user_agent: userAgent,
    }, result);
    return NextResponse.json(result, { status: result.success ? 200 : 400 });
  }

  if (action === 'break_end') {
    const { employee_id } = body;
    if (!employee_id) return NextResponse.json({ error: 'employee_id required' }, { status: 400 });
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null;
    const userAgent = req.headers.get('user-agent') ?? null;
    const result = await endBreak(tenantId, employee_id);
    await logClockAttempt({
      tenantId, employeeId: employee_id, action: 'break_end',
      ip, device_type: 'terminal', user_agent: userAgent,
    }, result);
    return NextResponse.json(result, { status: result.success ? 200 : 400 });
  }

  // Acknowledge a personal task at the kiosk — same gate-pattern as briefings.
  if (action === 'complete_task') {
    const { employee_id, assignment_id, note } = body;
    if (!employee_id || !assignment_id) {
      return NextResponse.json({ success: false, error: 'employee_id and assignment_id required' }, { status: 400 });
    }
    const assignment = await completeAssignment(
      tenantId,
      employee_id,
      assignment_id,
      typeof note === 'string' && note.trim() ? note.trim() : null,
    );
    if (!assignment) {
      return NextResponse.json({ success: false, error: 'Already completed or not assigned to you' }, { status: 404 });
    }
    return NextResponse.json({ success: true, assignment });
  }

  return NextResponse.json({ error: 'Invalid action. Use: verify_pin, clock_in, clock_out, break_start, break_end, complete_briefing, complete_task, approve_day, dispute_day, report_missed_punch, resolve_missed_clock_out, set_pin, request_pin_reset, verify_pin_reset_code, complete_pin_reset' }, { status: 400 });
}
