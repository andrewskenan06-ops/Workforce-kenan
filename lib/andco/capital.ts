// Andco capital sources + inflows/outflows.

import { sql } from '@/lib/db';

export interface CapitalSource {
  id: number;
  tenant_id: string;
  source_code: string;
  source_type: string;
  name: string;
  legal_name: string | null;
  contact_name: string | null;
  email: string | null;
  phone: string | null;
  ownership_pct: string | null;
  commitment_amount: string | null;
  notes: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface CapitalEvent {
  id: number;
  tenant_id: string;
  source_id: number | null;
  event_date: string;
  direction: 'in' | 'out';
  event_type: string;
  amount: string;
  account: string | null;
  reference: string | null;
  description: string | null;
  notes: string | null;
  created_at: string;
  source_name?: string;
}

export interface CreateSourceInput {
  source_code: string;
  source_type: string;
  name: string;
  legal_name?: string;
  contact_name?: string;
  email?: string;
  phone?: string;
  ownership_pct?: number;
  commitment_amount?: number;
  notes?: string;
}

export interface CreateEventInput {
  source_id?: number;
  event_date: string;
  direction: 'in' | 'out';
  event_type: string;
  amount: number;
  account?: string;
  reference?: string;
  description?: string;
  notes?: string;
}

export async function listSources(tenantId: string): Promise<CapitalSource[]> {
  return (await sql`
    SELECT * FROM andco_capital_sources
    WHERE tenant_id = ${tenantId}
    ORDER BY is_active DESC, name ASC
  `) as CapitalSource[];
}

export async function createSource(tenantId: string, input: CreateSourceInput): Promise<CapitalSource> {
  const rows = (await sql`
    INSERT INTO andco_capital_sources (
      tenant_id, source_code, source_type, name, legal_name,
      contact_name, email, phone, ownership_pct, commitment_amount, notes
    ) VALUES (
      ${tenantId}, ${input.source_code}, ${input.source_type}, ${input.name}, ${input.legal_name ?? null},
      ${input.contact_name ?? null}, ${input.email ?? null}, ${input.phone ?? null},
      ${input.ownership_pct ?? null}, ${input.commitment_amount ?? null}, ${input.notes ?? null}
    )
    RETURNING *
  `) as CapitalSource[];
  return rows[0];
}

export async function listEvents(tenantId: string, opts: { direction?: 'in' | 'out'; sourceId?: number } = {}): Promise<CapitalEvent[]> {
  return (await sql`
    SELECT e.*, s.name AS source_name
    FROM andco_capital_events e
    LEFT JOIN andco_capital_sources s ON s.id = e.source_id AND s.tenant_id = e.tenant_id
    WHERE e.tenant_id = ${tenantId}
      AND (${opts.direction ?? null}::varchar IS NULL OR e.direction = ${opts.direction ?? null})
      AND (${opts.sourceId ?? null}::int IS NULL OR e.source_id = ${opts.sourceId ?? null})
    ORDER BY e.event_date DESC, e.id DESC
  `) as CapitalEvent[];
}

export async function createEvent(tenantId: string, input: CreateEventInput): Promise<CapitalEvent> {
  const rows = (await sql`
    INSERT INTO andco_capital_events (
      tenant_id, source_id, event_date, direction, event_type,
      amount, account, reference, description, notes
    ) VALUES (
      ${tenantId}, ${input.source_id ?? null}, ${input.event_date}, ${input.direction}, ${input.event_type},
      ${input.amount}, ${input.account ?? null}, ${input.reference ?? null}, ${input.description ?? null}, ${input.notes ?? null}
    )
    RETURNING *
  `) as CapitalEvent[];
  return rows[0];
}

export interface CapitalSummary {
  total_raised: number;
  total_distributed: number;
  net_capital: number;
}

export async function capitalSummary(tenantId: string): Promise<CapitalSummary> {
  const rows = (await sql`
    SELECT
      COALESCE(SUM(amount) FILTER (WHERE direction = 'in'), 0)::numeric(14,2) AS total_raised,
      COALESCE(SUM(amount) FILTER (WHERE direction = 'out'), 0)::numeric(14,2) AS total_distributed
    FROM andco_capital_events
    WHERE tenant_id = ${tenantId}
  `) as Array<{ total_raised: string; total_distributed: string }>;
  const raised = Number(rows[0]?.total_raised ?? 0);
  const distributed = Number(rows[0]?.total_distributed ?? 0);
  return { total_raised: raised, total_distributed: distributed, net_capital: raised - distributed };
}
