// Cases — observations, kudos, concerns, near-miss, disciplinary, coaching.
//
// Every supervisor touch-point that is worth remembering belongs here. A case
// has a subject employee, a type, a severity, a status workflow, and a thread
// of updates. AI can suggest resolution actions and surface similar past cases.

import { sql } from '@/lib/db';
import { callAnthropic } from '@/lib/anthropic/client';
import crypto from 'crypto';

export type CaseType =
  | 'observation'
  | 'kudos'
  | 'concern'
  | 'near_miss'
  | 'disciplinary'
  | 'coaching';

export type CaseStatus = 'open' | 'in_progress' | 'resolved' | 'closed' | 'dismissed';

export interface WorkforceCase {
  id: number;
  tenant_id: string;
  case_number: string;
  employee_id: number;
  case_type: CaseType;
  severity: 'info' | 'low' | 'med' | 'high' | 'critical';
  category: string | null;
  title: string;
  description: string;
  media_urls: string[] | null;
  linked_briefing_id: number | null;
  linked_incident_id: number | null;
  linked_clock_event_id: number | null;
  status: CaseStatus;
  assigned_to: number | null;
  due_date: string | null;
  resolution: string | null;
  resolved_at: string | null;
  resolved_by: number | null;
  is_confidential: boolean;
  visible_to_employee: boolean;
  ai_generated: boolean;
  ai_suggested_actions: string[] | null;
  ai_related_cases: number[] | null;
  ai_metadata: Record<string, unknown>;
  opened_by: number | null;
  custom_fields: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface CaseUpdate {
  id: number;
  tenant_id: string;
  case_id: number;
  author_employee_id: number | null;
  update_type: 'comment' | 'status_change' | 'assignment' | 'action';
  body: string | null;
  metadata: Record<string, unknown>;
  ai_generated: boolean;
  created_at: string;
}

function generateCaseNumber(): string {
  const y = new Date().getFullYear();
  const t = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `CASE-${y}-${t}`;
}

export async function createCase(
  tenantId: string,
  input: {
    employee_id: number;
    case_type: CaseType;
    severity?: WorkforceCase['severity'];
    category?: string;
    title: string;
    description: string;
    media_urls?: string[];
    linked_briefing_id?: number;
    linked_incident_id?: number;
    linked_clock_event_id?: number;
    assigned_to?: number;
    due_date?: string;
    is_confidential?: boolean;
    visible_to_employee?: boolean;
    opened_by?: number;
    ai_suggest?: boolean;
  }
): Promise<WorkforceCase> {
  const caseNumber = generateCaseNumber();

  let aiActions: string[] | null = null;
  let aiRelated: number[] | null = null;
  let aiMeta: Record<string, unknown> = {};

  if (input.ai_suggest) {
    try {
      const priorCases = (await sql`
        SELECT id, title, case_type, severity, resolution
        FROM workforce_cases
        WHERE tenant_id = ${tenantId} AND case_type = ${input.case_type}
          AND status IN ('resolved', 'closed')
        ORDER BY created_at DESC LIMIT 5
      `) as unknown as Array<{ id: number; title: string; case_type: string; severity: string; resolution: string | null }>;

      const result = await callAnthropic({
        feature: 'workforce.case_suggest',
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 400,
        temperature: 0.3,
        system: `You help supervisors handle workforce cases. Given a new case and a few past resolved cases, suggest 3-4 concrete next actions and list which past cases (by id) look most similar. Output strict JSON:
{
  "suggested_actions": ["action 1", "action 2"],
  "related_case_ids": [12, 34]
}`,
        messages: [{
          role: 'user',
          content: `New case: ${input.case_type} / ${input.severity ?? 'info'}
Title: ${input.title}
Description: ${input.description}

Past cases of this type:
${priorCases.map((c) => `#${c.id} [${c.severity}] ${c.title}${c.resolution ? ` → resolved: ${c.resolution}` : ''}`).join('\n') || '(none)'}`,
        }],
        tenantId,
      });
      const m = result.text.match(/\{[\s\S]*\}/);
      const parsed = JSON.parse(m?.[0] ?? result.text) as { suggested_actions: string[]; related_case_ids: number[] };
      aiActions = parsed.suggested_actions;
      aiRelated = parsed.related_case_ids;
      aiMeta = { model: 'claude-haiku-4-5', cost_usd: result.cost_usd };
    } catch {
      // ignore
    }
  }

  const rows = (await sql`
    INSERT INTO workforce_cases (
      tenant_id, case_number, employee_id, case_type, severity, category,
      title, description, media_urls,
      linked_briefing_id, linked_incident_id, linked_clock_event_id,
      assigned_to, due_date, is_confidential, visible_to_employee,
      ai_generated, ai_suggested_actions, ai_related_cases, ai_metadata,
      opened_by, status
    ) VALUES (
      ${tenantId}, ${caseNumber}, ${input.employee_id}, ${input.case_type},
      ${input.severity ?? 'info'}, ${input.category ?? null},
      ${input.title}, ${input.description},
      ${input.media_urls ? JSON.stringify(input.media_urls) : null},
      ${input.linked_briefing_id ?? null}, ${input.linked_incident_id ?? null},
      ${input.linked_clock_event_id ?? null},
      ${input.assigned_to ?? null}, ${input.due_date ?? null},
      ${input.is_confidential ?? false}, ${input.visible_to_employee ?? true},
      ${!!input.ai_suggest}, ${aiActions ? JSON.stringify(aiActions) : null},
      ${aiRelated ? JSON.stringify(aiRelated) : null}, ${JSON.stringify(aiMeta)},
      ${input.opened_by ?? null}, 'open'
    )
    RETURNING *
  `) as unknown as WorkforceCase[];
  return rows[0];
}

export async function updateCaseStatus(
  tenantId: string,
  caseId: number,
  newStatus: CaseStatus,
  opts: { resolution?: string; resolved_by?: number; note?: string } = {}
): Promise<WorkforceCase> {
  const rows = (await sql`
    UPDATE workforce_cases SET
      status = ${newStatus},
      resolution = ${opts.resolution ?? null},
      resolved_at = CASE WHEN ${newStatus} IN ('resolved','closed') THEN NOW() ELSE resolved_at END,
      resolved_by = ${opts.resolved_by ?? null},
      updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${caseId}
    RETURNING *
  `) as unknown as WorkforceCase[];

  if (rows[0]) {
    await appendUpdate(tenantId, caseId, {
      update_type: 'status_change',
      body: opts.note ?? `Status → ${newStatus}${opts.resolution ? ` (${opts.resolution})` : ''}`,
      author_employee_id: opts.resolved_by,
    });
  }
  return rows[0];
}

export async function appendUpdate(
  tenantId: string,
  caseId: number,
  input: {
    update_type?: CaseUpdate['update_type'];
    body: string;
    author_employee_id?: number;
    metadata?: Record<string, unknown>;
    ai_generated?: boolean;
  }
): Promise<CaseUpdate> {
  const rows = (await sql`
    INSERT INTO workforce_case_updates (
      tenant_id, case_id, author_employee_id, update_type, body, metadata, ai_generated
    ) VALUES (
      ${tenantId}, ${caseId}, ${input.author_employee_id ?? null},
      ${input.update_type ?? 'comment'}, ${input.body},
      ${JSON.stringify(input.metadata ?? {})}, ${input.ai_generated ?? false}
    )
    RETURNING *
  `) as unknown as CaseUpdate[];

  await sql`
    UPDATE workforce_cases SET updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${caseId}
  `;
  return rows[0];
}

export async function getCase(tenantId: string, caseId: number): Promise<WorkforceCase | null> {
  const rows = (await sql`
    SELECT * FROM workforce_cases
    WHERE tenant_id = ${tenantId} AND id = ${caseId}
    LIMIT 1
  `) as unknown as WorkforceCase[];
  return rows[0] ?? null;
}

export async function listCases(
  tenantId: string,
  filters: {
    status?: CaseStatus;
    case_type?: CaseType;
    employee_id?: number;
    assigned_to?: number;
    overdue?: boolean;
    limit?: number;
  } = {}
): Promise<Array<WorkforceCase & { employee_name: string }>> {
  const limit = filters.limit ?? 50;

  // Build query with optional filters (neon tagged-template has no $IF, so we branch)
  if (filters.overdue) {
    return (await sql`
      SELECT c.*, e.first_name || ' ' || e.last_name AS employee_name
      FROM workforce_cases c
      JOIN workforce_employees e ON e.id = c.employee_id
      WHERE c.tenant_id = ${tenantId}
        AND c.status IN ('open', 'in_progress')
        AND c.due_date IS NOT NULL AND c.due_date < CURRENT_DATE
      ORDER BY c.due_date ASC LIMIT ${limit}
    `) as unknown as Array<WorkforceCase & { employee_name: string }>;
  }

  if (filters.employee_id) {
    return (await sql`
      SELECT c.*, e.first_name || ' ' || e.last_name AS employee_name
      FROM workforce_cases c
      JOIN workforce_employees e ON e.id = c.employee_id
      WHERE c.tenant_id = ${tenantId} AND c.employee_id = ${filters.employee_id}
      ORDER BY c.created_at DESC LIMIT ${limit}
    `) as unknown as Array<WorkforceCase & { employee_name: string }>;
  }

  if (filters.status) {
    return (await sql`
      SELECT c.*, e.first_name || ' ' || e.last_name AS employee_name
      FROM workforce_cases c
      JOIN workforce_employees e ON e.id = c.employee_id
      WHERE c.tenant_id = ${tenantId} AND c.status = ${filters.status}
      ORDER BY c.created_at DESC LIMIT ${limit}
    `) as unknown as Array<WorkforceCase & { employee_name: string }>;
  }

  return (await sql`
    SELECT c.*, e.first_name || ' ' || e.last_name AS employee_name
    FROM workforce_cases c
    JOIN workforce_employees e ON e.id = c.employee_id
    WHERE c.tenant_id = ${tenantId}
    ORDER BY c.created_at DESC LIMIT ${limit}
  `) as unknown as Array<WorkforceCase & { employee_name: string }>;
}

export async function listCaseUpdates(tenantId: string, caseId: number): Promise<CaseUpdate[]> {
  return (await sql`
    SELECT * FROM workforce_case_updates
    WHERE tenant_id = ${tenantId} AND case_id = ${caseId}
    ORDER BY created_at ASC
  `) as unknown as CaseUpdate[];
}
