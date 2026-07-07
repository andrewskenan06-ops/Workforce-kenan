// /api/reconciliation/ns-skip — per-account list of NS rows the user
// has marked "don't show me this as an orphan again." Common reasons:
//   - NS row is pre-baseline and shouldn't be matched against
//     current-period bank activity
//   - NS row has been voided / reversed in NS but wasn't removed
//     cleanly, so /match still surfaces it
//   - NS row is intentionally outstanding (e.g. held check) and
//     doesn't belong in THIS reconciliation's orphan view
//
// Skips are durable (survive re-uploads, re-syncs, tab close) and
// visible via GET so the user can audit and undo. /match filters
// outstanding NS rows against this table so skipped rows stay out
// of the orphan list.
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const SETUP_SQL = `
CREATE TABLE IF NOT EXISTS reconciliation_ns_skips (
  id                   SERIAL PRIMARY KEY,
  account_name         TEXT NOT NULL,
  ns_internal_id       TEXT NOT NULL,
  ns_type              TEXT,
  ns_document_number   TEXT,
  ns_trandate          TEXT,
  ns_amount            NUMERIC(14,2),
  reason               TEXT,
  skipped_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  skipped_by           TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_ns_skip_unique
  ON reconciliation_ns_skips (account_name, ns_internal_id);
CREATE INDEX IF NOT EXISTS idx_ns_skip_account
  ON reconciliation_ns_skips (account_name);
`;

/**
 * Shared helper — /match imports this to filter outstanding NS rows
 * without its own SQL. Returns a Set for O(1) membership checks.
 */
export async function loadSkippedNsIds(account: string): Promise<Set<string>> {
  try {
    await pool.query(SETUP_SQL);
    const { rows } = await pool.query<{ ns_internal_id: string }>(
      `SELECT ns_internal_id FROM reconciliation_ns_skips WHERE account_name = $1`,
      [account]
    );
    return new Set(rows.map(r => r.ns_internal_id));
  } catch (e) {
    console.error('[ns-skip.loadSkippedNsIds]', e);
    return new Set();
  }
}

export async function GET(request: NextRequest) {
  try {
    await pool.query(SETUP_SQL);
    const { searchParams } = new URL(request.url);
    const account = searchParams.get('account');
    if (!account) {
      return NextResponse.json({ success: false, error: 'account required' }, { status: 400 });
    }
    const { rows } = await pool.query(
      `SELECT id, ns_internal_id, ns_type, ns_document_number,
              ns_trandate, ns_amount, reason, skipped_at, skipped_by
       FROM reconciliation_ns_skips
       WHERE account_name = $1
       ORDER BY skipped_at DESC`,
      [account]
    );
    return NextResponse.json({ success: true, account, count: rows.length, skips: rows });
  } catch (err: unknown) {
    console.error('[ns-skip GET]', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    await pool.query(SETUP_SQL);
    const body = await request.json();
    const { account, ns_internal_id, ns_type, ns_document_number, ns_trandate, ns_amount, reason, skipped_by } = body;
    if (!account || !ns_internal_id) {
      return NextResponse.json({ success: false, error: 'account + ns_internal_id required' }, { status: 400 });
    }
    await pool.query(
      `INSERT INTO reconciliation_ns_skips (
         account_name, ns_internal_id, ns_type, ns_document_number,
         ns_trandate, ns_amount, reason, skipped_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (account_name, ns_internal_id) DO UPDATE SET
         reason = COALESCE(EXCLUDED.reason, reconciliation_ns_skips.reason),
         skipped_at = NOW(),
         skipped_by = COALESCE(EXCLUDED.skipped_by, reconciliation_ns_skips.skipped_by)`,
      [account, ns_internal_id, ns_type || null, ns_document_number || null,
        ns_trandate || null, ns_amount ?? null, reason || null, skipped_by || null]
    );
    return NextResponse.json({ success: true, account, ns_internal_id });
  } catch (err: unknown) {
    console.error('[ns-skip POST]', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    await pool.query(SETUP_SQL);
    const { searchParams } = new URL(request.url);
    const account = searchParams.get('account');
    const nsId = searchParams.get('ns_internal_id');
    const all = searchParams.get('all') === '1';
    if (!account) {
      return NextResponse.json({ success: false, error: 'account required' }, { status: 400 });
    }
    let result;
    if (all) {
      result = await pool.query(
        `DELETE FROM reconciliation_ns_skips WHERE account_name = $1`,
        [account]
      );
    } else {
      if (!nsId) {
        return NextResponse.json({
          success: false,
          error: 'ns_internal_id required unless all=1',
        }, { status: 400 });
      }
      result = await pool.query(
        `DELETE FROM reconciliation_ns_skips
         WHERE account_name = $1 AND ns_internal_id = $2`,
        [account, nsId]
      );
    }
    return NextResponse.json({ success: true, deleted: result.rowCount || 0 });
  } catch (err: unknown) {
    console.error('[ns-skip DELETE]', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
