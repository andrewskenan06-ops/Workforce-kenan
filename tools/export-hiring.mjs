#!/usr/bin/env node
// Export the hiring module from nextjs-boilerplate (source of truth for
// the hiring module) to a target repo: CAO (chief_analytics_officer) or
// Finally Wine (c:/Users/justi/Site).
//
// The hiring module provides: job_postings, job_applications, offer_letters,
// hire_document_templates, hire_document_submissions. Admin UI + public
// token-based apply/offer/documents flow + PDF packet generation.
//
// Usage:
//   node tools/export-hiring.mjs --target=c:/Users/justi/chief_analytics_officer --start-migration=26
//   node tools/export-hiring.mjs --target=c:/Users/justi/Site --start-migration=87
//   Add --dry-run to preview.

import fs from 'node:fs/promises';
import path from 'node:path';
import { execSync } from 'node:child_process';

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? true];
  })
);

const SRC = path.resolve(args.source ?? 'c:/Users/justi/nextjs-boilerplate');
const TARGET = args.target ? path.resolve(args.target) : null;
const DRY = !!args['dry-run'];
const START_MIG = Number(args['start-migration'] ?? 26);

if (!TARGET) {
  console.error('usage: node tools/export-hiring.mjs --target=<path> [--source=<path>] [--dry-run] [--start-migration=N]');
  process.exit(1);
}

// Target profile (CAO vs Finally Wine):
//   CAO has routes under app/(dashboard)/admin/... and uses getSession().
//   Finally Wine has routes under app/admin/... and uses their own requireAdmin().
const isCAO = TARGET.toLowerCase().includes('chief_analytics_officer')
  || TARGET.toLowerCase().includes('cummin')
  || args.flavor === 'cao';

const ADMIN_PAGE_PREFIX = isCAO ? 'app/(dashboard)/admin/hiring' : 'app/admin/hiring';
const FLAVOR_LABEL = isCAO ? 'CAO (Cummin)' : 'Finally Wine';

function safeGitSha(dir) {
  try { return execSync('git rev-parse HEAD', { cwd: dir }).toString().trim(); }
  catch { return 'unknown'; }
}

const manifest = {
  exported_at: new Date().toISOString(),
  source_repo: SRC,
  source_commit: safeGitSha(SRC),
  target_repo: TARGET,
  flavor: FLAVOR_LABEL,
  dry_run: DRY,
  files: [],
};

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

async function copyFile(srcRel, dstRel, transform) {
  const srcPath = path.join(SRC, srcRel);
  let body = await fs.readFile(srcPath, 'utf8');
  if (transform) body = transform(body);
  await writeFile(dstRel, body);
}

async function copyDir(srcRel, dstRel, transform) {
  const srcPath = path.join(SRC, srcRel);
  const entries = await fs.readdir(srcPath, { withFileTypes: true });
  for (const e of entries) {
    const childSrc = path.join(srcRel, e.name);
    const childDst = path.join(dstRel, e.name);
    if (e.isDirectory()) {
      await copyDir(childSrc, childDst, transform);
    } else {
      await copyFile(childSrc, childDst, transform);
    }
  }
}

// ─── Transforms applied to every copied file ────────────────────────

function transformSource(body) {
  return body
    // Rewrite admin-auth import to our target-local hiring-auth shim so we
    // don't clobber existing auth in either repo.
    .replace(/from ['"]@\/lib\/auth\/admin-auth['"]/g, "from '@/lib/auth/hiring-auth'");
}

function transformMigration(body) {
  if (!isCAO) {
    // Finally Wine uses INTEGER tenant ids. Hiring tables don't have tenant_id
    // at all (single-tenant boilerplate). Leaving as-is is fine; Finally Wine
    // deployment is effectively single-tenant too.
    return body;
  }
  // CAO is multi-tenant. Add tenant_id to the three primary tables so rows
  // can't leak across tenants. We keep new-hire docs scoped transitively
  // through offer_letters → job_applications → tenant_id.
  return body
    .replace(
      /(CREATE TABLE IF NOT EXISTS job_postings \(\s*\n\s*id SERIAL PRIMARY KEY,)/,
      '$1\n  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,'
    )
    .replace(
      /(CREATE TABLE IF NOT EXISTS job_applications \(\s*\n\s*id SERIAL PRIMARY KEY,)/,
      '$1\n  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,'
    )
    .replace(
      /(CREATE TABLE IF NOT EXISTS offer_letters \(\s*\n\s*id SERIAL PRIMARY KEY,)/,
      '$1\n  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,'
    );
}

// ─── Shim: hiring-auth.ts ────────────────────────────────────────────

// For CAO: wraps our getSession() into boilerplate's AdminSession shape.
const HIRING_AUTH_CAO = [
  "// Shim: hiring module expects requireAdmin() returning AdminSession | NextResponse.",
  "// CAO has getSession() returning {userId, role, ...} | null. Bridge here.",
  "",
  "import { NextResponse } from 'next/server';",
  "import { getSession } from '@/lib/auth';",
  "import { sql } from '@/lib/db';",
  "",
  "const ADMIN_ROLES = ['owner', 'admin', 'manager'];",
  "",
  "async function lookupUserId(username: string): Promise<number | null> {",
  "  const rows = (await sql`SELECT id FROM users WHERE username = ${username} LIMIT 1`) as Array<{ id: number }>;",
  "  return rows[0]?.id ?? null;",
  "}",
  "",
  "export interface AdminSession {",
  "  user: {",
  "    id: string;",
  "    email: string;",
  "    name?: string | null;",
  "    role: string;",
  "    isStaff: boolean;",
  "  };",
  "}",
  "",
  "export function isAdminRole(role: string | undefined | null): boolean {",
  "  if (!role) return false;",
  "  return ADMIN_ROLES.includes(role.toLowerCase());",
  "}",
  "",
  "export async function requireAdmin(): Promise<AdminSession | NextResponse> {",
  "  const session = await getSession();",
  "  if (!session) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });",
  "  if (!isAdminRole(session.role)) {",
  "    return NextResponse.json({ error: 'Admin access required' }, { status: 403 });",
  "  }",
  "  const userId = await lookupUserId(session.username);",
  "  return {",
  "    user: {",
  "      id: String(userId ?? ''),",
  "      email: '',",
  "      name: session.displayName ?? null,",
  "      role: session.role,",
  "      isStaff: true,",
  "    },",
  "  };",
  "}",
  "",
  "export async function getAdminSession(): Promise<AdminSession | null> {",
  "  const r = await requireAdmin();",
  "  if (r instanceof NextResponse) return null;",
  "  return r;",
  "}",
  "",
].join('\n');

// For Finally Wine: wraps their existing requireAdmin (which throws) so it
// returns NextResponse on failure, matching boilerplate's API.
const HIRING_AUTH_WINE = [
  "// Shim: hiring module expects requireAdmin() returning AdminSession | NextResponse.",
  "// Finally Wine has requireAdmin() that throws. Wrap to match boilerplate API.",
  "",
  "import { NextResponse } from 'next/server';",
  "import { requireAdmin as _requireAdmin } from '@/lib/auth/admin-auth';",
  "",
  "export interface AdminSession {",
  "  user: {",
  "    id: string;",
  "    email: string;",
  "    name?: string | null;",
  "    role: string;",
  "    isStaff: boolean;",
  "  };",
  "}",
  "",
  "export async function requireAdmin(): Promise<AdminSession | NextResponse> {",
  "  try {",
  "    const session = await _requireAdmin();",
  "    const u = session.user as { id?: string | number; email?: string; name?: string; role?: string };",
  "    return {",
  "      user: {",
  "        id: String(u.id ?? ''),",
  "        email: String(u.email ?? ''),",
  "        name: u.name ?? null,",
  "        role: String(u.role ?? 'admin'),",
  "        isStaff: true,",
  "      },",
  "    };",
  "  } catch (err) {",
  "    const msg = err instanceof Error ? err.message : 'Unauthorized';",
  "    const status = /admin/i.test(msg) ? 403 : 401;",
  "    return NextResponse.json({ error: msg }, { status });",
  "  }",
  "}",
  "",
  "export async function getAdminSession(): Promise<AdminSession | null> {",
  "  const r = await requireAdmin();",
  "  if (r instanceof NextResponse) return null;",
  "  return r;",
  "}",
  "",
].join('\n');

// ─── Setup doc ──────────────────────────────────────────────────────

function buildSetupMd() {
  const num = String(START_MIG).padStart(3, '0');
  return [
    '# Hiring Module Setup — ' + FLAVOR_LABEL,
    '',
    'Exported from **nextjs-boilerplate** @ `' + manifest.source_commit + '` on ' + manifest.exported_at + '.',
    '',
    '## Install dependencies',
    '',
    '```',
    'npm install resend',
    isCAO ? '# pdf-lib is already installed (workforce module)' : 'npm install pdf-lib',
    '```',
    '',
    '## Required env vars',
    '',
    '```',
    'RESEND_API_KEY=re_...              # required for sending offer letters + doc emails',
    'FROM_EMAIL=hiring@yourcompany.com  # optional; defaults to orders@mail.cumminls.com',
    'NEXTAUTH_URL=https://yoursite.com  # used as the base URL in email links',
    'BLOB_READ_WRITE_TOKEN=vercel_...   # resume + signature uploads',
    '```',
    '',
    '## Run the migration',
    '',
    '- `' + num + '_hiring_module.sql` creates 5 tables (job_postings, job_applications, offer_letters, hire_document_templates, hire_document_submissions) and seeds 6 default document templates (I-9, W-4, G-4, Direct Deposit, Background Check, DOT Drug & Alcohol).',
    '',
    'Run your existing migrator.',
    '',
    '## Known: branding is hardcoded to Cummin',
    '',
    'The email template, document seeds, and a few labels still say "Cummin Landscape Supply". Search the copied files and replace:',
    '',
    '```',
    'grep -rn "Cummin Landscape Supply" lib/ app/',
    '```',
    '',
    'Primary spots to edit:',
    '- `lib/email/hiring-emails.ts` — logo URL, "Cummin Landscape Supply" → your company',
    '- `lib/db/migrations/' + num + '_hiring_module.sql` — instructions + legal_text in the INSERT statements',
    '',
    '## Sidebar nav entries',
    '',
    'Add to your admin layout:',
    '',
    '```tsx',
    "{ label: 'Hiring Dashboard', href: '/admin/hiring' },",
    "{ label: 'Job Postings', href: '/admin/hiring/postings' },",
    "{ label: 'Applications', href: '/admin/hiring/applications' },",
    "{ label: 'Offer Letters', href: '/admin/hiring/offers' },",
    "{ label: 'New Hire Documents', href: '/admin/hiring/documents' },",
    '```',
    '',
    '## Auth compat',
    '',
    'A `lib/auth/hiring-auth.ts` shim was written that adapts this repo\'s auth to the shape the hiring module expects (boilerplate returns `AdminSession | NextResponse`).',
    '',
    isCAO
      ? '- CAO flavor: wraps `getSession()` from `@/lib/auth`. Admin roles are {owner, admin, manager}.'
      : '- Finally Wine flavor: wraps existing `requireAdmin()` (catches throws, returns NextResponse).',
    '',
    '## Public-facing routes',
    '',
    'The candidate-facing flow (no login) lives at:',
    '- `/hiring/status/<token>` — application status',
    '- `/hiring/offer/<token>` — view + sign offer letter',
    '- `/hiring/documents/<token>` — complete I-9 / W-4 / etc',
    '',
    'Add a public apply form at `/careers` (or similar) that POSTs to `/api/hiring/apply`. That page wasn\'t included in the export — build per your site.',
    '',
    '## What did NOT ship',
    '',
    '- Public careers/apply page (site-specific styling)',
    '- Any existing branding / email theme — you must edit the hiring-emails template',
    '',
    '## Manifest',
    '',
    'See `.hiring-export.json` for full file list.',
    '',
  ].join('\n');
}

// ─── Run ─────────────────────────────────────────────────────────────

async function main() {
  console.log('\nExport hiring  —  ' + (DRY ? 'DRY RUN' : 'APPLYING'));
  console.log('  source : ' + SRC);
  console.log('  target : ' + TARGET + '  (' + FLAVOR_LABEL + ')');
  console.log('  commit : ' + manifest.source_commit + '\n');

  if (!await exists(TARGET)) {
    console.error('target does not exist: ' + TARGET);
    process.exit(1);
  }
  if (!await exists(SRC)) {
    console.error('source does not exist: ' + SRC);
    process.exit(1);
  }

  console.log('[1/6] lib/db/hiring.ts, lib/hiring/, lib/email/hiring-emails.ts');
  await copyFile('lib/db/hiring.ts', 'lib/db/hiring.ts', transformSource);
  await copyDir('lib/hiring', 'lib/hiring', transformSource);
  await copyFile('lib/email/hiring-emails.ts', 'lib/email/hiring-emails.ts', transformSource);

  console.log('\n[2/6] app/api/hiring/ (public) + app/api/admin/hiring/ (admin)');
  await copyDir('app/api/hiring', 'app/api/hiring', transformSource);
  await copyDir('app/api/admin/hiring', 'app/api/admin/hiring', transformSource);

  console.log('\n[3/6] app/hiring/ (token-based public pages)');
  await copyDir('app/hiring', 'app/hiring', transformSource);

  console.log('\n[4/6] admin UI → ' + ADMIN_PAGE_PREFIX + '/...');
  await copyDir('app/admin/hiring', ADMIN_PAGE_PREFIX, transformSource);

  console.log('\n[5/6] migration → ' + String(START_MIG).padStart(3, '0') + '_hiring_module.sql');
  const migSrc = await fs.readFile(path.join(SRC, 'lib/db/migrations/134_hiring_module.sql'), 'utf8');
  const migOut = transformMigration(migSrc);
  await writeFile(
    'lib/db/migrations/' + String(START_MIG).padStart(3, '0') + '_hiring_module.sql',
    migOut
  );

  console.log('\n[6/6] hiring-auth shim + SETUP doc');
  const shim = isCAO ? HIRING_AUTH_CAO : HIRING_AUTH_WINE;
  await writeFile('lib/auth/hiring-auth.ts', shim);
  await writeFile('SETUP_HIRING.md', buildSetupMd());
  await writeFile('.hiring-export.json', JSON.stringify(manifest, null, 2));

  console.log('\n' + (DRY ? 'dry run complete' : 'export complete') + '. ' + manifest.files.length + ' files processed.');
  if (!DRY) {
    console.log('\nNext: cd ' + TARGET + ', npm install resend, run the migration, read SETUP_HIRING.md.');
  }
}

main().catch((err) => {
  console.error('\nexport failed:', err);
  process.exit(1);
});
