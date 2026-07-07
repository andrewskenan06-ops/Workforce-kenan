// /api/bank-feeds/plaid/refresh-balance — force-refresh Plaid balances
// for every Plaid Item whose sub-accounts map to the supplied
// bank_account label. Calls Plaid /accounts/get (free, cached by
// Plaid) to update plaid_accounts.current_balance + available_balance.
//
// Scope is intentionally narrow so the user can refresh just the
// account they're reconciling without triggering a full transaction
// sync across every connected bank.
//
// Body: { bank_account }
import { NextRequest, NextResponse } from 'next/server';
import { plaidClient, plaidPool, decryptToken, ensurePlaidSchema } from '@/lib/plaid/client';

export async function POST(request: NextRequest) {
  const startTime = Date.now();
  try {
    await ensurePlaidSchema();
    const body = await request.json().catch(() => ({}));
    const bankAccount = body.bank_account as string | undefined;

    if (!bankAccount) {
      return NextResponse.json({ success: false, error: 'bank_account required' }, { status: 400 });
    }

    // Distinct item_ids whose enabled accounts are mapped to this label.
    const { rows: items } = await plaidPool.query<{
      item_id: string;
      access_token_enc: string;
    }>(
      `SELECT DISTINCT pi.item_id, pi.access_token_enc
       FROM plaid_accounts pa
       JOIN plaid_items pi ON pi.item_id = pa.item_id
       WHERE pa.bank_account_label = $1
         AND pa.enabled = TRUE
         AND pi.status = 'active'`,
      [bankAccount]
    );

    if (items.length === 0) {
      return NextResponse.json({
        success: true,
        bank_account: bankAccount,
        items_refreshed: 0,
        accounts_updated: 0,
        message: 'No mapped Plaid sub-accounts for this NS account.',
      });
    }

    let accountsUpdated = 0;
    const errors: Array<{ item_id: string; error: string }> = [];

    for (const it of items) {
      try {
        const accessToken = decryptToken(it.access_token_enc);
        const res = await plaidClient.accountsGet({ access_token: accessToken });
        for (const a of res.data.accounts) {
          const r = await plaidPool.query(
            `UPDATE plaid_accounts SET
               current_balance = $2,
               available_balance = $3,
               iso_currency_code = $4,
               last_seen_at = NOW()
             WHERE account_id = $1`,
            [
              a.account_id,
              a.balances?.current ?? null,
              a.balances?.available ?? null,
              a.balances?.iso_currency_code || null,
            ]
          );
          accountsUpdated += r.rowCount || 0;
        }
      } catch (err: unknown) {
        const data = (err as { response?: { data?: { error_message?: string } } })?.response?.data;
        errors.push({
          item_id: it.item_id,
          error: data?.error_message || (err instanceof Error ? err.message : String(err)),
        });
      }
    }

    return NextResponse.json({
      success: errors.length === 0,
      bank_account: bankAccount,
      items_refreshed: items.length,
      accounts_updated: accountsUpdated,
      errors,
      executionTimeMs: Date.now() - startTime,
    });
  } catch (err: unknown) {
    console.error('[plaid/refresh-balance]', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
