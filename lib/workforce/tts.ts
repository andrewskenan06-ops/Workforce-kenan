// TTS listen-mode for briefings.
//
// Turns a text or mixed briefing into an audio rendering so employees can
// play it from the truck instead of reading at the kiosk. Optionally
// rendered per locale for multi-lingual crews.
//
// Provider: OpenAI TTS (tts-1). Audio is uploaded to Vercel Blob.
// Env required: OPENAI_API_KEY, BLOB_READ_WRITE_TOKEN.

import { sql } from '@/lib/db';
import crypto from 'crypto';

export interface BriefingTts {
  id: number;
  tenant_id: string;
  briefing_id: number;
  locale: string;
  provider: string;
  voice: string | null;
  audio_url: string;
  duration_sec: number | null;
  status: 'processing' | 'ready' | 'failed';
  error: string | null;
  source_text_hash: string | null;
  created_at: string;
}

function hashText(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex').slice(0, 64);
}

/** Render text to TTS audio via OpenAI, upload to Blob, return public URL. */
export async function renderTts(text: string, voice = 'alloy'): Promise<{ audioBuf: Buffer; mime: string }> {
  const apiKey = process.env.OPENAI_API_KEY ?? process.env.OPEN_AI_API_KEY;
  if (!apiKey) throw new Error('OPENAI_API_KEY not set');
  const res = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'tts-1',
      voice,
      input: text.slice(0, 4000),
      response_format: 'mp3',
    }),
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`TTS ${res.status}: ${err.slice(0, 200)}`);
  }
  return {
    audioBuf: Buffer.from(await res.arrayBuffer()),
    mime: 'audio/mpeg',
  };
}

async function uploadToBlob(filename: string, buf: Buffer, contentType: string): Promise<string> {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) throw new Error('BLOB_READ_WRITE_TOKEN not set');

  // Dynamic import to keep cold start minimal where not used
  const { put } = await import('@vercel/blob');
  const result = await put(filename, buf, {
    access: 'public',
    token,
    contentType,
  });
  return result.url;
}

/** Generate & store TTS for a briefing in a given locale. */
export async function generateBriefingTts(
  tenantId: string,
  briefingId: number,
  locale = 'en-US',
  voice = 'alloy'
): Promise<BriefingTts> {
  // Resolve the text to render (translated or source)
  const rows = (await sql`
    SELECT
      COALESCE(t.title, b.title) AS title,
      COALESCE(t.text_content, b.text_content) AS text_content,
      COALESCE(t.interaction_prompt, b.interaction_prompt) AS interaction_prompt
    FROM workforce_briefings b
    LEFT JOIN workforce_briefing_translations t
      ON t.tenant_id = b.tenant_id AND t.briefing_id = b.id AND t.locale = ${locale}
    WHERE b.tenant_id = ${tenantId} AND b.id = ${briefingId}
    LIMIT 1
  `) as unknown as Array<{ title: string; text_content: string | null; interaction_prompt: string | null }>;
  if (!rows[0]) throw new Error(`Briefing ${briefingId} not found`);

  const composed = [rows[0].title, '', rows[0].text_content ?? '', '', rows[0].interaction_prompt ?? '']
    .filter(Boolean)
    .join('\n');
  if (!composed.trim()) throw new Error('Nothing to render — briefing has no text');

  const hash = hashText(composed);

  // If we already have a matching hash, return it
  const existing = (await sql`
    SELECT * FROM workforce_briefing_tts
    WHERE tenant_id = ${tenantId} AND briefing_id = ${briefingId} AND locale = ${locale}
      AND source_text_hash = ${hash} AND status = 'ready'
    LIMIT 1
  `) as unknown as BriefingTts[];
  if (existing[0]) return existing[0];

  // Mark as processing
  await sql`
    INSERT INTO workforce_briefing_tts (tenant_id, briefing_id, locale, provider, voice, audio_url, status, source_text_hash)
    VALUES (${tenantId}, ${briefingId}, ${locale}, 'openai', ${voice}, '', 'processing', ${hash})
    ON CONFLICT (tenant_id, briefing_id, locale) DO UPDATE SET
      status = 'processing', error = NULL, source_text_hash = ${hash}
  `;

  try {
    const { audioBuf, mime } = await renderTts(composed, voice);
    const filename = `tts/${tenantId}/${briefingId}/${locale}-${hash.slice(0, 12)}.mp3`;
    const audioUrl = await uploadToBlob(filename, audioBuf, mime);

    const durationSec = Math.round(composed.length / 14); // rough estimate at ~14 chars/sec
    const rows = (await sql`
      UPDATE workforce_briefing_tts SET
        audio_url = ${audioUrl},
        duration_sec = ${durationSec},
        status = 'ready',
        error = NULL
      WHERE tenant_id = ${tenantId} AND briefing_id = ${briefingId} AND locale = ${locale}
      RETURNING *
    `) as unknown as BriefingTts[];
    return rows[0];
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await sql`
      UPDATE workforce_briefing_tts SET status = 'failed', error = ${message}
      WHERE tenant_id = ${tenantId} AND briefing_id = ${briefingId} AND locale = ${locale}
    `;
    throw err;
  }
}

export async function getTts(
  tenantId: string,
  briefingId: number,
  locale = 'en-US'
): Promise<BriefingTts | null> {
  const rows = (await sql`
    SELECT * FROM workforce_briefing_tts
    WHERE tenant_id = ${tenantId} AND briefing_id = ${briefingId} AND locale = ${locale}
    LIMIT 1
  `) as unknown as BriefingTts[];
  return rows[0] ?? null;
}
