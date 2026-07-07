// /api/reconciliation/issues — runs a suite of detectors against the
// bank ledger + NS mirror and returns findings. The goal is to surface
// money-leak patterns NetSuite's native match-bank-data won't catch:
// duplicate payments, stale uncleared checks, bank entries with no GL
// counterpart, NS entries that never cleared the bank.
//
// Each finding: { id, type, severity, title, description, affected:[] }
// so the UI can render them consistently and map "Fix" CTAs.
//
// Runs on-demand (not a batch job) — cheap enough that re-running
// after every match is free. Filter by account; scope reasonable
// lookback windows per detector.
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

type Severity = 'high' | 'medium' | 'low';

interface Affected {
  source: 'bank' | 'ns';
  id?: string | number;
  date?: string | null;
  amount?: number;
  description?: string;
  label?: string;
}

interface Finding {
  id: string;
  type: 'duplicate_payment' | 'stale_uncleared_check' | 'phantom_bank_row' | 'phantom_ns_row';
  severity: Severity;
  title: string;
  description: string;
  affected: Affected[];
  amount?: number;
}

/**
 * Detector 1 — Duplicate payment candidates.
 *
 * Looks inside bank_cc_transactions (NS mirror) for pairs of same-sign
 * amounts (dollars) on the same account within 7 days. Catches the
 * classic "paid the invoice twice" (one Check + one BillPayment, or
 * two Checks with slightly different tranids) before the money is
 * gone for good.
 */
async function detectDuplicatePayments(account: string): Promise<Finding[]> {
  const { rows } = await pool.query<{
    a_id: string; a_trandate: string; a_amount: string; a_type: string; a_docnum: string; a_created_by: string;
    b_id: string; b_trandate: string; b_amount: string; b_type: string; b_docnum: string; b_created_by: string;
  }>(
    `SELECT
       a.netsuite_internal_id  as a_id,
       a.trandate              as a_trandate,
       a.amount                as a_amount,
       COALESCE(a.transaction_type,'') as a_type,
       COALESCE(a.document_number,'')  as a_docnum,
       COALESCE(a.created_by,'')       as a_created_by,
       b.netsuite_internal_id  as b_id,
       b.trandate              as b_trandate,
       b.amount                as b_amount,
       COALESCE(b.transaction_type,'') as b_type,
       COALESCE(b.document_number,'')  as b_docnum,
       COALESCE(b.created_by,'')       as b_created_by
     FROM bank_cc_transactions a
     JOIN bank_cc_transactions b
       ON a.account = b.account
      AND a.amount  = b.amount
      AND a.amount::numeric < 0
      AND a.netsuite_internal_id < b.netsuite_internal_id
      AND ABS(a.trandate::date - b.trandate::date) <= 7
     WHERE a.account = $1
       AND a.trandate::date >= CURRENT_DATE - INTERVAL '180 days'`,
    [account]
  );

  return rows.map((r, i) => {
    const amt = parseFloat(r.a_amount);
    return {
      id: `dup_pay:${r.a_id}:${r.b_id}`,
      type: 'duplicate_payment',
      severity: (Math.abs(amt) >= 500 ? 'high' : 'medium') as Severity,
      title: `Possible duplicate payment · $${Math.abs(amt).toFixed(2)}`,
      description: `Two ${r.a_type || 'payment'} entries for the same amount within 7 days on ${account}. Verify one isn't a duplicate.`,
      amount: amt,
      affected: [
        {
          source: 'ns',
          id: r.a_id,
          date: r.a_trandate,
          amount: amt,
          label: `${r.a_type} ${r.a_docnum || r.a_id}${r.a_created_by ? ' (' + r.a_created_by + ')' : ''}`,
        },
        {
          source: 'ns',
          id: r.b_id,
          date: r.b_trandate,
          amount: parseFloat(r.b_amount),
          label: `${r.b_type} ${r.b_docnum || r.b_id}${r.b_created_by ? ' (' + r.b_created_by + ')' : ''}`,
        },
      ],
    } as Finding;
  });
}

/**
 * Detector 2 — Stale uncleared checks.
 *
 * NS Check / BillPayment / JournalEntry with debit amount that has
 * not cleared the bank after 60 days. Most likely causes: check was
 * lost in the mail, voided but not in NS, or payment method changed
 * and the original record was never reversed.
 */
async function detectStaleUnclearedChecks(account: string): Promise<Finding[]> {
  const { rows } = await pool.query<{
    netsuite_internal_id: string;
    trandate: string;
    amount: string;
    transaction_type: string;
    document_number: string;
    days_old: string;
  }>(
    `SELECT netsuite_internal_id,
            trandate,
            amount,
            COALESCE(transaction_type,'') as transaction_type,
            COALESCE(document_number,'')  as document_number,
            (CURRENT_DATE - trandate::date)::text as days_old
     FROM bank_cc_transactions
     WHERE account = $1
       AND (cleared IS NULL OR cleared = '' OR cleared <> 'Yes')
       AND (matched IS NULL OR matched = '' OR matched <> 'T')
       AND amount::numeric < 0
       AND trandate::date < CURRENT_DATE - INTERVAL '60 days'
       AND trandate::date >= CURRENT_DATE - INTERVAL '365 days'
     ORDER BY trandate::date`,
    [account]
  );

  return rows.map(r => {
    const amt = parseFloat(r.amount);
    const days = parseInt(r.days_old, 10);
    return {
      id: `stale_check:${r.netsuite_internal_id}`,
      type: 'stale_uncleared_check',
      severity: (days >= 120 ? 'high' : 'medium') as Severity,
      title: `Uncleared ${r.transaction_type || 'payment'} aged ${days}d · $${Math.abs(amt).toFixed(2)}`,
      description: `${r.transaction_type || 'Payment'} ${r.document_number || r.netsuite_internal_id} posted ${r.trandate} but has not cleared the bank. Likely lost in the mail, voided without reversal, or miscategorized.`,
      amount: amt,
      affected: [{
        source: 'ns',
        id: r.netsuite_internal_id,
        date: r.trandate,
        amount: amt,
        label: `${r.transaction_type} ${r.document_number || r.netsuite_internal_id}`,
      }],
    } as Finding;
  });
}

/**
 * Detector 3 — Phantom bank rows.
 *
 * Bank transactions that have been sitting in the ledger 30+ days
 * with no NS match and no "manual_entered" / "skip" stamp. Usually
 * bank fees, interest, ACH debits that never got entered into NS.
 * High signal: every day they sit unmatched is a day the GL balance
 * is wrong.
 */
async function detectPhantomBankRows(account: string): Promise<Finding[]> {
  const { rows } = await pool.query<{
    id: number;
    posted_date: string;
    amount: string;
    description: string;
    fitid: string | null;
    row_hash: string | null;
    days_old: string;
  }>(
    `SELECT id,
            to_char(posted_date, 'YYYY-MM-DD') as posted_date,
            amount::text,
            description,
            fitid,
            row_hash,
            (CURRENT_DATE - posted_date)::text as days_old
     FROM bank_statement_transactions
     WHERE bank_account = $1
       AND matched_ns_id IS NULL
       AND status NOT IN ('skip','manual_entered','matched_group','matched')
       AND posted_date < CURRENT_DATE - INTERVAL '30 days'
       AND posted_date >= CURRENT_DATE - INTERVAL '365 days'
     ORDER BY posted_date`,
    [account]
  );

  return rows.map(r => {
    const amt = parseFloat(r.amount);
    const days = parseInt(r.days_old, 10);
    return {
      id: `phantom_bank:${r.id}`,
      type: 'phantom_bank_row',
      severity: (Math.abs(amt) >= 250 || days >= 90 ? 'high' : 'medium') as Severity,
      title: `Bank row unmatched ${days}d · $${Math.abs(amt).toFixed(2)}`,
      description: `"${(r.description || '').slice(0, 80)}" posted ${r.posted_date} has no NS counterpart. Most often: a bank fee, ACH, or interest that was never entered.`,
      amount: amt,
      affected: [{
        source: 'bank',
        id: r.fitid || r.row_hash || r.id,
        date: r.posted_date,
        amount: amt,
        description: r.description,
      }],
    } as Finding;
  });
}

/**
 * Detector 4 — Phantom NS rows.
 *
 * Credit-side NS entries (deposits, customer payments) on the bank
 * account that haven't cleared after 45+ days. Usually means the
 * deposit hit the wrong account, was voided and not reversed, or
 * the deposit slip was never taken to the bank.
 *
 * Distinct from stale uncleared checks (detector 2) which is debit
 * side.
 */
async function detectPhantomNsRows(account: string): Promise<Finding[]> {
  const { rows } = await pool.query<{
    netsuite_internal_id: string;
    trandate: string;
    amount: string;
    transaction_type: string;
    document_number: string;
    days_old: string;
  }>(
    `SELECT netsuite_internal_id,
            trandate,
            amount,
            COALESCE(transaction_type,'') as transaction_type,
            COALESCE(document_number,'')  as document_number,
            (CURRENT_DATE - trandate::date)::text as days_old
     FROM bank_cc_transactions
     WHERE account = $1
       AND (cleared IS NULL OR cleared = '' OR cleared <> 'Yes')
       AND (matched IS NULL OR matched = '' OR matched <> 'T')
       AND amount::numeric > 0
       AND trandate::date < CURRENT_DATE - INTERVAL '45 days'
       AND trandate::date >= CURRENT_DATE - INTERVAL '365 days'
     ORDER BY trandate::date`,
    [account]
  );

  return rows.map(r => {
    const amt = parseFloat(r.amount);
    const days = parseInt(r.days_old, 10);
    return {
      id: `phantom_ns:${r.netsuite_internal_id}`,
      type: 'phantom_ns_row',
      severity: (days >= 90 ? 'high' : 'medium') as Severity,
      title: `Uncleared deposit aged ${days}d · $${Math.abs(amt).toFixed(2)}`,
      description: `${r.transaction_type || 'Deposit'} ${r.document_number || r.netsuite_internal_id} posted ${r.trandate} but never cleared the bank. Check if it hit the wrong account or was voided without reversal.`,
      amount: amt,
      affected: [{
        source: 'ns',
        id: r.netsuite_internal_id,
        date: r.trandate,
        amount: amt,
        label: `${r.transaction_type} ${r.document_number || r.netsuite_internal_id}`,
      }],
    } as Finding;
  });
}

export async function GET(request: NextRequest) {
  const startTime = Date.now();
  try {
    const { searchParams } = new URL(request.url);
    const account = searchParams.get('account');
    if (!account) {
      return NextResponse.json({ success: false, error: 'account required' }, { status: 400 });
    }

    // Run detectors in parallel — each is an independent query.
    const [duplicates, staleChecks, phantomBank, phantomNs] = await Promise.all([
      detectDuplicatePayments(account).catch(e => { console.error('[issues.duplicates]', e); return []; }),
      detectStaleUnclearedChecks(account).catch(e => { console.error('[issues.stale]', e); return []; }),
      detectPhantomBankRows(account).catch(e => { console.error('[issues.phantom_bank]', e); return []; }),
      detectPhantomNsRows(account).catch(e => { console.error('[issues.phantom_ns]', e); return []; }),
    ]);

    const findings: Finding[] = [...duplicates, ...staleChecks, ...phantomBank, ...phantomNs];
    // Rank: high severity first, then largest dollar impact.
    findings.sort((a, b) => {
      const sev = { high: 3, medium: 2, low: 1 };
      const diff = sev[b.severity] - sev[a.severity];
      if (diff !== 0) return diff;
      return Math.abs(b.amount || 0) - Math.abs(a.amount || 0);
    });

    return NextResponse.json({
      success: true,
      account,
      count: findings.length,
      by_type: {
        duplicate_payment: duplicates.length,
        stale_uncleared_check: staleChecks.length,
        phantom_bank_row: phantomBank.length,
        phantom_ns_row: phantomNs.length,
      },
      by_severity: {
        high: findings.filter(f => f.severity === 'high').length,
        medium: findings.filter(f => f.severity === 'medium').length,
        low: findings.filter(f => f.severity === 'low').length,
      },
      findings,
      executionTimeMs: Date.now() - startTime,
    });
  } catch (err: unknown) {
    console.error('[issues]', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
