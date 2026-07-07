#!/usr/bin/env node
// Export the workforce module from chief_analytics_officer (Cummin) to a
// target repo (e.g. Finally Wine). Non-destructive: copies only, never
// deletes from source.

import fs from 'node:fs/promises';
import path from 'node:path';
import { execSync } from 'node:child_process';

// ─── Args ────────────────────────────────────────────────────────────

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? true];
  })
);

const TARGET = args.target ? path.resolve(args.target) : null;
const DRY = !!args['dry-run'];
const START_MIG = Number(args['start-migration'] ?? 81);

if (!TARGET) {
  console.error('usage: node tools/export-workforce.mjs --target=<path> [--dry-run] [--start-migration=81]');
  process.exit(1);
}

const SRC = process.cwd();

function safeGitSha(dir) {
  try {
    return execSync('git rev-parse HEAD', { cwd: dir }).toString().trim();
  } catch {
    return 'unknown';
  }
}

const manifest = {
  exported_at: new Date().toISOString(),
  source_repo: SRC,
  source_commit: safeGitSha(SRC),
  target_repo: TARGET,
  dry_run: DRY,
  files: [],
};

// ─── fs helpers ──────────────────────────────────────────────────────

async function exists(p) {
  try { await fs.access(p); return true; } catch { return false; }
}

async function ensureDir(p) {
  if (DRY) return;
  await fs.mkdir(p, { recursive: true });
}

async function writeFile(relPath, content, opts = {}) {
  const absPath = path.join(TARGET, relPath);
  if (opts.skipIfExists && await exists(absPath)) {
    console.log('  skip (exists)   ' + relPath);
    manifest.files.push({ path: relPath, action: 'skip-exists' });
    return;
  }
  await ensureDir(path.dirname(absPath));
  if (!DRY) await fs.writeFile(absPath, content);
  console.log('  write           ' + relPath);
  manifest.files.push({ path: relPath, action: 'write' });
}

async function copyFile(srcRel, dstRel) {
  const body = await fs.readFile(path.join(SRC, srcRel), 'utf8');
  await writeFile(dstRel, body);
}

async function copyDir(srcRel, dstRel) {
  const srcPath = path.join(SRC, srcRel);
  const entries = await fs.readdir(srcPath, { withFileTypes: true });
  for (const e of entries) {
    const childSrc = path.join(srcRel, e.name);
    const childDst = path.join(dstRel, e.name);
    if (e.isDirectory()) {
      await copyDir(childSrc, childDst);
    } else {
      await copyFile(childSrc, childDst);
    }
  }
}

// ─── Migration rewriter: Cummin → Finally Wine ───────────────────────

function rewriteMigration(sql) {
  return sql
    .replace(/tenant_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+tenants\(id\)/g,
             'tenant_id INTEGER NOT NULL REFERENCES tenants(id)')
    .replace(/tenant_id\s+UUID\b/g, 'tenant_id INTEGER')
    // Strip the cummin-scoped tenant_modules INSERT blocks (prereq migration
    // handles tenant_modules for Finally Wine).
    .replace(/INSERT INTO tenant_modules[\s\S]*?ON CONFLICT DO NOTHING;\s*/g,
             '-- tenant_modules insert stripped on export\n')
    .replace(/WHERE\s+t\.slug\s*=\s*'cummin'/g,
             "WHERE 1=0 -- slug filter stripped on export");
}

// ─── Shim file contents ──────────────────────────────────────────────

const SHIM_DB = [
  "// Shim: workforce module expects `sql` as a module-level export.",
  "// Finally Wine exports getDb() — call it once and re-export.",
  "",
  "import { getDb } from '@/lib/db/index';",
  "export const sql = getDb();",
  "",
].join('\n');

const SHIM_AUTH = [
  "// Shim: workforce module expects getSession() returning {userId, role, tenantId}",
  "// or null. Finally Wine has requireAdmin() which throws.",
  "",
  "import { auth } from '@/lib/auth/auth';",
  "",
  "export interface Session {",
  "  userId: number;",
  "  role: string;",
  "  tenantId?: number | null;",
  "  displayName?: string;",
  "  modules?: string[];",
  "  commandPages?: string[] | null;",
  "}",
  "",
  "export async function getSession(): Promise<Session | null> {",
  "  try {",
  "    const session = await auth();",
  "    if (!session?.user) return null;",
  "    const userId = Number((session.user as { id?: string | number }).id);",
  "    if (!userId) return null;",
  "    const role = String((session.user as { role?: string }).role ?? 'employee');",
  "    return {",
  "      userId,",
  "      role,",
  "      displayName: (session.user as { name?: string }).name ?? '',",
  "    };",
  "  } catch {",
  "    return null;",
  "  }",
  "}",
  "",
].join('\n');

const SHIM_ANTHROPIC = [
  "// Shim: workforce module expects callAnthropic({feature, model, messages, system, max_tokens, temperature, tenantId, ...})",
  "// returning {text, cost_usd, usage, content, id, model, stop_reason}.",
  "// Finally Wine has callClaude({system, user, maxTokens, model}).",
  "// We re-implement against the Anthropic API so the richer shape is preserved.",
  "",
  "const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';",
  "",
  "export interface AnthropicMessage {",
  "  role: 'user' | 'assistant';",
  "  content: string | Array<unknown>;",
  "}",
  "",
  "export interface AnthropicUsage {",
  "  input_tokens: number;",
  "  output_tokens: number;",
  "  cache_creation_input_tokens?: number;",
  "  cache_read_input_tokens?: number;",
  "}",
  "",
  "export interface CallAnthropicOptions {",
  "  feature: string;",
  "  model: string;",
  "  messages: AnthropicMessage[];",
  "  system?: string;",
  "  max_tokens: number;",
  "  temperature?: number;",
  "  tools?: unknown[];",
  "  tool_choice?: unknown;",
  "  tenantId?: string | number | null;",
  "  userId?: number | null;",
  "  metadata?: Record<string, unknown>;",
  "}",
  "",
  "export interface CallAnthropicResult {",
  "  id: string;",
  "  model: string;",
  "  content: Array<{ type: string; text?: string; [k: string]: unknown }>;",
  "  stop_reason: string | null;",
  "  usage: AnthropicUsage;",
  "  cost_usd: number;",
  "  text: string;",
  "}",
  "",
  "export async function callAnthropic(opts: CallAnthropicOptions): Promise<CallAnthropicResult> {",
  "  const apiKey = process.env.ANTHROPIC_API_KEY;",
  "  if (!apiKey) throw new Error('ANTHROPIC_API_KEY not configured.');",
  "",
  "  const res = await fetch(ANTHROPIC_URL, {",
  "    method: 'POST',",
  "    headers: {",
  "      'x-api-key': apiKey,",
  "      'anthropic-version': '2023-06-01',",
  "      'content-type': 'application/json',",
  "    },",
  "    body: JSON.stringify({",
  "      model: opts.model,",
  "      max_tokens: opts.max_tokens,",
  "      ...(opts.system ? { system: opts.system } : {}),",
  "      ...(opts.temperature != null ? { temperature: opts.temperature } : {}),",
  "      ...(opts.tools ? { tools: opts.tools } : {}),",
  "      ...(opts.tool_choice ? { tool_choice: opts.tool_choice } : {}),",
  "      messages: opts.messages,",
  "    }),",
  "  });",
  "",
  "  if (!res.ok) {",
  "    const errText = await res.text().catch(() => '');",
  "    throw new Error('Anthropic API ' + res.status + ': ' + errText.slice(0, 300));",
  "  }",
  "",
  "  const body = await res.json();",
  "  const usage: AnthropicUsage = body.usage ?? { input_tokens: 0, output_tokens: 0 };",
  "  const text = ((body.content ?? []) as Array<{ type: string; text?: string }>).find(",
  "    (b) => b.type === 'text'",
  "  )?.text ?? '';",
  "  return {",
  "    id: body.id,",
  "    model: body.model ?? opts.model,",
  "    content: body.content ?? [],",
  "    stop_reason: body.stop_reason ?? null,",
  "    usage,",
  "    cost_usd: 0,",
  "    text,",
  "  };",
  "}",
  "",
].join('\n');

const TENANT_APPEND = [
  "",
  "// ─── Workforce module compat shim ───────────────────────────────────",
  "// The workforce module (copied from chief_analytics_officer) expects a",
  "// requireTenantContext that returns { tenant: { id, slug, name }, userId, modules }.",
  "// Finally Wine's currentTenant returns a flat shape; this adapter bridges.",
  "",
  "export interface TenantContextCompat {",
  "  tenant: { id: number; slug: string; name: string };",
  "  userId: number;",
  "  userEmail: string;",
  "  modules: string[];",
  "}",
  "",
  "export async function requireTenantContext(): Promise<TenantContextCompat> {",
  "  const t = await currentTenant();",
  "  return {",
  "    tenant: { id: t.tenantId, slug: t.tenantKey, name: t.tenantName },",
  "    userId: t.userId,",
  "    userEmail: t.userEmail,",
  "    modules: [",
  "      'workforce', 'workforce_training', 'workforce_scheduling', 'workforce_payroll',",
  "      'workforce_coaching', 'workforce_cases', 'workforce_goals',",
  "      'workforce_reviews', 'workforce_recognition',",
  "    ],",
  "  };",
  "}",
  "",
].join('\n');

const PREREQ_MIGRATION = [
  "-- Workforce module prerequisites (Finally Wine).",
  "-- Adds the tables workforce_* migrations expect but Finally Wine doesn't have:",
  "-- tenant_modules, locations (stub), journal_entries (stub).",
  "",
  "BEGIN;",
  "",
  "-- tenant_modules: enable/disable modules per tenant.",
  "CREATE TABLE IF NOT EXISTS tenant_modules (",
  "  tenant_id   INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,",
  "  module      TEXT NOT NULL,",
  "  enabled     BOOLEAN NOT NULL DEFAULT true,",
  "  config      JSONB NOT NULL DEFAULT '{}'::jsonb,",
  "  enabled_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),",
  "  PRIMARY KEY (tenant_id, module)",
  ");",
  "",
  "INSERT INTO tenant_modules (tenant_id, module)",
  "SELECT t.id, m.module",
  "FROM tenants t",
  "CROSS JOIN (VALUES",
  "  ('workforce'),",
  "  ('workforce_training'),",
  "  ('workforce_scheduling'),",
  "  ('workforce_payroll'),",
  "  ('workforce_coaching'),",
  "  ('workforce_cases'),",
  "  ('workforce_goals'),",
  "  ('workforce_reviews'),",
  "  ('workforce_recognition')",
  ") AS m(module)",
  "ON CONFLICT DO NOTHING;",
  "",
  "-- locations: stub for worksite references (workforce_clock_events etc).",
  "CREATE TABLE IF NOT EXISTS locations (",
  "  id          SERIAL PRIMARY KEY,",
  "  name        VARCHAR(255) NOT NULL,",
  "  address     VARCHAR(255),",
  "  city        VARCHAR(100),",
  "  state       VARCHAR(20),",
  "  postal_code VARCHAR(20),",
  "  latitude    NUMERIC(10,6),",
  "  longitude   NUMERIC(10,6),",
  "  is_active   BOOLEAN NOT NULL DEFAULT true,",
  "  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),",
  "  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()",
  ");",
  "",
  "INSERT INTO locations (name, is_active)",
  "SELECT 'Main Store', true",
  "WHERE NOT EXISTS (SELECT 1 FROM locations);",
  "",
  "-- journal_entries: stub for payroll GL linkage (extend later).",
  "CREATE TABLE IF NOT EXISTS journal_entries (",
  "  id            SERIAL PRIMARY KEY,",
  "  entry_date    DATE NOT NULL DEFAULT CURRENT_DATE,",
  "  description   TEXT,",
  "  total_debit   NUMERIC(14,2) NOT NULL DEFAULT 0,",
  "  total_credit  NUMERIC(14,2) NOT NULL DEFAULT 0,",
  "  source_type   VARCHAR(40),",
  "  source_id     INTEGER,",
  "  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()",
  ");",
  "",
  "COMMIT;",
  "",
].join('\n');

// ─── Setup doc ───────────────────────────────────────────────────────

function buildSetupMd() {
  return [
    '# Workforce Module — Finally Wine Setup',
    '',
    'Exported from **chief_analytics_officer** @ `' + manifest.source_commit + '` on ' + manifest.exported_at + '.',
    '',
    '## Required env vars',
    '',
    'Add to `.env.local` / Vercel env:',
    '',
    '```',
    'ANTHROPIC_API_KEY=sk-ant-...       # already set',
    'OPENAI_API_KEY=sk-...              # Whisper transcription + TTS listen-mode',
    'BLOB_READ_WRITE_TOKEN=vercel_...   # certificate PDFs + TTS audio hosting',
    'MUX_TOKEN_ID=...                   # video briefing uploads (optional)',
    'MUX_TOKEN_SECRET=...',
    '```',
    '',
    '## Running migrations',
    '',
    '6 new migrations in `lib/db/migrations/`, numbered starting at ' + START_MIG + ':',
    '',
    '- ' + String(START_MIG).padStart(3, '0') + '_workforce_prereqs.sql — tenant_modules + stub locations + stub journal_entries',
    '- ' + String(START_MIG + 1).padStart(3, '0') + '_workforce_platform.sql — full workforce schema',
    '- ' + String(START_MIG + 2).padStart(3, '0') + '_workforce_clockout_gate.sql',
    '- ' + String(START_MIG + 3).padStart(3, '0') + '_workforce_payroll.sql',
    '- ' + String(START_MIG + 4).padStart(3, '0') + '_workforce_pin_tz.sql',
    '- ' + String(START_MIG + 5).padStart(3, '0') + '_workforce_world_class.sql',
    '',
    'Run with your existing migrator (`node lib/db/migrate.mjs`).',
    '',
    '## Manual seed — add your 4 employees',
    '',
    'After migrations, insert department + position + employees:',
    '',
    '```sql',
    "INSERT INTO workforce_departments (tenant_id, code, name)",
    "SELECT id, 'STORE', 'Store Floor' FROM tenants WHERE key = 'finally-wine';",
    '',
    "INSERT INTO workforce_positions (tenant_id, code, title, department_id, pay_type)",
    "SELECT t.id, 'ASSOC', 'Wine Associate', d.id, 'hourly'",
    "FROM tenants t JOIN workforce_departments d ON d.code = 'STORE' AND d.tenant_id = t.id",
    "WHERE t.key = 'finally-wine';",
    '',
    "INSERT INTO workforce_employees (",
    "  tenant_id, employee_number, first_name, last_name, email,",
    "  department_id, position_id, hire_date, employment_type, employment_status,",
    "  pay_type, allow_mobile_clock, preferred_locale",
    ")",
    "SELECT",
    "  t.id, 'E001', 'FIRST', 'LAST', 'employee1@finallywine.com',",
    "  d.id, p.id, CURRENT_DATE, 'full_time', 'active',",
    "  'hourly', true, 'en-US'",
    "FROM tenants t",
    "JOIN workforce_departments d ON d.code = 'STORE' AND d.tenant_id = t.id",
    "JOIN workforce_positions p ON p.code = 'ASSOC' AND p.tenant_id = t.id",
    "WHERE t.key = 'finally-wine';",
    '',
    "-- Repeat for E002, E003, E004.",
    "-- Set PINs via /admin/workforce/setup or POST /api/workforce/terminal",
    "-- {action: 'set_pin', employee_id, pin}",
    '```',
    '',
    '## Nav entries',
    '',
    'Add to `components/admin/AdminLayoutClient.tsx` under an appropriate group:',
    '',
    '```tsx',
    "{ label: 'Employees', href: '/admin/workforce/employees' },",
    "{ label: 'Briefings', href: '/admin/workforce/briefings' },",
    "{ label: 'Schedules', href: '/admin/workforce/schedules' },",
    "{ label: 'Cases', href: '/admin/workforce/cases' },",
    "{ label: 'Coaching', href: '/admin/workforce/coaching' },",
    "{ label: 'Goals', href: '/admin/workforce/goals' },",
    "{ label: 'Reviews', href: '/admin/workforce/reviews' },",
    "{ label: 'Incidents', href: '/admin/workforce/incidents' },",
    "{ label: 'Recognition', href: '/admin/workforce/recognition' },",
    "{ label: 'Payroll', href: '/admin/workforce/payroll' },",
    "{ label: 'Credentials', href: '/admin/workforce/credentials' },",
    "{ label: 'Documents', href: '/admin/workforce/documents' },",
    "{ label: 'Hours', href: '/admin/workforce/analytics/hours' },",
    "{ label: 'Analytics', href: '/admin/workforce/analytics' },",
    "{ label: 'Setup', href: '/admin/workforce/setup' },",
    "{ label: 'Clock Terminal', href: '/clock-terminal' },",
    '```',
    '',
    '## What shipped',
    '',
    '- Briefings (video/audio/text, AI generation, translations, transcripts, TTS, certificates, knowledge graph, spaced repetition)',
    '- Clock (PIN kiosk, geo, anomaly detection)',
    '- Schedules, shift swaps',
    '- Timesheets, time off, accruals',
    '- Payroll (GL link stubbed — extend when real GL module lands)',
    '- Cases, Coaching, Goals, Reviews, Incidents, Recognition',
    '',
    '## Known differences from Cummin',
    '',
    '- `tenant_id` is INTEGER (UUID in Cummin). Migrations rewritten at export.',
    '- Auth: `requireAdmin` shimmed as `getSession` in `lib/auth.ts`.',
    '- Tenant: `requireTenantContext` appended to existing `lib/tenant.ts`.',
    '- Claude: workforce-local `lib/anthropic/client.ts` shim (no usage logging — no `ai_usage_log` table yet).',
    '- No employee portal (`/employee/*`) — admin-only for v1.',
    '',
    '## Syncing back to Cummin',
    '',
    'When something is polished here and you want it back in Cummin, run from chief_analytics_officer:',
    '',
    '```',
    'node tools/sync-workforce.mjs --from=c:/Users/justi/Site --dry-run',
    'node tools/sync-workforce.mjs --from=c:/Users/justi/Site',
    '```',
    '',
    '## Manifest',
    '',
    'See `.workforce-export.json` for the full list of touched files.',
    '',
  ].join('\n');
}

// ─── Run ─────────────────────────────────────────────────────────────

async function appendTenantShim() {
  const p = path.join(TARGET, 'lib/tenant.ts');
  if (!await exists(p)) {
    console.log('  warn: lib/tenant.ts not found — writing fresh');
    await writeFile('lib/tenant.ts', TENANT_APPEND);
    return;
  }
  const existing = await fs.readFile(p, 'utf8');
  if (existing.includes('requireTenantContext')) {
    console.log('  skip (has shim) lib/tenant.ts');
    manifest.files.push({ path: 'lib/tenant.ts', action: 'skip-has-shim' });
    return;
  }
  if (!DRY) await fs.writeFile(p, existing + TENANT_APPEND);
  console.log('  append          lib/tenant.ts');
  manifest.files.push({ path: 'lib/tenant.ts', action: 'append' });
}

async function main() {
  console.log('\nExport workforce  —  ' + (DRY ? 'DRY RUN' : 'APPLYING'));
  console.log('  source : ' + SRC);
  console.log('  target : ' + TARGET);
  console.log('  commit : ' + manifest.source_commit + '\n');

  if (!await exists(TARGET)) {
    console.error('target does not exist: ' + TARGET);
    process.exit(1);
  }

  console.log('[1/7] lib/workforce/...');
  await copyDir('lib/workforce', 'lib/workforce');

  console.log('\n[2/7] app/api/workforce/...');
  await copyDir('app/api/workforce', 'app/api/workforce');

  console.log('\n[3/7] admin UI pages → app/admin/workforce/...');
  await copyDir('app/(dashboard)/admin/workforce', 'app/admin/workforce');

  console.log('\n[4/7] app/clock-terminal/...');
  if (await exists(path.join(SRC, 'app/clock-terminal'))) {
    await copyDir('app/clock-terminal', 'app/clock-terminal');
  }

  console.log('\n[5/7] migrations (renumbered from ' + START_MIG + ')');
  const migrations = [
    { src: null, name: 'workforce_prereqs.sql', body: PREREQ_MIGRATION },
    { src: 'lib/db/migrations/018_workforce_platform.sql', name: 'workforce_platform.sql' },
    { src: 'lib/db/migrations/019_clockout_briefing_gate.sql', name: 'workforce_clockout_gate.sql' },
    { src: 'lib/db/migrations/020_workforce_payroll_complete.sql', name: 'workforce_payroll.sql' },
    { src: 'lib/db/migrations/021_employee_pin_and_timezone.sql', name: 'workforce_pin_tz.sql' },
    { src: 'lib/db/migrations/025_workforce_world_class.sql', name: 'workforce_world_class.sql' },
  ];
  for (let i = 0; i < migrations.length; i++) {
    const m = migrations[i];
    const num = String(START_MIG + i).padStart(3, '0');
    const outPath = 'lib/db/migrations/' + num + '_' + m.name;
    const body = m.body ?? rewriteMigration(await fs.readFile(path.join(SRC, m.src), 'utf8'));
    await writeFile(outPath, body);
  }

  console.log('\n[6/7] shim files');
  await writeFile('lib/db.ts', SHIM_DB, { skipIfExists: true });
  await writeFile('lib/auth.ts', SHIM_AUTH, { skipIfExists: true });
  await writeFile('lib/anthropic/client.ts', SHIM_ANTHROPIC, { skipIfExists: true });
  await appendTenantShim();

  console.log('\n[7/7] SETUP_WORKFORCE.md + manifest');
  await writeFile('SETUP_WORKFORCE.md', buildSetupMd());
  await writeFile('.workforce-export.json', JSON.stringify(manifest, null, 2));

  console.log('\n' + (DRY ? 'dry run complete' : 'export complete') + '. ' + manifest.files.length + ' files processed.');
  if (!DRY) {
    console.log('\nNext: cd ' + TARGET + ' && read SETUP_WORKFORCE.md, run migrations, add 4 employees.');
  }
}

main().catch((err) => {
  console.error('\nexport failed:', err);
  process.exit(1);
});
