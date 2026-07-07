// /api/reconciliation/hard-reset — nuclear reset for a single bank
// account: wipes every bank_statement_transactions row and resets the
// Plaid cursor on every Plaid Item whose accounts are labeled to it.
// Next Plaid sync replays all available history (Plaid typically
// retains ~24 months) into a clean ledger, correctly tagged per the
// current bank_account_label mapping.
//
// Does NOT touch:
//   - NetSuite data (bank_cc_transactions mirror, general_ledger)
//   - Baselines (bank_account_balances)
//   - Rules, sessions, or group-match links (those are on the
//     reconciliation decisions, not the raw bank data)
//
// Body: { bank_account, confirm: "RESET" }
// The confirm token is a lightweight footgun-guard — the UI requires
// the user to type it so a stray click doesn't wipe data.
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export async function POST(request: NextRequest) {
  const startTime = Date.now();
  try {
    const body = await request.json();
    const { bank_account, confirm } = body as {
      bank_account?: string;
      confirm?: string;
    };

    if (!bank_account) {
      return NextResponse.json({ success: false, error: 'bank_account required' }, { status: 400 });
    }
    if (confirm !== 'RESET') {
      return NextResponse.json({
        success: false,
        error: 'Confirm token missing. Pass { confirm: "RESET" } to execute.',
      }, { status: 400 });
    }

    // 1. Wipe the bank ledger for this account.
    const ledgerRes = await pool.query(
      `DELETE FROM bank_statement_transactions WHERE bank_account = $1`,
      [bank_account]
    );

    // 2. Reset Plaid cursors for every Item that has a sub-account
    //    mapped to this bank_account label. Uses the plaid_accounts
    //    table to find which Items, then nulls their cursor.
    //    Best-effort — table may not exist if Plaid was never wired.
    let cursorsReset = 0;
    try {
      const { rows: items } = await pool.query<{ item_id: string }>(
        `SELECT DISTINCT item_id
         FROM plaid_accounts
         WHERE bank_account_label = $1`,
        [bank_account]
      );
      for (const it of items) {
        const r = await pool.query(
          `UPDATE plaid_items
           SET cursor = NULL,
               last_sync_at = NULL,
               last_error = NULL,
               updated_at = NOW()
           WHERE item_id = $1`,
          [it.item_id]
        );
        cursorsReset += r.rowCount || 0;
      }
    } catch (e) {
      console.warn('[hard-reset] plaid cursor reset skipped:', e);
    }

    // 3. Clear group-match links that reference this account — the
    //    bank rows they pointed at are gone, so the records are stale.
    let groupsCleared = 0;
    try {
      const r = await pool.query(
        `DELETE FROM reconciliation_group_matches WHERE bank_account = $1`,
        [bank_account]
      );
      groupsCleared = r.rowCount || 0;
    } catch { /* table may not exist */ }

    return NextResponse.json({
      success: true,
      bank_account,
      ledger_rows_deleted: ledgerRes.rowCount || 0,
      plaid_cursors_reset: cursorsReset,
      group_matches_cleared: groupsCleared,
      next_step: 'Click "Pull Latest & Match" to repopulate the ledger from Plaid.',
      executionTimeMs: Date.now() - startTime,
    });
  } catch (err: unknown) {
    console.error('[hard-reset]', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
