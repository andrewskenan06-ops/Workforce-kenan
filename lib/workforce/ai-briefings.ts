// AI Briefing Generation — uses the existing callAnthropic wrapper
// to draft daily briefings based on context (schedule, weather, safety, culture).
//
// Generated briefings are always created as 'draft' — admin must review
// and publish. This keeps humans in the loop for culture-critical content.

import { callAnthropic } from '@/lib/anthropic/client';
import { createAiBriefing, type AiBriefingInput } from './briefings';
import { sql } from '@/lib/db';

// ── Types ───────────────────────────────────────────────────────────

export interface GenerateBriefingRequest {
  tenantId: string;
  scheduledDate: string;
  /** What kind of briefing to generate */
  category: 'culture' | 'safety' | 'operational' | 'equipment';
  /** Optional context the admin provides */
  adminNotes?: string;
  /** Optional: pass in weather for the day */
  weather?: { temp: number; conditions: string; alerts?: string[] };
  /** Optional: recent safety incidents to reference */
  recentIncidents?: string[];
  /** Optional: company values to reinforce */
  companyValues?: string[];
  /** Who created the request */
  createdBy?: number;
  /** Interaction type preference */
  interactionType?: 'acknowledge' | 'quiz' | 'checklist' | 'response';
  /** Does this gate clock-in, clock-out, or both? */
  gatesClockIn?: boolean;
  gatesClockOut?: boolean;
}

export interface GenerateBriefingResult {
  briefing: {
    id: number;
    title: string;
    text_content: string;
    interaction_prompt: string | null;
    interaction_config: Record<string, unknown>;
    status: string;
  };
  ai: {
    model: string;
    cost_usd: number;
    confidence: number;
  };
}

// ── Generation ──────────────────────────────────────────────────────

const MODEL = 'claude-sonnet-4-6-20250514';

export async function generateDailyBriefing(req: GenerateBriefingRequest): Promise<GenerateBriefingResult> {
  // Gather context
  const context = await gatherContext(req);

  const systemPrompt = `You are a workforce briefing generator for a company. Your job is to create
daily briefings that employees watch or read before clocking in (or out). These briefings
reinforce company culture, safety standards, operational procedures, and accountability.

Rules:
- Keep it concise. Employees do this every day — respect their time.
- For "culture" briefings: reinforce company values, recognize good work, set the tone for the day.
- For "safety" briefings: specific safety reminders relevant to conditions (weather, recent incidents).
- For "operational" briefings: daily priorities, route changes, equipment notes.
- For "equipment" briefings: checklist items employees must confirm (radio, PPE, truck inspection).
- Be direct and conversational. This is a foreman talking to the crew, not a corporate memo.
- ALWAYS include an interaction component — employees must engage, not just passively read.

Output format (JSON):
{
  "title": "Brief title (under 60 chars)",
  "text_content": "The briefing body text. 2-4 short paragraphs max.",
  "interaction_prompt": "A question, checklist intro, or acknowledgment prompt",
  "interaction_config": {}, // For quiz: {"correct_answer": "..."}, For checklist: {"items": ["item1", "item2"]}
  "confidence": 0.85 // 0-1, how confident you are this is relevant and useful
}`;

  const userPrompt = buildUserPrompt(req, context);

  const result = await callAnthropic({
    feature: 'workforce.briefing_generation',
    model: MODEL,
    max_tokens: 1000,
    temperature: 0.7,
    system: systemPrompt,
    messages: [{ role: 'user', content: userPrompt }],
    tenantId: req.tenantId,
  });

  // Parse the AI response
  let parsed: {
    title: string;
    text_content: string;
    interaction_prompt: string;
    interaction_config: Record<string, unknown>;
    confidence: number;
  };

  try {
    // Extract JSON from the response (handle markdown code blocks)
    const jsonMatch = result.text.match(/\{[\s\S]*\}/);
    parsed = JSON.parse(jsonMatch?.[0] ?? result.text);
  } catch {
    // Fallback: use the raw text
    parsed = {
      title: `Daily ${req.category} Briefing — ${req.scheduledDate}`,
      text_content: result.text,
      interaction_prompt: 'I acknowledge this briefing.',
      interaction_config: {},
      confidence: 0.5,
    };
  }

  // Determine interaction type
  const interactionType = req.interactionType ??
    (parsed.interaction_config?.items ? 'checklist' :
     parsed.interaction_config?.correct_answer ? 'quiz' : 'acknowledge');

  // Create the briefing as draft
  const briefingInput: AiBriefingInput = {
    title: parsed.title,
    text_content: parsed.text_content,
    content_type: 'text',
    ai_model: MODEL,
    ai_prompt: userPrompt,
    ai_confidence: parsed.confidence ?? 0.8,
    ai_context: {
      category: req.category,
      weather: req.weather,
      recentIncidents: req.recentIncidents,
      adminNotes: req.adminNotes,
    },
    scheduled_date: req.scheduledDate,
    interaction_type: interactionType,
    interaction_prompt: parsed.interaction_prompt,
    interaction_config: parsed.interaction_config ?? {},
    created_by: req.createdBy,
  };

  const briefing = await createAiBriefing(req.tenantId, briefingInput);

  // Update with gates and category
  await sql`
    UPDATE workforce_briefings SET
      gates_clock_in = ${req.gatesClockIn ?? true},
      gates_clock_out = ${req.gatesClockOut ?? false},
      briefing_category = ${req.category}
    WHERE id = ${briefing.id}
  `;

  return {
    briefing: {
      id: briefing.id,
      title: parsed.title,
      text_content: parsed.text_content,
      interaction_prompt: parsed.interaction_prompt,
      interaction_config: parsed.interaction_config,
      status: 'draft',
    },
    ai: {
      model: MODEL,
      cost_usd: result.cost_usd,
      confidence: parsed.confidence ?? 0.8,
    },
  };
}

// ── Context gathering ───────────────────────────────────────────────

interface BriefingContext {
  employeeCount: number;
  scheduledToday: number;
  recentBriefingTitles: string[];
  companyName: string;
}

async function gatherContext(req: GenerateBriefingRequest): Promise<BriefingContext> {
  const [empCount, schedCount, recentBriefings, tenantInfo] = await Promise.all([
    sql`SELECT COUNT(*)::int AS n FROM workforce_employees WHERE tenant_id = ${req.tenantId} AND employment_status = 'active'`,
    sql`SELECT COUNT(*)::int AS n FROM workforce_schedules WHERE tenant_id = ${req.tenantId} AND schedule_date = ${req.scheduledDate} AND status IN ('published', 'confirmed')`,
    sql`SELECT title FROM workforce_briefings WHERE tenant_id = ${req.tenantId} AND status = 'published' ORDER BY created_at DESC LIMIT 5`,
    sql`SELECT name FROM tenants WHERE id = ${req.tenantId} LIMIT 1`,
  ]);

  return {
    employeeCount: (empCount as any)[0]?.n ?? 0,
    scheduledToday: (schedCount as any)[0]?.n ?? 0,
    recentBriefingTitles: (recentBriefings as any[]).map((r) => r.title),
    companyName: (tenantInfo as any)[0]?.name ?? 'the company',
  };
}

function buildUserPrompt(req: GenerateBriefingRequest, ctx: BriefingContext): string {
  const parts: string[] = [];

  parts.push(`Generate a ${req.category} briefing for ${ctx.companyName} on ${req.scheduledDate}.`);
  parts.push(`Active employees: ${ctx.employeeCount}. Scheduled today: ${ctx.scheduledToday}.`);

  if (req.adminNotes) {
    parts.push(`\nAdmin notes: ${req.adminNotes}`);
  }

  if (req.weather) {
    parts.push(`\nWeather: ${req.weather.temp}°F, ${req.weather.conditions}.`);
    if (req.weather.alerts?.length) {
      parts.push(`Weather alerts: ${req.weather.alerts.join(', ')}`);
    }
  }

  if (req.recentIncidents?.length) {
    parts.push(`\nRecent safety incidents to reference: ${req.recentIncidents.join('; ')}`);
  }

  if (req.companyValues?.length) {
    parts.push(`\nCompany values to reinforce: ${req.companyValues.join(', ')}`);
  }

  if (ctx.recentBriefingTitles.length) {
    parts.push(`\nRecent briefings (avoid repeating): ${ctx.recentBriefingTitles.join(', ')}`);
  }

  if (req.interactionType === 'checklist') {
    parts.push(`\nThe interaction must be a checklist. Include 3-5 items employees must check off.`);
  } else if (req.interactionType === 'quiz') {
    parts.push(`\nThe interaction must be a quiz question with a correct_answer in the config.`);
  }

  if (req.category === 'equipment') {
    parts.push(`\nThis is an equipment briefing. Include specific equipment items to check out/verify.`);
  }

  return parts.join('\n');
}

// ── API for AI briefing generation ──────────────────────────────────

export async function generateEquipmentChecklist(
  tenantId: string,
  scheduledDate: string,
  items: string[],
  createdBy?: number
): Promise<GenerateBriefingResult> {
  // For equipment checklists, we can generate without AI — just format the items
  const briefingInput: AiBriefingInput = {
    title: `Equipment Checklist — ${scheduledDate}`,
    text_content: `Before starting your shift, confirm you have the following equipment:\n\n${items.map((item, i) => `${i + 1}. ${item}`).join('\n')}`,
    content_type: 'text',
    ai_model: 'manual',
    ai_prompt: 'equipment_checklist_template',
    ai_confidence: 1.0,
    ai_context: { items },
    scheduled_date: scheduledDate,
    interaction_type: 'checklist',
    interaction_prompt: 'Confirm you have all equipment:',
    interaction_config: { items },
    created_by: createdBy,
  };

  const briefing = await createAiBriefing(tenantId, briefingInput);

  await sql`
    UPDATE workforce_briefings SET
      gates_clock_in = true,
      briefing_category = 'equipment',
      ai_generated = false
    WHERE id = ${briefing.id}
  `;

  return {
    briefing: {
      id: briefing.id,
      title: briefingInput.title,
      text_content: briefingInput.text_content,
      interaction_prompt: briefingInput.interaction_prompt ?? null,
      interaction_config: briefingInput.interaction_config ?? {},
      status: 'draft',
    },
    ai: { model: 'manual', cost_usd: 0, confidence: 1.0 },
  };
}
