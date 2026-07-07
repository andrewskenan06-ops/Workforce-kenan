// /api/reconciliation/skip-bank-row
//
// POST { bank_account, row_hash?, fitid?, unskip?: boolean, reason? }
//   → marks a bank row as 'skip' (hidden from unmatched lists) or
//     reverts it to 'new' when unskip=true. Use for duplicates, wash
//     transactions, or rows the user wants to set aside.
//
// Either row_hash OR fitid must be provided. The row_hash is stable
// for CSV/PDF rows; fitid for Plaid/OFX. Both work.
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const bank_account = String(body.bank_account || '');
    const row_hash = body.row_hash ? String(body.row_hash) : null;
    const fitid = body.fitid ? String(body.fitid) : null;
    const unskip = Boolean(body.unskip);
    const reason = body.reason ? String(body.reason) : null;

    if (!bank_account) {
      return NextResponse.json({ success: false, error: 'bank_account required' }, { status: 400 });
    }
    if (!row_hash && !fitid) {
      return NextResponse.json({ success: false, error: 'row_hash or fitid required' }, { status: 400 });
    }

    const newStatus = unskip ? 'new' : 'skip';
    // Match on whichever key was provided. Both indices are unique
    // per bank_account so we won't accidentally hit two rows.
    const updated = fitid
      ? await pool.query(
          `UPDATE bank_statement_transactions
           SET status = $1,
               notes = COALESCE($2, notes),
               last_seen_at = NOW()
           WHERE bank_account = $3 AND fitid = $4
           RETURNING id, status, posted_date::text, amount::float, description`,
          [newStatus, reason, bank_account, fitid]
        )
      : await pool.query(
          `UPDATE bank_statement_transactions
           SET status = $1,
               notes = COALESCE($2, notes),
               last_seen_at = NOW()
           WHERE bank_account = $3 AND row_hash = $4
           RETURNING id, status, posted_date::text, amount::float, description`,
          [newStatus, reason, bank_account, row_hash]
        );

    if (updated.rowCount === 0) {
      return NextResponse.json({ success: false, error: 'no bank row matched the given key' }, { status: 404 });
    }
    return NextResponse.json({
      success: true,
      updated: updated.rows[0],
      action: unskip ? 'unskipped' : 'skipped',
    });
  } catch (err) {
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
