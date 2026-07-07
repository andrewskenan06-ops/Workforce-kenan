// /api/reconciliation/daily — Intermediate daily/weekly transaction check
// Pulls NetSuite bank/CC transactions for a date range and shows cleared vs uncleared
// No bank statement upload needed — works directly from synced NetSuite data
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export async function GET(request: NextRequest) {
  const startTime = Date.now();
  const { searchParams } = new URL(request.url);
  const account = searchParams.get('account') || '';
  const dateFrom = searchParams.get('date_from') || '';
  const dateTo = searchParams.get('date_to') || '';
  const showCleared = searchParams.get('show_cleared') !== 'false';
  const showUncleared = searchParams.get('show_uncleared') !== 'false';

  if (!account) {
    return NextResponse.json({ error: 'account param required' }, { status: 400 });
  }

  try {
    // Try bank_cc_transactions first, fall back to general_ledger
    let sourceTable = 'bank_cc_transactions';
    let rows: any[];

    try {
      const conditions = ['account ILIKE $1'];
      const params: any[] = [`%${account}%`];

      if (dateFrom) {
        params.push(dateFrom);
        conditions.push(`trandate::date >= $${params.length}::date`);
      }
      if (dateTo) {
        params.push(dateTo);
        conditions.push(`trandate::date <= $${params.length}::date`);
      }

      const clearedConditions: string[] = [];
      if (showCleared && !showUncleared) clearedConditions.push(`cleared = 'Yes'`);
      if (showUncleared && !showCleared) clearedConditions.push(`(cleared != 'Yes' OR cleared IS NULL)`);
      if (clearedConditions.length > 0) conditions.push(clearedConditions[0]);

      const { rows: r } = await pool.query(`
        SELECT id, netsuite_internal_id, trandate::date::text as trandate, account,
               account_type, transaction_type, COALESCE(amount::numeric::float, 0) as amount,
               document_number, cleared, created_by,
               COALESCE(reconciled, '') as reconciled,
               COALESCE(reconcile_date, '') as reconcile_date,
               COALESCE(reconcile_batch, '') as reconcile_batch,
               COALESCE(matched, '') as matched,
               COALESCE(matched_date, '') as matched_date
        FROM bank_cc_transactions
        WHERE ${conditions.join(' AND ')}
        ORDER BY trandate::date DESC, id DESC
      `, params);
      rows = r;
    } catch {
      sourceTable = 'general_ledger';
      const conditions = ['account ILIKE $1', `(account_type ILIKE '%Bank%' OR account_type ILIKE '%Credit%' OR account_type ILIKE '%Card%')`];
      const params: any[] = [`%${account}%`];

      if (dateFrom) {
        params.push(dateFrom);
        conditions.push(`trandate::date >= $${params.length}::date`);
      }
      if (dateTo) {
        params.push(dateTo);
        conditions.push(`trandate::date <= $${params.length}::date`);
      }

      const { rows: r } = await pool.query(`
        SELECT id, COALESCE(netsuite_internal_id, '') as netsuite_internal_id,
               trandate::date::text as trandate, account, account_type,
               transaction_type, COALESCE(amount::numeric::float, 0) as amount,
               document_number, 'No' as cleared,
               COALESCE(user_field, '') as created_by,
               '' as reconciled, '' as reconcile_date, '' as reconcile_batch,
               '' as matched, '' as matched_date
        FROM general_ledger
        WHERE ${conditions.join(' AND ')}
        ORDER BY trandate::date DESC, id DESC
      `, params);
      rows = r;
    }

    // Compute summaries
    const totalDeposits = rows.filter(r => r.amount > 0).reduce((s, r) => s + r.amount, 0);
    const totalPayments = rows.filter(r => r.amount < 0).reduce((s, r) => s + r.amount, 0);
    const isMatched = (r: any) => r.matched === 'T' || r.matched === 'true' || r.matched === true;
    const isReconciled = (r: any) => r.reconciled === 'T' || r.reconciled === 'true' || r.reconciled === true;
    const isCleared = (r: any) => r.cleared === 'Yes' || isMatched(r) || isReconciled(r);
    const clearedCount = rows.filter(isCleared).length;
    const unclearedCount = rows.filter(r => !isCleared(r)).length;
    const clearedTotal = rows.filter(isCleared).reduce((s, r) => s + r.amount, 0);
    const unclearedTotal = rows.filter(r => !isCleared(r)).reduce((s, r) => s + r.amount, 0);
    const matchedCount = rows.filter(isMatched).length;
    const reconciledCount = rows.filter(isReconciled).length;

    // Group by date for daily view
    const byDate = new Map<string, { date: string; count: number; deposits: number; payments: number; cleared: number; uncleared: number }>();
    for (const r of rows) {
      const d = r.trandate;
      if (!byDate.has(d)) {
        byDate.set(d, { date: d, count: 0, deposits: 0, payments: 0, cleared: 0, uncleared: 0 });
      }
      const entry = byDate.get(d)!;
      entry.count++;
      if (r.amount > 0) entry.deposits += r.amount;
      else entry.payments += r.amount;
      if (isCleared(r)) entry.cleared++;
      else entry.uncleared++;
    }

    // Group by type
    const byType = new Map<string, { type: string; count: number; total: number }>();
    for (const r of rows) {
      const t = r.transaction_type || 'Unknown';
      if (!byType.has(t)) byType.set(t, { type: t, count: 0, total: 0 });
      const entry = byType.get(t)!;
      entry.count++;
      entry.total += r.amount;
    }

    return NextResponse.json({
      success: true,
      source_table: sourceTable,
      account,
      date_range: { from: dateFrom || 'all', to: dateTo || 'all' },
      summary: {
        total_transactions: rows.length,
        total_deposits: Math.round(totalDeposits * 100) / 100,
        total_payments: Math.round(totalPayments * 100) / 100,
        net: Math.round((totalDeposits + totalPayments) * 100) / 100,
        cleared: { count: clearedCount, total: Math.round(clearedTotal * 100) / 100 },
        uncleared: { count: unclearedCount, total: Math.round(unclearedTotal * 100) / 100 },
        matched: matchedCount,
        reconciled: reconciledCount,
      },
      by_date: Array.from(byDate.values()),
      by_type: Array.from(byType.values()),
      transactions: rows,
      duration: `${Date.now() - startTime}ms`,
    });
  } catch (err: unknown) {
    console.error('Daily reconcile error:', err);
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
