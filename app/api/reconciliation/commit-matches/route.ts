// /api/reconciliation/commit-matches — writes the link between each
// bank row and its matched NS record back to bank_statement_transactions.
//
// Why this route exists:
//   /match computes matches in-memory and returns them to the UI, but
//   the server-side ledger (bank_statement_transactions.matched_ns_id
//   etc.) stays NULL. The links only live in React state + localStorage.
//   That means if you close the tab, lose the snapshot, or hand the
//   account to a coworker, the reconciliation evaporates. This route
//   makes matches durable so the ledger becomes a true living record.
//
// Behavior:
//   - matches:   { fitid?|row_hash?, bank_account, ns_internal_id, ns_type,
//                  ns_date?, match_type?, confidence? } → sets status='matched',
//                  matched_ns_id, matched_ns_type, matched_at=NOW().
//   - unmatches: { fitid?|row_hash?, bank_account } → clears the link
//                  fields and flips status back to 'new'. Preserves
//                  `skip` / `manual_entered` / `matched_group` statuses
//                  (those aren't "matched via the match engine").
//
// Called automatically after every match run and from any per-row
// action that changes match state (manual match, unmatch, exclude).
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

interface MatchPayload {
  fitid?: string;
  row_hash?: string;
  bank_account: string;
  ns_internal_id: string;
  ns_type?: string;
  match_type?: string;
  confidence?: number;
}

interface UnmatchPayload {
  fitid?: string;
  row_hash?: string;
  bank_account: string;
}

export async function POST(request: NextRequest) {
  const startTime = Date.now();
  try {
    const body = await request.json();
    const matches: MatchPayload[] = Array.isArray(body.matches) ? body.matches : [];
    const unmatches: UnmatchPayload[] = Array.isArray(body.unmatches) ? body.unmatches : [];

    let committed = 0;
    let cleared = 0;
    const errors: string[] = [];

    // Apply unmatches first so if the same bank row is in both lists
    // (shouldn't happen but be defensive), the match "wins".
    for (const u of unmatches) {
      if (!u.bank_account) continue;
      try {
        if (u.fitid) {
          const res = await pool.query(
            `UPDATE bank_statement_transactions SET
               matched_ns_id = NULL,
               matched_ns_type = NULL,
               matched_at = NULL,
               status = CASE
                 WHEN status IN ('skip','manual_entered','matched_group') THEN status
                 ELSE 'new'
               END,
               last_seen_at = NOW()
             WHERE bank_account = $1 AND fitid = $2`,
            [u.bank_account, u.fitid]
          );
          cleared += res.rowCount || 0;
        } else if (u.row_hash) {
          const res = await pool.query(
            `UPDATE bank_statement_transactions SET
               matched_ns_id = NULL,
               matched_ns_type = NULL,
               matched_at = NULL,
               status = CASE
                 WHEN status IN ('skip','manual_entered','matched_group') THEN status
                 ELSE 'new'
               END,
               last_seen_at = NOW()
             WHERE bank_account = $1 AND row_hash = $2 AND fitid IS NULL`,
            [u.bank_account, u.row_hash]
          );
          cleared += res.rowCount || 0;
        }
      } catch (e) {
        errors.push(`unmatch ${u.fitid || u.row_hash}: ${e instanceof Error ? e.message : 'err'}`);
      }
    }

    for (const m of matches) {
      if (!m.bank_account || !m.ns_internal_id) continue;
      try {
        if (m.fitid) {
          const res = await pool.query(
            `UPDATE bank_statement_transactions SET
               matched_ns_id = $3,
               matched_ns_type = $4,
               matched_at = NOW(),
               status = CASE
                 WHEN status IN ('skip','manual_entered','matched_group') THEN status
                 ELSE 'matched'
               END,
               last_seen_at = NOW()
             WHERE bank_account = $1 AND fitid = $2`,
            [m.bank_account, m.fitid, m.ns_internal_id, m.ns_type || null]
          );
          committed += res.rowCount || 0;
        } else if (m.row_hash) {
          const res = await pool.query(
            `UPDATE bank_statement_transactions SET
               matched_ns_id = $3,
               matched_ns_type = $4,
               matched_at = NOW(),
               status = CASE
                 WHEN status IN ('skip','manual_entered','matched_group') THEN status
                 ELSE 'matched'
               END,
               last_seen_at = NOW()
             WHERE bank_account = $1 AND row_hash = $2 AND fitid IS NULL`,
            [m.bank_account, m.row_hash, m.ns_internal_id, m.ns_type || null]
          );
          committed += res.rowCount || 0;
        }
      } catch (e) {
        errors.push(`match ${m.fitid || m.row_hash}: ${e instanceof Error ? e.message : 'err'}`);
      }
    }

    return NextResponse.json({
      success: true,
      committed,
      cleared,
      errors,
      executionTimeMs: Date.now() - startTime,
    });
  } catch (err: unknown) {
    console.error('[commit-matches]', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
