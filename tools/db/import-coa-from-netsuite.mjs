// Import Cummin Landscape Supply's real chart of accounts into the ERP-native gl_accounts table.
//
// Source: general_ledger table (~2.3M rows of historical NetSuite GL activity).
// Each row has:
//   account       text  — "<account_number> <account_name>" (space-delimited)
//   account_type  text  — NetSuite display type (Bank, Income, Expense, ...)
//
// We deliberately use general_ledger instead of the chart_of_accounts table
// or the NetSuite RESTlet, because:
//   - chart_of_accounts is currently empty
//   - The RESTlet's `search_chart_of_accounts` action requires the
//     "Lists -> Accounts" permission, which the RESTlet role doesn't have
//   - general_ledger already reflects every account that has ever posted,
//     which is exactly the COA we need for historical GL + going-forward
//
// This script is idempotent: it upserts on (tenant_id, account_number) so
// re-running refreshes names / types in place.
//
// Usage: node --env-file=.env.local tools/db/import-coa-from-netsuite.mjs

import { neon } from '@neondatabase/serverless';

const sql = neon(process.env.DATABASE_URL);
const TENANT_SLUG = 'cummin';

// NetSuite account_type (display text from general_ledger) → our
// (account_type, sub_type, normal_balance).
const TYPE_MAP = {
  'Bank':                    ['asset',     'cash',                    'debit'],
  'Accounts Receivable':     ['asset',     'accounts_receivable',     'debit'],
  'Other Current Asset':     ['asset',     'other_current_asset',     'debit'],
  'Inventory':               ['asset',     'inventory',               'debit'],
  'Fixed Asset':             ['asset',     'fixed_asset',             'debit'],
  'Other Asset':             ['asset',     'other_asset',             'debit'],

  'Accounts Payable':        ['liability', 'accounts_payable',        'credit'],
  'Credit Card':             ['liability', 'credit_card',             'credit'],
  'Other Current Liability': ['liability', 'other_current_liability', 'credit'],
  'Long Term Liability':     ['liability', 'long_term_liability',     'credit'],
  'Deferred Revenue':        ['liability', 'deferred_revenue',        'credit'],

  'Equity':                  ['equity',    'equity',                  'credit'],

  'Income':                  ['revenue',   'sales',                   'credit'],
  'Other Income':            ['revenue',   'other_income',            'credit'],

  'Cost of Goods Sold':      ['cogs',      'cogs',                    'debit'],

  'Expense':                 ['expense',   'general',                 'debit'],
  'Other Expense':           ['expense',   'other_expense',           'debit'],
};

function mapType(netsuiteType) {
  if (!netsuiteType) return ['expense', 'general', 'debit'];
  const mapped = TYPE_MAP[netsuiteType.trim()];
  if (mapped) return mapped;
  console.warn(`  unmapped NetSuite type: "${netsuiteType}" — defaulting to expense/general/debit`);
  return ['expense', 'general', 'debit'];
}

// Parse "<number> <name>" into [number, name].
// First token (up to first whitespace) is the account number; rest is the name.
function parseAccount(text) {
  const m = /^(\S+)\s+(.+)$/.exec(text);
  if (!m) return [text, text]; // single-token — use as both
  return [m[1], m[2]];
}

// ── Resolve tenant ──
const tenantRows = await sql`SELECT id FROM tenants WHERE slug = ${TENANT_SLUG} LIMIT 1`;
if (!tenantRows.length) {
  console.error(`tenant not found: ${TENANT_SLUG}`);
  process.exit(1);
}
const tenantId = tenantRows[0].id;
console.log(`tenant: ${TENANT_SLUG} → ${tenantId}`);

// ── Pull distinct accounts from general_ledger ──
// Most rows have exactly one account_type, but a handful of old accounts
// have drifted types over time. Pick the account_type that appears most
// often for each account string (the "current" classification).
const rows = await sql`
  WITH ranked AS (
    SELECT
      account,
      account_type,
      count(*) AS n,
      row_number() OVER (PARTITION BY account ORDER BY count(*) DESC) AS rn
    FROM general_ledger
    WHERE account IS NOT NULL AND account_type IS NOT NULL
    GROUP BY account, account_type
  )
  SELECT account, account_type
  FROM ranked
  WHERE rn = 1
  ORDER BY account
`;
console.log(`distinct accounts in general_ledger: ${rows.length}`);

// ── Import ──
let inserted = 0, updated = 0, skipped = 0;
const typeCounts = {};

for (const r of rows) {
  const [accountNumber, name] = parseAccount(r.account);
  if (!accountNumber || !name) {
    skipped++;
    continue;
  }

  const [accountType, subType, normalBalance] = mapType(r.account_type);
  typeCounts[accountType] = (typeCounts[accountType] || 0) + 1;

  const result = await sql`
    INSERT INTO gl_accounts (
      tenant_id, account_number, name, account_type, sub_type,
      normal_balance, is_active, is_system
    )
    VALUES (
      ${tenantId}, ${accountNumber}, ${name}, ${accountType}, ${subType},
      ${normalBalance}, true, false
    )
    ON CONFLICT (tenant_id, account_number) DO UPDATE SET
      name = EXCLUDED.name,
      account_type = EXCLUDED.account_type,
      sub_type = EXCLUDED.sub_type,
      normal_balance = EXCLUDED.normal_balance,
      updated_at = NOW()
    RETURNING (xmax = 0) AS inserted
  `;
  if (result[0]?.inserted) inserted++;
  else updated++;
}

console.log(`\ndone.`);
console.log(`  inserted: ${inserted}`);
console.log(`  updated:  ${updated}`);
console.log(`  skipped:  ${skipped}`);
console.log(`  by type:`, typeCounts);
