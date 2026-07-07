// /api/reconciliation/classic-clear
//
// POST { account, cleared_ns_ids: string[], uncleared_ns_ids: string[], statement_id?: number }
//
// Persists per-NS-entry cleared state from the classic reconcile
// page. Stamps bank_cc_transactions.cleared ('Yes' / null), and if
// a statement_id is supplied, tags reconcile_batch so we can
// reverse the batch on statement reopen.
//
// This endpoint mirrors the NetSuite "Save" button: send the full
// delta in one call rather than per-checkbox. Idempotent — re-sending
// the same set is a no-op.
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const account = String(body.account || '');
    const clearedIds: string[] = Array.isArray(body.cleared_ns_ids)
      ? body.cleared_ns_ids.map(String).filter(Boolean)
      : [];
    const unclearedIds: string[] = Array.isArray(body.uncleared_ns_ids)
      ? body.uncleared_ns_ids.map(String).filter(Boolean)
      : [];
    const statementId = body.statement_id ? Number(body.statement_id) : null;

    if (!account) {
      return NextResponse.json({ success: false, error: 'account required' }, { status: 400 });
    }
    if (clearedIds.length === 0 && unclearedIds.length === 0) {
      return NextResponse.json({ success: true, cleared: 0, uncleared: 0, note: 'nothing to do' });
    }

    const batchTag = statementId ? `classic:${statementId}:${Date.now()}` : `classic:adhoc:${Date.now()}`;
    const todayIso = new Date().toISOString().slice(0, 10);

    let clearedCount = 0;
    let unclearedCount = 0;

    if (clearedIds.length > 0) {
      const res = await pool.query(
        `UPDATE bank_cc_transactions
            SET cleared = 'Yes',
                reconcile_batch = $2,
                reconcile_date = $3,
                updated_at = NOW()
          WHERE account ILIKE $1
            AND netsuite_internal_id = ANY($4::text[])`,
        [account, batchTag, todayIso, clearedIds]
      );
      clearedCount = res.rowCount || 0;
    }

    if (unclearedIds.length > 0) {
      // Defensive: only clear flags we set ourselves (reconcile_batch
      // starts with 'classic:'). Don't blow away NS-imported 'Yes'
      // values that came from a real prior reconcile.
      const res = await pool.query(
        `UPDATE bank_cc_transactions
            SET cleared = NULL,
                reconcile_batch = NULL,
                reconcile_date = NULL,
                updated_at = NOW()
          WHERE account ILIKE $1
            AND netsuite_internal_id = ANY($2::text[])
            AND (reconcile_batch LIKE 'classic:%' OR reconcile_batch IS NULL)`,
        [account, unclearedIds]
      );
      unclearedCount = res.rowCount || 0;
    }

    return NextResponse.json({
      success: true,
      cleared: clearedCount,
      uncleared: unclearedCount,
      batch_tag: batchTag,
    });
  } catch (err) {
    console.error('[classic-clear] error:', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
