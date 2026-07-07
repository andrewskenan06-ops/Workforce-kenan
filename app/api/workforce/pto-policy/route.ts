// PTO Policy — admin endpoint.
//
// GET            → current tenant default + per-department overrides + counts
// POST {save}    → save the policy (tenant + per-department numbers)
// POST {apply}   → snap every active employee to their resolved cap

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import { getPtoPolicy, setPtoPolicy, applyPtoPolicy } from '@/lib/workforce/pto-policy';

function adminGuard(role: string | undefined) {
  return role === 'owner' || role === 'admin';
}

export async function GET() {
  const session = await getSession();
  if (!session || !adminGuard(session.role)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext(session);
  if (!ctx.modules.has('workforce')) {
    return NextResponse.json({ error: 'Workforce module is not enabled.' }, { status: 403 });
  }
  const policy = await getPtoPolicy(ctx.tenant.id);
  return NextResponse.json(policy);
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || !adminGuard(session.role)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext(session);
  if (!ctx.modules.has('workforce')) {
    return NextResponse.json({ error: 'Workforce module is not enabled.' }, { status: 403 });
  }

  const body = await req.json();
  const { action } = body;

  if (action === 'save' || !action) {
    const tenantDefault = body.tenant_default == null || body.tenant_default === ''
      ? null
      : Number(body.tenant_default);
    if (tenantDefault != null && (!Number.isFinite(tenantDefault) || tenantDefault < 0)) {
      return NextResponse.json({ error: 'tenant_default must be a non-negative number' }, { status: 400 });
    }
    const departments = Array.isArray(body.departments)
      ? body.departments.map((d: { id: number; default_pto_hours: number | string | null }) => ({
          id: Number(d.id),
          default_pto_hours: d.default_pto_hours == null || d.default_pto_hours === ''
            ? null
            : Number(d.default_pto_hours),
        }))
      : [];
    for (const d of departments) {
      if (d.default_pto_hours != null && (!Number.isFinite(d.default_pto_hours) || d.default_pto_hours < 0)) {
        return NextResponse.json({ error: `Invalid hours for department ${d.id}` }, { status: 400 });
      }
    }

    await setPtoPolicy(ctx.tenant.id, { tenant_default: tenantDefault, departments });
    const policy = await getPtoPolicy(ctx.tenant.id);
    return NextResponse.json({ policy });
  }

  if (action === 'apply') {
    const adminEmp = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
    const enteredBy = adminEmp?.id ?? ctx.userId;
    const result = await applyPtoPolicy(ctx.tenant.id, enteredBy);
    return NextResponse.json({ result });
  }

  return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
}
