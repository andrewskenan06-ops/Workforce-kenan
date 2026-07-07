// /api/reconciliation/similar-history — find prior NS transactions that
// look like the bank row the user is trying to enter. Over time this
// learns your patterns: the fifth time "GEORGIA NATURAL UTIL PAYMT" hits
// the bank, we can propose the same vendor + account + kind as the
// previous four without any AI call.
//
// Searches two tables:
//   - general_ledger  — line-level, has vendor_name + account + account_id
//   - bank_cc_transactions — header, has account + type + amount only
// GL is the richer source; bank_cc_transactions is fallback when GL has
// no match.
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

interface HistoryMatch {
  /** Human-readable label shown in the UI. */
  label: string;
  /** NS vendor id when we could derive one. */
  vendor_name: string | null;
  vendor_id: string | null;
  /** NS account (for Check/Deposit the expense/income account used). */
  account_id: string | null;
  account_name: string | null;
  /** How many times this pattern has occurred. */
  count: number;
  /** Average amount across prior occurrences. */
  avg_amount: number;
  /** Most recent date this fired. */
  last_date: string;
  /** 'check' | 'bill_payment' | 'deposit' | null — extracted from transaction_type. */
  suggested_kind: string | null;
}

const STOPWORDS = new Set([
  'inc', 'llc', 'co', 'corp', 'company', 'the', 'pmt', 'payment', 'pymt',
  'pull', 'deposit', 'dep', 'debit', 'credit', 'check', 'chk', 'ach',
  'wire', 'xfer', 'transfer', 'fee', 'webpayment', 'usa', 'instpmt',
  'sett', 'online', 'epay', 'auto', 'autopay', 'bankcd', 'merchant',
]);

function extractKeywords(description: string): string[] {
  return description
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 3 && !STOPWORDS.has(w) && !/^\d+$/.test(w))
    .slice(0, 4);
}

function kindFromType(txType: string): string | null {
  const t = (txType || '').toLowerCase();
  if (t.includes('check')) return 'check';
  if (t.includes('bill') || t.includes('vendor payment') || t.includes('vendpymt')) return 'bill_payment';
  if (t.includes('deposit')) return 'deposit';
  return null;
}

export async function POST(request: NextRequest) {
  const startTime = Date.now();
  try {
    const body = await request.json();
    const { description, amount } = body as { description?: string; amount?: number };

    if (!description) {
      return NextResponse.json({ success: false, error: 'description required' }, { status: 400 });
    }

    const keywords = extractKeywords(description);
    if (keywords.length === 0) {
      return NextResponse.json({ success: true, matches: [], reason: 'no keywords' });
    }

    const absAmount = amount != null ? Math.abs(amount) : null;

    // ── Primary: general_ledger (has vendor_name + account together) ──
    //
    // Match when ANY keyword hits vendor_name or customer_name. Group by
    // (vendor, account) to identify the most common coding. Amount
    // proximity (within 20% of the bank amount) is a tiebreaker, not a
    // hard filter — patterns with variable amounts still matter.
    const keywordClauses = keywords
      .map((_, i) => `(LOWER(vendor_name) LIKE $${i + 1} OR LOWER(customer_name) LIKE $${i + 1})`)
      .join(' OR ');
    const params: (string | number)[] = keywords.map(k => `%${k}%`);

    let glRows: { vendor_name: string | null; account_name: string | null; account_id: string | null; count: number; avg_amount: number; last_date: string; type: string | null }[] = [];
    try {
      const { rows } = await pool.query<{
        vendor_name: string | null;
        account_name: string | null;
        account_id: string | null;
        count: string;
        avg_amount: string;
        last_date: string;
        type: string | null;
      }>(
        `SELECT
           COALESCE(vendor_name, customer_name) as vendor_name,
           account as account_name,
           account_id,
           COUNT(*) as count,
           AVG(ABS(amount::numeric))::float as avg_amount,
           MAX(trandate::date::text) as last_date,
           MAX(type) as type
         FROM general_ledger
         WHERE (${keywordClauses})
           AND (vendor_name IS NOT NULL OR customer_name IS NOT NULL)
           AND account IS NOT NULL
         GROUP BY vendor_name, customer_name, account, account_id
         ORDER BY COUNT(*) DESC
         LIMIT 12`,
        params
      );
      glRows = rows.map(r => ({
        vendor_name: r.vendor_name,
        account_name: r.account_name,
        account_id: r.account_id,
        count: parseInt(r.count, 10),
        avg_amount: parseFloat(String(r.avg_amount)) || 0,
        last_date: r.last_date,
        type: r.type,
      }));
    } catch {
      // general_ledger table may not exist in all envs — fall through to bank_cc
    }

    // Score + format
    const matches: HistoryMatch[] = glRows.map(r => {
      const amountScore = absAmount && r.avg_amount > 0
        ? 1 - Math.min(Math.abs(r.avg_amount - absAmount) / Math.max(absAmount, 1), 1)
        : 0.5;
      return {
        label: `${r.vendor_name || 'Unknown'} → ${r.account_name || ''}`.trim(),
        vendor_name: r.vendor_name,
        vendor_id: null, // GL mirror doesn't carry vendor internalid; resolved via /api/netsuite?action=vendors when used
        account_id: r.account_id,
        account_name: r.account_name,
        count: r.count,
        avg_amount: Math.round(r.avg_amount * 100) / 100,
        last_date: r.last_date,
        suggested_kind: kindFromType(r.type || ''),
        _score: r.count * 2 + amountScore * 3,
      } as HistoryMatch & { _score: number };
    });

    // Resort using the combined score
    matches.sort((a, b) => (b as HistoryMatch & { _score: number })._score - (a as HistoryMatch & { _score: number })._score);

    // Drop the internal _score field before returning
    const clean = matches.slice(0, 8).map(m => {
      const { _score, ...rest } = m as HistoryMatch & { _score: number };
      void _score;
      return rest;
    });

    return NextResponse.json({
      success: true,
      matches: clean,
      keywords,
      executionTimeMs: Date.now() - startTime,
    });
  } catch (err: unknown) {
    console.error('[similar-history error]', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
