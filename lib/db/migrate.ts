// Migration runner — discovers .sql files in lib/db/migrations/, runs any
// not yet recorded in the _migrations tracking table, in filename order.
//
// Conventions (see playbook/patterns/database-migrations.md):
//  - Numbered, zero-padded filenames: 001_*.sql, 002_*.sql, ...
//  - Idempotent statements (CREATE TABLE IF NOT EXISTS, INSERT ... ON CONFLICT)
//  - No DROP TABLE without explicit user approval
//  - Never edit a migration after it has been applied — write a new one

import { neon } from '@neondatabase/serverless';
import fs from 'fs/promises';
import path from 'path';

export interface MigrationResult {
  applied: string[];
  skipped: string[];
  failed?: { file: string; error: string };
}

const MIGRATIONS_DIR = path.join(process.cwd(), 'lib', 'db', 'migrations');

export async function runMigrations(databaseUrl?: string): Promise<MigrationResult> {
  const sql = neon(databaseUrl ?? process.env.DATABASE_URL!);

  // Tracking table — created lazily on first run
  await sql`
    CREATE TABLE IF NOT EXISTS _migrations (
      filename    TEXT PRIMARY KEY,
      applied_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  const appliedRows = (await sql`SELECT filename FROM _migrations`) as Array<{ filename: string }>;
  const appliedSet = new Set(appliedRows.map((r) => r.filename));

  let files: string[] = [];
  try {
    files = (await fs.readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { applied: [], skipped: [] };
    }
    throw err;
  }

  const result: MigrationResult = { applied: [], skipped: [] };

  for (const file of files) {
    if (appliedSet.has(file)) {
      result.skipped.push(file);
      continue;
    }

    const sqlText = await fs.readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
    const statements = splitSqlStatements(sqlText);

    try {
      for (const stmt of statements) {
        if (stmt.trim()) await sql(stmt);
      }
      await sql`INSERT INTO _migrations (filename) VALUES (${file})`;
      result.applied.push(file);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      result.failed = { file, error: message };
      return result;
    }
  }

  return result;
}

// String-aware statement splitter.
// - Strips line comments (-- to end of line) and block comments (/* ... */).
// - Splits on `;` BUT ignores semicolons inside single-quoted strings
//   (including doubled '' escapes) and dollar-quoted strings ($tag$...$tag$).
// Sufficient for the DDL + INSERT + seed migrations we write. Still not a
// real SQL parser — DO blocks with $$...$$ work, but nested tags might not.
function splitSqlStatements(sqlText: string): string[] {
  // Strip block comments first (single-line for now — nested block comments
  // are rare in migrations).
  let text = sqlText.replace(/\/\*[\s\S]*?\*\//g, '');
  // Strip line comments
  text = text
    .split('\n')
    .map((line) => {
      // Only strip -- at the start of a trimmed line OR as trailing comment.
      // Simpler: drop everything from `--` to end of line, but only outside strings.
      // Since we don't yet know string state here, fall back to the looser rule:
      // drop entire lines that are comment-only, and leave trailing `-- ...`
      // alone (the string-aware parser below will ignore them inside strings).
      return line.trim().startsWith('--') ? '' : line;
    })
    .join('\n');

  const statements: string[] = [];
  let current = '';
  let i = 0;
  const n = text.length;

  // Parser state
  let inSingleQuote = false;
  let dollarTag: string | null = null; // e.g., '$$' or '$foo$'

  while (i < n) {
    const c = text[i];
    const c2 = i + 1 < n ? text[i + 1] : '';

    if (dollarTag) {
      // Inside a dollar-quoted string — look for the matching end tag.
      if (text.startsWith(dollarTag, i)) {
        current += dollarTag;
        i += dollarTag.length;
        dollarTag = null;
        continue;
      }
      current += c;
      i++;
      continue;
    }

    if (inSingleQuote) {
      current += c;
      i++;
      if (c === "'") {
        if (c2 === "'") {
          // Escaped single quote
          current += "'";
          i++;
        } else {
          inSingleQuote = false;
        }
      }
      continue;
    }

    // Not in any quote — check for quote openings or statement terminator.
    if (c === "'") {
      inSingleQuote = true;
      current += c;
      i++;
      continue;
    }
    if (c === '$') {
      // Dollar-quoted start: $tag$ where tag is an optional identifier
      const match = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(text.slice(i));
      if (match) {
        dollarTag = match[0];
        current += dollarTag;
        i += dollarTag.length;
        continue;
      }
    }
    if (c === '-' && c2 === '-') {
      // Inline comment — skip to end of line
      const nl = text.indexOf('\n', i);
      i = nl === -1 ? n : nl + 1;
      current += '\n';
      continue;
    }
    if (c === ';') {
      const trimmed = current.trim();
      if (trimmed.length > 0) statements.push(trimmed);
      current = '';
      i++;
      continue;
    }
    current += c;
    i++;
  }

  const tail = current.trim();
  if (tail.length > 0) statements.push(tail);
  return statements;
}
