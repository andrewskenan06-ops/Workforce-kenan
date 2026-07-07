// Run and inspect database migrations.
//
// GET  → list applied migrations
// POST → run any pending migrations in lib/db/migrations/
//
// Owner only. The first time this is hit on a fresh database, it will
// create the _migrations tracking table and apply 001_tenant_foundation.sql.

import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { runMigrations } from '@/lib/db/migrate';
import { sql } from '@/lib/db';

// Migration runner uses fs/promises — must run on Node, not Edge.
export const runtime = 'nodejs';

export async function GET() {
  const session = await getSession();
  if (!session || session.role !== 'owner') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  await sql`
    CREATE TABLE IF NOT EXISTS _migrations (
      filename    TEXT PRIMARY KEY,
      applied_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  const rows = (await sql`SELECT filename, applied_at FROM _migrations ORDER BY filename`) as Array<{
    filename: string;
    applied_at: string;
  }>;
  return NextResponse.json({ applied: rows });
}

export async function POST() {
  const session = await getSession();
  if (!session || session.role !== 'owner') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const result = await runMigrations();
    const status = result.failed ? 500 : 200;
    return NextResponse.json(result, { status });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
