// Briefing translation — request a translation or list all translations for a briefing.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import {
  listTranslations,
  translateBriefing,
  autoTranslateForActiveLocales,
} from '@/lib/workforce/translations';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  const { id } = await params;
  const translations = await listTranslations(ctx.tenant.id, Number(id));
  return NextResponse.json({ translations });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext();
  const { id } = await params;
  const briefingId = Number(id);
  const body = await req.json();
  const actor = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);

  if (body.action === 'auto') {
    const results = await autoTranslateForActiveLocales(ctx.tenant.id, briefingId);
    return NextResponse.json({ translations: results });
  }

  if (!body.locale) return NextResponse.json({ error: 'locale required' }, { status: 400 });
  const t = await translateBriefing(ctx.tenant.id, briefingId, body.locale, actor?.id);
  return NextResponse.json({ translation: t });
}
