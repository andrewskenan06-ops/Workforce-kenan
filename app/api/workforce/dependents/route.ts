// Employee dependents API. Employees manage their own; admins can view
// any employee's via ?employee_id.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import { listDependents, createDependent, updateDependent, removeDependent } from '@/lib/workforce/benefits';

export const dynamic = 'force-dynamic';

async function resolveEmployeeId(ctx: { tenant: { id: string }; userId: number }, session: { role: string }, override?: number): Promise<number | null> {
  if (override && session.role !== 'employee') return override;
  const me = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
  return me?.id ?? null;
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  const override = req.nextUrl.searchParams.get('employee_id');
  const employeeId = await resolveEmployeeId(ctx, session, override ? parseInt(override) : undefined);
  if (!employeeId) return NextResponse.json({ error: 'No employee record' }, { status: 404 });
  const dependents = await listDependents(ctx.tenant.id, employeeId);
  return NextResponse.json({ dependents });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  const body = await req.json();

  // Admin can act on behalf of an employee via body.employee_id; otherwise
  // employee acts on themselves.
  const employeeId = await resolveEmployeeId(ctx, session, body.employee_id);
  if (!employeeId) return NextResponse.json({ error: 'No employee record' }, { status: 404 });

  if (body.action === 'update' && body.id) {
    const dep = await updateDependent(ctx.tenant.id, body.id, employeeId, body);
    if (!dep) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json({ dependent: dep });
  }

  if (body.action === 'remove' && body.id) {
    await removeDependent(ctx.tenant.id, body.id, employeeId);
    return NextResponse.json({ ok: true });
  }

  // Default: create
  if (!body.first_name || !body.last_name || !body.relationship || !body.date_of_birth) {
    return NextResponse.json({ error: 'first_name, last_name, relationship, date_of_birth required' }, { status: 400 });
  }
  const dep = await createDependent(ctx.tenant.id, employeeId, body);
  return NextResponse.json({ dependent: dep }, { status: 201 });
}
