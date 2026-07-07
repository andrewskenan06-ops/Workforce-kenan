// Briefing translations.
//
// When a briefing is published, every employee's preferred_locale that isn't
// yet covered gets auto-translated by Claude. Stored in
// workforce_briefing_translations.
//
// Design:
//   - One source locale per briefing (the authoring language).
//   - Many target locales per briefing, each an independent row.
//   - Every translation starts as status='generated' (AI) and can be
//     marked 'reviewed' by a human. 'published' means employees see it.
//   - Re-translation is cheap — if the source text changes, invalidate.

import { sql } from '@/lib/db';
import { callAnthropic } from '@/lib/anthropic/client';

const TRANSLATION_MODEL = 'claude-haiku-4-5-20251001';

export interface BriefingTranslation {
  id: number;
  tenant_id: string;
  briefing_id: number;
  locale: string;
  title: string;
  description: string | null;
  text_content: string | null;
  interaction_prompt: string | null;
  interaction_config: Record<string, unknown>;
  audio_url: string | null;
  audio_duration_sec: number | null;
  video_caption_url: string | null;
  translation_source: 'ai' | 'human' | 'mixed';
  ai_model: string | null;
  ai_confidence: number | null;
  human_reviewed_by: number | null;
  human_reviewed_at: string | null;
  status: 'generated' | 'reviewed' | 'published';
  created_at: string;
  updated_at: string;
}

export async function getTranslation(
  tenantId: string,
  briefingId: number,
  locale: string
): Promise<BriefingTranslation | null> {
  const rows = (await sql`
    SELECT * FROM workforce_briefing_translations
    WHERE tenant_id = ${tenantId} AND briefing_id = ${briefingId} AND locale = ${locale}
    LIMIT 1
  `) as unknown as BriefingTranslation[];
  return rows[0] ?? null;
}

export async function listTranslations(
  tenantId: string,
  briefingId: number
): Promise<BriefingTranslation[]> {
  return (await sql`
    SELECT * FROM workforce_briefing_translations
    WHERE tenant_id = ${tenantId} AND briefing_id = ${briefingId}
    ORDER BY locale
  `) as unknown as BriefingTranslation[];
}

/** Generate a translation with Claude and persist it. Returns the row. */
export async function translateBriefing(
  tenantId: string,
  briefingId: number,
  targetLocale: string,
  reviewerId?: number
): Promise<BriefingTranslation> {
  const srcRows = (await sql`
    SELECT title, description, text_content, interaction_prompt,
      interaction_config, source_locale
    FROM workforce_briefings
    WHERE tenant_id = ${tenantId} AND id = ${briefingId}
    LIMIT 1
  `) as unknown as Array<{
    title: string;
    description: string | null;
    text_content: string | null;
    interaction_prompt: string | null;
    interaction_config: Record<string, unknown>;
    source_locale: string;
  }>;
  if (!srcRows[0]) throw new Error(`Briefing ${briefingId} not found`);
  const src = srcRows[0];

  // Skip if target === source
  if (src.source_locale === targetLocale) {
    throw new Error(`Target locale equals source locale (${targetLocale})`);
  }

  const systemPrompt = `You translate workforce briefings for a construction/landscape-supply company.
Preserve meaning, safety-critical terminology, and the direct tone. Do NOT paraphrase instructions.
For checklist items (JSON inside interaction_config.items), translate each item preserving order.
Output strict JSON matching this shape:
{
  "title": "...",
  "description": "...",
  "text_content": "...",
  "interaction_prompt": "...",
  "interaction_config_items": ["..."]  // only if the source had items; else []
}`;

  const sourceBlock = [
    `Source locale: ${src.source_locale}`,
    `Target locale: ${targetLocale}`,
    '',
    `TITLE: ${src.title}`,
    src.description ? `DESCRIPTION: ${src.description}` : '',
    src.text_content ? `BODY:\n${src.text_content}` : '',
    src.interaction_prompt ? `PROMPT: ${src.interaction_prompt}` : '',
    Array.isArray(src.interaction_config?.items)
      ? `CHECKLIST ITEMS:\n${(src.interaction_config.items as string[]).map((x, i) => `${i + 1}. ${x}`).join('\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const result = await callAnthropic({
    feature: 'workforce.translation',
    model: TRANSLATION_MODEL,
    max_tokens: 2000,
    temperature: 0.2,
    system: systemPrompt,
    messages: [{ role: 'user', content: sourceBlock }],
    tenantId,
  });

  let parsed: {
    title: string;
    description?: string;
    text_content?: string;
    interaction_prompt?: string;
    interaction_config_items?: string[];
  };
  try {
    const m = result.text.match(/\{[\s\S]*\}/);
    parsed = JSON.parse(m?.[0] ?? result.text);
  } catch {
    throw new Error(`Translation AI returned invalid JSON: ${result.text.slice(0, 200)}`);
  }

  const translatedConfig: Record<string, unknown> = { ...src.interaction_config };
  if (parsed.interaction_config_items && Array.isArray(src.interaction_config?.items)) {
    translatedConfig.items = parsed.interaction_config_items;
  }

  const rows = (await sql`
    INSERT INTO workforce_briefing_translations (
      tenant_id, briefing_id, locale,
      title, description, text_content, interaction_prompt, interaction_config,
      translation_source, ai_model, ai_confidence, status
    ) VALUES (
      ${tenantId}, ${briefingId}, ${targetLocale},
      ${parsed.title}, ${parsed.description ?? null}, ${parsed.text_content ?? null},
      ${parsed.interaction_prompt ?? null}, ${JSON.stringify(translatedConfig)},
      'ai', ${TRANSLATION_MODEL}, 0.85, 'generated'
    )
    ON CONFLICT (tenant_id, briefing_id, locale) DO UPDATE SET
      title = EXCLUDED.title,
      description = EXCLUDED.description,
      text_content = EXCLUDED.text_content,
      interaction_prompt = EXCLUDED.interaction_prompt,
      interaction_config = EXCLUDED.interaction_config,
      translation_source = 'ai',
      ai_model = EXCLUDED.ai_model,
      status = CASE WHEN workforce_briefing_translations.status = 'published' THEN 'published' ELSE 'generated' END,
      updated_at = NOW()
    RETURNING *
  `) as unknown as BriefingTranslation[];

  // Track which locales are supported
  await sql`
    UPDATE workforce_briefings
    SET supported_locales = (
      SELECT COALESCE(jsonb_agg(DISTINCT x), '[]'::jsonb)
      FROM (
        SELECT source_locale AS x FROM workforce_briefings WHERE id = ${briefingId}
        UNION
        SELECT locale FROM workforce_briefing_translations
        WHERE tenant_id = ${tenantId} AND briefing_id = ${briefingId} AND status IN ('generated','reviewed','published')
      ) s
    ),
    updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${briefingId}
  `;

  if (reviewerId) {
    await sql`
      UPDATE workforce_briefing_translations
      SET human_reviewed_by = ${reviewerId}, human_reviewed_at = NOW()
      WHERE id = ${rows[0].id}
    `;
  }

  return rows[0];
}

/** Translate a briefing into every locale employees have set as preferred. */
export async function autoTranslateForActiveLocales(
  tenantId: string,
  briefingId: number
): Promise<BriefingTranslation[]> {
  const rows = (await sql`
    SELECT DISTINCT e.preferred_locale AS locale
    FROM workforce_employees e
    WHERE e.tenant_id = ${tenantId} AND e.employment_status = 'active'
  `) as unknown as Array<{ locale: string }>;
  const src = (await sql`
    SELECT source_locale FROM workforce_briefings WHERE tenant_id = ${tenantId} AND id = ${briefingId} LIMIT 1
  `) as unknown as Array<{ source_locale: string }>;
  const sourceLocale = src[0]?.source_locale ?? 'en-US';

  const results: BriefingTranslation[] = [];
  for (const { locale } of rows) {
    if (locale === sourceLocale) continue;
    try {
      results.push(await translateBriefing(tenantId, briefingId, locale));
    } catch (err) {
      console.error(`[translations] ${locale} failed:`, err instanceof Error ? err.message : err);
    }
  }
  return results;
}

/** Resolve the best-match translation for an employee (fallback to source). */
export async function resolveBriefingForLocale(
  tenantId: string,
  briefingId: number,
  locale: string
): Promise<{
  title: string;
  description: string | null;
  text_content: string | null;
  interaction_prompt: string | null;
  interaction_config: Record<string, unknown>;
  locale: string;
  is_translation: boolean;
}> {
  // Try exact match in published translations first
  const t = (await sql`
    SELECT title, description, text_content, interaction_prompt, interaction_config, locale
    FROM workforce_briefing_translations
    WHERE tenant_id = ${tenantId} AND briefing_id = ${briefingId}
      AND locale = ${locale} AND status IN ('reviewed','published','generated')
    LIMIT 1
  `) as unknown as Array<{
    title: string;
    description: string | null;
    text_content: string | null;
    interaction_prompt: string | null;
    interaction_config: Record<string, unknown>;
    locale: string;
  }>;
  if (t[0]) return { ...t[0], is_translation: true };

  // Fallback to source
  const s = (await sql`
    SELECT title, description, text_content, interaction_prompt, interaction_config, source_locale AS locale
    FROM workforce_briefings
    WHERE tenant_id = ${tenantId} AND id = ${briefingId}
    LIMIT 1
  `) as unknown as Array<{
    title: string;
    description: string | null;
    text_content: string | null;
    interaction_prompt: string | null;
    interaction_config: Record<string, unknown>;
    locale: string;
  }>;
  if (!s[0]) throw new Error(`Briefing ${briefingId} not found`);
  return { ...s[0], is_translation: false };
}
