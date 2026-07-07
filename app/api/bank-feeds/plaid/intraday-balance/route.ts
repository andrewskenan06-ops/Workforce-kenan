// /api/bank-feeds/plaid/intraday-balance — TRUE real-time balance.
// Unlike /accounts/get (which returns Plaid's own cached balance,
// refreshed 1-4x/day), /accounts/balance/get forces Plaid to query
// the bank live. Costs $0.10 per successful call under Plaid's
// Balance product; worth it for intraday reconciliation.
//
// Updates plaid_accounts.current_balance + available_balance on
// success so the rest of the UI picks up the fresh number through
// the normal loadPlaidBalance path.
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

    // Find every enabled, mapped sub-account + its parent Item's token.
    const { rows } = await plaidPool.query<{
      account_id: string;
      item_id: string;
      access_token_enc: string;
    }>(
      `SELECT pa.account_id, pi.item_id, pi.access_token_enc
       FROM plaid_accounts pa
       JOIN plaid_items pi ON pi.item_id = pa.item_id
       WHERE pa.bank_account_label = $1
         AND pa.enabled = TRUE
         AND pi.status = 'active'`,
      [bankAccount]
    );

    if (rows.length === 0) {
      return NextResponse.json({
        success: true,
        bank_account: bankAccount,
        accounts_updated: 0,
        message: 'No mapped Plaid sub-accounts for this NS account.',
      });
    }

    // Group sub-accounts by item so each Item hits /accounts/balance/get
    // once with all its account_ids — Plaid charges per call, and a
    // single call can cover multiple sub-accounts on the same Item.
    const byItem = new Map<string, { token: string; accountIds: string[] }>();
    for (const r of rows) {
      const entry = byItem.get(r.item_id);
      if (entry) entry.accountIds.push(r.account_id);
      else byItem.set(r.item_id, { token: r.access_token_enc, accountIds: [r.account_id] });
    }

    let accountsUpdated = 0;
    const errors: Array<{ item_id: string; error: string }> = [];

    for (const [itemId, { token, accountIds }] of byItem) {
      try {
        const accessToken = decryptToken(token);
        const res = await plaidClient.accountsBalanceGet({
          access_token: accessToken,
          options: { account_ids: accountIds },
        });
        for (const a of res.data.accounts) {
          const u = await plaidPool.query(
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
          accountsUpdated += u.rowCount || 0;
        }
      } catch (err: unknown) {
        const data = (err as { response?: { data?: { error_message?: string } } })?.response?.data;
        errors.push({
          item_id: itemId,
          error: data?.error_message || (err instanceof Error ? err.message : String(err)),
        });
      }
    }

    return NextResponse.json({
      success: errors.length === 0,
      bank_account: bankAccount,
      items_queried: byItem.size,
      accounts_updated: accountsUpdated,
      errors,
      cost_estimate_usd: byItem.size * 0.10,
      executionTimeMs: Date.now() - startTime,
    });
  } catch (err: unknown) {
    console.error('[plaid/intraday-balance]', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
