// /api/bank-feeds/plaid/health
//
// GET → run a full diagnostic of the Plaid integration and return a
// structured report. No mutations, safe to hit repeatedly.
//
// Checks:
//   1. Are PLAID_CLIENT_ID / PLAID_SECRET / PLAID_ENV configured?
//   2. Does PLAID_PRODUCTS include 'statements'?
//   3. For each plaid_items row:
//      - Call Plaid /item/get → live item status + last error
//      - Call Plaid /institutions/get_by_id → institution display name
//      - What products + billed_products does this item have?
//      - When did it last sync? Are accounts mapped to a bank_account_label?
//   4. Suggest a specific fix for each broken item.
//
// Use this when "what's wrong with Plaid?" is the question. The UI
// can render the report directly in a Plaid Health panel.
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';
import { plaidClient, decryptToken } from '@/lib/plaid/client';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export async function GET(_request: NextRequest) {
  const report = {
    env: {
      PLAID_CLIENT_ID: !!process.env.PLAID_CLIENT_ID,
      PLAID_SECRET: !!process.env.PLAID_SECRET,
      PLAID_ENV: process.env.PLAID_ENV || null,
      PLAID_PRODUCTS: process.env.PLAID_PRODUCTS || 'transactions',
      has_statements_in_products: (process.env.PLAID_PRODUCTS || '').includes('statements'),
    } as Record<string, unknown>,
    overall: 'unknown' as 'healthy' | 'partial' | 'broken' | 'unknown',
    items: [] as Array<Record<string, unknown>>,
    suggestions: [] as string[],
  };

  // Env check first — if creds aren't set, no point hitting Plaid.
  if (!process.env.PLAID_CLIENT_ID || !process.env.PLAID_SECRET) {
    report.overall = 'broken';
    report.suggestions.push(
      'Set PLAID_CLIENT_ID and PLAID_SECRET in Vercel → Settings → Environment Variables, then redeploy. Without these, every Plaid call returns "required fields are missing".'
    );
    return NextResponse.json({ success: true, report });
  }
  if (!report.env.has_statements_in_products) {
    report.suggestions.push(
      'Add `statements` to PLAID_PRODUCTS in Vercel env (set PLAID_PRODUCTS=transactions,statements) so re-linked items get the statements scope.'
    );
  }

  // Pull every plaid_items row and probe each one.
  const { rows: items } = await pool.query<{
    item_id: string;
    institution_name: string | null;
    institution_id: string | null;
    products: string[] | null;
    status: string;
    last_sync_at: string | null;
    last_error: string | null;
    access_token_enc: string;
  }>(
    `SELECT item_id, institution_name, institution_id, products, status,
            to_char(last_sync_at, 'YYYY-MM-DD HH24:MI') as last_sync_at,
            last_error, access_token_enc
     FROM plaid_items
     ORDER BY institution_name`
  );

  if (items.length === 0) {
    report.overall = 'broken';
    report.suggestions.push(
      'No Plaid items connected. Use the Setup & Tools → Connect bank flow to link your first bank via Plaid Link.'
    );
    return NextResponse.json({ success: true, report });
  }

  let healthy = 0;
  let degraded = 0;

  for (const row of items) {
    const itemReport: Record<string, unknown> = {
      item_id: row.item_id,
      institution_name: row.institution_name,
      institution_id: row.institution_id,
      products_in_db: row.products || [],
      status_in_db: row.status,
      last_sync_at: row.last_sync_at,
      last_error_in_db: row.last_error,
    };

    // Account mapping check.
    const { rows: accounts } = await pool.query<{
      account_id: string;
      name: string | null;
      mask: string | null;
      bank_account_label: string | null;
      enabled: boolean;
    }>(
      `SELECT account_id, name, mask, bank_account_label, enabled
       FROM plaid_accounts
       WHERE item_id = $1`,
      [row.item_id]
    );
    itemReport.accounts = accounts.map(a => ({
      mask: a.mask,
      name: a.name,
      mapped_to: a.bank_account_label,
      enabled: a.enabled,
    }));
    itemReport.accounts_mapped = accounts.filter(a => a.bank_account_label).length;
    itemReport.accounts_unmapped = accounts.filter(a => !a.bank_account_label).length;

    // Live probe — does Plaid still know this item?
    try {
      const token = decryptToken(row.access_token_enc);
      const live = await plaidClient.itemGet({ access_token: token });
      const item = live.data.item;
      itemReport.live_status = 'ok';
      itemReport.products = item.products || [];
      itemReport.billed_products = item.billed_products || [];
      itemReport.consented_products = (item as { consented_products?: string[] }).consented_products || [];
      itemReport.update_type = item.update_type || null;
      itemReport.error = item.error
        ? { error_type: item.error.error_type, error_code: item.error.error_code, error_message: item.error.error_message }
        : null;

      if (item.error) {
        degraded++;
        const code = item.error.error_code || '';
        if (code === 'ITEM_LOGIN_REQUIRED' || code === 'PENDING_EXPIRATION') {
          report.suggestions.push(
            `${row.institution_name || row.item_id}: re-authenticate via Plaid Link Update Mode (Setup & Tools → Reconnect on this item).`
          );
        } else if (code === 'NO_ACCOUNTS') {
          report.suggestions.push(
            `${row.institution_name || row.item_id}: no accounts available — bank may have removed access. Reconnect.`
          );
        } else {
          report.suggestions.push(
            `${row.institution_name || row.item_id}: Plaid error ${code} — ${item.error.error_message}. May need full Reconnect.`
          );
        }
      } else if (!((item.products || []) as string[]).includes('statements') && report.env.has_statements_in_products) {
        // Env says we want statements but this item wasn't linked with that scope.
        degraded++;
        report.suggestions.push(
          `${row.institution_name || row.item_id}: linked without 'statements' scope. Reconnect via Plaid Link (Setup & Tools) so the new token includes statements. Transactions still work.`
        );
      } else if (itemReport.accounts_unmapped && (itemReport.accounts_unmapped as number) > 0) {
        // Token works, but accounts aren't mapped to bank_account_label.
        report.suggestions.push(
          `${row.institution_name || row.item_id}: ${itemReport.accounts_unmapped} Plaid account(s) not mapped to a bank_account_label. Map them in Setup & Tools so sync routes transactions correctly.`
        );
      } else {
        healthy++;
      }
    } catch (e: unknown) {
      const err = e as { response?: { data?: { error_code?: string; error_message?: string } }; message?: string };
      const errorCode = err?.response?.data?.error_code;
      const errorMessage = err?.response?.data?.error_message || err?.message || 'unknown';
      itemReport.live_status = 'error';
      itemReport.live_error = { error_code: errorCode, error_message: errorMessage };
      degraded++;
      if (errorCode === 'ITEM_NOT_FOUND') {
        report.suggestions.push(
          `${row.institution_name || row.item_id}: Plaid says item not found (token revoked / item deleted). Delete from Setup & Tools and Connect bank again.`
        );
      } else if (errorCode === 'INVALID_ACCESS_TOKEN') {
        report.suggestions.push(
          `${row.institution_name || row.item_id}: access token rejected. Delete from Setup & Tools and Connect bank again.`
        );
      } else {
        report.suggestions.push(
          `${row.institution_name || row.item_id}: probe failed with ${errorCode || 'unknown error'} — ${errorMessage}.`
        );
      }
    }

    report.items.push(itemReport);
  }

  if (degraded === 0 && healthy === items.length) {
    report.overall = 'healthy';
  } else if (healthy > 0) {
    report.overall = 'partial';
  } else {
    report.overall = 'broken';
  }

  // Dedupe suggestions while preserving order.
  report.suggestions = Array.from(new Set(report.suggestions));

  return NextResponse.json({ success: true, report });
}
