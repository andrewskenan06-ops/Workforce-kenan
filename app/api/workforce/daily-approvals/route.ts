// Daily Time Approvals API
//
// GET  → employee: own pending approvals (oldest first) + clock-in gate state
//        admin:    list of disputed entries awaiting resolution
// POST → employee: { action: 'approve' | 'dispute', entry_id, reason? }
//        admin:    { action: 'resolve', entry_id, regular_hours?, overtime_hours?, break_hours?, notes?, auto_approve? }

import { NextRequest, NextResponse } from 'next/server';
import { getSession, getEmployeeSession, type Session } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId, getEmployee } from '@/lib/workforce/employees';
import {
  approveDay,
  disputeDay,
  resolveDispute,
  getPendingDailyApprovals,
  getDisputedEntries,
  checkClockInApprovalGate,
} from '@/lib/workforce/daily-approvals';

// Resolve which employee record this request is acting as. Tries the
// employee session first (PIN login at /employee/login, carries employeeId
// directly), then falls back to looking up an employee by the staff
// session's user_id (covers staff who also have an employee row).
// Returns null only when neither lookup finds an employee row.
async function resolveEmployeeContext(tenantId: string, userId: number | undefined) {
  const empSession = await getEmployeeSession();
  if (empSession?.employeeId) {
    const emp = await getEmployee(tenantId, empSession.employeeId);
    if (emp) return emp;
  }
  if (userId != null) {
    return await getEmployeeByUserId(tenantId, userId);
  }
  return null;
}

export async function GET(req: NextRequest) {
  // Accept either a staff session or an employee session — the page that
  // calls this (/employee/pay) is reachable while dual-signed-in as both.
  const staffSession = await getSession();
  const empSession = await getEmployeeSession();
  const session: Session | null = staffSession ?? empSession;
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const ctx = await requireTenantContext(session);
  const { searchParams } = new URL(req.url);

  if (session.role === 'employee' || searchParams.get('view') === 'mine') {
    const employee = await resolveEmployeeContext(ctx.tenant.id, ctx.userId);
    if (!employee) return NextResponse.json({ error: 'No employee record' }, { status: 404 });
    const [pending, gate] = await Promise.all([
      getPendingDailyApprovals(ctx.tenant.id, employee.id),
      checkClockInApprovalGate(ctx.tenant.id, employee.id),
    ]);
    return NextResponse.json({ pending, gate });
  }

  // Admin: disputes queue
  const disputes = await getDisputedEntries(ctx.tenant.id);
  return NextResponse.json({ disputes });
}

export async function POST(req: NextRequest) {
  const staffSession = await getSession();
  const empSession = await getEmployeeSession();
  const session: Session | null = staffSession ?? empSession;
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const ctx = await requireTenantContext(session);
  const body = await req.json();
  const { action, entry_id } = body;
  if (!action || !entry_id) {
    return NextResponse.json({ error: 'action and entry_id required' }, { status: 400 });
  }

  const employee = await resolveEmployeeContext(ctx.tenant.id, ctx.userId);

  if (action === 'approve') {
    if (!employee) return NextResponse.json({ error: 'No employee record' }, { status: 404 });
    const entry = await approveDay(ctx.tenant.id, employee.id, entry_id);
    if (!entry) return NextResponse.json({ error: 'Entry not found, not yours, or already approved' }, { status: 404 });
    return NextResponse.json({ entry });
  }

  if (action === 'dispute') {
    if (!employee) return NextResponse.json({ error: 'No employee record' }, { status: 404 });
    const reason = String(body.reason ?? '').trim();
    if (!reason) return NextResponse.json({ error: 'reason required' }, { status: 400 });
    const entry = await disputeDay(ctx.tenant.id, employee.id, entry_id, reason);
    if (!entry) return NextResponse.json({ error: 'Entry not found or not yours' }, { status: 404 });
    return NextResponse.json({ entry });
  }

  if (action === 'resolve') {
    if (session.role === 'employee') {
      return NextResponse.json({ error: 'Admin only' }, { status: 403 });
    }
    const entry = await resolveDispute(ctx.tenant.id, entry_id, employee?.id ?? ctx.userId, {
      regular_hours: body.regular_hours,
      overtime_hours: body.overtime_hours,
      break_hours: body.break_hours,
      notes: body.notes,
      auto_approve: body.auto_approve,
    });
    if (!entry) return NextResponse.json({ error: 'Entry not found or not disputed' }, { status: 404 });
    return NextResponse.json({ entry });
  }

  return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
}
