// /api/bank-feeds/plaid/statements
//
// GET  ?bank_account=...           → list cached statements for an account
// POST { bank_account }            → sync statement metadata from Plaid into the cache
//
// Listing is a pure DB read so it's instant. The Sync action calls
// Plaid /statements/list for every item mapped to the bank_account
// and upserts. PDF download is a separate route (./download).
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';
import { decryptToken } from '@/lib/plaid/client';
import { listStatements } from '@/lib/plaid/statements';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const bankAccount = searchParams.get('bank_account') || '';
  if (!bankAccount) {
    return NextResponse.json({ success: false, error: 'bank_account required' }, { status: 400 });
  }
  const { rows } = await pool.query(
    `SELECT statement_id, item_id, plaid_account_id, bank_account_label,
            to_char(period_start, 'YYYY-MM-DD') as period_start,
            to_char(period_end,   'YYYY-MM-DD') as period_end,
            to_char(posted_date,  'YYYY-MM-DD') as posted_date,
            ending_balance::float as ending_balance,
            pdf_url, pdf_bytes,
            to_char(downloaded_at, 'YYYY-MM-DD HH24:MI') as downloaded_at,
            to_char(last_listed_at, 'YYYY-MM-DD HH24:MI') as last_listed_at
     FROM plaid_statements
     WHERE bank_account_label = $1
     ORDER BY period_end DESC NULLS LAST`,
    [bankAccount]
  );
  return NextResponse.json({ success: true, statements: rows, count: rows.length });
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const bankAccount = String(body.bank_account || '');
    if (!bankAccount) {
      return NextResponse.json({ success: false, error: 'bank_account required' }, { status: 400 });
    }

    // Find Plaid items + accounts mapped to this bank_account.
    const { rows: items } = await pool.query<{
      item_id: string;
      access_token_enc: string;
      account_id: string;
    }>(
      `SELECT DISTINCT pi.item_id, pi.access_token_enc, pa.account_id
       FROM plaid_items pi
       JOIN plaid_accounts pa ON pa.item_id = pi.item_id
       WHERE pa.bank_account_label = $1 AND pa.enabled = TRUE`,
      [bankAccount]
    );
    if (items.length === 0) {
      return NextResponse.json({ success: false, error: 'No Plaid items mapped to this bank account.' }, { status: 404 });
    }

    // Group by item_id — one Plaid call per item, even when multiple
    // accounts on that item are mapped to this bank_account label.
    const itemsByToken: Record<string, { itemId: string; token: string; accountIds: Set<string> }> = {};
    for (const it of items) {
      const key = it.item_id;
      if (!itemsByToken[key]) {
        itemsByToken[key] = {
          itemId: it.item_id,
          token: decryptToken(it.access_token_enc),
          accountIds: new Set<string>(),
        };
      }
      itemsByToken[key].accountIds.add(it.account_id);
    }

    let inserted = 0;
    const errors: string[] = [];
    for (const { itemId, token, accountIds } of Object.values(itemsByToken)) {
      try {
        const result = await listStatements(token);
        for (const a of result.accounts) {
          // Only cache statements for accounts mapped to this bank_account.
          if (!accountIds.has(a.account_id)) continue;
          for (const s of a.statements) {
            // Plaid's "month" is the start of the statement period.
            // Compute period_end as last day of that month (rough but
            // typical — most US bank statements are calendar-month).
            const periodStart = s.month ? new Date(s.month) : null;
            const periodEnd = periodStart
              ? new Date(periodStart.getFullYear(), periodStart.getMonth() + 1, 0)
              : null;
            await pool.query(
              `INSERT INTO plaid_statements (
                 statement_id, item_id, plaid_account_id, bank_account_label,
                 period_start, period_end, last_listed_at
               ) VALUES ($1, $2, $3, $4, $5, $6, NOW())
               ON CONFLICT (statement_id) DO UPDATE SET
                 bank_account_label = EXCLUDED.bank_account_label,
                 last_listed_at = NOW()`,
              [
                s.statement_id, itemId, a.account_id, bankAccount,
                periodStart, periodEnd,
              ]
            );
            inserted++;
          }
        }
      } catch (e) {
        errors.push(`item ${itemId}: ${e instanceof Error ? e.message : 'list failed'}`);
      }
    }

    return NextResponse.json({
      success: true,
      bank_account: bankAccount,
      synced: inserted,
      items: items.length,
      errors,
    });
  } catch (err) {
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
