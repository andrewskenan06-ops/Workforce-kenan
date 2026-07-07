// Employee-side personal tasks.
//
// GET                                → list tasks assigned to me (open + completed)
// POST { assignment_id, note?, action: 'complete' | 'reopen' }
//                                    → mark complete, or undo a recent complete

import { NextRequest, NextResponse } from 'next/server';
import { getEmployeeSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import {
  listTasksForEmployee,
  completeAssignment,
  reopenAssignment,
} from '@/lib/workforce/personal-tasks';

export async function GET() {
  const session = await getEmployeeSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const ctx = await requireTenantContext(session);
  const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
  if (!employee) return NextResponse.json({ error: 'No employee record linked' }, { status: 404 });

  const tasks = await listTasksForEmployee(ctx.tenant.id, employee.id);
  return NextResponse.json({ tasks });
}

export async function POST(req: NextRequest) {
  const session = await getEmployeeSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const ctx = await requireTenantContext(session);
  const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
  if (!employee) return NextResponse.json({ error: 'No employee record linked' }, { status: 404 });

  const body = await req.json();
  const assignmentId = Number(body.assignment_id);
  if (!Number.isFinite(assignmentId)) {
    return NextResponse.json({ error: 'assignment_id is required' }, { status: 400 });
  }

  const action = body.action === 'reopen' ? 'reopen' : 'complete';
  const result =
    action === 'reopen'
      ? await reopenAssignment(ctx.tenant.id, employee.id, assignmentId)
      : await completeAssignment(ctx.tenant.id, employee.id, assignmentId, body.note?.trim() || null);

  if (!result) {
    return NextResponse.json(
      { error: action === 'complete' ? 'Already completed or not assigned to you' : 'Not assigned to you' },
      { status: 404 },
    );
  }
  return NextResponse.json({ assignment: result });
}
