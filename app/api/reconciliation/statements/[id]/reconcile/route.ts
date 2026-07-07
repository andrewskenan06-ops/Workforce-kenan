// /api/reconciliation/statements/[id]/reconcile
//
// POST                  → mark a statement reconciled. Locks every
//                         non-skipped bank row whose posted_date is
//                         within the statement period by setting
//                         reconciled_statement_id = this statement and
//                         status='reconciled'. Hides them from default
//                         unmatched/matched views from now on.
//                         The statement's ending_balance becomes the
//                         next baseline.
//
// POST ?reopen=true    → reverse: status back to 'open', clear
//                         reconciled_statement_id on every row that
//                         pointed at this statement. Used when a fix
//                         is needed after the fact.
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const statementId = Number(id);
    if (!Number.isFinite(statementId)) {
      return NextResponse.json({ success: false, error: 'invalid statement id' }, { status: 400 });
    }

    const { searchParams } = new URL(request.url);
    const reopen = searchParams.get('reopen') === 'true';

    // Load the statement so we know which rows to lock/unlock.
    const { rows: stmts } = await pool.query<{
      id: number;
      bank_account: string;
      period_start: string | null;
      period_end: string;
      ending_balance: string;
      status: string;
    }>(
      `SELECT id, bank_account,
              to_char(period_start, 'YYYY-MM-DD') as period_start,
              to_char(period_end, 'YYYY-MM-DD') as period_end,
              ending_balance::text, status
       FROM reconciliation_statements
       WHERE id = $1`,
      [statementId]
    );
    const stmt = stmts[0];
    if (!stmt) {
      return NextResponse.json({ success: false, error: 'statement not found' }, { status: 404 });
    }

    if (reopen) {
      if (stmt.status !== 'reconciled') {
        return NextResponse.json({ success: false, error: 'statement is not reconciled' }, { status: 400 });
      }
      // Unlock rows.
      const { rowCount: unlocked } = await pool.query(
        `UPDATE bank_statement_transactions
         SET reconciled_statement_id = NULL,
             status = CASE WHEN matched_ns_id IS NOT NULL OR created_ns_id IS NOT NULL
                            THEN 'matched' ELSE 'new' END
         WHERE reconciled_statement_id = $1`,
        [statementId]
      );
      // Mark statement open.
      await pool.query(
        `UPDATE reconciliation_statements
         SET status = 'open', reconciled_at = NULL, reconciled_by = NULL, updated_at = NOW()
         WHERE id = $1`,
        [statementId]
      );
      return NextResponse.json({ success: true, action: 'reopened', rows_unlocked: unlocked });
    }

    // ── Reconcile path ──
    if (stmt.status === 'reconciled') {
      return NextResponse.json({ success: false, error: 'already reconciled' }, { status: 400 });
    }

    // Lock every non-skipped row in the statement window.
    // period_start may be null (first statement ever) — in that case
    // include everything up to period_end.
    const lockRes = stmt.period_start
      ? await pool.query(
          `UPDATE bank_statement_transactions
           SET reconciled_statement_id = $1, status = 'reconciled'
           WHERE bank_account = $2
             AND posted_date BETWEEN $3::date AND $4::date
             AND status NOT IN ('skip', 'reconciled')
           RETURNING id`,
          [statementId, stmt.bank_account, stmt.period_start, stmt.period_end]
        )
      : await pool.query(
          `UPDATE bank_statement_transactions
           SET reconciled_statement_id = $1, status = 'reconciled'
           WHERE bank_account = $2
             AND posted_date <= $3::date
             AND status NOT IN ('skip', 'reconciled')
           RETURNING id`,
          [statementId, stmt.bank_account, stmt.period_end]
        );

    await pool.query(
      `UPDATE reconciliation_statements
       SET status = 'reconciled', reconciled_at = NOW(), updated_at = NOW()
       WHERE id = $1`,
      [statementId]
    );

    // Also advance the baseline so the rest of the page treats this
    // ending balance as the new starting point. bank_account_balances
    // has an `is_baseline` boolean.
    try {
      await pool.query(
        `INSERT INTO bank_account_balances (account_name, as_of_date, statement_balance, is_baseline, notes)
         VALUES ($1, $2::date, $3::numeric, TRUE, $4)
         ON CONFLICT (account_name, as_of_date) DO UPDATE SET
           statement_balance = EXCLUDED.statement_balance,
           is_baseline = TRUE,
           notes = EXCLUDED.notes`,
        [stmt.bank_account, stmt.period_end, stmt.ending_balance, `Set by statement reconcile (stmt id ${statementId})`]
      );
    } catch (e) {
      // Non-fatal — the statement is already locked; baseline update
      // is best-effort.
      console.error('[statement reconcile] baseline update non-fatal:', e);
    }

    return NextResponse.json({
      success: true,
      action: 'reconciled',
      rows_locked: lockRes.rowCount,
      new_baseline_date: stmt.period_end,
      new_baseline_balance: parseFloat(stmt.ending_balance),
    });
  } catch (err) {
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
