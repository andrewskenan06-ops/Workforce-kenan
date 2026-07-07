// /api/reconciliation/match-group — apply a many-to-many group match.
//
// Takes a set of bank rows (by FITID or row_hash) and a set of NS row
// internal_ids and:
//   1. Marks every NS row as 'matched' in NetSuite (custbody_matched=T)
//   2. Stamps every bank row in bank_statement_transactions with
//      status='matched_group' + cross-references in notes so re-uploads
//      know they're handled.
//
// Useful for: one bank deposit = N NS deposits, OR N bank fees = one NS
// JE — any case the 1-to-1 matcher can't handle natively.
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';
import { markReconciled } from '@/lib/po-verification/netsuite-client';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

// Persistent N-to-M match table. Source of truth for group matches —
// decoupled from NetSuite's custbody_matched flag so NS role/permission
// issues, field rewrites, or live-fetch quirks can't silently undo a
// match on our side. Every time /match runs, it joins against this
// table to filter out NS rows that are already group-matched, and to
// mark their paired bank rows as matched in the results.
const GROUP_MATCH_SETUP_SQL = `
CREATE TABLE IF NOT EXISTS reconciliation_group_matches (
  id              SERIAL PRIMARY KEY,
  group_label     TEXT NOT NULL,
  bank_account    TEXT NOT NULL,
  /** FITIDs (OFX/Plaid) and row_hashes (CSV) of the bank rows in the
   *  group. Null entries tolerated so the UI can pass either form. */
  bank_fitids     TEXT[] NOT NULL DEFAULT '{}',
  bank_row_hashes TEXT[] NOT NULL DEFAULT '{}',
  ns_internal_ids TEXT[] NOT NULL,
  total_amount    NUMERIC(14,2),
  /** Flip to false to "unlink" without deleting (audit trail). */
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ns_marked_ok    BOOLEAN NOT NULL DEFAULT FALSE,
  ns_errors       TEXT
);
CREATE INDEX IF NOT EXISTS idx_rgm_account ON reconciliation_group_matches (bank_account, active);
`;

async function ensureGroupMatchSchema(): Promise<void> {
  await pool.query(GROUP_MATCH_SETUP_SQL);
}

interface BankRowRef {
  fitid?: string;
  row_hash?: string;
}

export async function POST(request: NextRequest) {
  const startTime = Date.now();
  try {
    await ensureGroupMatchSchema();
    const body = await request.json();
    const {
      bank_account,
      bank_rows,
      ns_internal_ids,
      group_label,
    } = body as {
      bank_account?: string;
      bank_rows?: BankRowRef[];
      ns_internal_ids?: string[];
      group_label?: string;
    };

    if (!bank_account) {
      return NextResponse.json({ success: false, error: 'bank_account required' }, { status: 400 });
    }
    if (!Array.isArray(bank_rows) || bank_rows.length === 0) {
      return NextResponse.json({ success: false, error: 'bank_rows[] required' }, { status: 400 });
    }
    if (!Array.isArray(ns_internal_ids) || ns_internal_ids.length === 0) {
      return NextResponse.json({ success: false, error: 'ns_internal_ids[] required' }, { status: 400 });
    }

    const label = group_label || `group-${Date.now()}`;
    const noteSuffix = `Group match (${label}) ↔ NS: ${ns_internal_ids.join(', ')}`;

    // Stamp every bank row in the group
    let stampedBank = 0;
    for (const ref of bank_rows) {
      try {
        if (ref.fitid) {
          await pool.query(
            `UPDATE bank_statement_transactions
             SET status = 'matched_group',
                 matched_at = NOW(),
                 last_seen_at = NOW(),
                 notes = COALESCE(notes || E'\\n', '') || $3
             WHERE bank_account = $1 AND fitid = $2`,
            [bank_account, ref.fitid, noteSuffix]
          );
          stampedBank++;
        } else if (ref.row_hash) {
          await pool.query(
            `UPDATE bank_statement_transactions
             SET status = 'matched_group',
                 matched_at = NOW(),
                 last_seen_at = NOW(),
                 notes = COALESCE(notes || E'\\n', '') || $3
             WHERE bank_account = $1 AND row_hash = $2 AND fitid IS NULL`,
            [bank_account, ref.row_hash, noteSuffix]
          );
          stampedBank++;
        }
      } catch (e) {
        console.error('[match-group] bank row stamp failed (non-fatal):', e);
      }
    }

    // Mark every NS row as matched
    let markedNs = 0;
    let nsErrors: unknown[] = [];
    try {
      const res = await markReconciled({
        transaction_ids: ns_internal_ids,
        mark_type: 'matched',
        batch_name: label,
      });
      if (res.success) {
        markedNs = res.updated || 0;
        nsErrors = res.errors || [];
      } else {
        nsErrors = [res.error || 'unknown'];
      }
    } catch (e) {
      console.error('[match-group] markReconciled failed:', e);
      nsErrors = [e instanceof Error ? e.message : String(e)];
    }

    // Persist the group link on OUR side so future /match runs
    // respect it even if NS loses the custbody_matched flag. This is
    // the durable source of truth; markReconciled is best-effort.
    const bankFitids = bank_rows.filter(r => r.fitid).map(r => r.fitid!);
    const bankRowHashes = bank_rows.filter(r => !r.fitid && r.row_hash).map(r => r.row_hash!);
    const totalAmount = null; // filled in later if needed; UI already knows
    try {
      await pool.query(
        `INSERT INTO reconciliation_group_matches (
           group_label, bank_account,
           bank_fitids, bank_row_hashes, ns_internal_ids,
           total_amount, ns_marked_ok, ns_errors
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          label,
          bank_account,
          bankFitids,
          bankRowHashes,
          ns_internal_ids,
          totalAmount,
          nsErrors.length === 0,
          nsErrors.length ? JSON.stringify(nsErrors) : null,
        ]
      );
    } catch (e) {
      console.error('[match-group] persist group row failed (non-fatal):', e);
    }

    return NextResponse.json({
      success: true,
      group_label: label,
      stamped_bank: stampedBank,
      marked_ns: markedNs,
      ns_errors: nsErrors,
      executionTimeMs: Date.now() - startTime,
    });
  } catch (err: unknown) {
    console.error('[match-group error]', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
