// /api/reconciliation/statement-coverage
//
// GET ?statement_id=N
//
// Returns a side-by-side compare of:
//   • Plaid-synced rows in bank_statement_transactions for the
//     statement's bank_account + period.
//   • PDF-extracted line items from reconciliation_statements.extracted_data.transactions.
//
// Result identifies WHICH transactions Plaid missed (the cause of
// most "matched but still out of balance" reconciles) and which Plaid
// rows have no PDF counterpart (likely pending/duplicate noise).
//
// Match rule: same signed amount within $0.01, posted_date within
// ±3 days of statement date. Greedy single-pass — fine for the
// 200-500 txn range a busy operating account hits monthly.
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

interface PdfTxn {
  date: string;
  description: string;
  amount: number;
}

interface PlaidRow {
  id: number;
  posted_date: string;
  amount: number;
  description: string;
  status: string;
  matched_ns_id: string | null;
}

const DATE_TOLERANCE_DAYS = 3;
const AMOUNT_TOLERANCE = 0.01;

function dayDiff(a: string, b: string): number {
  const ad = new Date(a).getTime();
  const bd = new Date(b).getTime();
  return Math.abs(ad - bd) / 86_400_000;
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const statementId = searchParams.get('statement_id');
    if (!statementId) {
      return NextResponse.json({ success: false, error: 'statement_id required' }, { status: 400 });
    }

    const { rows: stmts } = await pool.query<{
      id: number;
      bank_account: string;
      period_start: string | null;
      period_end: string;
      extracted_data: { transactions?: PdfTxn[] } | null;
    }>(
      `SELECT id, bank_account,
              to_char(period_start, 'YYYY-MM-DD') as period_start,
              to_char(period_end, 'YYYY-MM-DD') as period_end,
              extracted_data
       FROM reconciliation_statements
       WHERE id = $1 LIMIT 1`,
      [statementId]
    );
    const stmt = stmts[0];
    if (!stmt) {
      return NextResponse.json({ success: false, error: 'Statement not found' }, { status: 404 });
    }

    const pdfTxns: PdfTxn[] = Array.isArray(stmt.extracted_data?.transactions)
      ? stmt.extracted_data!.transactions!
      : [];

    // Period_start fallback: 60 days before period_end is wider than
    // a normal statement but catches stragglers in case Claude under-
    // reported the start date.
    let periodStart = stmt.period_start;
    if (!periodStart) {
      const d = new Date(stmt.period_end);
      d.setDate(d.getDate() - 60);
      periodStart = d.toISOString().slice(0, 10);
    }

    // Pull every Plaid-source row in the period (status doesn't
    // matter — even reconciled/skip rows count toward coverage so
    // re-opening a statement still shows the truth).
    const { rows: plaidRowsRaw } = await pool.query<{
      id: number;
      posted_date: string;
      amount: string;
      description: string;
      status: string;
      matched_ns_id: string | null;
    }>(
      `SELECT id,
              to_char(posted_date, 'YYYY-MM-DD') as posted_date,
              amount::text,
              description,
              status,
              matched_ns_id
       FROM bank_statement_transactions
       WHERE bank_account = $1
         AND posted_date >= $2::date
         AND posted_date <= $3::date
         AND LOWER(source_format) = 'plaid'`,
      [stmt.bank_account, periodStart, stmt.period_end]
    );
    const plaidRows: PlaidRow[] = plaidRowsRaw.map(r => ({
      id: r.id,
      posted_date: r.posted_date,
      amount: parseFloat(r.amount),
      description: r.description || '',
      status: r.status,
      matched_ns_id: r.matched_ns_id,
    }));

    // Greedy pairing: each PDF txn claims at most one Plaid row.
    // Pick the closest-date candidate to handle banks that post a
    // statement-side txn on a slightly different day than Plaid.
    const claimedPlaid = new Set<number>();
    const matches: Array<{ pdf_index: number; plaid_id: number; date_drift_days: number }> = [];
    const pdfMissing: Array<PdfTxn & { pdf_index: number }> = [];

    pdfTxns.forEach((p, idx) => {
      let best: { plaid_id: number; drift: number } | null = null;
      for (const r of plaidRows) {
        if (claimedPlaid.has(r.id)) continue;
        if (Math.abs(r.amount - p.amount) > AMOUNT_TOLERANCE) continue;
        const drift = dayDiff(p.date, r.posted_date);
        if (drift > DATE_TOLERANCE_DAYS) continue;
        if (!best || drift < best.drift) {
          best = { plaid_id: r.id, drift };
        }
      }
      if (best) {
        claimedPlaid.add(best.plaid_id);
        matches.push({ pdf_index: idx, plaid_id: best.plaid_id, date_drift_days: best.drift });
      } else {
        pdfMissing.push({ ...p, pdf_index: idx });
      }
    });

    const plaidMissing = plaidRows.filter(r => !claimedPlaid.has(r.id));

    const pdfMissingSum = pdfMissing.reduce((s, t) => s + t.amount, 0);
    const plaidMissingSum = plaidMissing.reduce((s, t) => s + t.amount, 0);

    return NextResponse.json({
      success: true,
      statement: {
        id: stmt.id,
        bank_account: stmt.bank_account,
        period_start: periodStart,
        period_end: stmt.period_end,
      },
      pdf_count: pdfTxns.length,
      plaid_count: plaidRows.length,
      matched_count: matches.length,
      pdf_missing_from_plaid: pdfMissing.map(t => ({
        pdf_index: t.pdf_index,
        date: t.date,
        amount: t.amount,
        description: t.description,
      })),
      plaid_missing_from_pdf: plaidMissing.map(r => ({
        id: r.id,
        date: r.posted_date,
        amount: r.amount,
        description: r.description,
        status: r.status,
        matched_ns_id: r.matched_ns_id,
      })),
      pdf_missing_total: Math.round(pdfMissingSum * 100) / 100,
      plaid_missing_total: Math.round(plaidMissingSum * 100) / 100,
      net_gap: Math.round((pdfMissingSum - plaidMissingSum) * 100) / 100,
    });
  } catch (err) {
    console.error('[statement-coverage] error:', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
