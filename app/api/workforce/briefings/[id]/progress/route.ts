// Watch progress API — called periodically while employee watches video/audio
//
// POST { watch_duration_sec: number, watch_pct: number }

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import { updateWatchProgress } from '@/lib/workforce/briefings';

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const ctx = await requireTenantContext();
  const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
  if (!employee) return NextResponse.json({ error: 'No employee record' }, { status: 404 });

  const { id } = await params;
  const briefingId = parseInt(id, 10);
  if (isNaN(briefingId)) return NextResponse.json({ error: 'Invalid briefing ID' }, { status: 400 });

  const { watch_duration_sec, watch_pct } = await req.json();
  if (watch_duration_sec == null || watch_pct == null) {
    return NextResponse.json({ error: 'watch_duration_sec and watch_pct required' }, { status: 400 });
  }

  await updateWatchProgress(ctx.tenant.id, briefingId, employee.id, watch_duration_sec, watch_pct);
  return NextResponse.json({ ok: true });
}
