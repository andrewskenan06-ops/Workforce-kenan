// Coaching sessions API.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import { createSession, listSessions, generateAgenda, updateSession } from '@/lib/workforce/coaching';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext();
  const { searchParams } = new URL(req.url);
  const employee_id = searchParams.get('employee_id');
  const manager_id = searchParams.get('manager_id');

  if (searchParams.get('action') === 'generate_agenda' && employee_id) {
    const result = await generateAgenda(ctx.tenant.id, Number(employee_id));
    return NextResponse.json(result);
  }

  const sessions = await listSessions(ctx.tenant.id, {
    employee_id: employee_id ? Number(employee_id) : undefined,
    manager_id: manager_id ? Number(manager_id) : undefined,
  });
  return NextResponse.json({ sessions });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext();
  const body = await req.json();
  const actor = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);

  const created = await createSession(ctx.tenant.id, {
    employee_id: body.employee_id,
    manager_id: body.manager_id ?? actor?.id,
    session_date: body.session_date,
    session_type: body.session_type,
    duration_min: body.duration_min,
    agenda: body.agenda,
    notes: body.notes,
    action_items: body.action_items,
    is_private: body.is_private,
    ai_analyze: body.ai_analyze ?? true,
  });
  return NextResponse.json({ session: created }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext();
  const body = await req.json();
  if (!body.id) return NextResponse.json({ error: 'id required' }, { status: 400 });
  const updated = await updateSession(ctx.tenant.id, body.id, body);
  return NextResponse.json({ session: updated });
}
