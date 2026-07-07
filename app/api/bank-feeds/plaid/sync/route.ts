// /api/bank-feeds/plaid/sync — pulls new transactions for every
// connected Plaid Item via /transactions/sync (cursor-based delta) and
// upserts them into bank_statement_transactions so the existing
// match/rules/tie-out engine "just works" on them.
//
// Invocation modes:
//   GET  /sync            — sync all active Items (called by cron)
//   GET  /sync?item_id=X  — sync one Item (called from UI "Sync now")
//   POST body { item_id } — same as GET one Item
//
// Plaid's /transactions/sync is free under the base Transactions
// product and returns added/modified/removed since the stored cursor.
// Dedup in bank_statement_transactions is on (bank_account, fitid)
// where fitid = Plaid's transaction_id — no extra collision handling
// needed.
import { NextRequest, NextResponse } from 'next/server';
import { plaidClient, plaidPool, decryptToken, ensurePlaidSchema } from '@/lib/plaid/client';
import type { Transaction } from 'plaid';

interface AccountMap {
  [accountId: string]: {
    bank_account_label: string;
    name: string | null;
    mask: string | null;
  };
}

interface SkippedAccount {
  account_id: string;
  name: string | null;
  mask: string | null;
  reason: 'disabled' | 'no_label' | 'scope_filter';
}

async function syncItem(itemId: string, opts?: { bankAccountLabel?: string | null }): Promise<{
  added: number;
  modified: number;
  removed: number;
  cursor: string | null;
  error?: string;
  /** Plaid error_code when the sync failed (e.g. ITEM_LOGIN_REQUIRED)
   *  so the UI can trigger the right remediation (Reconnect button). */
  error_code?: string;
  /** Sub-accounts we intentionally did NOT sync, with the reason
   *  (unmapped, disabled, narrow-scope filter). UI surfaces these so
   *  the user knows why some transactions might be missing. */
  skipped_accounts?: SkippedAccount[];
}> {
  const { rows } = await plaidPool.query<{
    access_token_enc: string;
    cursor: string | null;
    institution_name: string | null;
  }>(
    `SELECT access_token_enc, cursor, institution_name
     FROM plaid_items WHERE item_id = $1 AND status = 'active' LIMIT 1`,
    [itemId]
  );
  if (!rows[0]) return { added: 0, modified: 0, removed: 0, cursor: null, error: 'Item not found or inactive' };

  const accessToken = decryptToken(rows[0].access_token_enc);
  let cursor = rows[0].cursor || undefined;

  // Build account_id → bank_account_label map. Default to
  // "<Institution> **<mask>" when no explicit label is set. Disabled
  // accounts (user unchecked "sync this") are omitted from the map,
  // which means upsertTransaction() skips them since it treats an
  // unknown account_id as unexpected.
  const { rows: acctRows } = await plaidPool.query<{
    account_id: string;
    name: string | null;
    mask: string | null;
    bank_account_label: string | null;
    enabled: boolean;
  }>(
    `SELECT account_id, name, mask, bank_account_label, enabled
     FROM plaid_accounts WHERE item_id = $1`,
    [itemId]
  );
  // Skip any Plaid sub-account that isn't enabled OR lacks an
  // explicit bank_account_label. Earlier versions used a fallback
  // ("Wells Fargo **0444") which caused ledger pollution: rows landed
  // under throwaway labels the NS account dropdown couldn't match,
  // and later remapping left orphaned rows under the old label.
  // Now: no label = no sync for that account. Forces the user to
  // resolve mapping before Plaid data touches the ledger.
  const accountMap: AccountMap = {};
  const skipped: SkippedAccount[] = [];
  for (const a of acctRows) {
    if (!a.enabled) {
      skipped.push({ account_id: a.account_id, name: a.name, mask: a.mask, reason: 'disabled' });
      continue;
    }
    if (!a.bank_account_label) {
      skipped.push({ account_id: a.account_id, name: a.name, mask: a.mask, reason: 'no_label' });
      continue;
    }
    const label = a.bank_account_label;
    if (opts?.bankAccountLabel && label !== opts.bankAccountLabel) {
      skipped.push({ account_id: a.account_id, name: a.name, mask: a.mask, reason: 'scope_filter' });
      continue;
    }
    accountMap[a.account_id] = { bank_account_label: label, name: a.name, mask: a.mask };
  }

  // If no accounts qualify, short-circuit with zero counts — cursor
  // shouldn't advance when we only partially synced to avoid losing
  // data on the other accounts in a narrow-scope run.
  if (Object.keys(accountMap).length === 0) {
    return { added: 0, modified: 0, removed: 0, cursor: cursor || null, skipped_accounts: skipped };
  }

  // Loop until has_more = false — Plaid pages at 500/response.
  let totalAdded = 0;
  let totalModified = 0;
  let totalRemoved = 0;
  let hasMore = true;
  let attempts = 0;
  while (hasMore && attempts < 20) {
    attempts++;
    let res;
    try {
      res = await plaidClient.transactionsSync({
        access_token: accessToken,
        cursor,
        count: 500,
      });
    } catch (err: unknown) {
      // Plaid error body: { error_code, error_message, error_type }.
      // ITEM_LOGIN_REQUIRED is the common one — user changed bank
      // password / MFA lapsed. Flip the Item status so the UI can
      // render a Reconnect button.
      const data = (err as { response?: { data?: { error_code?: string; error_message?: string } } })?.response?.data;
      const errorCode = data?.error_code || 'UNKNOWN';
      const errorMessage = data?.error_message || (err instanceof Error ? err.message : String(err));
      const nextStatus = errorCode === 'ITEM_LOGIN_REQUIRED' ? 'login_required' : 'error';
      await plaidPool.query(
        `UPDATE plaid_items SET status = $2, last_error = $3, updated_at = NOW() WHERE item_id = $1`,
        [itemId, nextStatus, `${errorCode}: ${errorMessage}`]
      );
      return { added: totalAdded, modified: totalModified, removed: totalRemoved, cursor: cursor || null, error: errorMessage, error_code: errorCode };
    }
    const added: Transaction[] = res.data.added;
    const modified: Transaction[] = res.data.modified;
    const removed = res.data.removed; // {transaction_id}[]

    for (const t of added) {
      await upsertTransaction(t, accountMap);
      totalAdded++;
    }
    for (const t of modified) {
      await upsertTransaction(t, accountMap);
      totalModified++;
    }
    for (const r of removed) {
      // Plaid flagged a previously-added txn as removed (e.g. pending
      // that never posted). Scope by bank_account (via the account map)
      // so we only delete rows on accounts tied to THIS Item — even
      // though transaction_id is globally unique at Plaid, defense in
      // depth against any future cross-Item collision.
      const acctLabels = Object.values(accountMap).map(v => v.bank_account_label);
      if (acctLabels.length === 0) continue;
      await plaidPool.query(
        `DELETE FROM bank_statement_transactions
         WHERE fitid = $1 AND bank_account = ANY($2::text[])`,
        [r.transaction_id, acctLabels]
      );
      totalRemoved++;
    }

    cursor = res.data.next_cursor;
    hasMore = res.data.has_more;
  }

  // Narrow-scope syncs (caller supplied bankAccountLabel) DO NOT
  // advance the cursor. Plaid's /transactions/sync returns deltas
  // for the whole Item; if we advance while only upserting a subset,
  // changes on the un-filtered accounts are lost forever. Leaving
  // the cursor stale means the next full sync re-delivers those
  // deltas — upserts are idempotent, so no duplication.
  const shouldAdvanceCursor = !opts?.bankAccountLabel;
  await plaidPool.query(
    shouldAdvanceCursor
      ? `UPDATE plaid_items
         SET cursor = $2,
             last_sync_at = NOW(),
             last_error = NULL,
             status = 'active',
             updated_at = NOW()
         WHERE item_id = $1`
      : `UPDATE plaid_items
         SET last_sync_at = NOW(),
             last_error = NULL,
             status = 'active',
             updated_at = NOW()
         WHERE item_id = $1`,
    shouldAdvanceCursor ? [itemId, cursor] : [itemId]
  );

  // Also refresh account balances so the UI can show them.
  try {
    const balRes = await plaidClient.accountsGet({ access_token: accessToken });
    for (const a of balRes.data.accounts) {
      await plaidPool.query(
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
    }
  } catch { /* balance refresh is best-effort */ }

  return { added: totalAdded, modified: totalModified, removed: totalRemoved, cursor: cursor || null, skipped_accounts: skipped };
}

/**
 * Upsert a Plaid transaction into bank_statement_transactions. Uses
 * Plaid's transaction_id as FITID (stable across syncs per Plaid's
 * guarantee) so the existing dedup index handles re-syncs for free.
 *
 * Sign convention: Plaid returns amounts as POSITIVE for outflows
 * (debits) and NEGATIVE for inflows (credits) — opposite of OFX. We
 * invert here so all downstream code sees the OFX convention (negative
 * = money out).
 */
async function upsertTransaction(t: Transaction, accountMap: AccountMap) {
  const acct = accountMap[t.account_id];
  if (!acct) return; // unexpected — account not in our map
  const signedAmount = -t.amount; // flip to OFX convention
  const description = [t.name, t.merchant_name && t.merchant_name !== t.name ? t.merchant_name : null]
    .filter(Boolean)
    .join(' — ');
  const reference = t.check_number || '';
  const trnType = t.transaction_code || (Array.isArray(t.category) ? t.category[0] : null) || '';

  // Existing-row check so we can preserve status + matched_ns_id on
  // Plaid modify events (pending→posted).
  const { rows: existing } = await plaidPool.query<{ id: number }>(
    `SELECT id FROM bank_statement_transactions
     WHERE bank_account = $1 AND fitid = $2 LIMIT 1`,
    [acct.bank_account_label, t.transaction_id]
  );

  if (existing[0]) {
    await plaidPool.query(
      `UPDATE bank_statement_transactions SET
         posted_date   = $3,
         amount        = $4,
         description   = $5,
         reference     = $6,
         trn_type      = $7,
         last_seen_at  = NOW()
       WHERE id = $1 AND bank_account = $2`,
      [existing[0].id, acct.bank_account_label, t.date, signedAmount, description, reference, trnType]
    );
  } else {
    await plaidPool.query(
      `INSERT INTO bank_statement_transactions (
         bank_account, fitid, row_hash, posted_date, amount, description,
         reference, trn_type, balance, source_format, source_filename, status
       ) VALUES ($1, $2, NULL, $3, $4, $5, $6, $7, NULL, 'plaid', $8, 'new')
       ON CONFLICT (bank_account, fitid) WHERE fitid IS NOT NULL DO NOTHING`,
      [
        acct.bank_account_label,
        t.transaction_id,
        t.date,
        signedAmount,
        description,
        reference,
        trnType,
        `plaid:${t.transaction_id.slice(0, 8)}`,
      ]
    );
  }
}

async function handle(request: NextRequest, itemIdFromBody?: string, bankAccountFromBody?: string | null) {
  const startTime = Date.now();
  try {
    await ensurePlaidSchema();
    const { searchParams } = new URL(request.url);
    const itemIdFromQuery = searchParams.get('item_id');
    const bankAccountFromQuery = searchParams.get('bank_account');
    const itemId = itemIdFromBody || itemIdFromQuery;
    const bankAccountLabel = bankAccountFromBody ?? bankAccountFromQuery ?? null;

    if (itemId) {
      const result = await syncItem(itemId, { bankAccountLabel });
      if (result.error) {
        await plaidPool.query(
          `UPDATE plaid_items SET last_error = $2, updated_at = NOW() WHERE item_id = $1`,
          [itemId, result.error]
        );
      }
      return NextResponse.json({
        success: !result.error,
        ...result,
        executionTimeMs: Date.now() - startTime,
      });
    }

    // Sync all active Items (cron path).
    const { rows: items } = await plaidPool.query<{ item_id: string }>(
      `SELECT item_id FROM plaid_items WHERE status = 'active'`
    );

    const perItem: Record<string, Awaited<ReturnType<typeof syncItem>>> = {};
    let added = 0, modified = 0, removed = 0;
    for (const { item_id } of items) {
      try {
        const r = await syncItem(item_id, { bankAccountLabel });
        perItem[item_id] = r;
        added += r.added; modified += r.modified; removed += r.removed;
        if (r.error) {
          await plaidPool.query(
            `UPDATE plaid_items SET last_error = $2, updated_at = NOW() WHERE item_id = $1`,
            [item_id, r.error]
          );
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        perItem[item_id] = { added: 0, modified: 0, removed: 0, cursor: null, error: msg };
        await plaidPool.query(
          `UPDATE plaid_items SET last_error = $2, updated_at = NOW() WHERE item_id = $1`,
          [item_id, msg]
        );
      }
    }

    return NextResponse.json({
      success: true,
      items_synced: items.length,
      totals: { added, modified, removed },
      per_item: perItem,
      executionTimeMs: Date.now() - startTime,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('[plaid/sync]', message);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function GET(request: NextRequest) { return handle(request); }
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  return handle(request, body.item_id, body.bank_account ?? null);
}
