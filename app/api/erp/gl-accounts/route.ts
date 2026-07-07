// GL accounts list endpoint.
//
// GET /api/erp/gl-accounts            — all active accounts for the active tenant
// GET /api/erp/gl-accounts?type=...   — filter by account_type (asset, liability, ...)
// GET /api/erp/gl-accounts?q=...      — search by account_number or name
//
// Used by ERP forms (Items, Vendors, etc.) to populate GL account
// selectors. Module gating: 'gl' (since these are GL accounts).

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';

export const runtime = 'nodejs';

interface GlAccountRow {
  id: number;
  account_number: string;
  name: string;
  account_type: string;
  sub_type: string | null;
  parent_account_id: number | null;
  normal_balance: string;
  is_active: boolean;
}

const ALLOWED_TYPES = new Set([
  'asset',
  'liability',
  'equity',
  'income',
  'expense',
  'cogs',
  'other_income',
  'other_expense',
]);

export const GET = withTenant('gl', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const typeFilter = url.searchParams.get('type');
  const search = url.searchParams.get('q')?.trim() ?? '';
  const includeInactive = url.searchParams.get('include_inactive') === '1';
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '1000', 10) || 1000, 5000);

  const type = typeFilter && ALLOWED_TYPES.has(typeFilter) ? typeFilter : null;
  const pattern = `%${search}%`;

  const rows = (await tsql<GlAccountRow>`
    SELECT id, account_number, name, account_type, sub_type, parent_account_id,
           normal_balance, is_active
    FROM gl_accounts
    WHERE tenant_id = ${ctx.tenant.id}
      AND (${includeInactive} OR is_active = true)
      AND (${type}::text IS NULL OR account_type = ${type})
      AND (${search === ''} OR account_number ILIKE ${pattern} OR name ILIKE ${pattern})
    ORDER BY account_number
    LIMIT ${limit}
  `);

  return NextResponse.json({ accounts: rows, count: rows.length });
});
