// Briefing transcript — kick off a transcription and fetch when ready.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { transcribeBriefing, getTranscript } from '@/lib/workforce/transcripts';
import { sql } from '@/lib/db';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  const { id } = await params;
  const transcript = await getTranscript(ctx.tenant.id, Number(id));
  return NextResponse.json({ transcript });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext();
  const { id } = await params;
  const briefingId = Number(id);

  // Resolve source URL + type from briefing
  const rows = (await sql`
    SELECT content_type, video_url, video_playback_id, audio_url
    FROM workforce_briefings
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${briefingId}
    LIMIT 1
  `) as unknown as Array<{
    content_type: string;
    video_url: string | null;
    video_playback_id: string | null;
    audio_url: string | null;
  }>;
  if (!rows[0]) return NextResponse.json({ error: 'Briefing not found' }, { status: 404 });

  const r = rows[0];
  const sourceType: 'video' | 'audio' = r.content_type === 'audio' ? 'audio' : 'video';
  const sourceUrl =
    sourceType === 'audio'
      ? r.audio_url
      : r.video_url ?? (r.video_playback_id ? `https://stream.mux.com/${r.video_playback_id}.m3u8` : null);
  if (!sourceUrl) return NextResponse.json({ error: 'No video/audio url' }, { status: 400 });

  const result = await transcribeBriefing(ctx.tenant.id, briefingId, sourceType, sourceUrl, {
    muxPlaybackId: r.video_playback_id ?? undefined,
  });
  return NextResponse.json({ transcript: result });
}
