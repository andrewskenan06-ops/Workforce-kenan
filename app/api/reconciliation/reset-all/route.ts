// /api/reconciliation/reset-all — NUCLEAR reset across the entire
// bank reconciliation subsystem. Wipes every bank_statement_transactions
// row, resets every Plaid Item cursor, clears every persistent
// group-match link.
//
// Does NOT touch:
//   - NetSuite mirror (bank_cc_transactions, general_ledger)
//   - Baselines (bank_account_balances)
//   - Rules (reconciliation_rules)
//   - Plaid credentials (plaid_items access tokens + account mappings)
//
// Requires { confirm: "RESET EVERYTHING" } to execute.
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export async function POST(request: NextRequest) {
  const startTime = Date.now();
  try {
    const body = await request.json();
    if (body?.confirm !== 'RESET EVERYTHING') {
      return NextResponse.json({
        success: false,
        error: 'Confirm token missing. Pass { confirm: "RESET EVERYTHING" } to execute.',
      }, { status: 400 });
    }

    const ledger = await pool.query(`DELETE FROM bank_statement_transactions`);
    let cursorsReset = 0;
    try {
      const r = await pool.query(
        `UPDATE plaid_items
         SET cursor = NULL, last_sync_at = NULL, last_error = NULL, updated_at = NOW()`
      );
      cursorsReset = r.rowCount || 0;
    } catch { /* table may not exist */ }
    let groupsCleared = 0;
    try {
      const r = await pool.query(`DELETE FROM reconciliation_group_matches`);
      groupsCleared = r.rowCount || 0;
    } catch { /* table may not exist */ }

    return NextResponse.json({
      success: true,
      ledger_rows_deleted: ledger.rowCount || 0,
      plaid_cursors_reset: cursorsReset,
      group_matches_cleared: groupsCleared,
      next_step: 'Map every Plaid sub-account to an NS account in the Setup drawer, then click Pull Latest & Match on each account.',
      executionTimeMs: Date.now() - startTime,
    });
  } catch (err: unknown) {
    console.error('[reset-all]', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
