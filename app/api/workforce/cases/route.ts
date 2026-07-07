// Cases API — admin creates/lists cases.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import { listCases, createCase, type CaseStatus, type CaseType } from '@/lib/workforce/cases';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  const { searchParams } = new URL(req.url);

  const status = searchParams.get('status') as CaseStatus | null;
  const case_type = searchParams.get('case_type') as CaseType | null;
  const employee_id = searchParams.get('employee_id');
  const overdue = searchParams.get('overdue') === 'true';

  const cases = await listCases(ctx.tenant.id, {
    status: status ?? undefined,
    case_type: case_type ?? undefined,
    employee_id: employee_id ? Number(employee_id) : undefined,
    overdue,
  });
  return NextResponse.json({ cases });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext();
  const body = await req.json();
  const actor = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);

  const c = await createCase(ctx.tenant.id, {
    ...body,
    opened_by: actor?.id,
    ai_suggest: body.ai_suggest ?? true,
  });
  return NextResponse.json({ case: c }, { status: 201 });
}
