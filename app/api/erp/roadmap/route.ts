// Roadmap API — list modules + live metrics.
//
// GET /api/erp/roadmap
//
// Returns:
//   - modules: every roadmap_modules row for the active tenant
//   - tasks: every roadmap_tasks row (attached or standalone)
//   - metrics: live counts from the DB (items, vendors, POs, receipts, bills, JEs, balances)
//
// No module gating — the roadmap is platform meta, visible to any
// authenticated tenant member (super-admin gets full view).

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';

export const runtime = 'nodejs';

interface RoadmapModule {
  id: number;
  section: string;
  slug: string;
  name: string;
  description: string | null;
  status: string;
  owner: string | null;
  admin_path: string | null;
  ai_status: string;
  ai_notes: string | null;
  scope_notes: string | null;
  sort_order: number;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

interface RoadmapTask {
  id: number;
  module_id: number | null;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

export const GET = withTenant(null, async (req, { ctx, tsql }) => {
  const modules = (await tsql<RoadmapModule>`
    SELECT id, section, slug, name, description, status, owner, admin_path,
           ai_status, ai_notes, scope_notes, sort_order,
           started_at, completed_at, created_at, updated_at
    FROM roadmap_modules
    WHERE tenant_id = ${ctx.tenant.id}
    ORDER BY sort_order, id
  `);

  const tasks = (await tsql<RoadmapTask>`
    SELECT id, module_id, title, description, status, priority,
           created_at, updated_at, completed_at
    FROM roadmap_tasks
    WHERE tenant_id = ${ctx.tenant.id}
    ORDER BY created_at DESC
  `);

  // Live metrics — pulled from the real tenant data for the dashboard.
  // Each query is wrapped in a try/catch so a missing table (pre-migration
  // tenant) doesn't crash the whole dashboard.
  const metrics: Record<string, number | null> = {};

  async function safeCount(key: string, q: Promise<Array<{ n: number }>>): Promise<void> {
    try {
      const rows = await q;
      metrics[key] = rows[0]?.n ?? 0;
    } catch {
      metrics[key] = null;
    }
  }
  async function safeSum(key: string, q: Promise<Array<{ v: number | null }>>): Promise<void> {
    try {
      const rows = await q;
      metrics[key] = Number(rows[0]?.v ?? 0);
    } catch {
      metrics[key] = null;
    }
  }

  await Promise.all([
    safeCount('items', tsql<{ n: number }>`SELECT COUNT(*)::int AS n FROM items WHERE tenant_id = ${ctx.tenant.id} AND is_active = true`),
    safeCount('vendors', tsql<{ n: number }>`SELECT COUNT(*)::int AS n FROM vendors WHERE tenant_id = ${ctx.tenant.id} AND is_active = true`),
    safeCount('customers', tsql<{ n: number }>`SELECT COUNT(*)::int AS n FROM customers WHERE tenant_id = ${ctx.tenant.id} AND is_active = true`),
    safeCount('locations', tsql<{ n: number }>`SELECT COUNT(*)::int AS n FROM locations WHERE tenant_id = ${ctx.tenant.id} AND is_active = true`),
    safeCount('gl_accounts', tsql<{ n: number }>`SELECT COUNT(*)::int AS n FROM gl_accounts WHERE tenant_id = ${ctx.tenant.id} AND is_active = true`),
    safeCount('purchase_orders', tsql<{ n: number }>`SELECT COUNT(*)::int AS n FROM purchase_orders WHERE tenant_id = ${ctx.tenant.id}`),
    safeCount('purchase_orders_open', tsql<{ n: number }>`SELECT COUNT(*)::int AS n FROM purchase_orders WHERE tenant_id = ${ctx.tenant.id} AND status IN ('approved', 'partially_received')`),
    safeCount('item_receipts', tsql<{ n: number }>`SELECT COUNT(*)::int AS n FROM item_receipts WHERE tenant_id = ${ctx.tenant.id} AND status = 'posted'`),
    safeCount('vendor_bills', tsql<{ n: number }>`SELECT COUNT(*)::int AS n FROM vendor_bills WHERE tenant_id = ${ctx.tenant.id} AND status NOT IN ('draft','voided')`),
    safeSum('ap_balance', tsql<{ v: number | null }>`SELECT COALESCE(SUM(balance), 0)::numeric AS v FROM vendor_bills WHERE tenant_id = ${ctx.tenant.id} AND status IN ('open','partial')`),
    safeCount('journal_entries', tsql<{ n: number }>`SELECT COUNT(*)::int AS n FROM journal_entries WHERE tenant_id = ${ctx.tenant.id} AND status = 'posted'`),
  ]);

  // GR/IR and Landed Cost Accrual balances — calculated from open receipts
  // minus posted bill lines. These should hover near zero.
  try {
    const rows = (await tsql<{ v: number | null }>`
      SELECT COALESCE(SUM(extended_cost - COALESCE((
        SELECT SUM(bl.extended) FROM bill_lines bl
        JOIN vendor_bills vb ON vb.id = bl.bill_id AND vb.tenant_id = bl.tenant_id
        WHERE bl.receipt_line_id = rl.id AND bl.tenant_id = rl.tenant_id AND vb.status != 'voided'
      ), 0)), 0)::numeric AS v
      FROM receipt_lines rl
      JOIN item_receipts r ON r.id = rl.receipt_id AND r.tenant_id = rl.tenant_id
      WHERE rl.tenant_id = ${ctx.tenant.id} AND r.status = 'posted'
    `);
    metrics.gr_ir_balance = Number(rows[0]?.v ?? 0);
  } catch {
    metrics.gr_ir_balance = null;
  }

  try {
    const rows = (await tsql<{ v: number | null }>`
      SELECT COALESCE(SUM(amount), 0)::numeric AS v
      FROM receipt_landed_costs
      WHERE tenant_id = ${ctx.tenant.id} AND bill_id IS NULL
    `);
    metrics.landed_cost_accrual_balance = Number(rows[0]?.v ?? 0);
  } catch {
    metrics.landed_cost_accrual_balance = null;
  }

  return NextResponse.json({
    modules,
    tasks,
    metrics,
  });
});
