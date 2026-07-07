// One-off migration runner — mirrors lib/db/migrate.ts so we can apply
// migrations from the CLI without needing the dev server up.
//
// Usage: node --env-file=.env.local tools/db/run-migrations.mjs

import { neon } from '@neondatabase/serverless';
import fs from 'node:fs/promises';
import path from 'node:path';

const sql = neon(process.env.DATABASE_URL);
const MIGRATIONS_DIR = path.join(process.cwd(), 'lib', 'db', 'migrations');

await sql`
  CREATE TABLE IF NOT EXISTS _migrations (
    filename    TEXT PRIMARY KEY,
    applied_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )
`;

const applied = new Set(
  (await sql`SELECT filename FROM _migrations`).map((r) => r.filename),
);

const files = (await fs.readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();

for (const file of files) {
  if (applied.has(file)) {
    console.log(`skip  ${file}`);
    continue;
  }
  const text = await fs.readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
  const stmts = text
    .split('\n')
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);

  console.log(`apply ${file} (${stmts.length} statements)`);
  for (const stmt of stmts) {
    await sql(stmt);
  }
  await sql`INSERT INTO _migrations (filename) VALUES (${file})`;
  console.log(`  ok`);
}

console.log('done.');
