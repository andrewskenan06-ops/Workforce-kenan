// /api/bank-feeds/plaid/link-token — returns a Plaid Link token used
// to initialize the Link SDK on the client. Call this right before
// showing the "Connect bank" button; the token is short-lived (~30 min)
// and scoped to a single user session.
import { NextRequest, NextResponse } from 'next/server';
import { plaidClient, plaidProducts, plaidCountryCodes, plaidPool, decryptToken, ensurePlaidSchema } from '@/lib/plaid/client';
import { Products } from 'plaid';

export async function POST(request: NextRequest) {
  try {
    if (!process.env.PLAID_CLIENT_ID || !process.env.PLAID_SECRET) {
      return NextResponse.json({
        success: false,
        error: 'Plaid credentials not configured. Set PLAID_CLIENT_ID and PLAID_SECRET in environment.',
      }, { status: 500 });
    }
    await ensurePlaidSchema();

    const body = await request.json().catch(() => ({}));
    // Update mode: client passes { item_id } to re-auth an existing
    // Item (typical after ITEM_LOGIN_REQUIRED). We resolve it to the
    // encrypted access_token server-side — the client never sees tokens.
    let accessToken: string | undefined = body.access_token;
    const itemId: string | undefined = body.item_id;
    if (!accessToken && itemId) {
      const { rows } = await plaidPool.query<{ access_token_enc: string }>(
        `SELECT access_token_enc FROM plaid_items WHERE item_id = $1 LIMIT 1`,
        [itemId]
      );
      if (!rows[0]) {
        return NextResponse.json({ success: false, error: 'Item not found' }, { status: 404 });
      }
      accessToken = decryptToken(rows[0].access_token_enc);
    }

    const clientUserId: string = body.user_id || 'cls-default-user';
    const webhook = process.env.PLAID_WEBHOOK_URL;
    // OAuth-flow banks (Chase, Capital One, Wells Fargo Business, USAA,
    // etc.) require a registered redirect_uri that matches a URI in the
    // Plaid dashboard. Pass PLAID_REDIRECT_URI from env; without it,
    // selecting those banks in Link fails with "Internal error occurred".
    const redirectUri = process.env.PLAID_REDIRECT_URI;

    // Required vs optional products. Yesterday this was just
    // `transactions` and Link worked everywhere. When `statements` got
    // added to PLAID_PRODUCTS, Link started rejecting institutions
    // that don't support statements because Plaid treats `products` as
    // a hard requirement. Split into required (transactions and any
    // other core) vs optional (statements, signal, recurring-tx) so
    // Link succeeds against every bank and statements scope is
    // granted only where supported.
    const OPTIONAL_PRODUCT_NAMES = new Set(['statements', 'signal', 'recurring_transactions']);
    const requiredProducts = plaidProducts.filter(p => !OPTIONAL_PRODUCT_NAMES.has(String(p))) as Products[];
    const optionalProducts = plaidProducts.filter(p => OPTIONAL_PRODUCT_NAMES.has(String(p))) as Products[];
    const wantsStatements =
      plaidProducts.some(p => String(p) === 'statements') ||
      // Also when re-auth (access_token mode) — still need the config
      // if the existing item has the statements scope.
      false;

    // Plaid requires a `statements` config object whenever the product
    // is requested (required OR optional). It defines the date window
    // for the historical PDFs Plaid should make available. We default
    // to last 2 years — Plaid's typical max — so every available
    // statement is accessible.
    const today = new Date();
    const twoYearsAgo = new Date(today.getFullYear() - 2, today.getMonth(), today.getDate());
    const fmtDate = (d: Date) => d.toISOString().slice(0, 10);
    const statementsConfig = wantsStatements
      ? { start_date: fmtDate(twoYearsAgo), end_date: fmtDate(today) }
      : null;

    const tokenRes = await plaidClient.linkTokenCreate({
      user: { client_user_id: clientUserId },
      client_name: 'Cummin Landscape Supply',
      language: 'en',
      country_codes: plaidCountryCodes,
      ...(accessToken
        ? { access_token: accessToken }
        : {
            products: requiredProducts.length > 0 ? requiredProducts : (['transactions'] as Products[]),
            ...(optionalProducts.length > 0 ? { optional_products: optionalProducts } : {}),
          }),
      ...(statementsConfig ? { statements: statementsConfig } : {}),
      ...(webhook ? { webhook } : {}),
      ...(redirectUri ? { redirect_uri: redirectUri } : {}),
    });

    return NextResponse.json({
      success: true,
      link_token: tokenRes.data.link_token,
      expiration: tokenRes.data.expiration,
    });
  } catch (err: unknown) {
    const plaidMsg = (err as { response?: { data?: { error_message?: string } } })?.response?.data?.error_message;
    const message = plaidMsg || (err instanceof Error ? err.message : 'Unknown error');
    console.error('[plaid/link-token]', message);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
