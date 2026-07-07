// /api/bank-feeds/plaid/items — list connected Plaid Items + the
// accounts under each. Powers the "Connected banks" panel on the UI.
//
// GET    — list all
// DELETE /items?item_id=X — remove an Item (plaid.itemRemove + cascade
//          delete from plaid_items; transactions already ingested stay
//          in bank_statement_transactions as historical record).
// POST   /items  { item_id, account_id, bank_account_label } — set the
//          bank_account name we tag new transactions with.
import { NextRequest, NextResponse } from 'next/server';
import { plaidClient, plaidPool, decryptToken, ensurePlaidSchema } from '@/lib/plaid/client';

export async function GET() {
  try {
    await ensurePlaidSchema();
    const { rows: items } = await plaidPool.query(
      `SELECT
         i.id, i.item_id, i.institution_id, i.institution_name,
         i.status, i.last_sync_at, i.last_error, i.created_at
       FROM plaid_items i
       ORDER BY i.created_at DESC`
    );

    const { rows: accounts } = await plaidPool.query(
      `SELECT
         item_id, account_id, name, official_name, mask, type, subtype,
         bank_account_label, current_balance, available_balance, iso_currency_code,
         enabled, last_seen_at
       FROM plaid_accounts
       ORDER BY item_id, name`
    );

    const accountsByItem: Record<string, typeof accounts> = {};
    for (const a of accounts) {
      (accountsByItem[a.item_id] ||= []).push(a);
    }

    return NextResponse.json({
      success: true,
      items: items.map(it => ({ ...it, accounts: accountsByItem[it.item_id] || [] })),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('[plaid/items GET]', message);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    await ensurePlaidSchema();
    const body = await request.json();
    const { item_id, account_id, bank_account_label, enabled } = body;
    if (!account_id) {
      return NextResponse.json({ success: false, error: 'account_id required' }, { status: 400 });
    }
    // Support partial updates — only touch the columns the caller sent
    // so toggling enabled doesn't also blank bank_account_label.
    if (bank_account_label !== undefined) {
      await plaidPool.query(
        `UPDATE plaid_accounts SET bank_account_label = $2 WHERE account_id = $1`,
        [account_id, bank_account_label || null]
      );
    }
    if (typeof enabled === 'boolean') {
      await plaidPool.query(
        `UPDATE plaid_accounts SET enabled = $2 WHERE account_id = $1`,
        [account_id, enabled]
      );
    }
    return NextResponse.json({ success: true, item_id, account_id, bank_account_label, enabled });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('[plaid/items POST]', message);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    await ensurePlaidSchema();
    const { searchParams } = new URL(request.url);
    const itemId = searchParams.get('item_id');
    if (!itemId) {
      return NextResponse.json({ success: false, error: 'item_id required' }, { status: 400 });
    }

    // Revoke at Plaid first (best-effort) so we stop being billed for it.
    try {
      const { rows } = await plaidPool.query<{ access_token_enc: string }>(
        `SELECT access_token_enc FROM plaid_items WHERE item_id = $1 LIMIT 1`,
        [itemId]
      );
      if (rows[0]) {
        await plaidClient.itemRemove({ access_token: decryptToken(rows[0].access_token_enc) });
      }
    } catch (e) {
      console.error('[plaid/items DELETE] itemRemove failed (continuing):', e);
    }

    await plaidPool.query(`DELETE FROM plaid_items WHERE item_id = $1`, [itemId]);
    return NextResponse.json({ success: true, deleted: itemId });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('[plaid/items DELETE]', message);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
