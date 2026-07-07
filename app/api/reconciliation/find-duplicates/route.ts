// /api/reconciliation/find-duplicates
//
// GET ?bank_account=...   → groups of bank rows that look like duplicates
//
// A "duplicate group" is a set of bank rows (status != 'skip') on the
// same account with:
//   - same posted_date
//   - same amount
//   - same normalized description (strip numeric IDs + whitespace)
// And the group has 2 or more rows.
//
// The endpoint suggests which row to KEEP per group (priority:
// matched > created > newest fitid), so the caller can dismiss the
// rest with one bulk call.
//
// Response shape:
// {
//   success, groups: [
//     {
//       key: "...",                       // dedup key, opaque
//       date, amount, description,
//       rows: [
//         { fitid, row_hash, status, has_match, has_created, posted_date, amount, description, suggest: 'keep'|'dismiss' }
//       ]
//     }
//   ]
// }
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

interface BankRow {
  id: number;
  fitid: string | null;
  row_hash: string | null;
  bank_account: string;
  posted_date: string;
  amount: string;
  description: string;
  status: string;
  matched_ns_id: string | null;
  created_ns_id: string | null;
}

/** Normalize a description so superficial differences (long digit
 * runs that vary per transaction, extra whitespace) don't prevent
 * duplicate detection. Conservative — keeps enough text to avoid
 * collapsing legitimately-different transactions. */
function normalizeDesc(desc: string): string {
  return (desc || '')
    .replace(/\s*\d{6,}\s*/g, ' ')   // strip long numeric IDs
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const bankAccount = searchParams.get('bank_account') || '';
  if (!bankAccount) {
    return NextResponse.json({ success: false, error: 'bank_account required' }, { status: 400 });
  }

  // Pull every non-skipped row for the account. The dataset is small
  // enough (thousands max per tenant per account) that in-memory
  // grouping is fine — keeps the SQL trivial.
  const { rows } = await pool.query<BankRow>(
    `SELECT id, fitid, row_hash, bank_account,
            to_char(posted_date, 'YYYY-MM-DD') as posted_date,
            amount::text, description, status,
            matched_ns_id, created_ns_id
     FROM bank_statement_transactions
     WHERE bank_account = $1
       AND status <> 'skip'`,
    [bankAccount]
  );

  // Group by (date, amount, normalized description).
  const groups: Record<string, BankRow[]> = {};
  for (const r of rows) {
    const key = `${r.posted_date}|${r.amount}|${normalizeDesc(r.description)}`;
    if (!groups[key]) groups[key] = [];
    groups[key].push(r);
  }

  // Only emit groups with 2+ rows. For each, pick a "keep" winner.
  const out: Array<{
    key: string;
    date: string;
    amount: number;
    description: string;
    rows: Array<{
      id: number;
      fitid: string | null;
      row_hash: string | null;
      status: string;
      has_match: boolean;
      has_created: boolean;
      suggest: 'keep' | 'dismiss';
    }>;
  }> = [];

  for (const [key, grp] of Object.entries(groups)) {
    if (grp.length < 2) continue;

    // Pick the keeper: anything matched > anything created > newest id.
    const scored = grp.map(r => ({
      r,
      score:
        (r.matched_ns_id ? 100 : 0) +
        (r.created_ns_id ? 50 : 0) +
        // tie-breaker: higher id wins (newer)
        Math.min(r.id / 1_000_000, 1),
    }));
    scored.sort((a, b) => b.score - a.score);
    const keeperId = scored[0].r.id;

    out.push({
      key,
      date: grp[0].posted_date,
      amount: parseFloat(grp[0].amount),
      description: grp[0].description,
      rows: grp.map(r => ({
        id: r.id,
        fitid: r.fitid,
        row_hash: r.row_hash,
        status: r.status,
        has_match: !!r.matched_ns_id,
        has_created: !!r.created_ns_id,
        suggest: r.id === keeperId ? 'keep' : 'dismiss',
      })),
    });
  }

  // Newest groups first.
  out.sort((a, b) => b.date.localeCompare(a.date));

  return NextResponse.json({
    success: true,
    bank_account: bankAccount,
    group_count: out.length,
    dismiss_count: out.reduce((s, g) => s + g.rows.filter(r => r.suggest === 'dismiss').length, 0),
    groups: out,
  });
}
