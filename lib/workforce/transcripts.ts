// Briefing transcripts + captions.
//
// For any uploaded video or audio briefing, we transcribe it once and then
// reuse that transcript for:
//   - Searching briefing content
//   - Translating via the same pipeline that translates text briefings
//   - Generating TTS for employees who prefer to listen to video content
//   - Closed captions served back to the player as WebVTT
//
// Providers (env flag driven):
//   - Whisper API (OpenAI) for audio/video files
//   - Mux auto-caption for videos already in Mux
//
// Required env:
//   OPENAI_API_KEY — for Whisper
//   MUX_TOKEN_ID / MUX_TOKEN_SECRET — already configured for uploads

import { sql } from '@/lib/db';
import { callAnthropic } from '@/lib/anthropic/client';

export interface BriefingTranscript {
  id: number;
  tenant_id: string;
  briefing_id: number;
  locale: string;
  source_type: 'video' | 'audio';
  source_url: string | null;
  provider: string;
  full_text: string;
  segments: Array<{ start_sec: number; end_sec: number; speaker?: string; text: string }>;
  webvtt_url: string | null;
  word_count: number | null;
  ai_summary: string | null;
  ai_key_points: string[] | null;
  ai_metadata: Record<string, unknown>;
  status: 'processing' | 'ready' | 'failed';
  error: string | null;
  created_at: string;
  updated_at: string;
}

/** Queue a transcript job — creates the row in processing state. */
export async function queueTranscript(
  tenantId: string,
  briefingId: number,
  sourceType: 'video' | 'audio',
  sourceUrl: string,
  locale = 'en-US'
): Promise<BriefingTranscript> {
  const rows = (await sql`
    INSERT INTO workforce_briefing_transcripts (
      tenant_id, briefing_id, locale, source_type, source_url,
      provider, full_text, status
    ) VALUES (
      ${tenantId}, ${briefingId}, ${locale}, ${sourceType}, ${sourceUrl},
      ${sourceType === 'video' ? 'mux' : 'whisper-1'}, '', 'processing'
    )
    ON CONFLICT (tenant_id, briefing_id, locale) DO UPDATE SET
      source_type = EXCLUDED.source_type,
      source_url = EXCLUDED.source_url,
      provider = EXCLUDED.provider,
      status = 'processing',
      error = NULL,
      updated_at = NOW()
    RETURNING *
  `) as unknown as BriefingTranscript[];
  return rows[0];
}

/** Run Whisper on an audio/video URL. Returns raw transcript + segments. */
export async function whisperTranscribe(url: string): Promise<{
  text: string;
  segments: Array<{ start: number; end: number; text: string }>;
}> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('OPENAI_API_KEY not set — cannot run Whisper');

  // Download the file
  const mediaRes = await fetch(url);
  if (!mediaRes.ok) throw new Error(`Failed to fetch media (${mediaRes.status}): ${url}`);
  const mediaBuf = Buffer.from(await mediaRes.arrayBuffer());

  // Build multipart
  const filename = url.split('/').pop()?.split('?')[0] ?? 'media.mp3';
  const form = new FormData();
  form.append('file', new Blob([mediaBuf]), filename);
  form.append('model', 'whisper-1');
  form.append('response_format', 'verbose_json');
  form.append('timestamp_granularities[]', 'segment');

  const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Whisper ${res.status}: ${err.slice(0, 500)}`);
  }
  const body = await res.json();
  return {
    text: body.text ?? '',
    segments: Array.isArray(body.segments)
      ? body.segments.map((s: { start: number; end: number; text: string }) => ({
          start: s.start,
          end: s.end,
          text: s.text,
        }))
      : [],
  };
}

/** Poll Mux for an asset's caption and return the VTT URL + full text. */
export async function muxCaptionText(playbackId: string): Promise<{
  vttUrl: string | null;
  text: string;
}> {
  const vttUrl = `https://stream.mux.com/${playbackId}/text/captions.vtt`;
  try {
    const res = await fetch(vttUrl);
    if (!res.ok) return { vttUrl: null, text: '' };
    const vtt = await res.text();
    // Strip WebVTT headers/timing lines, keep just the text
    const text = vtt
      .split('\n')
      .filter((line) => line && !line.includes('-->') && !/^\d+$/.test(line) && !line.startsWith('WEBVTT'))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    return { vttUrl, text };
  } catch {
    return { vttUrl: null, text: '' };
  }
}

/** Run the transcript through Claude to extract summary + key points. */
export async function summarizeTranscript(
  tenantId: string,
  fullText: string
): Promise<{ summary: string; keyPoints: string[] }> {
  if (!fullText.trim()) return { summary: '', keyPoints: [] };
  const result = await callAnthropic({
    feature: 'workforce.transcript_summary',
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 500,
    temperature: 0.2,
    system: `Summarize briefing transcripts for a safety-sensitive workplace. Output strict JSON:
{
  "summary": "2-3 sentence summary",
  "key_points": ["point 1", "point 2", "point 3"]
}`,
    messages: [{ role: 'user', content: fullText.slice(0, 12000) }],
    tenantId,
  });
  try {
    const m = result.text.match(/\{[\s\S]*\}/);
    const parsed = JSON.parse(m?.[0] ?? result.text) as { summary: string; key_points: string[] };
    return { summary: parsed.summary, keyPoints: parsed.key_points ?? [] };
  } catch {
    return { summary: '', keyPoints: [] };
  }
}

/** Run the full transcript pipeline. */
export async function transcribeBriefing(
  tenantId: string,
  briefingId: number,
  sourceType: 'video' | 'audio',
  sourceUrl: string,
  opts: { muxPlaybackId?: string; locale?: string } = {}
): Promise<BriefingTranscript> {
  const locale = opts.locale ?? 'en-US';
  const row = await queueTranscript(tenantId, briefingId, sourceType, sourceUrl, locale);

  try {
    let fullText = '';
    let segments: Array<{ start_sec: number; end_sec: number; text: string }> = [];
    let vttUrl: string | null = null;
    let provider = row.provider;

    if (sourceType === 'video' && opts.muxPlaybackId) {
      // Try Mux first
      const mux = await muxCaptionText(opts.muxPlaybackId);
      if (mux.text) {
        fullText = mux.text;
        vttUrl = mux.vttUrl;
        provider = 'mux';
      }
    }

    // Fall back to Whisper if Mux produced nothing
    if (!fullText) {
      const w = await whisperTranscribe(sourceUrl);
      fullText = w.text;
      segments = w.segments.map((s) => ({ start_sec: s.start, end_sec: s.end, text: s.text }));
      provider = 'whisper-1';
    }

    const { summary, keyPoints } = await summarizeTranscript(tenantId, fullText);
    const wordCount = fullText.split(/\s+/).filter(Boolean).length;

    const updated = (await sql`
      UPDATE workforce_briefing_transcripts SET
        provider = ${provider},
        full_text = ${fullText},
        segments = ${JSON.stringify(segments)},
        webvtt_url = ${vttUrl},
        word_count = ${wordCount},
        ai_summary = ${summary},
        ai_key_points = ${JSON.stringify(keyPoints)},
        status = 'ready',
        error = NULL,
        updated_at = NOW()
      WHERE id = ${row.id}
      RETURNING *
    `) as unknown as BriefingTranscript[];

    // Set the briefing's primary transcript pointer
    await sql`
      UPDATE workforce_briefings SET primary_transcript_id = ${row.id}, updated_at = NOW()
      WHERE tenant_id = ${tenantId} AND id = ${briefingId} AND primary_transcript_id IS NULL
    `;

    return updated[0];
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await sql`
      UPDATE workforce_briefing_transcripts SET
        status = 'failed', error = ${message}, updated_at = NOW()
      WHERE id = ${row.id}
    `;
    throw err;
  }
}

export async function getTranscript(
  tenantId: string,
  briefingId: number,
  locale = 'en-US'
): Promise<BriefingTranscript | null> {
  const rows = (await sql`
    SELECT * FROM workforce_briefing_transcripts
    WHERE tenant_id = ${tenantId} AND briefing_id = ${briefingId} AND locale = ${locale}
    LIMIT 1
  `) as unknown as BriefingTranscript[];
  return rows[0] ?? null;
}
