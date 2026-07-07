// Per-employee PTO accrual balances (admin only).
//
// GET → list this employee's accrual balances by type
// PUT → set balances by type (admin override; writes ledger entry)
//
// Used by the admin employees page so an admin can assign PTO/sick/personal
// hours directly when onboarding or correcting a balance.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployee, getEmployeeByUserId } from '@/lib/workforce/employees';
import { getEmployeeAccruals, setAccrualBalance } from '@/lib/workforce/time-off';

// Single consolidated PTO bucket. Legacy buckets (vacation/sick/personal)
// are no longer writable — they remain in the DB for historical accuracy
// but the admin UI rolls them up into 'pto' on display.
const ALLOWED_TYPES = new Set(['pto']);

function adminGuard(role: string | undefined) {
  return role === 'owner' || role === 'admin';
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || !adminGuard(session.role)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const ctx = await requireTenantContext(session);
  if (!ctx.modules.has('workforce')) {
    return NextResponse.json({ error: 'Workforce module is not enabled.' }, { status: 403 });
  }

  const { id } = await params;
  const employeeId = Number(id);
  if (!Number.isFinite(employeeId)) {
    return NextResponse.json({ error: 'Invalid employee id' }, { status: 400 });
  }

  const employee = await getEmployee(ctx.tenant.id, employeeId);
  if (!employee) return NextResponse.json({ error: 'Employee not found' }, { status: 404 });

  const accruals = await getEmployeeAccruals(ctx.tenant.id, employeeId);
  return NextResponse.json({ accruals });
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || !adminGuard(session.role)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const ctx = await requireTenantContext(session);
  if (!ctx.modules.has('workforce')) {
    return NextResponse.json({ error: 'Workforce module is not enabled.' }, { status: 403 });
  }

  const { id } = await params;
  const employeeId = Number(id);
  if (!Number.isFinite(employeeId)) {
    return NextResponse.json({ error: 'Invalid employee id' }, { status: 400 });
  }

  const employee = await getEmployee(ctx.tenant.id, employeeId);
  if (!employee) return NextResponse.json({ error: 'Employee not found' }, { status: 404 });

  // balances: { vacation?: number, sick?: number, personal?: number, comp_time?: number }
  const { balances, notes } = await req.json() as {
    balances?: Record<string, number | string | null | undefined>;
    notes?: string;
  };
  if (!balances || typeof balances !== 'object') {
    return NextResponse.json({ error: 'balances object required' }, { status: 400 });
  }

  // Resolve reviewer to an employee_id if the admin has one (matches what
  // time-off approvals do); fall back to user_id otherwise.
  const adminEmployee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
  const enteredBy = adminEmployee?.id ?? ctx.userId;

  const updated: Record<string, number> = {};
  for (const [type, raw] of Object.entries(balances)) {
    if (!ALLOWED_TYPES.has(type)) continue;
    if (raw === null || raw === undefined || raw === '') continue;
    const hours = Number(raw);
    if (!Number.isFinite(hours) || hours < 0) {
      return NextResponse.json({ error: `Invalid hours for ${type}` }, { status: 400 });
    }
    const next = await setAccrualBalance(ctx.tenant.id, employeeId, type, hours, enteredBy, notes);
    updated[type] = Number(next.balance_hours);
  }

  const accruals = await getEmployeeAccruals(ctx.tenant.id, employeeId);
  return NextResponse.json({ accruals, updated });
}
