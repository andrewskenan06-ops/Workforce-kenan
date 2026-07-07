// Terminal offline cache.
//
// The clock terminal pre-downloads today's (and tomorrow's, if published)
// briefing content at a quiet time. A terminal POSTs to the cache endpoint
// with its terminal_id; we return a manifest of everything it needs for
// tomorrow's 6am clock-in rush even if the network is flaky.
//
// Manifest shape:
//   {
//     generated_at: ISO,
//     version: "v1",
//     briefings: [
//       {
//         id, updated_at,
//         locales: { "en-US": {title, text, prompt, audio_url, vtt_url}, "es-MX": {...} },
//         video_playback_id, video_duration_sec,
//         interaction_type, interaction_config
//       }
//     ]
//   }

import { sql } from '@/lib/db';

export interface TerminalManifest {
  generated_at: string;
  version: string;
  tenant_id: string;
  terminal_id: string;
  briefings: Array<{
    id: number;
    updated_at: string;
    scheduled_date: string | null;
    briefing_type: string;
    content_type: string;
    gates_clock_in: boolean;
    gates_clock_out: boolean;
    video_playback_id: string | null;
    video_duration_sec: number | null;
    min_watch_pct: number;
    interaction_type: string;
    locales: Record<
      string,
      {
        title: string;
        description: string | null;
        text_content: string | null;
        interaction_prompt: string | null;
        interaction_config: Record<string, unknown>;
        audio_url: string | null;
        tts_audio_url: string | null;
        caption_url: string | null;
      }
    >;
  }>;
}

/** Build the manifest for a terminal at a specific location for today + tomorrow. */
export async function buildTerminalManifest(
  tenantId: string,
  terminalId: string,
  locationId: number | null
): Promise<TerminalManifest> {
  const today = new Date().toISOString().split('T')[0];
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().split('T')[0];

  // Get all published briefings for today and tomorrow
  const briefingRows = (await sql`
    SELECT b.id, b.updated_at, b.scheduled_date, b.briefing_type, b.content_type,
      b.gates_clock_in, b.gates_clock_out, b.video_playback_id, b.video_duration_sec,
      b.min_watch_pct, b.interaction_type,
      b.title, b.description, b.text_content, b.interaction_prompt, b.interaction_config,
      b.audio_url, b.source_locale
    FROM workforce_briefings b
    WHERE b.tenant_id = ${tenantId}
      AND b.status = 'published'
      AND (b.scheduled_date IN (${today}::date, ${tomorrow}::date) OR b.briefing_type = 'recurring')
    ORDER BY b.scheduled_date, b.sequence_order
  `) as unknown as Array<{
    id: number;
    updated_at: string;
    scheduled_date: string | null;
    briefing_type: string;
    content_type: string;
    gates_clock_in: boolean;
    gates_clock_out: boolean;
    video_playback_id: string | null;
    video_duration_sec: number | null;
    min_watch_pct: number;
    interaction_type: string;
    title: string;
    description: string | null;
    text_content: string | null;
    interaction_prompt: string | null;
    interaction_config: Record<string, unknown>;
    audio_url: string | null;
    source_locale: string;
  }>;

  const briefingIds = briefingRows.map((r) => r.id);

  // Translations for those briefings
  const translations = briefingIds.length
    ? ((await sql`
        SELECT briefing_id, locale, title, description, text_content,
          interaction_prompt, interaction_config, audio_url, video_caption_url
        FROM workforce_briefing_translations
        WHERE tenant_id = ${tenantId} AND briefing_id = ANY(${briefingIds}::int[])
          AND status IN ('generated','reviewed','published')
      `) as unknown as Array<{
        briefing_id: number;
        locale: string;
        title: string;
        description: string | null;
        text_content: string | null;
        interaction_prompt: string | null;
        interaction_config: Record<string, unknown>;
        audio_url: string | null;
        video_caption_url: string | null;
      }>)
    : [];

  // TTS audio per locale
  const ttsRows = briefingIds.length
    ? ((await sql`
        SELECT briefing_id, locale, audio_url
        FROM workforce_briefing_tts
        WHERE tenant_id = ${tenantId} AND briefing_id = ANY(${briefingIds}::int[]) AND status = 'ready'
      `) as unknown as Array<{ briefing_id: number; locale: string; audio_url: string }>)
    : [];

  // Caption VTT for source locale videos (from transcripts)
  const captionRows = briefingIds.length
    ? ((await sql`
        SELECT briefing_id, locale, webvtt_url
        FROM workforce_briefing_transcripts
        WHERE tenant_id = ${tenantId} AND briefing_id = ANY(${briefingIds}::int[]) AND status = 'ready'
      `) as unknown as Array<{ briefing_id: number; locale: string; webvtt_url: string | null }>)
    : [];

  const manifest: TerminalManifest = {
    generated_at: new Date().toISOString(),
    version: 'v1',
    tenant_id: tenantId,
    terminal_id: terminalId,
    briefings: briefingRows.map((b) => {
      const locales: TerminalManifest['briefings'][0]['locales'] = {};
      // Source locale
      locales[b.source_locale] = {
        title: b.title,
        description: b.description,
        text_content: b.text_content,
        interaction_prompt: b.interaction_prompt,
        interaction_config: b.interaction_config,
        audio_url: b.audio_url,
        tts_audio_url: ttsRows.find((t) => t.briefing_id === b.id && t.locale === b.source_locale)?.audio_url ?? null,
        caption_url: captionRows.find((c) => c.briefing_id === b.id && c.locale === b.source_locale)?.webvtt_url ?? null,
      };
      // Translated locales
      for (const t of translations.filter((x) => x.briefing_id === b.id)) {
        locales[t.locale] = {
          title: t.title,
          description: t.description,
          text_content: t.text_content,
          interaction_prompt: t.interaction_prompt,
          interaction_config: t.interaction_config,
          audio_url: t.audio_url,
          tts_audio_url: ttsRows.find((x) => x.briefing_id === b.id && x.locale === t.locale)?.audio_url ?? null,
          caption_url: t.video_caption_url ?? captionRows.find((c) => c.briefing_id === b.id && c.locale === t.locale)?.webvtt_url ?? null,
        };
      }

      return {
        id: b.id,
        updated_at: b.updated_at,
        scheduled_date: b.scheduled_date,
        briefing_type: b.briefing_type,
        content_type: b.content_type,
        gates_clock_in: b.gates_clock_in,
        gates_clock_out: b.gates_clock_out,
        video_playback_id: b.video_playback_id,
        video_duration_sec: b.video_duration_sec,
        min_watch_pct: b.min_watch_pct,
        interaction_type: b.interaction_type,
        locales,
      };
    }),
  };

  // Record the sync attempt
  await sql`
    INSERT INTO workforce_terminal_cache (
      tenant_id, terminal_id, location_id, manifest,
      last_sync_at, last_sync_status, item_count, bytes_estimated
    ) VALUES (
      ${tenantId}, ${terminalId}, ${locationId},
      ${JSON.stringify(manifest)},
      NOW(), 'success', ${manifest.briefings.length},
      ${JSON.stringify(manifest).length}
    )
    ON CONFLICT (tenant_id, terminal_id) DO UPDATE SET
      location_id = EXCLUDED.location_id,
      manifest = EXCLUDED.manifest,
      last_sync_at = NOW(),
      last_sync_status = 'success',
      last_sync_error = NULL,
      item_count = EXCLUDED.item_count,
      bytes_estimated = EXCLUDED.bytes_estimated,
      updated_at = NOW()
  `;

  return manifest;
}

export async function getCachedManifest(
  tenantId: string,
  terminalId: string
): Promise<TerminalManifest | null> {
  const rows = (await sql`
    SELECT manifest FROM workforce_terminal_cache
    WHERE tenant_id = ${tenantId} AND terminal_id = ${terminalId}
    LIMIT 1
  `) as unknown as Array<{ manifest: TerminalManifest }>;
  return rows[0]?.manifest ?? null;
}
