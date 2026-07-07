// Customizable lateness coaching messages per tenant.
//
// detectLateness() in lib/workforce/attendance.ts builds the message shown
// at the kiosk when an employee clocks in. There are six tiers (four lateness
// severities + early + on-time). The wording for each is overrideable here.
//
// Bodies support {{variable}} placeholders. Unknown vars render as empty.

import { sql } from '@/lib/db';

export interface LatenessTemplateDefault {
  key: string;
  label: string;
  description: string;
  variables: { name: string; description: string }[];
  defaultBody: string;
}

export const LATENESS_TEMPLATE_DEFAULTS: LatenessTemplateDefault[] = [
  {
    key: 'late_first',
    label: 'First late in window',
    description: 'Shown the first time an employee is late within the rolling window. Gentle tone.',
    variables: [
      { name: 'minutes', description: 'How many minutes late' },
      { name: 'window',  description: 'Rolling lateness window in days' },
      { name: 'count',   description: 'New lateness count including today (1 here)' },
    ],
    defaultBody: "You're {{minutes}} minutes late today. No big deal — please be on time tomorrow.",
  },
  {
    key: 'late_second',
    label: 'Second late in window',
    description: 'Shown the second time an employee is late within the window. Still gentle.',
    variables: [
      { name: 'minutes', description: 'How many minutes late' },
      { name: 'window',  description: 'Rolling lateness window in days' },
      { name: 'count',   description: 'New lateness count (2 here)' },
    ],
    defaultBody: "You're {{minutes}} minutes late — that's twice in the last {{window}} days. Try to be punctual.",
  },
  {
    key: 'late_third',
    label: 'Third late in window',
    description: 'Shown for the third lateness in window. Firm tone but no coaching case yet.',
    variables: [
      { name: 'minutes', description: 'How many minutes late' },
      { name: 'window',  description: 'Rolling lateness window in days' },
      { name: 'count',   description: 'New lateness count (3 here)' },
    ],
    defaultBody: "You're {{minutes}} minutes late — that's {{count}} times in the last {{window}} days.",
  },
  {
    key: 'late_repeat',
    label: 'Repeat offender (4+)',
    description: 'Shown once the employee has hit the coaching threshold. Manager is auto-notified and a coaching case is opened.',
    variables: [
      { name: 'minutes', description: 'How many minutes late' },
      { name: 'window',  description: 'Rolling lateness window in days' },
      { name: 'count',   description: 'New lateness count (4+)' },
    ],
    defaultBody: "You're {{minutes}} minutes late — that's {{count}} times in the last {{window}} days. Your manager has been notified and a coaching case has been opened.",
  },
  {
    key: 'early',
    label: 'Clocked in early',
    description: 'Shown when the employee clocks in more than 10 minutes before their scheduled start.',
    variables: [
      { name: 'minutes_early', description: 'How many minutes early' },
    ],
    defaultBody: 'Nice — {{minutes_early}} minutes early!',
  },
  {
    key: 'on_time',
    label: 'On time',
    description: 'Shown when the employee clocks in within the on-time grace window.',
    variables: [],
    defaultBody: 'On time. Have a great shift!',
  },
];

const DEFAULTS_BY_KEY = new Map(LATENESS_TEMPLATE_DEFAULTS.map((t) => [t.key, t]));

export interface LatenessTemplate {
  key: string;
  label: string;
  description: string;
  variables: { name: string; description: string }[];
  body: string;
  is_default: boolean;
  updated_at: string | null;
}

interface DbRow {
  template_key: string;
  message_body: string;
  updated_at: string;
}

export async function listTemplates(tenantId: string): Promise<LatenessTemplate[]> {
  const rows = (await sql`
    SELECT template_key, message_body, updated_at
    FROM workforce_lateness_templates
    WHERE tenant_id = ${tenantId}
  `) as DbRow[];
  const overrides = new Map(rows.map((r) => [r.template_key, r]));
  return LATENESS_TEMPLATE_DEFAULTS.map((def) => {
    const o = overrides.get(def.key);
    return {
      key: def.key,
      label: def.label,
      description: def.description,
      variables: def.variables,
      body: o?.message_body ?? def.defaultBody,
      is_default: !o,
      updated_at: o?.updated_at ?? null,
    };
  });
}

export async function upsertTemplate(
  tenantId: string,
  key: string,
  body: string,
  userId: number,
): Promise<void> {
  if (!DEFAULTS_BY_KEY.has(key)) throw new Error(`Unknown lateness template: ${key}`);
  await sql`
    INSERT INTO workforce_lateness_templates (tenant_id, template_key, message_body, updated_by)
    VALUES (${tenantId}, ${key}, ${body}, ${userId})
    ON CONFLICT (tenant_id, template_key)
      DO UPDATE SET message_body = EXCLUDED.message_body,
                    updated_by = EXCLUDED.updated_by,
                    updated_at = NOW()
  `;
}

export async function resetTemplate(tenantId: string, key: string): Promise<void> {
  await sql`
    DELETE FROM workforce_lateness_templates
    WHERE tenant_id = ${tenantId} AND template_key = ${key}
  `;
}

export function renderTemplate(text: string, vars: Record<string, string | number | null | undefined>): string {
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name) => {
    const v = vars[name];
    return v == null ? '' : String(v);
  });
}

/** Load the override (or default) and render it with the provided vars. */
export async function renderLatenessTemplate(
  tenantId: string,
  key: string,
  vars: Record<string, string | number | null | undefined>,
): Promise<string> {
  const def = DEFAULTS_BY_KEY.get(key);
  if (!def) throw new Error(`Unknown lateness template: ${key}`);
  const rows = (await sql`
    SELECT message_body FROM workforce_lateness_templates
    WHERE tenant_id = ${tenantId} AND template_key = ${key}
    LIMIT 1
  `) as Array<{ message_body: string }>;
  const body = rows[0]?.message_body ?? def.defaultBody;
  return renderTemplate(body, vars);
}
