// /api/reconciliation/statements
//
// GET ?bank_account=...                → list statements for an account
// POST { bank_account, period_end, ending_balance, period_start?, plaid_statement_id?, notes? }
//                                        → create a new statement period
//
// Statements drive the reconcile-by-month workflow. Once a statement
// is created with status='open', the bank-rec page can narrow to the
// period and the user reconciles to the ending_balance. When done
// they POST to /statements/[id]/reconcile to lock it.
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const bankAccount = searchParams.get('bank_account') || '';
  if (!bankAccount) {
    return NextResponse.json({ success: false, error: 'bank_account required' }, { status: 400 });
  }
  const { rows } = await pool.query(
    `SELECT id, bank_account,
            to_char(period_start, 'YYYY-MM-DD') as period_start,
            to_char(period_end, 'YYYY-MM-DD') as period_end,
            ending_balance::float as ending_balance,
            status, notes, plaid_statement_id,
            extracted_data,
            to_char(reconciled_at, 'YYYY-MM-DD HH24:MI') as reconciled_at,
            reconciled_by,
            to_char(created_at, 'YYYY-MM-DD HH24:MI') as created_at
     FROM reconciliation_statements
     WHERE bank_account = $1
     ORDER BY period_end DESC`,
    [bankAccount]
  );
  return NextResponse.json({ success: true, statements: rows, count: rows.length });
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const bank_account = String(body.bank_account || '');
    const period_end = body.period_end ? String(body.period_end) : '';
    const ending_balance = Number(body.ending_balance);
    const period_start = body.period_start ? String(body.period_start) : null;
    const plaid_statement_id = body.plaid_statement_id ? String(body.plaid_statement_id) : null;
    const notes = body.notes ? String(body.notes) : null;

    if (!bank_account) return NextResponse.json({ success: false, error: 'bank_account required' }, { status: 400 });
    if (!period_end)   return NextResponse.json({ success: false, error: 'period_end (YYYY-MM-DD) required' }, { status: 400 });
    if (!Number.isFinite(ending_balance)) {
      return NextResponse.json({ success: false, error: 'ending_balance required (numeric)' }, { status: 400 });
    }

    // Auto-compute period_start from the previous reconciled
    // statement's period_end (+1 day), if available. Otherwise leave
    // null and the UI can show all rows up to period_end.
    let effectivePeriodStart: string | null = period_start;
    if (!effectivePeriodStart) {
      const { rows: prior } = await pool.query<{ period_end: string }>(
        `SELECT to_char(period_end + INTERVAL '1 day', 'YYYY-MM-DD') as period_end
         FROM reconciliation_statements
         WHERE bank_account = $1 AND status = 'reconciled' AND period_end < $2::date
         ORDER BY period_end DESC LIMIT 1`,
        [bank_account, period_end]
      );
      if (prior[0]) effectivePeriodStart = prior[0].period_end;
    }

    // tenant_id falls back to migration 047's DEFAULT (CLS) until the
    // app code is updated in Phase 2 to pass it explicitly.
    const { rows } = await pool.query(
      `INSERT INTO reconciliation_statements
        (bank_account, period_start, period_end, ending_balance,
         plaid_statement_id, notes, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'open')
       ON CONFLICT (tenant_id, bank_account, period_end) DO UPDATE SET
         ending_balance = EXCLUDED.ending_balance,
         period_start = COALESCE(EXCLUDED.period_start, reconciliation_statements.period_start),
         plaid_statement_id = COALESCE(EXCLUDED.plaid_statement_id, reconciliation_statements.plaid_statement_id),
         notes = COALESCE(EXCLUDED.notes, reconciliation_statements.notes),
         updated_at = NOW()
       RETURNING id, bank_account,
                 to_char(period_start, 'YYYY-MM-DD') as period_start,
                 to_char(period_end, 'YYYY-MM-DD') as period_end,
                 ending_balance::float as ending_balance,
                 status`,
      [bank_account, effectivePeriodStart, period_end, ending_balance, plaid_statement_id, notes]
    );

    return NextResponse.json({ success: true, statement: rows[0] });
  } catch (err) {
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
