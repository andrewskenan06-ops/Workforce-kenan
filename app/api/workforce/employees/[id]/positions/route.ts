// Extra positions (multi-role) for one employee.
//
// GET → list extras (does NOT include the employee's primary payroll item;
//        the form pulls primary from the employee record).
// PUT { positions: [{ payroll_item_regular_id, payroll_item_overtime_id }] }
//       → replace the full extras list in one shot.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { listExtraPositions, replaceExtraPositions } from '@/lib/workforce/employees';

export async function GET(_req: NextRequest, ctxArg: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext();
  const { id } = await ctxArg.params;
  const employeeId = Number(id);
  if (!Number.isFinite(employeeId)) {
    return NextResponse.json({ error: 'Invalid employee id' }, { status: 400 });
  }
  const positions = await listExtraPositions(ctx.tenant.id, employeeId);
  return NextResponse.json({ positions });
}

export async function PUT(req: NextRequest, ctxArg: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || (session.role !== 'owner' && session.role !== 'admin')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext();
  const { id } = await ctxArg.params;
  const employeeId = Number(id);
  if (!Number.isFinite(employeeId)) {
    return NextResponse.json({ error: 'Invalid employee id' }, { status: 400 });
  }
  const body = await req.json().catch(() => ({}));
  const raw = Array.isArray(body.positions) ? body.positions : [];
  const entries = raw
    .map((p: { role_label?: unknown; payroll_item_regular_id?: unknown; payroll_item_overtime_id?: unknown }) => ({
      role_label:
        typeof p.role_label === 'string' && p.role_label.trim() ? p.role_label.trim() : null,
      payroll_item_regular_id: Number(p.payroll_item_regular_id),
      payroll_item_overtime_id:
        p.payroll_item_overtime_id == null || p.payroll_item_overtime_id === ''
          ? null
          : Number(p.payroll_item_overtime_id),
    }))
    .filter((e: { payroll_item_regular_id: number }) => Number.isFinite(e.payroll_item_regular_id));
  await replaceExtraPositions(ctx.tenant.id, employeeId, entries);
  const positions = await listExtraPositions(ctx.tenant.id, employeeId);
  return NextResponse.json({ positions });
}
