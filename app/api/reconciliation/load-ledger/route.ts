// /api/reconciliation/load-ledger — read the persistent bank ledger
// for a given bank_account and return rows in the same shape as the
// /parse endpoint's enriched ParsedTransaction[]. Lets the UI treat a
// Plaid-synced account (or any historical upload) identically to a
// just-uploaded statement: pass into /match, render in the table, run
// rules, tie out.
//
// Query params:
//   account=<bank_account label>   required — bank_statement_transactions.bank_account
//   from=YYYY-MM-DD                optional — default: baseline.as_of_date if set, else 90d ago
//   to=YYYY-MM-DD                  optional — default: today
//   status=new|matched|all         optional — default: all rows in range
//   include_post_baseline_only=1   optional — if 1, clamp `from` to max(from, baseline.as_of_date + 1)
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

function todayYmd(): string {
  return new Date().toISOString().slice(0, 10);
}

function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
}

export async function GET(request: NextRequest) {
  const startTime = Date.now();
  try {
    const { searchParams } = new URL(request.url);
    const account = searchParams.get('account');
    if (!account) {
      return NextResponse.json({ success: false, error: 'account required' }, { status: 400 });
    }

    let from = searchParams.get('from') || '';
    const to = searchParams.get('to') || todayYmd();
    const status = searchParams.get('status') || '';
    const postBaselineOnly = searchParams.get('include_post_baseline_only') === '1';
    // By default exclude rows the user dismissed (status='skip') and
    // rows locked by a reconciled statement (status='reconciled'). The
    // UI can pass `include_dismissed=1` to bring them back for review.
    const includeDismissed = searchParams.get('include_dismissed') === '1';
    // Optional source filter, comma-separated (e.g. "plaid" or
    // "plaid,ofx"). v2 defaults to Plaid-only so legacy OFX pollution
    // doesn't leak into the match view.
    const sourceRaw = searchParams.get('source') || '';
    const sources = sourceRaw.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);

    // Pull baseline cutoff (if any) to clamp the from date when asked.
    // Baselines live in bank_account_balances with is_baseline=true.
    let baselineDate: string | null = null;
    try {
      const { rows: bl } = await pool.query<{ as_of_date: string }>(
        `SELECT to_char(as_of_date, 'YYYY-MM-DD') as as_of_date
         FROM bank_account_balances
         WHERE account_name = $1 AND is_baseline = TRUE
         ORDER BY as_of_date DESC
         LIMIT 1`,
        [account]
      );
      if (bl[0]) baselineDate = bl[0].as_of_date;
    } catch { /* table may not exist yet — fine */ }

    if (!from) {
      from = baselineDate || daysAgo(90);
    }
    if (postBaselineOnly && baselineDate) {
      const baselineNext = new Date(baselineDate);
      baselineNext.setDate(baselineNext.getDate() + 1);
      const clamp = baselineNext.toISOString().slice(0, 10);
      if (clamp > from) from = clamp;
    }

    const params: (string | string[] | null)[] = [account, from, to];
    let whereStatus = '';
    if (status && status !== 'all') {
      whereStatus = ` AND status = $${params.length + 1}`;
      params.push(status);
    } else if (!includeDismissed) {
      // Default: hide dismissed + reconciled rows. They live in the
      // ledger (audit trail) but shouldn't clutter the working view.
      whereStatus = ` AND status NOT IN ('skip', 'reconciled')`;
    }
    let whereSource = '';
    if (sources.length) {
      whereSource = ` AND LOWER(source_format) = ANY($${params.length + 1}::text[])`;
      params.push(sources);
    }

    const { rows } = await pool.query<{
      id: number;
      fitid: string | null;
      row_hash: string | null;
      posted_date: string;
      amount: string;
      description: string;
      reference: string | null;
      trn_type: string | null;
      balance: string | null;
      status: string;
      matched_ns_id: string | null;
      matched_ns_type: string | null;
      created_ns_type: string | null;
      created_ns_id: string | null;
      created_ns_tranid: string | null;
      source_format: string | null;
      source_filename: string | null;
    }>(
      `SELECT id,
              fitid,
              row_hash,
              to_char(posted_date, 'YYYY-MM-DD') as posted_date,
              amount::text,
              description,
              reference,
              trn_type,
              balance::text,
              status,
              matched_ns_id,
              matched_ns_type,
              created_ns_type,
              created_ns_id,
              created_ns_tranid,
              source_format,
              source_filename
       FROM bank_statement_transactions
       WHERE bank_account = $1
         AND posted_date >= $2::date
         AND posted_date <= $3::date
         ${whereStatus}
         ${whereSource}
       ORDER BY posted_date, id`,
      params
    );

    const transactions = rows.map(r => ({
      date: r.posted_date,
      amount: parseFloat(r.amount),
      description: r.description || '',
      reference: r.reference || '',
      type: r.trn_type || '',
      balance: r.balance != null ? parseFloat(r.balance) : null,
      fitid: r.fitid || undefined,
      // Pre-stamp suggested_kind from trn_type + amount so the Create
      // modal lands on the right tab without a second call.
      suggested_kind: r.trn_type && /CHECK/i.test(r.trn_type)
        ? 'check'
        : parseFloat(r.amount) < 0 ? 'check' : 'deposit' as 'check' | 'bill_payment' | 'deposit',
      persisted_status: r.status,
      persisted_ns_id: r.matched_ns_id,
      persisted_created_ns_type: r.created_ns_type,
      persisted_created_ns_id: r.created_ns_id,
      persisted_created_ns_tranid: r.created_ns_tranid,
      source_format: r.source_format,
      source_filename: r.source_filename,
    }));

    return NextResponse.json({
      success: true,
      account,
      from,
      to,
      status: status || 'all',
      baseline_as_of: baselineDate,
      count: transactions.length,
      transactions,
      executionTimeMs: Date.now() - startTime,
    });
  } catch (err: unknown) {
    console.error('[load-ledger]', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
