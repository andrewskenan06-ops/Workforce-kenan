// /api/reconciliation/workspace
//
// GET ?account=&from=&to=&statement_balance=
//
// One call returns everything needed to reconcile the period. The
// page renders exception buckets only — matched pairs are summarised
// as a count so the user never scrolls through 600 already-cleared
// rows like the NetSuite UI forces them to.
//
// Data flow:
//   1. Plaid + statement_pdf bank rows from bank_statement_transactions
//      in [from, to].
//   2. NS bank/CC entries LIVE via getBankCcLive (cache only if live
//      fails). NS range widened back 30 days so checks booked earlier
//      that cleared this period still pair up.
//   3. Auto-match: same signed amount within $0.01, date drift ≤ 3 days.
//      Greedy single pass — fine for the few-hundred-txn case.
//   4. Three buckets for the page:
//        bank_only       — on the bank, no NS counterpart (fees,
//                          interest, missed bookings)
//        ns_only         — in NS, no bank txn (outstanding checks /
//                          deposits that haven't cleared yet)
//        amount_mismatch — close-but-not-exact pairs (date ± 3 days,
//                          amount within 5% but not within $0.01)
//   5. Math:
//        baseline       — last reconciled balance from bank_account_balances
//        matched_ns_sum — sum of matched NS amounts (these will become
//                         "cleared this statement")
//        diff           — statement_balance − (baseline + matched_ns_sum)
//        ready          — |diff| < $1 AND bank_only is empty
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';
import { getBankCcLive, type LiveBankCcTxn } from '@/lib/po-verification/netsuite-client';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const DATE_TOL_DAYS = 3;
const AMOUNT_TOL = 0.01;
/** Fuzzy match threshold for the "amount mismatch" bucket. Anything
 * within 5% of the bank amount AND within DATE_TOL_DAYS gets flagged
 * as a likely-but-not-certain pair for human review. */
const FUZZY_AMOUNT_PCT = 0.05;
/** How far back to look for NS entries that might have cleared in
 * this statement period (typical outstanding check stays open
 * 1-3 weeks, this is generous). */
const NS_LOOKBACK_DAYS = 30;

interface BankRow {
  id: number;
  fitid: string | null;
  date: string;
  amount: number;
  description: string;
  reference: string;
  source_format: string;
  matched_ns_id_persisted: string | null;
}

interface NsRow {
  ns_internal_id: string;
  date: string;
  type: string;
  document_number: string;
  amount: number;
  cleared_ns: boolean;
  reconciled_ns: boolean;
}

function dayDiff(a: string, b: string): number {
  const ad = new Date(a).getTime();
  const bd = new Date(b).getTime();
  return Math.abs(ad - bd) / 86_400_000;
}

function shiftDate(iso: string, days: number): string {
  const d = new Date(iso);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Cheap heuristic: classify a bank-only description so the page can
 * pre-pick a likely NS booking category. The user confirms before
 * anything actually gets written. */
function suggestBookingType(desc: string, amount: number): {
  kind: 'bank_fee' | 'interest' | 'transfer' | 'other';
  reason: string;
} {
  const d = (desc || '').toLowerCase();
  if (amount > 0 && /interest|int pd|int paid|int credit/.test(d)) {
    return { kind: 'interest', reason: 'description mentions interest' };
  }
  if (amount < 0 && /(fee|charge|maint|service chg|nsf|overdraft|wire fee)/.test(d)) {
    return { kind: 'bank_fee', reason: 'description matches fee/charge pattern' };
  }
  if (/(transfer|xfer|to acct|from acct)/.test(d)) {
    return { kind: 'transfer', reason: 'description suggests inter-account transfer' };
  }
  return { kind: 'other', reason: 'no obvious category — pick one' };
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const account = searchParams.get('account') || '';
    const from = searchParams.get('from') || '';
    const to = searchParams.get('to') || '';
    const statementBalanceParam = searchParams.get('statement_balance');
    const statementBalance = statementBalanceParam !== null && statementBalanceParam !== ''
      ? Number(statementBalanceParam)
      : null;

    if (!account) {
      return NextResponse.json({ success: false, error: 'account required' }, { status: 400 });
    }
    if (!from || !to) {
      return NextResponse.json({ success: false, error: 'from + to (YYYY-MM-DD) required' }, { status: 400 });
    }

    // ── Baseline (last reconciled balance) ────────────────────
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
    } catch { /* table may not exist yet */ }

    // ── Active statement (auto-pick newest open one if present) ──
    interface StmtRow {
      id: number; period_start: string | null; period_end: string;
      ending_balance: number; status: string;
    }
    let statement: StmtRow | null = null;
    {
      const { rows } = await pool.query<StmtRow>(
        `SELECT id,
                to_char(period_start, 'YYYY-MM-DD') as period_start,
                to_char(period_end, 'YYYY-MM-DD') as period_end,
                ending_balance::float as ending_balance,
                status
         FROM reconciliation_statements
         WHERE bank_account = $1 AND status = 'open'
         ORDER BY period_end DESC LIMIT 1`,
        [account]
      );
      if (rows[0]) statement = rows[0];
    }

    // ── Bank rows (Plaid + statement_pdf) in [from, to] ──────
    const { rows: bankRowsRaw } = await pool.query<{
      id: number; fitid: string | null; posted_date: string;
      amount: string; description: string; reference: string | null;
      source_format: string | null; matched_ns_id: string | null;
    }>(
      `SELECT id, fitid,
              to_char(posted_date, 'YYYY-MM-DD') as posted_date,
              amount::text, description, reference, source_format, matched_ns_id
       FROM bank_statement_transactions
       WHERE bank_account = $1
         AND posted_date >= $2::date AND posted_date <= $3::date
         AND status NOT IN ('skip')
         AND LOWER(source_format) IN ('plaid', 'statement_pdf')
       ORDER BY posted_date, id`,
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
      matched_ns_id_persisted: r.matched_ns_id,
    }));
    const plaidCount = bankRows.filter(b => b.source_format === 'plaid').length;
    const pdfCount = bankRows.filter(b => b.source_format === 'statement_pdf').length;

    // ── NS rows live (with cache fallback) ───────────────────
    const nsFrom = shiftDate(from, -NS_LOOKBACK_DAYS);
    const nsTo = shiftDate(to, DATE_TOL_DAYS);
    let nsSource: 'netsuite_live' | 'cache' = 'netsuite_live';
    let nsRows: NsRow[] = [];
    let nsError: string | null = null;
    try {
      const liveRes = await getBankCcLive({ date_from: nsFrom, date_to: nsTo });
      if (liveRes.success) {
        const accountKey = account.toLowerCase();
        nsRows = (liveRes.transactions || [])
          .filter((t: LiveBankCcTxn) => (t.account || '').toLowerCase().includes(accountKey))
          .map(t => ({
            ns_internal_id: t.netsuite_internal_id,
            date: t.trandate,
            type: t.transaction_type || '',
            document_number: t.document_number || '',
            amount: Math.round(t.amount * 100) / 100,
            cleared_ns: (t.cleared || '').toLowerCase() === 'yes',
            reconciled_ns: ['t', 'true', 'yes'].includes((t.reconciled || '').toLowerCase()),
          }))
          .filter(n => Number.isFinite(n.amount) && n.amount !== 0);
      } else {
        nsError = liveRes.error || 'live returned success=false';
      }
    } catch (e) {
      nsError = e instanceof Error ? e.message : String(e);
    }
    if (nsRows.length === 0 && nsError) {
      // Fall back to deduped cache so we still show something useful.
      nsSource = 'cache';
      const { rows } = await pool.query<{
        netsuite_internal_id: string; trandate: string; transaction_type: string | null;
        document_number: string | null; amount: string;
        cleared: string | null; reconciled: string | null;
      }>(
        `SELECT DISTINCT ON (netsuite_internal_id)
                netsuite_internal_id,
                trandate::date::text as trandate,
                transaction_type, document_number, amount, cleared, reconciled
         FROM bank_cc_transactions
         WHERE account ILIKE $1
           AND trandate::date >= $2::date AND trandate::date <= $3::date
         ORDER BY netsuite_internal_id, id DESC`,
        [account, nsFrom, nsTo]
      );
      nsRows = rows.map(r => ({
        ns_internal_id: r.netsuite_internal_id,
        date: r.trandate,
        type: r.transaction_type || '',
        document_number: r.document_number || '',
        amount: Math.round(parseFloat(r.amount || '0') * 100) / 100,
        cleared_ns: (r.cleared || '').toLowerCase() === 'yes',
        reconciled_ns: ['t', 'true', 'yes'].includes((r.reconciled || '').toLowerCase()),
      })).filter(n => Number.isFinite(n.amount) && n.amount !== 0);
    }

    // ── Auto-match: exact amount + date ≤ 3 days ─────────────
    const claimedNs = new Set<string>();
    interface Pair { bank: BankRow; ns: NsRow; date_drift_days: number }
    const matchedPairs: Pair[] = [];

    // Honor any pre-persisted matched_ns_id first (from prior runs of
    // the matcher) so re-loading doesn't blow them away.
    for (const b of bankRows) {
      if (!b.matched_ns_id_persisted) continue;
      const ns = nsRows.find(n => n.ns_internal_id === b.matched_ns_id_persisted);
      if (ns && !claimedNs.has(ns.ns_internal_id)) {
        claimedNs.add(ns.ns_internal_id);
        matchedPairs.push({ bank: b, ns, date_drift_days: dayDiff(b.date, ns.date) });
      }
    }
    // Fresh greedy match for the rest.
    for (const b of bankRows) {
      if (matchedPairs.some(p => p.bank.id === b.id)) continue;
      let best: { ns: NsRow; drift: number } | null = null;
      for (const n of nsRows) {
        if (claimedNs.has(n.ns_internal_id)) continue;
        if (Math.abs(n.amount - b.amount) > AMOUNT_TOL) continue;
        const drift = dayDiff(b.date, n.date);
        if (drift > DATE_TOL_DAYS) continue;
        if (!best || drift < best.drift) best = { ns: n, drift };
      }
      if (best) {
        claimedNs.add(best.ns.ns_internal_id);
        matchedPairs.push({ bank: b, ns: best.ns, date_drift_days: best.drift });
      }
    }

    // ── Amount mismatch detection on remaining rows ──────────
    interface MismatchRow {
      bank: BankRow; ns: NsRow;
      amount_diff: number; date_drift_days: number;
    }
    const mismatches: MismatchRow[] = [];
    const mismatchedBankIds = new Set<number>();
    const mismatchedNsIds = new Set<string>();
    const unmatchedBank = bankRows.filter(b => !matchedPairs.some(p => p.bank.id === b.id));
    for (const b of unmatchedBank) {
      let best: { ns: NsRow; drift: number; amtDiff: number } | null = null;
      for (const n of nsRows) {
        if (claimedNs.has(n.ns_internal_id)) continue;
        if (mismatchedNsIds.has(n.ns_internal_id)) continue;
        // Only same sign — a +$500 deposit and -$500 check aren't a "mismatch"
        if (Math.sign(b.amount) !== Math.sign(n.amount)) continue;
        const drift = dayDiff(b.date, n.date);
        if (drift > DATE_TOL_DAYS) continue;
        const amtDiff = Math.abs(b.amount - n.amount);
        const refAmt = Math.max(Math.abs(b.amount), Math.abs(n.amount), 0.01);
        if (amtDiff / refAmt > FUZZY_AMOUNT_PCT) continue;
        if (amtDiff <= AMOUNT_TOL) continue; // exact would've matched
        if (!best || amtDiff < best.amtDiff) best = { ns: n, drift, amtDiff };
      }
      if (best) {
        mismatches.push({
          bank: b, ns: best.ns,
          amount_diff: Math.round(best.amtDiff * 100) / 100,
          date_drift_days: best.drift,
        });
        mismatchedBankIds.add(b.id);
        mismatchedNsIds.add(best.ns.ns_internal_id);
      }
    }

    // ── Final categorisation ─────────────────────────────────
    const bankOnly = bankRows
      .filter(b => !matchedPairs.some(p => p.bank.id === b.id))
      .filter(b => !mismatchedBankIds.has(b.id))
      .map(b => ({
        id: b.id,
        fitid: b.fitid,
        date: b.date,
        amount: b.amount,
        description: b.description,
        reference: b.reference,
        source_format: b.source_format,
        suggestion: suggestBookingType(b.description, b.amount),
      }));

    const refIso = to;
    const nsOnly = nsRows
      .filter(n => !claimedNs.has(n.ns_internal_id))
      .filter(n => !mismatchedNsIds.has(n.ns_internal_id))
      .map(n => {
        const age = Math.round(dayDiff(refIso, n.date));
        return {
          ns_internal_id: n.ns_internal_id,
          date: n.date,
          type: n.type,
          document_number: n.document_number,
          amount: n.amount,
          age_days: age,
          is_stale: age > 60,
          in_statement_period: n.date >= from && n.date <= to,
          cleared_ns: n.cleared_ns,
        };
      });

    // ── Math ─────────────────────────────────────────────────
    const round = (n: number) => Math.round(n * 100) / 100;
    const matchedNsTotal = round(matchedPairs.reduce((s, p) => s + p.ns.amount, 0));
    const matchedBankTotal = round(matchedPairs.reduce((s, p) => s + p.bank.amount, 0));
    const bankOnlyTotal = round(bankOnly.reduce((s, b) => s + b.amount, 0));
    const nsOnlyTotal = round(nsOnly.reduce((s, n) => s + n.amount, 0));
    const baselineBal = baseline?.statement_balance ?? 0;

    const currentDiff = statementBalance !== null && Number.isFinite(statementBalance)
      ? round(statementBalance - (baselineBal + matchedNsTotal))
      : null;
    const projectedDiffIfBankOnlyBooked = statementBalance !== null && Number.isFinite(statementBalance)
      ? round(statementBalance - (baselineBal + matchedNsTotal + bankOnlyTotal))
      : null;

    const ready = currentDiff !== null && Math.abs(currentDiff) < 1.0 && bankOnly.length === 0;

    return NextResponse.json({
      success: true,
      account, from, to,
      statement_balance: statementBalance,
      baseline,
      active_statement: statement,
      source_health: {
        bank: { plaid: plaidCount, statement_pdf: pdfCount, total: bankRows.length },
        ns: { source: nsSource, rows: nsRows.length, error: nsError },
      },
      matched: {
        count: matchedPairs.length,
        bank_total: matchedBankTotal,
        ns_total: matchedNsTotal,
        // include lightweight pair summary for spot-checking — page
        // doesn't show this by default, but lets user expand if curious
        pairs: matchedPairs.map(p => ({
          bank_id: p.bank.id,
          ns_internal_id: p.ns.ns_internal_id,
          date_drift_days: p.date_drift_days,
          amount: p.ns.amount,
        })),
      },
      bank_only: bankOnly,
      ns_only: nsOnly,
      amount_mismatches: mismatches.map(m => ({
        bank: {
          id: m.bank.id, fitid: m.bank.fitid, date: m.bank.date,
          amount: m.bank.amount, description: m.bank.description,
        },
        ns: {
          ns_internal_id: m.ns.ns_internal_id, date: m.ns.date,
          type: m.ns.type, document_number: m.ns.document_number,
          amount: m.ns.amount,
        },
        amount_diff: m.amount_diff,
        date_drift_days: m.date_drift_days,
      })),
      math: {
        baseline_balance: round(baselineBal),
        statement_balance: statementBalance,
        matched_ns_total: matchedNsTotal,
        bank_only_total: bankOnlyTotal,
        ns_only_total: nsOnlyTotal,
        current_diff: currentDiff,
        projected_diff_if_bank_only_booked: projectedDiffIfBankOnlyBooked,
        ready,
      },
    });
  } catch (err) {
    console.error('[workspace] error:', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
