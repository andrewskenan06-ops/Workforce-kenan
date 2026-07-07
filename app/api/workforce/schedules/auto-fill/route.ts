// Admin-triggered auto-fill: populate Mon–Fri shifts for every active
// employee through the next N weeks (per workforce_business_hours).
// Idempotent — safe to spam.

import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { ensureAutoSchedule, getBusinessHours } from '@/lib/workforce/business-hours';

export const dynamic = 'force-dynamic';

// Read-only: returns the tenant's business hours. Used by the admin
// scheduling page to derive Saturday-aware form defaults without triggering
// a write.
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  const hours = await getBusinessHours(ctx.tenant.id);
  return NextResponse.json({ hours });
}

export async function POST() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (session.role !== 'owner' && session.role !== 'admin') {
    return NextResponse.json({ error: 'Admin only' }, { status: 403 });
  }

  const ctx = await requireTenantContext();
  const hours = await getBusinessHours(ctx.tenant.id);
  const result = await ensureAutoSchedule(ctx.tenant.id);

  return NextResponse.json({
    success: true,
    created: result.created,
    skipped_reason: result.skipped_reason ?? null,
    hours,
  });
}
