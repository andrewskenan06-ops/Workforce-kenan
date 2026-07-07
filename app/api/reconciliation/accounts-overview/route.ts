// /api/reconciliation/accounts-overview — one-call summary for the
// bank-rec home page. Returns every NS bank/CC/LOC account with the
// data needed to render an account card:
//   - account_type (Bank | CreditCard | OtherCurrLiab | etc.)
//   - uncleared count + total count from the NS mirror
//   - last matched_at timestamp from bank_statement_transactions
//   - last Plaid sync timestamp + last_error
//   - live Plaid balance (sum of mapped sub-accounts, sign-flipped
//     for CC liabilities)
//   - baseline date + amount when set
//
// Avoids N round-trips on the home page.
import { NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

interface AccountOverview {
  account: string;
  account_type: string | null;
  uncleared_count: number;
  total_count: number;
  last_matched_at: string | null;
  last_reconciled_at: string | null;
  last_plaid_sync_at: string | null;
  plaid_last_error: string | null;
  plaid_balance: number | null;
  baseline_date: string | null;
  baseline_balance: number | null;
  unmatched_bank_count: number;
  excluded: boolean;
  /** Plaid sub-accounts mapped to this NS account, or that look like
   *  they could (institution + mask hint). Used by the home card to
   *  render an inline mapping action when none are mapped yet. */
  plaid_accounts_here: Array<{
    account_id: string;
    name: string;
    mask: string;
    type: string;
    institution: string;
    enabled: boolean;
  }>;
}

interface UnmappedPlaidAccount {
  account_id: string;
  item_id: string;
  name: string;
  mask: string;
  type: string;
  institution: string;
  enabled: boolean;
}

export async function GET() {
  const startTime = Date.now();
  try {
    // 1. NS mirror: every account with type + cleared/uncleared counts.
    let mirrorRows: { account: string; account_type: string | null; total_count: number; uncleared_count: number }[] = [];
    try {
      const { rows } = await pool.query<{
        account: string;
        account_type: string | null;
        total_count: string;
        uncleared_count: string;
      }>(
        `SELECT
           account,
           MAX(account_type) as account_type,
           COUNT(*)::text as total_count,
           COUNT(*) FILTER (
             WHERE (cleared IS NULL OR cleared = '' OR cleared <> 'Yes')
               AND (matched IS NULL OR matched = '' OR matched <> 'T')
           )::text as uncleared_count
         FROM bank_cc_transactions
         GROUP BY account
         ORDER BY account`
      );
      mirrorRows = rows.map(r => ({
        account: r.account,
        account_type: r.account_type,
        total_count: parseInt(r.total_count, 10),
        uncleared_count: parseInt(r.uncleared_count, 10),
      }));
    } catch (e) {
      console.error('[accounts-overview] mirror query failed:', e);
    }

    // 2. Last matched_at per account from the bank ledger.
    const lastMatchByAccount = new Map<string, string>();
    const unmatchedCountByAccount = new Map<string, number>();
    try {
      const { rows } = await pool.query<{
        bank_account: string;
        last_matched_at: string | null;
        unmatched_count: string;
      }>(
        `SELECT
           bank_account,
           MAX(matched_at)::text as last_matched_at,
           COUNT(*) FILTER (WHERE status = 'new')::text as unmatched_count
         FROM bank_statement_transactions
         GROUP BY bank_account`
      );
      for (const r of rows) {
        if (r.last_matched_at) lastMatchByAccount.set(r.bank_account, r.last_matched_at);
        unmatchedCountByAccount.set(r.bank_account, parseInt(r.unmatched_count, 10));
      }
    } catch { /* table may not exist yet */ }

    // 3. Plaid sync metadata — last sync + last error per Item, then
    //    flow it down to each mapped sub-account (so the user sees
    //    "Wells Fargo synced 12m ago" on every Wells account).
    const plaidSyncByAccount = new Map<string, { sync_at: string | null; error: string | null }>();
    const plaidBalanceByAccount = new Map<string, number>();
    try {
      const { rows } = await pool.query<{
        bank_account_label: string | null;
        last_sync_at: string | null;
        last_error: string | null;
        type: string | null;
        current_balance: string | null;
        enabled: boolean;
      }>(
        `SELECT
           pa.bank_account_label,
           pi.last_sync_at::text,
           pi.last_error,
           pa.type,
           pa.current_balance::text,
           pa.enabled
         FROM plaid_accounts pa
         JOIN plaid_items pi ON pi.item_id = pa.item_id`
      );
      for (const r of rows) {
        if (!r.bank_account_label || r.enabled === false) continue;
        // Sync metadata: latest wins per account.
        const existing = plaidSyncByAccount.get(r.bank_account_label);
        if (!existing || (r.last_sync_at && (!existing.sync_at || r.last_sync_at > existing.sync_at))) {
          plaidSyncByAccount.set(r.bank_account_label, {
            sync_at: r.last_sync_at,
            error: r.last_error,
          });
        }
        // Balance: sum across sub-accounts with sign flip for CC.
        const cur = parseFloat(r.current_balance || '');
        if (Number.isFinite(cur)) {
          const signed = /credit/i.test(r.type || '') ? -cur : cur;
          plaidBalanceByAccount.set(
            r.bank_account_label,
            (plaidBalanceByAccount.get(r.bank_account_label) || 0) + signed
          );
        }
      }
    } catch { /* plaid tables may not exist yet */ }

    // 3b. Plaid sub-account directory — used both to surface
    //     mapped accounts on each card AND to flag UNMAPPED
    //     sub-accounts as "needs mapping" cards on the home.
    const plaidByLabel = new Map<string, AccountOverview['plaid_accounts_here']>();
    const unmappedPlaid: UnmappedPlaidAccount[] = [];
    try {
      const { rows } = await pool.query<{
        account_id: string;
        item_id: string;
        name: string | null;
        official_name: string | null;
        mask: string | null;
        type: string | null;
        bank_account_label: string | null;
        enabled: boolean;
        institution_name: string | null;
      }>(
        `SELECT pa.account_id, pa.item_id, pa.name, pa.official_name, pa.mask,
                pa.type, pa.bank_account_label, pa.enabled, pi.institution_name
         FROM plaid_accounts pa
         JOIN plaid_items pi ON pi.item_id = pa.item_id`
      );
      for (const r of rows) {
        const label = r.bank_account_label || '';
        const card = {
          account_id: r.account_id,
          name: r.name || r.official_name || r.type || 'Account',
          mask: r.mask || '',
          type: r.type || '',
          institution: r.institution_name || 'Plaid',
          enabled: r.enabled,
        };
        if (label) {
          if (!plaidByLabel.has(label)) plaidByLabel.set(label, []);
          plaidByLabel.get(label)!.push(card);
        } else if (r.enabled) {
          unmappedPlaid.push({ ...card, item_id: r.item_id });
        }
      }
    } catch { /* plaid tables may not exist yet */ }

    // 3c. Per-account settings (exclude flag).
    const settingsByAccount = new Map<string, { excluded: boolean }>();
    try {
      const { rows } = await pool.query<{
        account_name: string;
        excluded: boolean;
      }>(`SELECT account_name, excluded FROM bank_account_settings`);
      for (const r of rows) settingsByAccount.set(r.account_name, { excluded: r.excluded });
    } catch { /* table may not exist yet */ }

    // 3d. Last reconciled-at — when the user last completed a
    //     Statement-type session for the account. Distinct from
    //     last_matched_at; reconciled implies a closed period.
    const lastReconciledByAccount = new Map<string, string>();
    try {
      const { rows } = await pool.query<{
        account_name: string;
        last_reconciled_at: string;
      }>(
        `SELECT account_name, MAX(updated_at)::text as last_reconciled_at
         FROM reconciliation_sessions
         WHERE status = 'completed' AND session_type = 'statement'
         GROUP BY account_name`
      );
      for (const r of rows) lastReconciledByAccount.set(r.account_name, r.last_reconciled_at);
    } catch { /* table may not exist yet */ }

    // 4. Baselines.
    const baselineByAccount = new Map<string, { date: string; amount: number }>();
    try {
      const { rows } = await pool.query<{
        account_name: string;
        as_of_date: string;
        statement_balance: string;
      }>(
        `SELECT account_name,
                to_char(as_of_date, 'YYYY-MM-DD') as as_of_date,
                statement_balance::text
         FROM bank_account_balances
         WHERE is_baseline = TRUE`
      );
      for (const r of rows) {
        baselineByAccount.set(r.account_name, {
          date: r.as_of_date,
          amount: parseFloat(r.statement_balance) || 0,
        });
      }
    } catch { /* table may not exist */ }

    // Compose
    const accounts: AccountOverview[] = mirrorRows.map(m => {
      const sync = plaidSyncByAccount.get(m.account);
      const baseline = baselineByAccount.get(m.account);
      const plaidBal = plaidBalanceByAccount.get(m.account);
      const settings = settingsByAccount.get(m.account);
      return {
        account: m.account,
        account_type: m.account_type,
        uncleared_count: m.uncleared_count,
        total_count: m.total_count,
        last_matched_at: lastMatchByAccount.get(m.account) || null,
        last_reconciled_at: lastReconciledByAccount.get(m.account) || null,
        last_plaid_sync_at: sync?.sync_at || null,
        plaid_last_error: sync?.error || null,
        plaid_balance: typeof plaidBal === 'number' ? Math.round(plaidBal * 100) / 100 : null,
        baseline_date: baseline?.date || null,
        baseline_balance: baseline?.amount ?? null,
        unmatched_bank_count: unmatchedCountByAccount.get(m.account) || 0,
        excluded: settings?.excluded || false,
        plaid_accounts_here: plaidByLabel.get(m.account) || [],
      };
    });

    return NextResponse.json({
      success: true,
      count: accounts.length,
      accounts,
      unmapped_plaid: unmappedPlaid,
      executionTimeMs: Date.now() - startTime,
    });
  } catch (err: unknown) {
    console.error('[accounts-overview]', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
