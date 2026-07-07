// Individual case API — get, update status, append update.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import { getCase, updateCaseStatus, appendUpdate, listCaseUpdates } from '@/lib/workforce/cases';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  const { id } = await params;
  const caseId = Number(id);
  const [c, updates] = await Promise.all([
    getCase(ctx.tenant.id, caseId),
    listCaseUpdates(ctx.tenant.id, caseId),
  ]);
  if (!c) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({ case: c, updates });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext();
  const { id } = await params;
  const caseId = Number(id);
  const body = await req.json();
  const actor = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);

  if (body.action === 'status') {
    const updated = await updateCaseStatus(ctx.tenant.id, caseId, body.status, {
      resolution: body.resolution,
      resolved_by: actor?.id,
      note: body.note,
    });
    return NextResponse.json({ case: updated });
  }
  if (body.action === 'comment' && body.body) {
    const u = await appendUpdate(ctx.tenant.id, caseId, {
      body: body.body,
      update_type: 'comment',
      author_employee_id: actor?.id,
    });
    return NextResponse.json({ update: u });
  }
  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
}
