// Customizable SMS templates per tenant.
//
// Every notify* helper in lib/workforce/notifications.ts has a built-in
// default. An admin can override the wording from /admin/workforce/
// sms-templates and the notify helper will use the customized version.
//
// Templates support {{variable}} placeholders. Each template_key has its
// own documented variable set (see TEMPLATE_DEFAULTS below). Unknown
// placeholders render as empty strings — never as the raw {{x}}.

import { sql } from '@/lib/db';

// ── Template catalog ──────────────────────────────────────────────────

export interface TemplateDefault {
  key: string;
  label: string;
  description: string;
  /** Variable names the helper will substitute — purely informational here
   *  so the admin UI can show the available variables next to the editor. */
  variables: { name: string; description: string }[];
  defaultTitle: string;
  defaultBody: string;
}

export const TEMPLATE_DEFAULTS: TemplateDefault[] = [
  {
    key: 'timeoff_approved',
    label: 'Time off approved',
    description: 'Sent when an admin approves an employee\'s PTO request.',
    variables: [
      { name: 'employee_name', description: 'The employee\'s preferred / first name' },
      { name: 'dates',         description: 'The requested date range, e.g. "May 13, 2026"' },
      { name: 'notes',         description: 'Optional manager note (empty if none)' },
    ],
    defaultTitle: 'Time Off Approved',
    defaultBody: 'Your requested time off for the {{dates}} has been approved. Enjoy your time off!',
  },
  {
    key: 'timeoff_denied',
    label: 'Time off denied',
    description: 'Sent when an admin denies an employee\'s PTO request.',
    variables: [
      { name: 'employee_name', description: 'The employee\'s preferred / first name' },
      { name: 'dates',         description: 'The requested date range, e.g. "May 13, 2026"' },
      { name: 'notes',         description: 'Optional manager note (empty if none)' },
    ],
    defaultTitle: 'Time Off Denied',
    defaultBody: 'Your requested time off for the {{dates}} has been denied.{{notes_suffix}}',
  },
  {
    key: 'schedule_published',
    label: 'Schedule published',
    description: 'Sent when an admin publishes a shift assignment.',
    variables: [
      { name: 'employee_name', description: 'The employee\'s preferred / first name' },
      { name: 'date',          description: 'Shift date' },
      { name: 'start_time',    description: 'Shift start time' },
      { name: 'end_time',      description: 'Shift end time' },
    ],
    defaultTitle: 'Schedule Published',
    defaultBody: "You're scheduled for {{date}}: {{start_time}} - {{end_time}}. Open the app to confirm.",
  },
  {
    key: 'briefing_available',
    label: 'New briefing available',
    description: 'Sent when a new gating briefing is published.',
    variables: [
      { name: 'briefing_title', description: 'Briefing title' },
    ],
    defaultTitle: 'New Briefing',
    defaultBody: '"{{briefing_title}}" is ready. Complete it before clocking in.',
  },
  {
    key: 'credential_expiring',
    label: 'Credential expiring',
    description: 'Sent when an employee credential is approaching expiry.',
    variables: [
      { name: 'credential_name', description: 'Credential / license name' },
      { name: 'expiry_date',     description: 'When it expires' },
      { name: 'days_left',       description: 'Days until expiry' },
    ],
    defaultTitle: 'Credential Expiring',
    defaultBody: 'Your {{credential_name}} expires on {{expiry_date}} ({{days_left}} days). Contact admin to renew.',
  },
  {
    key: 'missed_clock_out',
    label: 'Missed clock-out reminder',
    description: 'Sent when an employee appears to have forgotten to clock out.',
    variables: [
      { name: 'employee_name', description: 'The employee\'s preferred / first name' },
    ],
    defaultTitle: 'Forgot to Clock Out?',
    defaultBody: 'It looks like you forgot to clock out today. Please clock out or contact your admin.',
  },
  {
    key: 'missed_briefing',
    label: 'Missed briefing reminder',
    description: 'Sent when a gating briefing is still unfinished close to shift start.',
    variables: [
      { name: 'briefing_title', description: 'Briefing title' },
    ],
    defaultTitle: 'Briefing Reminder',
    defaultBody: "You haven't completed \"{{briefing_title}}\" yet. Complete it before your shift starts.",
  },
];

const DEFAULTS_BY_KEY = new Map(TEMPLATE_DEFAULTS.map((t) => [t.key, t]));

// ── Types ─────────────────────────────────────────────────────────────

export interface SmsTemplate {
  key: string;
  label: string;
  description: string;
  variables: { name: string; description: string }[];
  title: string;
  body: string;
  is_default: boolean;
  updated_at: string | null;
}

interface DbRow {
  template_key: string;
  title: string;
  message_body: string;
  updated_at: string;
}

// ── Read ──────────────────────────────────────────────────────────────

/** Returns one resolved template (override merged with code default). */
export async function getTemplate(tenantId: string, key: string): Promise<SmsTemplate | null> {
  const def = DEFAULTS_BY_KEY.get(key);
  if (!def) return null;

  const rows = (await sql`
    SELECT template_key, title, message_body, updated_at
    FROM workforce_sms_templates
    WHERE tenant_id = ${tenantId} AND template_key = ${key}
    LIMIT 1
  `) as DbRow[];

  const override = rows[0];
  return {
    key: def.key,
    label: def.label,
    description: def.description,
    variables: def.variables,
    title: override?.title ?? def.defaultTitle,
    body: override?.message_body ?? def.defaultBody,
    is_default: !override,
    updated_at: override?.updated_at ?? null,
  };
}

/** Returns every catalog template, merged with any tenant overrides. */
export async function listTemplates(tenantId: string): Promise<SmsTemplate[]> {
  const rows = (await sql`
    SELECT template_key, title, message_body, updated_at
    FROM workforce_sms_templates
    WHERE tenant_id = ${tenantId}
  `) as DbRow[];

  const overrides = new Map(rows.map((r) => [r.template_key, r]));

  return TEMPLATE_DEFAULTS.map((def) => {
    const o = overrides.get(def.key);
    return {
      key: def.key,
      label: def.label,
      description: def.description,
      variables: def.variables,
      title: o?.title ?? def.defaultTitle,
      body: o?.message_body ?? def.defaultBody,
      is_default: !o,
      updated_at: o?.updated_at ?? null,
    };
  });
}

// ── Write ─────────────────────────────────────────────────────────────

export async function upsertTemplate(
  tenantId: string,
  key: string,
  title: string,
  body: string,
  userId: number,
): Promise<void> {
  if (!DEFAULTS_BY_KEY.has(key)) throw new Error(`Unknown SMS template: ${key}`);
  await sql`
    INSERT INTO workforce_sms_templates (tenant_id, template_key, title, message_body, updated_by)
    VALUES (${tenantId}, ${key}, ${title}, ${body}, ${userId})
    ON CONFLICT (tenant_id, template_key)
      DO UPDATE SET title = EXCLUDED.title,
                    message_body = EXCLUDED.message_body,
                    updated_by = EXCLUDED.updated_by,
                    updated_at = NOW()
  `;
}

/** Drop an override so the template falls back to the built-in default. */
export async function resetTemplate(tenantId: string, key: string): Promise<void> {
  await sql`
    DELETE FROM workforce_sms_templates
    WHERE tenant_id = ${tenantId} AND template_key = ${key}
  `;
}

// ── Render ────────────────────────────────────────────────────────────

/** Substitute {{var}} placeholders. Unknown vars render as empty string. */
export function renderTemplate(text: string, vars: Record<string, string | null | undefined>): string {
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name) => {
    const v = vars[name];
    return v == null ? '' : String(v);
  });
}

/** Convenience: load + render in one call. */
export async function renderTenantTemplate(
  tenantId: string,
  key: string,
  vars: Record<string, string | null | undefined>,
): Promise<{ title: string; body: string } | null> {
  const t = await getTemplate(tenantId, key);
  if (!t) return null;
  return {
    title: renderTemplate(t.title, vars),
    body:  renderTemplate(t.body,  vars),
  };
}
