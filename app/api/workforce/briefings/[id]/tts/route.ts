// TTS listen-mode for a briefing.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { generateBriefingTts, getTts } from '@/lib/workforce/tts';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  const { id } = await params;
  const { searchParams } = new URL(req.url);
  const locale = searchParams.get('locale') ?? 'en-US';
  const tts = await getTts(ctx.tenant.id, Number(id), locale);
  return NextResponse.json({ tts });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext();
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  const locale = body.locale ?? 'en-US';
  const voice = body.voice ?? 'alloy';
  const result = await generateBriefingTts(ctx.tenant.id, Number(id), locale, voice);
  return NextResponse.json({ tts: result });
}
