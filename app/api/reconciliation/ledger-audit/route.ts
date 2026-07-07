// /api/reconciliation/ledger-audit — groups bank_statement_transactions
// for a given bank_account label by (source_format, source_filename)
// so the user can see exactly which uploads / syncs fed the account,
// with counts and dollar totals. When an account looks like it has
// mixed data, this panel reveals whether the pollution came from a
// mis-targeted OFX upload, a stale Plaid sync, etc.
//
// Response shape:
//   { account, count, sources: [{ source_format, source_filename,
//     row_count, total_amount, first_posted, last_posted }] }
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export async function GET(request: NextRequest) {
  const startTime = Date.now();
  try {
    const { searchParams } = new URL(request.url);
    const account = searchParams.get('account');
    if (!account) {
      return NextResponse.json({ success: false, error: 'account required' }, { status: 400 });
    }

    const { rows } = await pool.query<{
      source_format: string | null;
      source_filename: string | null;
      row_count: string;
      total_amount: string;
      first_posted: string | null;
      last_posted: string | null;
    }>(
      `SELECT
         COALESCE(source_format, '(null)')   as source_format,
         COALESCE(source_filename, '(null)') as source_filename,
         COUNT(*)::text                       as row_count,
         SUM(amount)::text                    as total_amount,
         to_char(MIN(posted_date), 'YYYY-MM-DD') as first_posted,
         to_char(MAX(posted_date), 'YYYY-MM-DD') as last_posted
       FROM bank_statement_transactions
       WHERE bank_account = $1
       GROUP BY source_format, source_filename
       ORDER BY COUNT(*) DESC`,
      [account]
    );

    const sources = rows.map(r => ({
      source_format: r.source_format === '(null)' ? null : r.source_format,
      source_filename: r.source_filename === '(null)' ? null : r.source_filename,
      row_count: parseInt(r.row_count, 10),
      total_amount: parseFloat(r.total_amount) || 0,
      first_posted: r.first_posted,
      last_posted: r.last_posted,
    }));

    return NextResponse.json({
      success: true,
      account,
      count: sources.length,
      total_rows: sources.reduce((s, r) => s + r.row_count, 0),
      sources,
      executionTimeMs: Date.now() - startTime,
    });
  } catch (err: unknown) {
    console.error('[ledger-audit]', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
