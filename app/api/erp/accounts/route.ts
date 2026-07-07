// Chart of Accounts — read-only list endpoint.
//
// GET /api/erp/accounts  — list active accounts for the active tenant
//
// Tenant + module gating: 'gl' (chart of accounts is GL-side).
// No POST/PUT yet — accounts are imported from NetSuite via
// tools/db/import-coa-from-netsuite.mjs and edited in NetSuite during
// the parallel-run period. We add write endpoints when GL period close
// moves over to the new system.

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';

export const runtime = 'nodejs';

interface AccountRow {
  id: number;
  account_number: string;
  name: string;
  account_type: string;
  sub_type: string | null;
  parent_account_id: number | null;
  description: string | null;
  is_active: boolean;
  normal_balance: string;
  netsuite_account_id: string | null;
}

const ALLOWED_ACCOUNT_TYPES = new Set([
  'asset',
  'liability',
  'equity',
  'income',
  'expense',
  'cogs',
]);

export const GET = withTenant('gl', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const search = url.searchParams.get('q')?.trim() ?? '';
  const accountType = url.searchParams.get('type');
  const includeInactive = url.searchParams.get('include_inactive') === '1';
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '500', 10) || 500, 2000);

  const typeFilter =
    accountType && ALLOWED_ACCOUNT_TYPES.has(accountType) ? accountType : null;
  const pattern = `%${search}%`;

  const rows = await tsql<AccountRow>`
    SELECT id, account_number, name, account_type, sub_type,
           parent_account_id, description, is_active, normal_balance,
           netsuite_account_id
    FROM gl_accounts
    WHERE tenant_id = ${ctx.tenant.id}
      AND (${includeInactive} OR is_active = true)
      AND (${typeFilter}::text IS NULL OR account_type = ${typeFilter})
      AND (${search === ''} OR account_number ILIKE ${pattern} OR name ILIKE ${pattern})
    ORDER BY account_number
    LIMIT ${limit}
  `;

  return NextResponse.json({ accounts: rows, count: rows.length });
});
