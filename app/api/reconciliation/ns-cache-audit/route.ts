// /api/reconciliation/ns-cache-audit
//
// GET  ?account=&from=&to=                  → diagnose only (safe, read)
// POST { account, from, to, action: 'refresh' } → DELETE cache rows in
//                                                 scope + reinsert fresh
//                                                 from NS live RESTlet
//
// Purpose: bank_cc_transactions has accumulated duplicate / stale rows
// from old imports — see the April 1008 SouthState case where doc#s
// looked like "9269" cluttered 4x on the same day while the real NS
// reconcile showed doc# "99" once. This route is the deterministic way
// to reset the cache to whatever NetSuite actually says right now.
//
// The diagnostic compares the two sides and reports:
//   • count, totals
//   • duplicate netsuite_internal_id rows in cache
//   • internal_ids present in NS but missing from cache (and vice versa)
//   • amount/doc# mismatches per internal_id
//   • a sample of mismatched rows for eyeballing
//
// Refresh action:
//   • DELETE every cache row in (account, [from,to])
//   • INSERT every live NS row for the same scope
//   • Preserves cleared='Yes' from NS (live pull returns it) so prior
//     reconciles aren't lost
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';
import { getBankCcLive, type LiveBankCcTxn } from '@/lib/po-verification/netsuite-client';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

interface CacheRow {
  id: number;
  netsuite_internal_id: string | null;
  trandate: string;
  transaction_type: string | null;
  document_number: string | null;
  amount: string;
  cleared: string | null;
  reconciled: string | null;
}

async function loadCache(account: string, from: string, to: string): Promise<CacheRow[]> {
  const { rows } = await pool.query<CacheRow>(
    `SELECT id, netsuite_internal_id,
            trandate::date::text as trandate,
            transaction_type, document_number,
            amount, cleared, reconciled
     FROM bank_cc_transactions
     WHERE account ILIKE $1
       AND trandate::date >= $2::date
       AND trandate::date <= $3::date
     ORDER BY trandate::date, id`,
    [account, from, to]
  );
  return rows;
}

async function diagnose(account: string, from: string, to: string) {
  const live = await getBankCcLive({ date_from: from, date_to: to });
  if (!live.success) {
    return {
      success: false,
      error: `Live NS call failed: ${live.error || 'unknown'}`,
    };
  }
  const accountKey = account.toLowerCase();
  const liveAll = live.transactions || [];
  const liveScoped = liveAll.filter(t => (t.account || '').toLowerCase().includes(accountKey));

  const cache = await loadCache(account, from, to);

  // ── Dupe analysis (cache only) ────────────────────────────
  const idCount = new Map<string, number>();
  for (const r of cache) {
    if (!r.netsuite_internal_id) continue;
    idCount.set(r.netsuite_internal_id, (idCount.get(r.netsuite_internal_id) || 0) + 1);
  }
  const dupes = [...idCount.entries()]
    .filter(([, c]) => c > 1)
    .map(([id, c]) => ({ netsuite_internal_id: id, count: c }))
    .sort((a, b) => b.count - a.count);

  const cacheById = new Map<string, CacheRow>();
  for (const r of cache) {
    if (!r.netsuite_internal_id) continue;
    // Keep the newest (max id) per internal_id for comparison purposes.
    const existing = cacheById.get(r.netsuite_internal_id);
    if (!existing || r.id > existing.id) cacheById.set(r.netsuite_internal_id, r);
  }
  const liveById = new Map<string, LiveBankCcTxn>(
    liveScoped.map(t => [t.netsuite_internal_id, t])
  );

  const missingFromCache = liveScoped
    .filter(t => !cacheById.has(t.netsuite_internal_id))
    .map(t => ({
      netsuite_internal_id: t.netsuite_internal_id,
      trandate: t.trandate,
      transaction_type: t.transaction_type,
      document_number: t.document_number,
      amount: t.amount,
    }));

  const extraInCache = [...cacheById.values()]
    .filter(r => r.netsuite_internal_id && !liveById.has(r.netsuite_internal_id))
    .map(r => ({
      netsuite_internal_id: r.netsuite_internal_id,
      trandate: r.trandate,
      transaction_type: r.transaction_type,
      document_number: r.document_number,
      amount: r.amount,
    }));

  // Compare doc# / amount on rows present in both
  const mismatches: Array<{
    netsuite_internal_id: string;
    trandate: string;
    field: 'document_number' | 'amount';
    cache_value: string;
    live_value: string;
  }> = [];
  for (const [id, t] of liveById) {
    const c = cacheById.get(id);
    if (!c) continue;
    const cacheDoc = (c.document_number || '').trim();
    const liveDoc = (t.document_number || '').trim();
    if (cacheDoc !== liveDoc) {
      mismatches.push({
        netsuite_internal_id: id,
        trandate: t.trandate,
        field: 'document_number',
        cache_value: cacheDoc,
        live_value: liveDoc,
      });
    }
    const cacheAmt = parseFloat(c.amount || '0');
    if (Math.abs(cacheAmt - t.amount) > 0.005) {
      mismatches.push({
        netsuite_internal_id: id,
        trandate: t.trandate,
        field: 'amount',
        cache_value: cacheAmt.toFixed(2),
        live_value: t.amount.toFixed(2),
      });
    }
  }

  // Totals
  const sumAbs = (xs: Array<{ amount: number }>) => xs.reduce((s, x) => s + Math.abs(x.amount), 0);
  const liveCleared = liveScoped.filter(t => (t.cleared || '').toLowerCase() === 'yes');
  const liveDeposits = liveScoped.filter(t => t.amount > 0);
  const liveChecks = liveScoped.filter(t => t.amount < 0);

  const cacheNums = cache.map(r => ({ amount: parseFloat(r.amount || '0'), cleared: (r.cleared || '').toLowerCase() }));
  const cacheCleared = cacheNums.filter(r => r.cleared === 'yes');

  return {
    success: true,
    account,
    from,
    to,
    counts: {
      cache_rows: cache.length,
      cache_unique_internal_ids: cacheById.size,
      cache_duplicate_internal_ids: dupes.length,
      live_rows_in_period: liveAll.length,
      live_rows_in_scope: liveScoped.length,
    },
    totals: {
      live_deposits_total: Math.round(sumAbs(liveDeposits) * 100) / 100,
      live_checks_total: Math.round(sumAbs(liveChecks) * 100) / 100,
      live_cleared_total: Math.round(liveCleared.reduce((s, t) => s + t.amount, 0) * 100) / 100,
      cache_total: Math.round(cacheNums.reduce((s, r) => s + r.amount, 0) * 100) / 100,
      cache_cleared_total: Math.round(cacheCleared.reduce((s, r) => s + r.amount, 0) * 100) / 100,
    },
    duplicates_sample: dupes.slice(0, 20),
    missing_from_cache_sample: missingFromCache.slice(0, 20),
    extra_in_cache_sample: extraInCache.slice(0, 20),
    field_mismatches_sample: mismatches.slice(0, 20),
    field_mismatch_count: mismatches.length,
  };
}

async function refresh(account: string, from: string, to: string) {
  const live = await getBankCcLive({ date_from: from, date_to: to });
  if (!live.success) {
    return { success: false, error: `Live NS call failed: ${live.error || 'unknown'}` };
  }
  const accountKey = account.toLowerCase();
  const scoped = (live.transactions || []).filter(t =>
    (t.account || '').toLowerCase().includes(accountKey)
  );

  // Transaction: delete every cache row in scope, then insert live.
  const client = await pool.connect();
  let deleted = 0;
  let inserted = 0;
  try {
    await client.query('BEGIN');
    const del = await client.query(
      `DELETE FROM bank_cc_transactions
       WHERE account ILIKE $1
         AND trandate::date >= $2::date
         AND trandate::date <= $3::date`,
      [account, from, to]
    );
    deleted = del.rowCount || 0;

    for (const t of scoped) {
      // Skip rows without an internal_id — they aren't comparable
      // and are exactly the kind of noise we're trying to clean out.
      if (!t.netsuite_internal_id) continue;
      await client.query(
        `INSERT INTO bank_cc_transactions
           (netsuite_internal_id, transaction_type, trandate, account,
            account_internal_id, account_type, amount, document_number,
            cleared, created_by, reconciled, matched)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         ON CONFLICT (netsuite_internal_id) DO UPDATE SET
           transaction_type = EXCLUDED.transaction_type,
           trandate         = EXCLUDED.trandate,
           account          = EXCLUDED.account,
           amount           = EXCLUDED.amount,
           document_number  = EXCLUDED.document_number,
           cleared          = EXCLUDED.cleared,
           reconciled       = EXCLUDED.reconciled,
           matched          = EXCLUDED.matched,
           updated_at       = NOW()`,
        [
          t.netsuite_internal_id,
          t.transaction_type || '',
          t.trandate,
          t.account || '',
          t.account_internal_id || '',
          t.account_type || '',
          String(t.amount),
          t.document_number || '',
          t.cleared || '',
          t.created_by || '',
          t.reconciled || '',
          t.matched || '',
        ]
      );
      inserted++;
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }

  return {
    success: true,
    account, from, to,
    deleted,
    inserted,
    live_rows_in_scope: scoped.length,
    skipped_no_id: scoped.length - inserted,
  };
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const account = searchParams.get('account') || '';
    const from = searchParams.get('from') || '';
    const to = searchParams.get('to') || '';
    if (!account || !from || !to) {
      return NextResponse.json({ success: false, error: 'account, from, to required' }, { status: 400 });
    }
    return NextResponse.json(await diagnose(account, from, to));
  } catch (err) {
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const account = String(body.account || '');
    const from = String(body.from || '');
    const to = String(body.to || '');
    const action = String(body.action || '');
    if (!account || !from || !to) {
      return NextResponse.json({ success: false, error: 'account, from, to required' }, { status: 400 });
    }
    if (action !== 'refresh') {
      return NextResponse.json({ success: false, error: 'POST requires action="refresh" (use GET for diagnose)' }, { status: 400 });
    }
    return NextResponse.json(await refresh(account, from, to));
  } catch (err) {
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
