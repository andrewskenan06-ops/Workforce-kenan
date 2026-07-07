// /api/reconciliation/classic-entries — side-by-side bank vs NS data
// for the classic reconcile page.
//
// GET ?account=...&from=YYYY-MM-DD&to=YYYY-MM-DD&statement_id=N
//
// Returns one big `pairs` array where each pair represents either:
//   • a matched (bank + NS together),
//   • a bank-only row (Plaid/PDF pulled it, no NS counterpart yet), or
//   • an NS-only row (booked in NetSuite, no bank txn matched yet).
//
// The page renders pairs in a left/right split — bank on the left,
// NS on the right. A single checkbox per pair drives the cleared
// state (cleared = NS.cleared='Yes' OR matched-to-bank).
//
// Defends against the two data-quality gotchas seen in the wild:
//   1. bank_cc_transactions can carry stale duplicate rows from prior
//      imports. We dedup by netsuite_internal_id (keeping the newest
//      row by `id`).
//   2. Earlier versions LEFT JOIN-ed bank rows onto NS, which caused
//      cartesian blowups when multiple bank rows pointed at the same
//      NS entry. New approach: pull each side independently and pair
//      in-memory.
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

interface BankRow {
  id: number;
  fitid: string | null;
  date: string;
  amount: number;
  description: string;
  reference: string;
  source_format: string;
  status: string;
  matched_ns_id: string | null;
}

interface NsRow {
  id: number;
  ns_internal_id: string;
  date: string;
  type: string;
  document_number: string;
  amount: number;
  cleared_ns: boolean;
  reconciled_ns: boolean;
}

interface Pair {
  key: string;
  bank: BankRow | null;
  ns: NsRow | null;
  match_status: 'matched' | 'bank_only' | 'ns_only';
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const account = searchParams.get('account') || '';
    const from = searchParams.get('from') || '';
    const to = searchParams.get('to') || '';
    const statementId = searchParams.get('statement_id');

    if (!account) {
      return NextResponse.json({ success: false, error: 'account required' }, { status: 400 });
    }
    if (!from || !to) {
      return NextResponse.json({ success: false, error: 'from + to (YYYY-MM-DD) required' }, { status: 400 });
    }

    // ── Active statement (optional) ─────────────────────────────
    interface StmtRow {
      id: number;
      period_start: string | null;
      period_end: string;
      ending_balance: number;
      status: string;
      extracted_data: { transactions?: Array<{ date: string; description: string; amount: number }> } | null;
    }
    let statement: StmtRow | null = null;
    if (statementId) {
      const { rows } = await pool.query<StmtRow>(
        `SELECT id,
                to_char(period_start, 'YYYY-MM-DD') as period_start,
                to_char(period_end, 'YYYY-MM-DD') as period_end,
                ending_balance::float as ending_balance,
                status, extracted_data
         FROM reconciliation_statements
         WHERE id = $1 LIMIT 1`,
        [statementId]
      );
      if (rows[0]) statement = rows[0];
    } else {
      const { rows } = await pool.query<StmtRow>(
        `SELECT id,
                to_char(period_start, 'YYYY-MM-DD') as period_start,
                to_char(period_end, 'YYYY-MM-DD') as period_end,
                ending_balance::float as ending_balance,
                status, extracted_data
         FROM reconciliation_statements
         WHERE bank_account = $1 AND status = 'open'
         ORDER BY period_end DESC LIMIT 1`,
        [account]
      );
      if (rows[0]) statement = rows[0];
    }

    // ── Baseline ───────────────────────────────────────────────
    let baseline: { as_of_date: string; statement_balance: number } | null = null;
    try {
      const { rows } = await pool.query<{ as_of_date: string; statement_balance: number }>(
        `SELECT to_char(as_of_date, 'YYYY-MM-DD') as as_of_date,
                statement_balance::float as statement_balance
         FROM bank_account_balances
         WHERE account_name = $1 AND is_baseline = TRUE
         ORDER BY as_of_date DESC LIMIT 1`,
        [account]
      );
      if (rows[0]) baseline = rows[0];
    } catch { /* table may not exist yet — fine */ }

    // ── Bank rows (current-era sources only: plaid + statement_pdf) ──
    const { rows: bankRowsRaw } = await pool.query<{
      id: number;
      fitid: string | null;
      posted_date: string;
      amount: string;
      description: string;
      reference: string | null;
      source_format: string | null;
      status: string;
      matched_ns_id: string | null;
    }>(
      `SELECT id, fitid,
              to_char(posted_date, 'YYYY-MM-DD') as posted_date,
              amount::text,
              description,
              reference,
              source_format,
              status,
              matched_ns_id
       FROM bank_statement_transactions
       WHERE bank_account = $1
         AND posted_date >= $2::date
         AND posted_date <= $3::date
         AND status NOT IN ('skip')
         AND LOWER(source_format) IN ('plaid', 'statement_pdf')
       ORDER BY posted_date ASC, id ASC`,
      [account, from, to]
    );
    const bankRows: BankRow[] = bankRowsRaw.map(r => ({
      id: r.id,
      fitid: r.fitid,
      date: r.posted_date,
      amount: Math.round(parseFloat(r.amount) * 100) / 100,
      description: r.description || '',
      reference: r.reference || '',
      source_format: (r.source_format || '').toLowerCase(),
      status: r.status,
      matched_ns_id: r.matched_ns_id,
    }));

    // Source breakdown so the user can see what was actually pulled.
    const plaidCount = bankRows.filter(b => b.source_format === 'plaid').length;
    const pdfCount = bankRows.filter(b => b.source_format === 'statement_pdf').length;

    // ── NS rows (deduped on netsuite_internal_id) ─────────────
    // DISTINCT ON keeps the newest row per ns_id — the bank_cc_transactions
    // table has accumulated dupes from old imports and uncoordinated
    // syncs. Without this we get phantom $1,200 deposits four times each.
    const { rows: nsRowsRaw } = await pool.query<{
      id: number;
      netsuite_internal_id: string;
      trandate: string;
      transaction_type: string | null;
      document_number: string | null;
      amount: string;
      cleared: string | null;
      reconciled: string | null;
    }>(
      `SELECT DISTINCT ON (netsuite_internal_id)
              id,
              netsuite_internal_id,
              trandate::date::text as trandate,
              transaction_type,
              document_number,
              amount,
              cleared,
              reconciled
       FROM bank_cc_transactions
       WHERE account ILIKE $1
         AND trandate::date >= $2::date
         AND trandate::date <= $3::date
       ORDER BY netsuite_internal_id, id DESC`,
      [account, from, to]
    );
    const nsRows: NsRow[] = nsRowsRaw.map(r => ({
      id: r.id,
      ns_internal_id: r.netsuite_internal_id,
      date: r.trandate,
      type: r.transaction_type || '',
      document_number: r.document_number || '',
      amount: Math.round(parseFloat(r.amount || '0') * 100) / 100,
      cleared_ns: (r.cleared || '').toLowerCase() === 'yes',
      reconciled_ns: ['t', 'true', 'yes'].includes((r.reconciled || '').toLowerCase()),
    })).filter(n => Number.isFinite(n.amount) && n.amount !== 0);

    // Detect bank_cc_transactions duplicate count so the UI can warn.
    const nsRawCount = (await pool.query<{ c: string }>(
      `SELECT COUNT(*)::text as c FROM bank_cc_transactions
       WHERE account ILIKE $1 AND trandate::date >= $2::date AND trandate::date <= $3::date`,
      [account, from, to]
    )).rows[0]?.c || '0';
    const nsDupes = Math.max(0, parseInt(nsRawCount, 10) - nsRows.length);

    // ── Pair them up ─────────────────────────────────────────
    // Strategy:
    //   1. Every bank row with matched_ns_id → matched pair (consume both)
    //   2. Remaining bank rows → bank_only
    //   3. Remaining NS rows → ns_only
    const nsById = new Map(nsRows.map(n => [n.ns_internal_id, n]));
    const usedNs = new Set<string>();
    const pairs: Pair[] = [];

    for (const b of bankRows) {
      if (b.matched_ns_id && nsById.has(b.matched_ns_id) && !usedNs.has(b.matched_ns_id)) {
        const n = nsById.get(b.matched_ns_id)!;
        usedNs.add(b.matched_ns_id);
        pairs.push({ key: `m-${b.id}-${n.id}`, bank: b, ns: n, match_status: 'matched' });
      } else {
        pairs.push({ key: `b-${b.id}`, bank: b, ns: null, match_status: 'bank_only' });
      }
    }
    for (const n of nsRows) {
      if (usedNs.has(n.ns_internal_id)) continue;
      pairs.push({ key: `n-${n.id}`, bank: null, ns: n, match_status: 'ns_only' });
    }

    // Sort by date ascending; within date, matched first, then bank_only,
    // then ns_only — easiest to eyeball.
    const statusRank: Record<Pair['match_status'], number> = {
      matched: 0, bank_only: 1, ns_only: 2,
    };
    pairs.sort((a, b) => {
      const da = a.bank?.date || a.ns?.date || '';
      const db = b.bank?.date || b.ns?.date || '';
      if (da !== db) return da < db ? -1 : 1;
      return statusRank[a.match_status] - statusRank[b.match_status];
    });

    // ── Totals ────────────────────────────────────────────────
    const round = (n: number) => Math.round(n * 100) / 100;
    let depositsCount = 0, depositsTotal = 0;
    let checksCount = 0, checksTotal = 0;
    let clearedTotal = 0;
    let matchedCount = 0, bankOnlyCount = 0, nsOnlyCount = 0;

    for (const p of pairs) {
      const amt = p.ns?.amount ?? p.bank?.amount ?? 0;
      if (amt > 0) { depositsCount++; depositsTotal += amt; }
      else if (amt < 0) { checksCount++; checksTotal += amt; }
      // "Cleared" for tie-out math = NS-side cleared OR (matched pair with
      // any bank row pointing at it). We use NS amount when present
      // because that's what flows through the GL.
      const cleared = p.match_status === 'matched' || (p.ns?.cleared_ns ?? false);
      if (cleared && p.ns) clearedTotal += p.ns.amount;
      if (p.match_status === 'matched') matchedCount++;
      else if (p.match_status === 'bank_only') bankOnlyCount++;
      else nsOnlyCount++;
    }

    const endingBalance = statement?.ending_balance ?? null;
    const lastReconciledBalance = baseline?.statement_balance ?? 0;
    const difference = endingBalance !== null
      ? round(endingBalance - (lastReconciledBalance + clearedTotal))
      : null;

    return NextResponse.json({
      success: true,
      account, from, to,
      statement: statement ? {
        id: statement.id,
        period_start: statement.period_start,
        period_end: statement.period_end,
        ending_balance: statement.ending_balance,
        status: statement.status,
      } : null,
      baseline,
      bank_sources: {
        plaid: plaidCount,
        statement_pdf: pdfCount,
        total: bankRows.length,
      },
      ns_source: {
        rows: nsRows.length,
        raw_rows: parseInt(nsRawCount, 10),
        duplicates_removed: nsDupes,
      },
      pairs,
      totals: {
        deposits_count: depositsCount,
        deposits_total: round(depositsTotal),
        checks_count: checksCount,
        checks_total: round(checksTotal),
        matched_count: matchedCount,
        bank_only_count: bankOnlyCount,
        ns_only_count: nsOnlyCount,
        cleared_total: round(clearedTotal),
        last_reconciled_balance: round(lastReconciledBalance),
        ending_balance: endingBalance,
        difference,
      },
      pdf_transactions: Array.isArray(statement?.extracted_data?.transactions)
        ? statement!.extracted_data!.transactions!.map((t, i) => ({
            pdf_index: i, date: t.date, description: t.description, amount: t.amount,
          }))
        : [],
    });
  } catch (err) {
    console.error('[classic-entries] error:', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
