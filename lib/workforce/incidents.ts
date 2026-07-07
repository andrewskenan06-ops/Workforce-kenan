// Safety incidents + incident-to-briefing pipeline.
//
// When a supervisor logs an incident, we:
//   1. Let Claude classify category/severity/topics if not supplied
//   2. Optionally generate a draft briefing for the next morning that
//      references the incident, suggests corrective action, and targets
//      the affected crew (or all employees, for serious incidents)
//
// The goal: the thing that happened yesterday becomes the thing the crew
// learns from today. Connecteam can't do this — our source system IS the ERP.

import { sql } from '@/lib/db';
import { callAnthropic } from '@/lib/anthropic/client';
import { createAiBriefing, type AiBriefingInput } from './briefings';
import { tagBriefingWithTopics } from './knowledge';

const INCIDENT_AI_MODEL = 'claude-sonnet-4-6-20250514';

export interface SafetyIncident {
  id: number;
  tenant_id: string;
  incident_number: string;
  occurred_at: string;
  reported_at: string;
  reported_by: number | null;
  location_id: number | null;
  department_id: number | null;
  severity: 'near_miss' | 'minor' | 'recordable' | 'serious' | 'critical';
  category: string | null;
  involved_employee_ids: number[] | null;
  summary: string;
  root_cause: string | null;
  corrective_action: string | null;
  media_urls: string[] | null;
  briefing_id: number | null;
  briefing_generated_at: string | null;
  ai_category_confidence: number | null;
  ai_severity_confidence: number | null;
  ai_suggested_topics: string[] | null;
  ai_metadata: Record<string, unknown>;
  status: 'open' | 'investigating' | 'resolved';
  resolved_at: string | null;
  resolved_by: number | null;
  created_at: string;
  updated_at: string;
}

function generateIncidentNumber(): string {
  const y = new Date().getFullYear();
  const t = Date.now().toString(36).toUpperCase().slice(-5);
  return `INC-${y}-${t}`;
}

/** Log a new incident — AI classifies if category/severity not provided. */
export async function logIncident(
  tenantId: string,
  input: {
    occurred_at: string;
    reported_by?: number;
    location_id?: number;
    department_id?: number;
    severity?: SafetyIncident['severity'];
    category?: string;
    involved_employee_ids?: number[];
    summary: string;
    root_cause?: string;
    corrective_action?: string;
    media_urls?: string[];
    auto_generate_briefing?: boolean;
  }
): Promise<SafetyIncident> {
  // AI classify if needed
  let severity = input.severity;
  let category = input.category;
  let topics: string[] = [];
  let ai_meta: Record<string, unknown> = {};
  let ai_cat_conf: number | null = null;
  let ai_sev_conf: number | null = null;

  if (!severity || !category) {
    const result = await callAnthropic({
      feature: 'workforce.incident_classify',
      model: INCIDENT_AI_MODEL,
      max_tokens: 400,
      temperature: 0.1,
      system: `You classify safety incidents at a landscape-supply / construction yard.
Output strict JSON:
{
  "severity": "near_miss|minor|recordable|serious|critical",
  "severity_confidence": 0.9,
  "category": "fall|strike|ppe_violation|vehicle|chemical|tool|other",
  "category_confidence": 0.8,
  "topics": ["lockout-tagout", "ladder-safety"]
}
Severity guide: near_miss=no injury/no damage, minor=first-aid or <$500, recordable=OSHA-recordable beyond first-aid, serious=lost-time or hospitalization, critical=fatality/amputation/OSHA reportable within 8/24 hrs.`,
      messages: [{ role: 'user', content: `Summary: ${input.summary}${input.root_cause ? `\nRoot cause: ${input.root_cause}` : ''}` }],
      tenantId,
    });
    try {
      const m = result.text.match(/\{[\s\S]*\}/);
      const parsed = JSON.parse(m?.[0] ?? result.text);
      severity = severity ?? parsed.severity;
      category = category ?? parsed.category;
      topics = parsed.topics ?? [];
      ai_cat_conf = parsed.category_confidence;
      ai_sev_conf = parsed.severity_confidence;
      ai_meta = parsed;
    } catch {
      severity = severity ?? 'minor';
      category = category ?? 'other';
    }
  }

  const rows = (await sql`
    INSERT INTO workforce_safety_incidents (
      tenant_id, incident_number, occurred_at, reported_by,
      location_id, department_id, severity, category,
      involved_employee_ids, summary, root_cause, corrective_action, media_urls,
      ai_category_confidence, ai_severity_confidence, ai_suggested_topics, ai_metadata, status
    ) VALUES (
      ${tenantId}, ${generateIncidentNumber()}, ${input.occurred_at}, ${input.reported_by ?? null},
      ${input.location_id ?? null}, ${input.department_id ?? null}, ${severity}, ${category},
      ${input.involved_employee_ids ? JSON.stringify(input.involved_employee_ids) : null},
      ${input.summary}, ${input.root_cause ?? null}, ${input.corrective_action ?? null},
      ${input.media_urls ? JSON.stringify(input.media_urls) : null},
      ${ai_cat_conf}, ${ai_sev_conf}, ${JSON.stringify(topics)}, ${JSON.stringify(ai_meta)}, 'open'
    )
    RETURNING *
  `) as unknown as SafetyIncident[];

  const incident = rows[0];
  if (input.auto_generate_briefing ?? true) {
    try {
      await generateBriefingFromIncident(tenantId, incident.id, input.reported_by);
    } catch (err) {
      console.error('[incidents] briefing generation failed:', err instanceof Error ? err.message : err);
    }
  }
  return incident;
}

/**
 * Generate a draft safety briefing from an incident, scheduled for tomorrow.
 * Admin reviews + publishes. Topics from the incident tag the briefing so
 * mastery tracking treats completion as credit against those topics.
 */
export async function generateBriefingFromIncident(
  tenantId: string,
  incidentId: number,
  createdBy?: number
): Promise<{ briefingId: number; title: string }> {
  const rows = (await sql`
    SELECT * FROM workforce_safety_incidents
    WHERE tenant_id = ${tenantId} AND id = ${incidentId}
    LIMIT 1
  `) as unknown as SafetyIncident[];
  if (!rows[0]) throw new Error(`Incident ${incidentId} not found`);
  const inc = rows[0];

  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().split('T')[0];

  const result = await callAnthropic({
    feature: 'workforce.incident_to_briefing',
    model: INCIDENT_AI_MODEL,
    max_tokens: 900,
    temperature: 0.4,
    system: `You are a safety foreman turning a reported incident into tomorrow morning's crew briefing.
Tone: direct, non-blaming, focused on what to do differently. Do NOT name individuals — describe the SITUATION.
Include: (1) what happened in plain language, (2) why it matters, (3) 3-5 specific actions for tomorrow.
End with a checklist interaction. Output strict JSON:
{
  "title": "Safety: <topic>",
  "text_content": "Briefing body (4 short paragraphs).",
  "interaction_prompt": "Confirm you will do the following today:",
  "checklist_items": ["action 1", "action 2", ...]
}`,
    messages: [
      {
        role: 'user',
        content: `Incident summary: ${inc.summary}
Severity: ${inc.severity}
Category: ${inc.category ?? 'n/a'}
Root cause: ${inc.root_cause ?? '(not yet established)'}
Corrective action: ${inc.corrective_action ?? '(pending)'}
Topics: ${inc.ai_suggested_topics?.join(', ') ?? 'n/a'}
Generate the briefing for ${tomorrow}.`,
      },
    ],
    tenantId,
  });

  let parsed: {
    title: string;
    text_content: string;
    interaction_prompt: string;
    checklist_items: string[];
  };
  try {
    const m = result.text.match(/\{[\s\S]*\}/);
    parsed = JSON.parse(m?.[0] ?? result.text);
  } catch {
    parsed = {
      title: `Safety: ${inc.category ?? 'Recent Incident'}`,
      text_content: result.text,
      interaction_prompt: 'Confirm you understand:',
      checklist_items: ['I have read the briefing', 'I will follow the corrective action'],
    };
  }

  const briefingInput: AiBriefingInput = {
    title: parsed.title,
    text_content: parsed.text_content,
    content_type: 'text',
    ai_model: INCIDENT_AI_MODEL,
    ai_prompt: `incident ${inc.incident_number}`,
    ai_confidence: 0.85,
    ai_context: { incident_id: inc.id, incident_number: inc.incident_number, topics: inc.ai_suggested_topics },
    scheduled_date: tomorrow,
    interaction_type: 'checklist',
    interaction_prompt: parsed.interaction_prompt,
    interaction_config: { items: parsed.checklist_items },
    created_by: createdBy,
  };

  const briefing = await createAiBriefing(tenantId, briefingInput);

  // Mark as safety category + gates clock-in (serious+ → gates_clock_in enforced)
  const severeEnough = ['recordable', 'serious', 'critical'].includes(inc.severity);
  await sql`
    UPDATE workforce_briefings SET
      briefing_category = 'safety',
      gates_clock_in = true,
      status = 'draft'
    WHERE id = ${briefing.id}
  `;

  // Tag with topics for mastery tracking
  if (inc.ai_suggested_topics?.length) {
    await tagBriefingWithTopics(
      tenantId,
      briefing.id,
      inc.ai_suggested_topics.map((slug) => ({ slug, weight: severeEnough ? 1.5 : 1 })),
      true
    );
  }

  // Link briefing back to the incident
  await sql`
    UPDATE workforce_safety_incidents SET
      briefing_id = ${briefing.id}, briefing_generated_at = NOW()
    WHERE id = ${incidentId}
  `;

  return { briefingId: briefing.id, title: parsed.title };
}

export async function listIncidents(
  tenantId: string,
  opts: { status?: string; since?: string; limit?: number } = {}
): Promise<SafetyIncident[]> {
  const { status, since, limit = 50 } = opts;
  if (status && since) {
    return (await sql`
      SELECT * FROM workforce_safety_incidents
      WHERE tenant_id = ${tenantId} AND status = ${status} AND occurred_at >= ${since}
      ORDER BY occurred_at DESC LIMIT ${limit}
    `) as unknown as SafetyIncident[];
  }
  if (status) {
    return (await sql`
      SELECT * FROM workforce_safety_incidents
      WHERE tenant_id = ${tenantId} AND status = ${status}
      ORDER BY occurred_at DESC LIMIT ${limit}
    `) as unknown as SafetyIncident[];
  }
  if (since) {
    return (await sql`
      SELECT * FROM workforce_safety_incidents
      WHERE tenant_id = ${tenantId} AND occurred_at >= ${since}
      ORDER BY occurred_at DESC LIMIT ${limit}
    `) as unknown as SafetyIncident[];
  }
  return (await sql`
    SELECT * FROM workforce_safety_incidents
    WHERE tenant_id = ${tenantId}
    ORDER BY occurred_at DESC LIMIT ${limit}
  `) as unknown as SafetyIncident[];
}
