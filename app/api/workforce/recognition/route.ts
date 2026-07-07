// Recognition wall API.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import { giveKudos, listRecognitionFeed, addReaction, topStreaks, type StreakType } from '@/lib/workforce/recognition';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  const { searchParams } = new URL(req.url);

  if (searchParams.get('what') === 'streaks') {
    const st = (searchParams.get('type') as StreakType | null) ?? 'briefings_on_time';
    const streaks = await topStreaks(ctx.tenant.id, st);
    return NextResponse.json({ streaks });
  }

  const feed = await listRecognitionFeed(ctx.tenant.id);
  return NextResponse.json({ feed });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  const body = await req.json();
  const actor = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);

  if (body.action === 'react' && body.recognition_id && body.emoji) {
    if (!actor) return NextResponse.json({ error: 'No employee record' }, { status: 400 });
    await addReaction(ctx.tenant.id, body.recognition_id, actor.id, body.emoji);
    return NextResponse.json({ ok: true });
  }

  const r = await giveKudos(ctx.tenant.id, {
    from_employee_id: actor?.id,
    to_employee_id: body.to_employee_id,
    message: body.message,
    title: body.title,
    value: body.value,
    is_public: body.is_public,
  });
  return NextResponse.json({ recognition: r }, { status: 201 });
}
