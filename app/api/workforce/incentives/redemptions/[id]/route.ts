// Approve / reject / fulfill a single redemption. Admin-only.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import { approveRedemption, rejectRedemption, markRedemptionFulfilled } from '@/lib/workforce/incentives';

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || (session.role !== 'owner' && session.role !== 'admin')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const ctx = await requireTenantContext();
  const { id } = await params;
  const redemptionId = parseInt(id, 10);
  if (isNaN(redemptionId)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 });

  const body = await req.json();
  const action = body.action as 'approve' | 'reject' | 'fulfill';
  const actor = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
  if (!actor) return NextResponse.json({ error: 'No employee record for actor' }, { status: 400 });

  if (action === 'approve') {
    const result = await approveRedemption(ctx.tenant.id, redemptionId, actor.id);
    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  }
  if (action === 'reject') {
    const result = await rejectRedemption(ctx.tenant.id, redemptionId, actor.id, body.notes);
    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  }
  if (action === 'fulfill') {
    const result = await markRedemptionFulfilled(ctx.tenant.id, redemptionId);
    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  }
  return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
}
