// /api/bank-feeds/plaid/exchange — exchanges a public_token (returned
// by Plaid Link on successful connection) for an access_token, then
// persists the Item + account metadata. After this runs, the Item can
// be /synced to pull transactions.
import { NextRequest, NextResponse } from 'next/server';
import { plaidClient, plaidPool, encryptToken, ensurePlaidSchema } from '@/lib/plaid/client';

export async function POST(request: NextRequest) {
  try {
    await ensurePlaidSchema();
    const body = await request.json();
    const publicToken: string | undefined = body.public_token;
    const metadata = body.metadata || {};

    if (!publicToken) {
      return NextResponse.json({ success: false, error: 'public_token required' }, { status: 400 });
    }

    const exchangeRes = await plaidClient.itemPublicTokenExchange({ public_token: publicToken });
    const accessToken = exchangeRes.data.access_token;
    const itemId = exchangeRes.data.item_id;

    // Pull institution + accounts so the user sees what they just
    // connected immediately (no second roundtrip needed).
    const itemRes = await plaidClient.itemGet({ access_token: accessToken });
    const institutionId = itemRes.data.item.institution_id || null;
    let institutionName: string | null = metadata?.institution?.name || null;
    if (institutionId && !institutionName) {
      try {
        const instRes = await plaidClient.institutionsGetById({
          institution_id: institutionId,
          country_codes: (process.env.PLAID_COUNTRY_CODES || 'US').split(',').map(s => s.trim()) as any,
        });
        institutionName = instRes.data.institution.name;
      } catch { /* best-effort */ }
    }

    const accountsRes = await plaidClient.accountsGet({ access_token: accessToken });
    const accounts = accountsRes.data.accounts;

    // Upsert Item
    await plaidPool.query(
      `INSERT INTO plaid_items (item_id, access_token_enc, institution_id, institution_name, products, webhook, status, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'active', NOW())
       ON CONFLICT (item_id) DO UPDATE SET
         access_token_enc = EXCLUDED.access_token_enc,
         institution_id   = EXCLUDED.institution_id,
         institution_name = EXCLUDED.institution_name,
         products         = EXCLUDED.products,
         status           = 'active',
         last_error       = NULL,
         updated_at       = NOW()`,
      [
        itemId,
        encryptToken(accessToken),
        institutionId,
        institutionName,
        itemRes.data.item.products || [],
        process.env.PLAID_WEBHOOK_URL || null,
      ]
    );

    // Upsert accounts
    for (const acct of accounts) {
      await plaidPool.query(
        `INSERT INTO plaid_accounts (item_id, account_id, name, official_name, mask, type, subtype,
           current_balance, available_balance, iso_currency_code, last_seen_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())
         ON CONFLICT (account_id) DO UPDATE SET
           name              = EXCLUDED.name,
           official_name     = EXCLUDED.official_name,
           mask              = EXCLUDED.mask,
           type              = EXCLUDED.type,
           subtype           = EXCLUDED.subtype,
           current_balance   = EXCLUDED.current_balance,
           available_balance = EXCLUDED.available_balance,
           iso_currency_code = EXCLUDED.iso_currency_code,
           last_seen_at      = NOW()`,
        [
          itemId,
          acct.account_id,
          acct.name || null,
          acct.official_name || null,
          acct.mask || null,
          acct.type || null,
          acct.subtype || null,
          acct.balances?.current ?? null,
          acct.balances?.available ?? null,
          acct.balances?.iso_currency_code || null,
        ]
      );
    }

    return NextResponse.json({
      success: true,
      item_id: itemId,
      institution_name: institutionName,
      accounts: accounts.map(a => ({
        account_id: a.account_id,
        name: a.name,
        mask: a.mask,
        type: a.type,
        subtype: a.subtype,
      })),
    });
  } catch (err: unknown) {
    const plaidMsg = (err as { response?: { data?: { error_message?: string } } })?.response?.data?.error_message;
    const message = plaidMsg || (err instanceof Error ? err.message : 'Unknown error');
    console.error('[plaid/exchange]', message);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
