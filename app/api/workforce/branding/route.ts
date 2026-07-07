// Tenant branding API. Admin-only PUT; any authed user can GET (so the
// employee app can render the customer's logo + colors).

import { NextRequest, NextResponse } from 'next/server';
import { getSession, getEmployeeSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getBranding, updateBranding } from '@/lib/workforce/branding';

export const dynamic = 'force-dynamic';

export async function GET() {
  // Branding is rendered by both the admin sidebar and the employee portal /
  // clock terminal, so accept either cookie. Employee-only sessions need the
  // brand logo + colors too.
  const session = (await getEmployeeSession()) ?? (await getSession());
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext(session);
  const branding = await getBranding(ctx.tenant.id);
  return NextResponse.json({ branding });
}

export async function PUT(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Admin only' }, { status: 401 });
  }
  const ctx = await requireTenantContext();
  const body = await req.json();
  const branding = await updateBranding(ctx.tenant.id, {
    brand_logo_url: body.brand_logo_url,
    brand_primary_color: body.brand_primary_color,
    brand_secondary_color: body.brand_secondary_color,
    mission_statement: body.mission_statement,
    core_values: body.core_values,
    incentives_enabled: body.incentives_enabled,
  });
  return NextResponse.json({ branding });
}
