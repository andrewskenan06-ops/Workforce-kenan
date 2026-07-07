// CAO Agent — tool registry and system prompt.
//
// This file IS the agent's "version". To add a new capability:
//   1. Add a tool definition to TOOLS below.
//   2. Bump REGISTRY_VERSION (date.vN-name).
//   3. Ship.
//
// Each tool is a thin wrapper around an existing ERP query — no business
// logic lives here, only the JSON schema the model sees and a tenant-scoped
// query that runs on our server with our DB credentials. The agent NEVER
// sees DB credentials, NEVER picks the tenant, and is filtered to the set
// of tools whose `module` is enabled for the active tenant.
//
// Adding a write tool? Set readOnly: false. The orchestrator gates write
// tools behind an approval check (see orchestrator.ts) — for v1, write
// tools are simply not exposed; the gate returns an error.

import type { TenantContext, TenantModule } from '@/lib/tenant';
import type { tquery } from '@/lib/db/tenant-query';
import {
  planVendorBill,
  createVendorBill,
  voidVendorBill,
  type CreateVendorBillInput,
} from '@/lib/erp/vendor-bills';
import {
  createItemReceipt,
  voidItemReceipt,
  type CreateItemReceiptInput,
} from '@/lib/erp/item-receipts';
import {
  createSchedule,
  createBulkSchedules,
  getWeekSchedules,
  listShiftTemplates,
  findScheduleConflicts,
  publishSchedule,
  updateSchedule,
} from '@/lib/workforce/schedules';

// Bumped on every change to the tool set. Stored on every chat session and
// audit row so we can correlate behavior changes back to a specific build.
export const REGISTRY_VERSION = '2026-06-03.v9-ampm-display';

type Tsql = ReturnType<typeof tquery>;

export interface ToolHandlerArgs {
  input: Record<string, unknown>;
  ctx: TenantContext;
  tsql: Tsql;
}

export interface AgentTool {
  name: string;
  description: string;
  module: TenantModule;
  /** Read tools auto-execute. Write tools are gated by the orchestrator. */
  readOnly: boolean;
  /** Anthropic Messages-API compatible JSON Schema for tool input. */
  input_schema: Record<string, unknown>;
  /** Returns the JSON-serializable tool result. */
  handler: (args: ToolHandlerArgs) => Promise<unknown>;
}

// ────────────────────────────────────────────────────────────────────
// helpers
// ────────────────────────────────────────────────────────────────────

function likePattern(s: unknown): string {
  return typeof s === 'string' && s.trim() ? `%${s.trim()}%` : '%';
}

function intOr(n: unknown, fallback: number): number {
  const v = typeof n === 'number' ? n : parseInt(String(n ?? ''), 10);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

// Shared JSON schema for vendor bill line inputs — used by both the dry-run
// simulate tool and the write create tool so the agent sees an identical
// surface for both.
const VENDOR_BILL_LINE_SCHEMA = {
  type: 'object',
  properties: {
    line_type: {
      type: 'string',
      enum: ['item', 'landed_cost', 'expense'],
      description:
        "'item' bills against an unbilled receipt_line (clears GR/IR). 'landed_cost' bills against an unbilled receipt_landed_cost (clears freight accrual). 'expense' is a free-form GL account line.",
    },
    receipt_line_id: {
      type: 'integer',
      description: "Required when line_type='item'. Get this from list_billable_items.",
    },
    receipt_landed_cost_id: {
      type: 'integer',
      description: "Required when line_type='landed_cost'. Get this from list_billable_items.",
    },
    gl_account_id: {
      type: 'integer',
      description:
        "Required when line_type='expense'. The GL account to debit. Get from list_accounts.",
    },
    item_id: { type: 'integer', description: 'Optional item reference for expense lines.' },
    description: { type: 'string' },
    qty: { type: 'number' },
    unit_cost: {
      type: 'number',
      description:
        "For 'item' lines, overriding this (vs the receipt's) creates a PPV variance — bill cost vs PO cost × qty_received. Variance auto-posts to the PPV GL account.",
    },
    extended: {
      type: 'number',
      description:
        "Line total in dollars. For 'item' lines defaults to the billable amount remaining on the receipt line. Required for 'expense' lines.",
    },
  },
  required: ['line_type'],
};

const VENDOR_BILL_INPUT_SCHEMA = {
  type: 'object',
  properties: {
    vendor_id: {
      type: 'integer',
      description: 'Vendor id from list_vendors. The bill will post to this vendor.',
    },
    vendor_bill_number: {
      type: 'string',
      description: "The vendor's own invoice number (from the PDF).",
    },
    bill_date: { type: 'string', description: 'YYYY-MM-DD bill date (as printed on the invoice).' },
    due_date: { type: 'string', description: 'Optional YYYY-MM-DD due date.' },
    received_date: {
      type: 'string',
      description: 'Optional YYYY-MM-DD when we received the invoice. Defaults to bill_date.',
    },
    bill_type: {
      type: 'string',
      enum: ['item', 'freight', 'expense', 'mixed'],
      description:
        "'item' for bills from item vendors, 'freight' for carrier invoices, 'expense' for non-inventory spend, 'mixed' when a bill has more than one type.",
    },
    tax_total: { type: 'number', description: 'Optional sales tax total, default 0.' },
    memo: { type: 'string' },
    lines: {
      type: 'array',
      minItems: 1,
      items: VENDOR_BILL_LINE_SCHEMA,
      description:
        'At least one line. For item and freight bills, match invoice lines to unbilled receipt_lines / receipt_landed_costs from list_billable_items.',
    },
  },
  required: ['vendor_id', 'bill_date', 'lines'],
};

// ────────────────────────────────────────────────────────────────────
// V1 — Foundation read tools. All tenant-scoped.
// ────────────────────────────────────────────────────────────────────

export const TOOLS: AgentTool[] = [
  {
    name: 'list_vendors',
    description:
      'List vendors for the active tenant. Use this to find vendors by name or browse the vendor master. Returns id, vendor_number, name, vendor_type, payment_terms, is_1099, w9_on_file.',
    module: 'ap',
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        search: {
          type: 'string',
          description: 'Optional name or vendor_number fragment (case-insensitive).',
        },
        limit: {
          type: 'integer',
          description: 'Max rows to return. Default 50, max 200.',
          default: 50,
        },
      },
    },
    handler: async ({ input, ctx, tsql }) => {
      const limit = Math.min(intOr(input.limit, 50), 200);
      const pattern = likePattern(input.search);
      const rows = await tsql`
        SELECT id, vendor_number, name, vendor_type, payment_terms, is_1099, w9_on_file
        FROM vendors
        WHERE tenant_id = ${ctx.tenant.id}
          AND is_active = true
          AND (vendor_number ILIKE ${pattern} OR name ILIKE ${pattern})
        ORDER BY name
        LIMIT ${limit}
      `;
      return { count: rows.length, vendors: rows };
    },
  },

  {
    name: 'list_customers',
    description:
      'List active customers. Returns id, customer_number, name, customer_type, payment_terms, credit_limit.',
    module: 'ar',
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        search: { type: 'string', description: 'Optional name or customer_number fragment.' },
        limit: { type: 'integer', default: 50 },
      },
    },
    handler: async ({ input, ctx, tsql }) => {
      const limit = Math.min(intOr(input.limit, 50), 200);
      const pattern = likePattern(input.search);
      const rows = await tsql`
        SELECT id, customer_number, name, customer_type, payment_terms, credit_limit
        FROM customers
        WHERE tenant_id = ${ctx.tenant.id}
          AND is_active = true
          AND (customer_number ILIKE ${pattern} OR name ILIKE ${pattern})
        ORDER BY name
        LIMIT ${limit}
      `;
      return { count: rows.length, customers: rows };
    },
  },

  {
    name: 'list_locations',
    description:
      'List active warehouse / yard / site locations. Use this when the user asks where inventory lives or which location to ship to.',
    module: 'inventory',
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {},
    },
    handler: async ({ ctx, tsql }) => {
      const rows = await tsql`
        SELECT id, code, name, type, city, state, is_default
        FROM locations
        WHERE tenant_id = ${ctx.tenant.id} AND is_active = true
        ORDER BY is_default DESC, code
      `;
      return { count: rows.length, locations: rows };
    },
  },

  {
    name: 'list_items',
    description:
      'List active inventory items. Use this to look up items by name or browse the item master. Returns item_number, name, item_type, sales_uom, weight_per_unit, default_cost, default_sales_price, default_landed_cost_allocation.',
    module: 'inventory',
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        search: { type: 'string', description: 'Optional name or item_number fragment.' },
        limit: { type: 'integer', default: 50 },
      },
    },
    handler: async ({ input, ctx, tsql }) => {
      const limit = Math.min(intOr(input.limit, 50), 200);
      const pattern = likePattern(input.search);
      const rows = await tsql`
        SELECT id, item_number, name, item_type, sales_uom, weight_per_unit,
               default_cost, default_sales_price, default_landed_cost_allocation
        FROM items
        WHERE tenant_id = ${ctx.tenant.id}
          AND is_active = true
          AND (item_number ILIKE ${pattern} OR name ILIKE ${pattern})
        ORDER BY item_number
        LIMIT ${limit}
      `;
      return { count: rows.length, items: rows };
    },
  },

  {
    name: 'list_accounts',
    description:
      'List the chart of accounts (GL accounts). Use this to look up an account by number or name when answering questions about coding bills, journal entries, or expenses. Filter by type (asset, liability, equity, income, expense, cogs) when relevant.',
    module: 'gl',
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        search: { type: 'string', description: 'Optional name or account_number fragment.' },
        type: {
          type: 'string',
          enum: ['asset', 'liability', 'equity', 'income', 'expense', 'cogs'],
          description: 'Filter by account type.',
        },
        limit: { type: 'integer', default: 100 },
      },
    },
    handler: async ({ input, ctx, tsql }) => {
      const limit = Math.min(intOr(input.limit, 100), 500);
      const pattern = likePattern(input.search);
      const typeFilter = typeof input.type === 'string' ? input.type : null;
      const rows = await tsql`
        SELECT id, account_number, name, account_type, sub_type,
               normal_balance, parent_account_id
        FROM gl_accounts
        WHERE tenant_id = ${ctx.tenant.id}
          AND is_active = true
          AND (${typeFilter}::text IS NULL OR account_type = ${typeFilter})
          AND (account_number ILIKE ${pattern} OR name ILIKE ${pattern})
        ORDER BY account_number
        LIMIT ${limit}
      `;
      return { count: rows.length, accounts: rows };
    },
  },

  {
    name: 'list_purchase_orders',
    description:
      'List purchase orders for the active tenant. Filter by status, vendor, or date range. Returns id, po_number, vendor_name, order_date, status, total. Use get_purchase_order to drill into one PO.',
    module: 'ap',
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          enum: [
            'draft',
            'pending_approval',
            'approved',
            'partially_received',
            'received',
            'closed',
            'cancelled',
          ],
          description: 'PO status filter.',
        },
        vendor_id: { type: 'integer', description: 'Filter by vendor id.' },
        from_date: { type: 'string', description: 'YYYY-MM-DD lower bound on order_date.' },
        to_date: { type: 'string', description: 'YYYY-MM-DD upper bound on order_date.' },
        limit: { type: 'integer', default: 50 },
      },
    },
    handler: async ({ input, ctx, tsql }) => {
      const limit = Math.min(intOr(input.limit, 50), 200);
      const status = typeof input.status === 'string' ? input.status : null;
      const vendorId = typeof input.vendor_id === 'number' ? input.vendor_id : null;
      const fromDate = typeof input.from_date === 'string' ? input.from_date : null;
      const toDate = typeof input.to_date === 'string' ? input.to_date : null;

      const rows = await tsql`
        SELECT po.id, po.po_number, po.vendor_id, v.name AS vendor_name,
               po.order_date, po.expected_date, po.status, po.total,
               po.qty_received_total, po.qty_billed_total
        FROM purchase_orders po
        LEFT JOIN vendors v ON v.id = po.vendor_id AND v.tenant_id = po.tenant_id
        WHERE po.tenant_id = ${ctx.tenant.id}
          AND (${status}::text IS NULL OR po.status = ${status})
          AND (${vendorId}::int IS NULL OR po.vendor_id = ${vendorId})
          AND (${fromDate}::date IS NULL OR po.order_date >= ${fromDate}::date)
          AND (${toDate}::date IS NULL OR po.order_date <= ${toDate}::date)
        ORDER BY po.order_date DESC, po.id DESC
        LIMIT ${limit}
      `;
      return { count: rows.length, purchase_orders: rows };
    },
  },

  {
    name: 'get_purchase_order',
    description:
      'Get full detail for one purchase order including its line items. Use this when you need to verify quantities, costs, or which items are on a PO.',
    module: 'ap',
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        id: { type: 'integer', description: 'Purchase order id (NOT the PO number).' },
      },
      required: ['id'],
    },
    handler: async ({ input, ctx, tsql }) => {
      const id = intOr(input.id, 0);
      if (!id) throw new Error('id is required');
      const headers = await tsql`
        SELECT po.id, po.po_number, po.vendor_id, v.name AS vendor_name,
               po.ship_to_location_id, po.order_date, po.expected_date, po.status,
               po.subtotal, po.freight_estimate, po.tax_total, po.total,
               po.payment_terms, po.memo, po.qty_received_total, po.qty_billed_total,
               po.created_at
        FROM purchase_orders po
        LEFT JOIN vendors v ON v.id = po.vendor_id AND v.tenant_id = po.tenant_id
        WHERE po.tenant_id = ${ctx.tenant.id} AND po.id = ${id}
        LIMIT 1
      `;
      if (headers.length === 0) throw new Error(`Purchase order ${id} not found`);

      const lines = await tsql`
        SELECT pl.id, pl.line_number, pl.item_id, i.item_number, i.name AS item_name,
               pl.description, pl.qty_ordered, pl.qty_received, pl.unit_cost, pl.extended,
               pl.required_by_date
        FROM po_lines pl
        LEFT JOIN items i ON i.id = pl.item_id AND i.tenant_id = pl.tenant_id
        WHERE pl.tenant_id = ${ctx.tenant.id} AND pl.po_id = ${id}
        ORDER BY pl.line_number
      `;
      return { purchase_order: headers[0], lines };
    },
  },

  {
    name: 'list_item_receipts',
    description:
      'List item receipts (goods received) for the active tenant. Filter by status, PO, or vendor. Returns id, receipt_number, vendor_name, receipt_date, status, total cost. Use get_item_receipt to drill into one.',
    module: 'receiving',
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['draft', 'posted', 'voided'] },
        po_id: { type: 'integer', description: 'Filter receipts to one PO.' },
        vendor_id: { type: 'integer', description: 'Filter receipts to one vendor.' },
        limit: { type: 'integer', default: 50 },
      },
    },
    handler: async ({ input, ctx, tsql }) => {
      const limit = Math.min(intOr(input.limit, 50), 200);
      const status = typeof input.status === 'string' ? input.status : null;
      const poId = typeof input.po_id === 'number' ? input.po_id : null;
      const vendorId = typeof input.vendor_id === 'number' ? input.vendor_id : null;

      const rows = await tsql`
        SELECT r.id, r.receipt_number, r.po_id, po.po_number,
               r.vendor_id, v.name AS vendor_name,
               r.receipt_date, r.status,
               r.total_item_cost, r.total_landed_cost, r.total_inventory_cost
        FROM item_receipts r
        LEFT JOIN purchase_orders po ON po.id = r.po_id AND po.tenant_id = r.tenant_id
        LEFT JOIN vendors v ON v.id = r.vendor_id AND v.tenant_id = r.tenant_id
        WHERE r.tenant_id = ${ctx.tenant.id}
          AND (${status}::text IS NULL OR r.status = ${status})
          AND (${poId}::int IS NULL OR r.po_id = ${poId})
          AND (${vendorId}::int IS NULL OR r.vendor_id = ${vendorId})
        ORDER BY r.receipt_date DESC, r.id DESC
        LIMIT ${limit}
      `;
      return { count: rows.length, item_receipts: rows };
    },
  },

  // ────────────────────────────────────────────────────────────────────
  // V2 — Write tools (gated by approval in the orchestrator)
  // ────────────────────────────────────────────────────────────────────

  {
    name: 'create_purchase_order',
    description:
      'Create a new purchase order in DRAFT status. Requires vendor_id, order_date, and at least one line. Each line needs item_id (or description), qty_ordered, and unit_cost. The PO is created in draft — call approve_purchase_order separately to send it to the vendor. WRITE TOOL — every call requires user approval.',
    module: 'ap',
    readOnly: false,
    input_schema: {
      type: 'object',
      properties: {
        vendor_id: { type: 'integer', description: 'Vendor id from list_vendors.' },
        order_date: { type: 'string', description: 'YYYY-MM-DD order date.' },
        expected_date: { type: 'string', description: 'Optional YYYY-MM-DD expected delivery date.' },
        ship_to_location_id: {
          type: 'integer',
          description: 'Optional location id from list_locations. Defaults to vendor default if omitted.',
        },
        payment_terms: {
          type: 'string',
          description: 'Optional payment terms override (e.g. "net30"). Defaults to vendor terms.',
        },
        freight_estimate: { type: 'number', description: 'Optional freight estimate, default 0.' },
        tax_total: { type: 'number', description: 'Optional tax total, default 0.' },
        memo: { type: 'string', description: 'Optional memo printed on the PO.' },
        internal_notes: { type: 'string', description: 'Optional internal notes (not printed).' },
        lines: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            properties: {
              item_id: { type: 'integer', description: 'Item id from list_items. Either this or description is required.' },
              description: { type: 'string', description: 'Free-text line description if no item_id.' },
              qty_ordered: { type: 'number', description: 'Quantity ordered (must be > 0).' },
              unit_cost: { type: 'number', description: 'Unit cost (must be >= 0).' },
              required_by_date: { type: 'string', description: 'Optional YYYY-MM-DD required-by date.' },
              memo: { type: 'string' },
            },
            required: ['qty_ordered', 'unit_cost'],
          },
        },
      },
      required: ['vendor_id', 'order_date', 'lines'],
    },
    handler: async ({ input, ctx, tsql }) => {
      const vendorId = intOr(input.vendor_id, 0);
      if (!vendorId) throw new Error('vendor_id is required');
      if (typeof input.order_date !== 'string') throw new Error('order_date is required');
      const lines = Array.isArray(input.lines) ? (input.lines as Array<Record<string, unknown>>) : [];
      if (lines.length === 0) throw new Error('at least one line is required');

      // Validate lines
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const qty = Number(line.qty_ordered);
        const cost = Number(line.unit_cost);
        if (!Number.isFinite(qty) || qty <= 0) {
          throw new Error(`line ${i + 1}: qty_ordered must be > 0`);
        }
        if (!Number.isFinite(cost) || cost < 0) {
          throw new Error(`line ${i + 1}: unit_cost must be >= 0`);
        }
        if (line.item_id == null && (typeof line.description !== 'string' || !line.description.trim())) {
          throw new Error(`line ${i + 1}: item_id or description required`);
        }
      }

      // Snapshot vendor address for historical immutability
      const vendorRows = await tsql<{
        name: string;
        address_line1: string | null;
        address_line2: string | null;
        city: string | null;
        state: string | null;
        postal_code: string | null;
        payment_terms: string | null;
      }>`
        SELECT name, address_line1, address_line2, city, state, postal_code, payment_terms
        FROM vendors
        WHERE tenant_id = ${ctx.tenant.id} AND id = ${vendorId}
        LIMIT 1
      `;
      if (vendorRows.length === 0) throw new Error(`Vendor ${vendorId} not found`);
      const vendor = vendorRows[0];

      // Compute totals
      const subtotal = lines.reduce(
        (s, l) => s + Number(l.qty_ordered) * Number(l.unit_cost),
        0
      );
      const freightEstimate = Number(input.freight_estimate ?? 0);
      const taxTotal = Number(input.tax_total ?? 0);
      const total = subtotal + freightEstimate + taxTotal;

      // Generate next PO number
      const seqRows = await tsql<{ next_num: number }>`
        SELECT COALESCE(
          MAX(NULLIF(SUBSTRING(po_number FROM 'PO-([0-9]+)$'), '')::int),
          0
        ) + 1 AS next_num
        FROM purchase_orders
        WHERE tenant_id = ${ctx.tenant.id}
      `;
      const nextNum = seqRows[0]?.next_num ?? 1;
      const poNumber = `PO-${String(nextNum).padStart(5, '0')}`;

      const headerRows = await tsql<{ id: number }>`
        INSERT INTO purchase_orders (
          tenant_id, po_number, vendor_id, ship_to_location_id,
          vendor_name_snap, vendor_address_line1, vendor_address_line2,
          vendor_city, vendor_state, vendor_postal_code,
          order_date, expected_date, status, payment_terms, currency,
          subtotal, freight_estimate, tax_total, total,
          memo, internal_notes, created_by, sync_source, sync_status
        ) VALUES (
          ${ctx.tenant.id},
          ${poNumber},
          ${vendorId},
          ${(input.ship_to_location_id as number | undefined) ?? null},
          ${vendor.name},
          ${vendor.address_line1},
          ${vendor.address_line2},
          ${vendor.city},
          ${vendor.state},
          ${vendor.postal_code},
          ${input.order_date},
          ${(input.expected_date as string | undefined) ?? null},
          'draft',
          ${(input.payment_terms as string | undefined) ?? vendor.payment_terms ?? null},
          'USD',
          ${subtotal},
          ${freightEstimate},
          ${taxTotal},
          ${total},
          ${(input.memo as string | undefined) ?? null},
          ${(input.internal_notes as string | undefined) ?? null},
          ${'cao_agent:' + ctx.userId.toString()},
          'erp',
          'pending'
        )
        RETURNING id
      `;
      const poId = headerRows[0].id;

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const qty = Number(line.qty_ordered);
        const cost = Number(line.unit_cost);
        await tsql`
          INSERT INTO po_lines (
            tenant_id, po_id, line_number, item_id, description,
            qty_ordered, unit_cost, extended,
            required_by_date, memo
          ) VALUES (
            ${ctx.tenant.id},
            ${poId},
            ${i + 1},
            ${(line.item_id as number | undefined) ?? null},
            ${(line.description as string | undefined) ?? null},
            ${qty},
            ${cost},
            ${qty * cost},
            ${(line.required_by_date as string | undefined) ?? null},
            ${(line.memo as string | undefined) ?? null}
          )
        `;
      }

      return {
        success: true,
        id: poId,
        po_number: poNumber,
        status: 'draft',
        vendor_name: vendor.name,
        subtotal,
        total,
        line_count: lines.length,
        message: `Created ${poNumber} (id ${poId}) in draft. Approve it separately to send to the vendor.`,
      };
    },
  },

  {
    name: 'approve_purchase_order',
    description:
      'Approve a draft (or pending_approval) purchase order, transitioning its status to "approved". Once approved, the PO is locked from line edits and can be received against. WRITE TOOL — every call requires user approval.',
    module: 'ap',
    readOnly: false,
    input_schema: {
      type: 'object',
      properties: {
        id: { type: 'integer', description: 'Purchase order id (NOT the PO number).' },
      },
      required: ['id'],
    },
    handler: async ({ input, ctx, tsql }) => {
      const id = intOr(input.id, 0);
      if (!id) throw new Error('id is required');

      const existing = await tsql<{ status: string; po_number: string }>`
        SELECT status, po_number
        FROM purchase_orders
        WHERE tenant_id = ${ctx.tenant.id} AND id = ${id}
        LIMIT 1
      `;
      if (existing.length === 0) throw new Error(`Purchase order ${id} not found`);
      const current = existing[0].status;
      if (current !== 'draft' && current !== 'pending_approval') {
        throw new Error(
          `Cannot approve PO ${existing[0].po_number} — current status is '${current}'.`
        );
      }

      await tsql`
        UPDATE purchase_orders
        SET status = 'approved',
            approved_by = ${'cao_agent:' + ctx.userId.toString()},
            approved_at = NOW(),
            updated_at = NOW()
        WHERE tenant_id = ${ctx.tenant.id} AND id = ${id}
      `;

      return {
        success: true,
        id,
        po_number: existing[0].po_number,
        status: 'approved',
        message: `Approved ${existing[0].po_number}.`,
      };
    },
  },

  {
    name: 'cancel_purchase_order',
    description:
      'Cancel a purchase order, transitioning its status to "cancelled". Cannot cancel a PO that is already cancelled or closed. Requires a reason. WRITE TOOL — every call requires user approval.',
    module: 'ap',
    readOnly: false,
    input_schema: {
      type: 'object',
      properties: {
        id: { type: 'integer', description: 'Purchase order id.' },
        reason: { type: 'string', description: 'Why the PO is being cancelled (stored on the record).' },
      },
      required: ['id', 'reason'],
    },
    handler: async ({ input, ctx, tsql }) => {
      const id = intOr(input.id, 0);
      if (!id) throw new Error('id is required');
      const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
      if (!reason) throw new Error('reason is required');

      const existing = await tsql<{ status: string; po_number: string }>`
        SELECT status, po_number
        FROM purchase_orders
        WHERE tenant_id = ${ctx.tenant.id} AND id = ${id}
        LIMIT 1
      `;
      if (existing.length === 0) throw new Error(`Purchase order ${id} not found`);
      const current = existing[0].status;
      if (current === 'cancelled' || current === 'closed') {
        throw new Error(
          `Cannot cancel PO ${existing[0].po_number} — current status is '${current}'.`
        );
      }

      await tsql`
        UPDATE purchase_orders
        SET status = 'cancelled',
            cancelled_at = NOW(),
            cancelled_reason = ${reason},
            updated_at = NOW()
        WHERE tenant_id = ${ctx.tenant.id} AND id = ${id}
      `;

      return {
        success: true,
        id,
        po_number: existing[0].po_number,
        status: 'cancelled',
        reason,
        message: `Cancelled ${existing[0].po_number}.`,
      };
    },
  },

  // ────────────────────────────────────────────────────────────────────
  // V3 — Vendor bill tools (3-way match with simulation)
  // ────────────────────────────────────────────────────────────────────

  {
    name: 'list_vendor_bills',
    description:
      'List vendor bills for the active tenant. Filter by status (draft, pending_approval, open, partial, paid, voided) or vendor. Returns id, internal_number, vendor_name, bill_date, due_date, status, total, balance.',
    module: 'ap',
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          enum: ['draft', 'pending_approval', 'open', 'partial', 'paid', 'voided'],
        },
        vendor_id: { type: 'integer' },
        limit: { type: 'integer', default: 50 },
      },
    },
    handler: async ({ input, ctx, tsql }) => {
      const limit = Math.min(intOr(input.limit, 50), 200);
      const status = typeof input.status === 'string' ? input.status : null;
      const vendorId = typeof input.vendor_id === 'number' ? input.vendor_id : null;
      const rows = await tsql`
        SELECT vb.id, vb.internal_number, vb.vendor_bill_number,
               vb.vendor_id, v.name AS vendor_name,
               vb.bill_date, vb.due_date, vb.status, vb.bill_type,
               vb.subtotal, vb.total, vb.paid_amount, vb.balance,
               vb.posted_at
        FROM vendor_bills vb
        LEFT JOIN vendors v ON v.id = vb.vendor_id AND v.tenant_id = vb.tenant_id
        WHERE vb.tenant_id = ${ctx.tenant.id}
          AND (${status}::text IS NULL OR vb.status = ${status})
          AND (${vendorId}::int IS NULL OR vb.vendor_id = ${vendorId})
        ORDER BY vb.bill_date DESC, vb.id DESC
        LIMIT ${limit}
      `;
      return { count: rows.length, vendor_bills: rows };
    },
  },

  {
    name: 'get_vendor_bill',
    description:
      'Get full detail for one vendor bill including lines and the journal entry it posted. Use this when investigating "what did we pay for" or "how was this bill coded".',
    module: 'ap',
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        id: { type: 'integer', description: 'Vendor bill id (NOT the internal number).' },
      },
      required: ['id'],
    },
    handler: async ({ input, ctx, tsql }) => {
      const id = intOr(input.id, 0);
      if (!id) throw new Error('id is required');
      const headers = await tsql`
        SELECT vb.id, vb.internal_number, vb.vendor_bill_number,
               vb.vendor_id, v.name AS vendor_name,
               vb.bill_date, vb.due_date, vb.received_date,
               vb.status, vb.bill_type, vb.payment_terms,
               vb.subtotal, vb.tax_total, vb.freight_total, vb.total,
               vb.paid_amount, vb.balance,
               vb.ap_account_id, ap.name AS ap_account_name,
               vb.journal_entry_id, je.entry_number AS journal_entry_number,
               vb.posted_at, vb.memo
        FROM vendor_bills vb
        LEFT JOIN vendors v          ON v.id = vb.vendor_id          AND v.tenant_id = vb.tenant_id
        LEFT JOIN gl_accounts ap     ON ap.id = vb.ap_account_id     AND ap.tenant_id = vb.tenant_id
        LEFT JOIN journal_entries je ON je.id = vb.journal_entry_id  AND je.tenant_id = vb.tenant_id
        WHERE vb.tenant_id = ${ctx.tenant.id} AND vb.id = ${id}
        LIMIT 1
      `;
      if (headers.length === 0) throw new Error(`Vendor bill ${id} not found`);

      const lines = await tsql`
        SELECT bl.id, bl.line_number, bl.line_type,
               bl.item_id, i.item_number, i.name AS item_name,
               bl.po_line_id, bl.receipt_line_id, bl.receipt_landed_cost_id,
               bl.description, bl.qty, bl.unit_cost, bl.extended, bl.variance_amount,
               bl.gl_account_id, ga.name AS gl_account_name
        FROM bill_lines bl
        LEFT JOIN items i        ON i.id = bl.item_id        AND i.tenant_id = bl.tenant_id
        LEFT JOIN gl_accounts ga ON ga.id = bl.gl_account_id AND ga.tenant_id = bl.tenant_id
        WHERE bl.tenant_id = ${ctx.tenant.id} AND bl.bill_id = ${id}
        ORDER BY bl.line_number
      `;
      return { vendor_bill: headers[0], lines };
    },
  },

  {
    name: 'list_billable_items',
    description:
      "Find unbilled receipt lines and unbilled landed costs for a vendor. This is the 3-way match lookup — use it as the first step when processing a vendor invoice. Returns (a) item_lines: receipt_lines whose extended_cost exceeds what's already been billed against them (includes GR/IR account and PO unit cost for variance detection), and (b) landed_costs: unbilled receipt_landed_costs for this vendor (carriers are often different vendors than item suppliers). Use the returned receipt_line_id / receipt_landed_cost_id in create_vendor_bill lines.",
    module: 'ap',
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        vendor_id: {
          type: 'integer',
          description:
            "Vendor id (from list_vendors). Returns items where the receipt's vendor matches, and landed costs where the landed cost's vendor matches.",
        },
      },
      required: ['vendor_id'],
    },
    handler: async ({ input, ctx, tsql }) => {
      const vendorId = intOr(input.vendor_id, 0);
      if (!vendorId) throw new Error('vendor_id is required');

      const itemLines = await tsql`
        SELECT
          rl.id                                             AS receipt_line_id,
          r.id                                              AS receipt_id,
          r.receipt_number,
          r.receipt_date,
          r.po_id,
          po.po_number,
          rl.po_line_id,
          rl.item_id,
          i.item_number,
          i.name                                            AS item_name,
          rl.qty_received,
          rl.unit_cost,
          rl.extended_cost,
          COALESCE(SUM(bl.extended), 0)                     AS billed_amount,
          rl.extended_cost - COALESCE(SUM(bl.extended), 0)  AS billable_amount,
          rl.gr_ir_account_id,
          pl.unit_cost                                      AS po_unit_cost
        FROM receipt_lines rl
        JOIN item_receipts r          ON r.id = rl.receipt_id      AND r.tenant_id = rl.tenant_id
        LEFT JOIN purchase_orders po  ON po.id = r.po_id           AND po.tenant_id = r.tenant_id
        LEFT JOIN po_lines pl         ON pl.id = rl.po_line_id     AND pl.tenant_id = rl.tenant_id
        LEFT JOIN items i             ON i.id = rl.item_id         AND i.tenant_id = rl.tenant_id
        LEFT JOIN bill_lines bl       ON bl.receipt_line_id = rl.id AND bl.tenant_id = rl.tenant_id
        LEFT JOIN vendor_bills vb     ON vb.id = bl.bill_id        AND vb.tenant_id = bl.tenant_id AND vb.status != 'voided'
        WHERE rl.tenant_id = ${ctx.tenant.id}
          AND r.status = 'posted'
          AND r.vendor_id = ${vendorId}
        GROUP BY rl.id, r.id, r.receipt_number, r.receipt_date, r.po_id, po.po_number,
                 rl.po_line_id, rl.item_id, i.item_number, i.name, rl.qty_received,
                 rl.unit_cost, rl.extended_cost, rl.gr_ir_account_id, pl.unit_cost
        HAVING rl.extended_cost - COALESCE(SUM(bl.extended), 0) > 0.001
        ORDER BY r.receipt_date DESC, rl.id
      `;

      const landedCosts = await tsql`
        SELECT
          rlc.id               AS receipt_landed_cost_id,
          r.id                 AS receipt_id,
          r.receipt_number,
          r.receipt_date,
          rlc.cost_type,
          rlc.truck_type,
          rlc.amount,
          rlc.description,
          rlc.accrual_account_id,
          ac.name              AS accrual_account_name
        FROM receipt_landed_costs rlc
        JOIN item_receipts r     ON r.id = rlc.receipt_id          AND r.tenant_id = rlc.tenant_id
        LEFT JOIN gl_accounts ac ON ac.id = rlc.accrual_account_id AND ac.tenant_id = rlc.tenant_id
        WHERE rlc.tenant_id = ${ctx.tenant.id}
          AND rlc.vendor_id = ${vendorId}
          AND rlc.bill_id IS NULL
          AND r.status = 'posted'
        ORDER BY r.receipt_date DESC, rlc.id
      `;

      return {
        item_line_count: itemLines.length,
        landed_cost_count: landedCosts.length,
        item_lines: itemLines,
        landed_costs: landedCosts,
      };
    },
  },

  {
    name: 'simulate_vendor_bill',
    description:
      "DRY-RUN a vendor bill. Validates everything, computes subtotals, variance, and the exact journal entry that would post — WITHOUT creating the bill or touching the database. Use this BEFORE create_vendor_bill to show the user the proposed totals and GL impact (especially the PPV variance on item lines with unit_cost overrides). If the simulation surfaces a problem, fix the input and simulate again; no rollback needed. READ-ONLY — auto-runs without approval.",
    module: 'ap',
    readOnly: true,
    input_schema: VENDOR_BILL_INPUT_SCHEMA,
    handler: async ({ input, ctx, tsql }) => {
      const plan = await planVendorBill(input as unknown as CreateVendorBillInput, ctx, tsql);
      return {
        would_post: true,
        vendor_name: plan.vendor_name,
        bill_type: plan.bill_type,
        item_subtotal: plan.item_subtotal,
        freight_subtotal: plan.freight_subtotal,
        expense_subtotal: plan.expense_subtotal,
        subtotal: plan.subtotal,
        tax_total: plan.tax_total,
        variance_total: plan.variance_total,
        total: plan.total,
        line_counts: {
          item: plan.item_lines.length,
          landed_cost: plan.landed_lines.length,
          expense: plan.expense_lines.length,
        },
        journal_entry_preview: plan.je_preview,
      };
    },
  },

  {
    name: 'create_vendor_bill',
    description:
      "Create and post a vendor bill (atomic: inserts the bill, bill lines, updates PO qty_billed, marks landed costs billed, and posts the journal entry in one transaction). ALWAYS call simulate_vendor_bill first and show the user the totals + JE preview before calling this. WRITE TOOL — every call requires user approval. On success, returns the internal_number (VB-NNNNN), journal_entry_number, and variance_total.",
    module: 'ap',
    readOnly: false,
    input_schema: VENDOR_BILL_INPUT_SCHEMA,
    handler: async ({ input, ctx, tsql }) => {
      const result = await createVendorBill(
        {
          ...(input as unknown as CreateVendorBillInput),
          created_by: 'cao_agent:' + ctx.userId.toString(),
        },
        ctx,
        tsql
      );
      return {
        success: true,
        ...result,
        message: `Created bill ${result.internal_number} (id ${result.id}) for ${result.vendor_name}, total $${result.total.toFixed(2)}${
          Math.abs(result.variance_total) > 0.01
            ? `, PPV variance $${result.variance_total.toFixed(2)}`
            : ''
        }. Journal entry ${result.journal_entry_number} posted.`,
      };
    },
  },

  {
    name: 'get_item_receipt',
    description:
      'Get full detail for one item receipt including lines, landed costs, and the journal entry it posted. Use this when investigating "was this received correctly" questions.',
    module: 'receiving',
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        id: { type: 'integer', description: 'Item receipt id.' },
      },
      required: ['id'],
    },
    handler: async ({ input, ctx, tsql }) => {
      const id = intOr(input.id, 0);
      if (!id) throw new Error('id is required');
      const headers = await tsql`
        SELECT r.id, r.receipt_number, r.po_id, po.po_number,
               r.vendor_id, v.name AS vendor_name,
               r.location_id, r.receipt_date, r.status,
               r.total_item_cost, r.total_landed_cost, r.total_inventory_cost,
               r.total_weight, r.posted_at, r.posted_by, r.journal_entry_id,
               je.entry_number AS journal_entry_number, r.memo
        FROM item_receipts r
        LEFT JOIN purchase_orders po ON po.id = r.po_id AND po.tenant_id = r.tenant_id
        LEFT JOIN vendors v ON v.id = r.vendor_id AND v.tenant_id = r.tenant_id
        LEFT JOIN journal_entries je ON je.id = r.journal_entry_id AND je.tenant_id = r.tenant_id
        WHERE r.tenant_id = ${ctx.tenant.id} AND r.id = ${id}
        LIMIT 1
      `;
      if (headers.length === 0) throw new Error(`Item receipt ${id} not found`);

      const lines = await tsql`
        SELECT rl.id, rl.line_number, rl.item_id, i.item_number, i.name AS item_name,
               rl.qty_received, rl.unit_cost, rl.extended_cost,
               rl.allocated_landed_cost, rl.total_inventory_cost
        FROM receipt_lines rl
        LEFT JOIN items i ON i.id = rl.item_id AND i.tenant_id = rl.tenant_id
        WHERE rl.tenant_id = ${ctx.tenant.id} AND rl.receipt_id = ${id}
        ORDER BY rl.line_number
      `;
      const landedCosts = await tsql`
        SELECT id, cost_type, truck_type, amount, allocation_method
        FROM receipt_landed_costs
        WHERE tenant_id = ${ctx.tenant.id} AND receipt_id = ${id}
        ORDER BY id
      `;
      return { item_receipt: headers[0], lines, landed_costs: landedCosts };
    },
  },

  // ────────────────────────────────────────────────────────────────────
  // V4 — Self-awareness + AP aging + GL drill-down + UOM
  // ────────────────────────────────────────────────────────────────────

  {
    name: 'list_roadmap_modules',
    description:
      "Read the ERP platform's own roadmap — which modules are built, in progress, planned, or deferred. Use this when the user asks \"what can you do?\", \"is X built yet?\", or \"what's on the roadmap?\". This is the authoritative source of truth for what the ERP platform has shipped. Returns section, slug, name, status (built | in_progress | planned | blocked | deferred), ai_status (wired | partial | planned | none), admin_path, and notes.",
    module: 'agent',
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        section: {
          type: 'string',
          description:
            "Filter by section: foundation, masters, purchasing-ap, sales-ar, inventory, logistics, reporting, ai-native, integrations, payroll, platform.",
        },
        status: {
          type: 'string',
          enum: ['built', 'in_progress', 'planned', 'blocked', 'deferred'],
          description: 'Filter by module status.',
        },
      },
    },
    handler: async ({ input, ctx, tsql }) => {
      const section = typeof input.section === 'string' ? input.section : null;
      const status = typeof input.status === 'string' ? input.status : null;
      const rows = await tsql`
        SELECT section, slug, name, description, status, owner,
               admin_path, ai_status, ai_notes, scope_notes, sort_order,
               started_at, completed_at
        FROM roadmap_modules
        WHERE tenant_id = ${ctx.tenant.id}
          AND (${section}::text IS NULL OR section = ${section})
          AND (${status}::text  IS NULL OR status  = ${status})
        ORDER BY sort_order
      `;
      return { count: rows.length, modules: rows };
    },
  },

  {
    name: 'get_ap_aging',
    description:
      "Compute AP aging: how much do we owe, broken into age buckets (current = not yet due, 1-30 = 1-30 days past due, 31-60, 61-90, 90+) with per-vendor breakdown. Excludes paid and voided bills. Use this to answer \"what's our AP balance\", \"who are we behind on\", \"what bills are overdue\". Returns summary totals by bucket AND a per-vendor pivot showing each vendor's balance in each bucket.",
    module: 'ap',
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        vendor_id: {
          type: 'integer',
          description: 'Optional: restrict to a single vendor.',
        },
        top_n_vendors: {
          type: 'integer',
          description: 'Max number of vendors to return in the per-vendor breakdown. Default 20.',
          default: 20,
        },
      },
    },
    handler: async ({ input, ctx, tsql }) => {
      const vendorId = typeof input.vendor_id === 'number' ? input.vendor_id : null;
      const topN = Math.min(intOr(input.top_n_vendors, 20), 100);

      interface AgingRow {
        vendor_id: number;
        vendor_name: string | null;
        bucket: string;
        bill_count: number;
        total_balance: number;
      }
      const rows = (await tsql<AgingRow>`
        SELECT
          vb.vendor_id,
          v.name AS vendor_name,
          CASE
            WHEN vb.due_date IS NULL OR vb.due_date >= CURRENT_DATE THEN 'current'
            WHEN CURRENT_DATE - vb.due_date BETWEEN 1 AND 30  THEN '1-30'
            WHEN CURRENT_DATE - vb.due_date BETWEEN 31 AND 60 THEN '31-60'
            WHEN CURRENT_DATE - vb.due_date BETWEEN 61 AND 90 THEN '61-90'
            ELSE '90+'
          END AS bucket,
          COUNT(*)::int AS bill_count,
          SUM(vb.balance)::numeric AS total_balance
        FROM vendor_bills vb
        LEFT JOIN vendors v ON v.id = vb.vendor_id AND v.tenant_id = vb.tenant_id
        WHERE vb.tenant_id = ${ctx.tenant.id}
          AND vb.status NOT IN ('paid', 'voided')
          AND vb.balance > 0
          AND (${vendorId}::int IS NULL OR vb.vendor_id = ${vendorId})
        GROUP BY vb.vendor_id, v.name, bucket
      `) as AgingRow[];

      // Bucket totals
      const bucketOrder = ['current', '1-30', '31-60', '61-90', '90+'] as const;
      const bucketTotals: Record<string, { bill_count: number; total_balance: number }> = {
        current: { bill_count: 0, total_balance: 0 },
        '1-30':  { bill_count: 0, total_balance: 0 },
        '31-60': { bill_count: 0, total_balance: 0 },
        '61-90': { bill_count: 0, total_balance: 0 },
        '90+':   { bill_count: 0, total_balance: 0 },
      };
      for (const r of rows) {
        bucketTotals[r.bucket].bill_count += r.bill_count;
        bucketTotals[r.bucket].total_balance += Number(r.total_balance);
      }

      // Per-vendor pivot
      type Bucket = 'current' | '1-30' | '31-60' | '61-90' | '90+';
      interface VendorRow {
        vendor_id: number;
        vendor_name: string | null;
        current: number;
        '1-30': number;
        '31-60': number;
        '61-90': number;
        '90+': number;
        total: number;
      }
      const vendorPivot = new Map<number, VendorRow>();
      for (const r of rows) {
        let v = vendorPivot.get(r.vendor_id);
        if (!v) {
          v = {
            vendor_id: r.vendor_id,
            vendor_name: r.vendor_name,
            current: 0,
            '1-30': 0,
            '31-60': 0,
            '61-90': 0,
            '90+': 0,
            total: 0,
          };
          vendorPivot.set(r.vendor_id, v);
        }
        const amt = Number(r.total_balance);
        const bucket = r.bucket as Bucket;
        v[bucket] += amt;
        v.total += amt;
      }
      const vendors = Array.from(vendorPivot.values())
        .sort((a, b) => b.total - a.total)
        .slice(0, topN);

      const grandTotal = Object.values(bucketTotals).reduce(
        (s, b) => s + b.total_balance,
        0
      );

      return {
        as_of: new Date().toISOString().slice(0, 10),
        grand_total: Math.round(grandTotal * 100) / 100,
        buckets: bucketOrder.map((b) => ({
          bucket: b,
          bill_count: bucketTotals[b].bill_count,
          total_balance: Math.round(bucketTotals[b].total_balance * 100) / 100,
        })),
        vendors: vendors.map((v) => ({
          ...v,
          current: Math.round(v.current * 100) / 100,
          '1-30':  Math.round(v['1-30']  * 100) / 100,
          '31-60': Math.round(v['31-60'] * 100) / 100,
          '61-90': Math.round(v['61-90'] * 100) / 100,
          '90+':   Math.round(v['90+']   * 100) / 100,
          total:   Math.round(v.total    * 100) / 100,
        })),
      };
    },
  },

  {
    name: 'list_journal_entries',
    description:
      'List journal entries for a date range or source document. Use this to audit GL postings — "what JEs posted last week", "which JEs were sourced from vendor bills", "find JEs that touch account X". Returns entry_number, entry_date, memo, source_type, source_id, total_debit, total_credit, status.',
    module: 'gl',
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        from_date: { type: 'string', description: 'YYYY-MM-DD lower bound on entry_date.' },
        to_date:   { type: 'string', description: 'YYYY-MM-DD upper bound on entry_date.' },
        source_type: {
          type: 'string',
          description: "Filter by what posted the JE: 'item_receipt', 'vendor_bill', 'adjustment', etc.",
        },
        source_id: { type: 'string', description: 'Filter by specific source document id (use with source_type).' },
        limit: { type: 'integer', default: 50 },
      },
    },
    handler: async ({ input, ctx, tsql }) => {
      const limit = Math.min(intOr(input.limit, 50), 200);
      const fromDate = typeof input.from_date === 'string' ? input.from_date : null;
      const toDate = typeof input.to_date === 'string' ? input.to_date : null;
      const sourceType = typeof input.source_type === 'string' ? input.source_type : null;
      const sourceId = typeof input.source_id === 'string' ? input.source_id : null;

      const rows = await tsql`
        SELECT id, entry_number, entry_date, memo,
               source, source_type, source_id, status,
               total_debit, total_credit, posted_at
        FROM journal_entries
        WHERE tenant_id = ${ctx.tenant.id}
          AND (${fromDate}::date IS NULL OR entry_date >= ${fromDate}::date)
          AND (${toDate}::date   IS NULL OR entry_date <= ${toDate}::date)
          AND (${sourceType}::text IS NULL OR source_type = ${sourceType})
          AND (${sourceId}::text   IS NULL OR source_id   = ${sourceId})
        ORDER BY entry_date DESC, id DESC
        LIMIT ${limit}
      `;
      return { count: rows.length, journal_entries: rows };
    },
  },

  {
    name: 'get_journal_entry',
    description:
      'Get full detail for one journal entry including every debit/credit line with resolved GL account numbers and names. Use this when explaining "why did this account change" or "what posted to GR/IR last Tuesday".',
    module: 'gl',
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        id: { type: 'integer', description: 'Journal entry id (NOT the entry_number).' },
      },
      required: ['id'],
    },
    handler: async ({ input, ctx, tsql }) => {
      const id = intOr(input.id, 0);
      if (!id) throw new Error('id is required');
      const headers = await tsql`
        SELECT id, entry_number, entry_date, memo,
               source, source_type, source_id, status,
               total_debit, total_credit, posted_at, posted_by, created_at
        FROM journal_entries
        WHERE tenant_id = ${ctx.tenant.id} AND id = ${id}
        LIMIT 1
      `;
      if (headers.length === 0) throw new Error(`Journal entry ${id} not found`);

      const lines = await tsql`
        SELECT jel.id, jel.line_number,
               jel.account_id, ga.account_number, ga.name AS account_name,
               jel.debit, jel.credit, jel.memo,
               jel.entity_type, jel.entity_id
        FROM journal_entry_lines jel
        LEFT JOIN gl_accounts ga ON ga.id = jel.account_id AND ga.tenant_id = jel.tenant_id
        WHERE jel.tenant_id = ${ctx.tenant.id} AND jel.journal_entry_id = ${id}
        ORDER BY jel.line_number
      `;
      return { journal_entry: headers[0], lines };
    },
  },

  {
    name: 'list_uom_types',
    description:
      'List Units of Measure types (e.g. Cubic Yard, Pounds, Square Feet, Palletized Items). Each type is a family of conversion units. Use list_uom_units to see the conversions within a type.',
    module: 'inventory',
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {},
    },
    handler: async ({ ctx, tsql }) => {
      const rows = await tsql`
        SELECT id, name, description, sort_order
        FROM uom_types
        WHERE tenant_id = ${ctx.tenant.id} AND is_active = true
        ORDER BY sort_order, name
      `;
      return { count: rows.length, uom_types: rows };
    },
  },

  {
    name: 'list_uom_units',
    description:
      'List conversion units within a UOM type — e.g. for "Cubic Yard" returns [Cubic Yard (base, 1), 0.5 Cubic Yard (0.5), Tandem Load (14), 18 Cubic Yards (18), 85 Cubic Yards (75), ...]. Each unit has a conversion_rate back to the type\'s base unit and a flag for which IS the base. Use this to explain UOM conversions or translate quantities.',
    module: 'inventory',
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        uom_type_id: {
          type: 'integer',
          description: 'Required. Get this from list_uom_types.',
        },
      },
      required: ['uom_type_id'],
    },
    handler: async ({ input, ctx, tsql }) => {
      const typeId = intOr(input.uom_type_id, 0);
      if (!typeId) throw new Error('uom_type_id is required');
      const rows = await tsql`
        SELECT id, name, plural_name, abbreviation, plural_abbreviation,
               conversion_rate, is_base, sort_order
        FROM uom_units
        WHERE tenant_id = ${ctx.tenant.id}
          AND uom_type_id = ${typeId}
          AND is_active = true
        ORDER BY sort_order, name
      `;
      return { count: rows.length, uom_units: rows };
    },
  },

  // ────────────────────────────────────────────────────────────────────
  // V5 — Receive + voids (closes the AP correction loop)
  // ────────────────────────────────────────────────────────────────────

  {
    name: 'create_item_receipt',
    description:
      "Receive goods against an approved purchase order. Posts a balanced JE (Dr Inventory / Cr GR-IR / Cr Landed Cost Accrual) and updates po_lines.qty_received + PO status atomically. Lines must reference a po_line_id from get_purchase_order — qty_received must not exceed remaining. Optional landed_costs rows (freight, fuel, duty, handling, broker, other) capitalize into inventory cost via weight/qty/value allocation. WRITE TOOL — requires user approval.",
    module: 'receiving',
    readOnly: false,
    input_schema: {
      type: 'object',
      properties: {
        po_id: { type: 'integer', description: 'Purchase order id (NOT po_number).' },
        receipt_date: { type: 'string', description: 'YYYY-MM-DD receipt date.' },
        location_id: {
          type: 'integer',
          description: 'Optional location id. Defaults to the PO ship_to_location.',
        },
        memo: { type: 'string' },
        lines: {
          type: 'array',
          minItems: 1,
          description:
            'Receipt lines. Each must have a po_line_id (so qty_billed and qty_received stay in sync) unless this is a non-PO receipt.',
          items: {
            type: 'object',
            properties: {
              po_line_id: {
                type: 'integer',
                description: 'PO line id. Required to validate against remaining qty and update the PO.',
              },
              item_id: {
                type: 'integer',
                description: 'Item id. Usually matches the PO line item.',
              },
              qty_received: {
                type: 'number',
                description: 'Quantity received. Must be > 0 and <= remaining on the PO line.',
              },
              unit_cost: {
                type: 'number',
                description: 'Unit cost at time of receipt. Defaults to the PO unit cost if omitted in UI, but must be explicit here.',
              },
            },
            required: ['item_id', 'qty_received', 'unit_cost'],
          },
        },
        landed_costs: {
          type: 'array',
          description:
            'Optional landed cost rows. Freight / fuel / duty / handling / broker / other. Each allocates across receipt lines by weight (default), qty, or value. Truck type goes on each row to feed the truck-to-landed-cost mapping.',
          items: {
            type: 'object',
            properties: {
              cost_type: {
                type: 'string',
                enum: ['freight', 'fuel_surcharge', 'duty', 'handling', 'broker', 'other'],
              },
              truck_type: { type: 'string', description: 'Optional truck type (SA / TA / FB).' },
              vendor_id: {
                type: 'integer',
                description: 'Carrier vendor id. Used by list_billable_items to surface this landed cost for the carrier.',
              },
              amount: { type: 'number', description: 'Dollar amount for this cost row.' },
              allocation_method: {
                type: 'string',
                enum: ['weight', 'qty', 'value'],
                description: "Default 'weight'.",
              },
              accrual_account_id: {
                type: 'integer',
                description: 'Optional override. Defaults to the tenant\'s Landed Cost Accrual account.',
              },
              description: { type: 'string' },
            },
            required: ['cost_type', 'amount'],
          },
        },
      },
      required: ['po_id', 'receipt_date', 'lines'],
    },
    handler: async ({ input, ctx, tsql }) => {
      const result = await createItemReceipt(
        {
          ...(input as unknown as CreateItemReceiptInput),
          created_by: 'cao_agent:' + ctx.userId.toString(),
        },
        ctx,
        tsql
      );
      return {
        success: true,
        ...result,
        message: `Posted ${result.receipt_number} (id ${result.id}). Inventory cost $${result.total_inventory_cost.toFixed(2)} (items $${result.total_item_cost.toFixed(2)} + landed $${result.total_landed_cost.toFixed(2)}). PO is now '${result.po_status}'. Journal entry ${result.journal_entry_number}.`,
      };
    },
  },

  {
    name: 'void_item_receipt',
    description:
      "Void a posted item receipt. Posts a reversing journal entry (same accounts, debits/credits flipped), unwinds po_lines.qty_received, rolls the PO status back, and marks the receipt voided with the reason you provide. BLOCKS if any of the receipt's lines or landed costs have been consumed by a non-voided vendor bill — void the bill(s) first in that case. Use this when receiving was done incorrectly and you need to re-receive with corrected values. WRITE TOOL — requires user approval.",
    module: 'receiving',
    readOnly: false,
    input_schema: {
      type: 'object',
      properties: {
        id: { type: 'integer', description: 'Item receipt id (NOT the receipt_number).' },
        reason: {
          type: 'string',
          description:
            'Why the receipt is being voided (stored on the record and in the reversing JE memo). Required.',
        },
      },
      required: ['id', 'reason'],
    },
    handler: async ({ input, ctx, tsql }) => {
      const result = await voidItemReceipt(
        {
          id: intOr(input.id, 0),
          reason: typeof input.reason === 'string' ? input.reason : '',
          voided_by: 'cao_agent:' + ctx.userId.toString(),
        },
        ctx,
        tsql
      );
      return {
        success: true,
        ...result,
        message: `Voided ${result.receipt_number}. Reversing JE ${result.void_journal_entry_number} posted.${
          result.po_status ? ` PO rolled back to '${result.po_status}'.` : ''
        }`,
      };
    },
  },

  // ────────────────────────────────────────────────────────────────────
  // V6 — Inventory ledger (on-hand + movements drill-down)
  // ────────────────────────────────────────────────────────────────────

  {
    name: 'get_on_hand',
    description:
      "Read current on-hand inventory by (item, location), summed from the inventory_movements ledger. Every posted item receipt adds rows; voided receipts add reversing rows so the sum reflects current reality. Filter by item_id, location_id, or name fragment. Use this to answer 'how much of X do we have', 'where is this item stocked', or 'what's our total inventory value'. Returns on_hand_qty, on_hand_value, avg_unit_cost (includes landed cost capitalization), and movement_count per row.",
    module: 'inventory',
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        item_id: { type: 'integer', description: 'Filter to one item (from list_items).' },
        location_id: { type: 'integer', description: 'Filter to one location (from list_locations).' },
        search: { type: 'string', description: 'Optional item_number or name fragment.' },
        include_zero: {
          type: 'boolean',
          description: 'Include rows where on_hand_qty sums to zero. Default false.',
        },
        limit: { type: 'integer', default: 200 },
      },
    },
    handler: async ({ input, ctx, tsql }) => {
      const limit = Math.min(intOr(input.limit, 200), 1000);
      const itemId = typeof input.item_id === 'number' ? input.item_id : null;
      const locationId = typeof input.location_id === 'number' ? input.location_id : null;
      const search = typeof input.search === 'string' && input.search.trim() ? input.search.trim() : null;
      const pattern = search ? `%${search}%` : '%';
      const includeZero = input.include_zero === true;

      const rows = await tsql`
        SELECT
          im.item_id,
          i.item_number,
          i.name                                      AS item_name,
          im.location_id,
          l.code                                      AS location_code,
          l.name                                      AS location_name,
          SUM(im.qty)::numeric                        AS on_hand_qty,
          SUM(im.extended_cost)::numeric              AS on_hand_value,
          CASE WHEN SUM(im.qty) > 0
               THEN SUM(im.extended_cost) / SUM(im.qty)
               ELSE 0
          END                                         AS avg_unit_cost,
          COUNT(*)::int                               AS movement_count
        FROM inventory_movements im
        LEFT JOIN items     i ON i.id = im.item_id     AND i.tenant_id = im.tenant_id
        LEFT JOIN locations l ON l.id = im.location_id AND l.tenant_id = im.tenant_id
        WHERE im.tenant_id = ${ctx.tenant.id}
          AND (${itemId}::int     IS NULL OR im.item_id     = ${itemId})
          AND (${locationId}::int IS NULL OR im.location_id = ${locationId})
          AND (${search == null}  OR i.item_number ILIKE ${pattern} OR i.name ILIKE ${pattern})
        GROUP BY im.item_id, i.item_number, i.name, im.location_id, l.code, l.name
        HAVING ${includeZero} OR SUM(im.qty) <> 0
        ORDER BY i.item_number NULLS LAST, l.code NULLS LAST
        LIMIT ${limit}
      `;

      const totalValue = rows.reduce(
        (s: number, r) => s + Number((r as { on_hand_value?: number }).on_hand_value ?? 0),
        0
      );
      return {
        count: rows.length,
        total_value: Math.round(totalValue * 100) / 100,
        on_hand: rows,
      };
    },
  },

  {
    name: 'list_inventory_movements',
    description:
      "List raw rows from the inventory_movements ledger (the audit trail behind on-hand). Use this to answer 'why does this item have on-hand X' — the sum of the returned rows equals the filtered on-hand quantity. Each row references its source document (source_type='item_receipt' or 'item_receipt_void', source_id=receipt_id). Most useful filtered by item_id.",
    module: 'inventory',
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        item_id: { type: 'integer', description: 'Strongly recommended — scopes the result.' },
        location_id: { type: 'integer' },
        source_type: {
          type: 'string',
          description: "'item_receipt' | 'item_receipt_void'. Filter to a specific kind of movement.",
        },
        from_date: { type: 'string', description: 'YYYY-MM-DD lower bound on movement_date.' },
        to_date: { type: 'string', description: 'YYYY-MM-DD upper bound on movement_date.' },
        limit: { type: 'integer', default: 100 },
      },
    },
    handler: async ({ input, ctx, tsql }) => {
      const limit = Math.min(intOr(input.limit, 100), 500);
      const itemId = typeof input.item_id === 'number' ? input.item_id : null;
      const locationId = typeof input.location_id === 'number' ? input.location_id : null;
      const sourceType = typeof input.source_type === 'string' ? input.source_type : null;
      const fromDate = typeof input.from_date === 'string' ? input.from_date : null;
      const toDate = typeof input.to_date === 'string' ? input.to_date : null;

      const rows = await tsql`
        SELECT
          im.id, im.item_id, i.item_number, i.name AS item_name,
          im.location_id, l.code AS location_code,
          im.movement_date, im.movement_type,
          im.source_type, im.source_id, im.source_line_id,
          im.qty, im.unit_cost, im.extended_cost,
          im.memo, im.created_by, im.created_at
        FROM inventory_movements im
        LEFT JOIN items     i ON i.id = im.item_id     AND i.tenant_id = im.tenant_id
        LEFT JOIN locations l ON l.id = im.location_id AND l.tenant_id = im.tenant_id
        WHERE im.tenant_id = ${ctx.tenant.id}
          AND (${itemId}::int     IS NULL OR im.item_id     = ${itemId})
          AND (${locationId}::int IS NULL OR im.location_id = ${locationId})
          AND (${sourceType}::text IS NULL OR im.source_type = ${sourceType})
          AND (${fromDate}::date  IS NULL OR im.movement_date >= ${fromDate}::date)
          AND (${toDate}::date    IS NULL OR im.movement_date <= ${toDate}::date)
        ORDER BY im.movement_date DESC, im.id DESC
        LIMIT ${limit}
      `;
      return { count: rows.length, movements: rows };
    },
  },

  {
    name: 'void_vendor_bill',
    description:
      "Void an open (unpaid) vendor bill. Posts a reversing journal entry, unwinds po_lines.qty_billed, unlinks receipt_landed_costs so they're billable again, and marks the bill voided. BLOCKS if any non-voided payments have been applied — reverse the payments first in that case. Use this when a bill was created with wrong amounts, wrong vendor, or duplicates an existing bill. WRITE TOOL — requires user approval.",
    module: 'ap',
    readOnly: false,
    input_schema: {
      type: 'object',
      properties: {
        id: { type: 'integer', description: 'Vendor bill id (NOT the internal_number).' },
        reason: {
          type: 'string',
          description:
            'Why the bill is being voided (stored on the record and in the reversing JE memo). Required.',
        },
      },
      required: ['id', 'reason'],
    },
    handler: async ({ input, ctx, tsql }) => {
      const result = await voidVendorBill(
        {
          id: intOr(input.id, 0),
          reason: typeof input.reason === 'string' ? input.reason : '',
          voided_by: 'cao_agent:' + ctx.userId.toString(),
        },
        ctx,
        tsql
      );
      return {
        success: true,
        ...result,
        message: `Voided ${result.internal_number}. Reversing JE ${result.void_journal_entry_number} posted. Receipt lines and landed costs are now billable again.`,
      };
    },
  },

  // ────────────────────────────────────────────────────────────────────
  // Workforce scheduling — list + create shifts
  // ────────────────────────────────────────────────────────────────────

  {
    name: 'list_employees',
    description:
      'List active workforce employees (id, first_name, last_name, department_id, department_name, default_start_time, default_end_time). Use this to resolve a person mentioned by name into the numeric employee_id required by create_shift.',
    module: 'workforce_scheduling',
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        search: { type: 'string', description: 'Optional case-insensitive substring match against first or last name.' },
        department_id: { type: 'integer', description: 'Optional department filter.' },
        limit: { type: 'integer', description: 'Max rows, default 100.' },
      },
    },
    handler: async ({ input, ctx, tsql }) => {
      const limit = intOr(input.limit, 100);
      const search = typeof input.search === 'string' && input.search.trim() ? input.search.trim() : null;
      const deptId = input.department_id != null ? intOr(input.department_id, 0) || null : null;
      const pattern = search ? `%${search}%` : null;
      const rows = await tsql<{
        id: number;
        first_name: string;
        last_name: string;
        department_id: number | null;
        department_name: string | null;
        default_start_time: string | null;
        default_end_time: string | null;
        employment_status: string;
      }>`
        SELECT e.id, e.first_name, e.last_name, e.department_id,
               d.name AS department_name,
               e.default_start_time, e.default_end_time, e.employment_status
        FROM workforce_employees e
        LEFT JOIN workforce_departments d
          ON d.id = e.department_id AND d.tenant_id = e.tenant_id
        WHERE e.tenant_id = ${ctx.tenant.id}
          AND e.employment_status = 'active'
          AND (${pattern}::text IS NULL OR e.first_name ILIKE ${pattern} OR e.last_name ILIKE ${pattern})
          AND (${deptId}::int IS NULL OR e.department_id = ${deptId})
        ORDER BY e.last_name, e.first_name
        LIMIT ${limit}
      `;
      return { count: rows.length, employees: rows };
    },
  },

  {
    name: 'list_shift_templates',
    description:
      'List predefined shift templates (id, name, code, start_time, end_time, break_minutes, department_id). Use these to quickly fill standard shifts (e.g. "Morning 6:30-3:00") instead of asking the user for exact times.',
    module: 'workforce_scheduling',
    readOnly: true,
    input_schema: { type: 'object', properties: {} },
    handler: async ({ ctx }) => {
      const shifts = await listShiftTemplates(ctx.tenant.id);
      return { count: shifts.length, shifts };
    },
  },

  {
    name: 'list_shifts',
    description:
      'List scheduled shifts in a date range. Returns id, employee_id, employee name, schedule_date, start_time, end_time, break_minutes, status. Use this to see who is already on the schedule before creating new shifts.',
    module: 'workforce_scheduling',
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        start_date: { type: 'string', description: 'YYYY-MM-DD inclusive range start.' },
        end_date: { type: 'string', description: 'YYYY-MM-DD inclusive range end.' },
        employee_id: { type: 'integer', description: 'Optional: limit to one employee.' },
      },
      required: ['start_date', 'end_date'],
    },
    handler: async ({ input, ctx }) => {
      const startDate = String(input.start_date);
      const endDate = String(input.end_date);
      const employeeId = input.employee_id != null ? intOr(input.employee_id, 0) || undefined : undefined;
      const schedules = await getWeekSchedules(ctx.tenant.id, startDate, endDate, { employeeId });
      return { count: schedules.length, period: { start: startDate, end: endDate }, schedules };
    },
  },

  {
    name: 'create_shift',
    description:
      'Create one or more scheduled shifts. Each entry needs employee_id (from list_employees), schedule_date (YYYY-MM-DD), start_time and end_time (HH:MM, 24-hour, America/New_York). Shifts are created in DRAFT unless auto_publish=true, in which case they are published immediately and SMS notifications fire. WRITE TOOL — requires user approval.',
    module: 'workforce_scheduling',
    readOnly: false,
    input_schema: {
      type: 'object',
      properties: {
        entries: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            properties: {
              employee_id: { type: 'integer', description: 'Employee id from list_employees.' },
              schedule_date: { type: 'string', description: 'YYYY-MM-DD shift date.' },
              start_time: { type: 'string', description: 'HH:MM 24-hour start (Eastern).' },
              end_time: { type: 'string', description: 'HH:MM 24-hour end (Eastern).' },
              break_minutes: { type: 'integer', description: 'Unpaid break minutes, default 0.' },
              location_id: { type: 'integer' },
              position_id: { type: 'integer' },
              notes: { type: 'string' },
            },
            required: ['employee_id', 'schedule_date', 'start_time', 'end_time'],
          },
        },
        auto_publish: {
          type: 'boolean',
          description: 'If true, publish immediately (sends SMS). Defaults to false (draft).',
        },
        ignore_conflicts: {
          type: 'boolean',
          description: 'If false (default), the tool first runs a conflict check and refuses if PTO or overlapping shifts exist. Set true only when the user has explicitly accepted the conflicts.',
        },
      },
      required: ['entries'],
    },
    handler: async ({ input, ctx }) => {
      const entries = Array.isArray(input.entries)
        ? (input.entries as Array<Record<string, unknown>>)
        : [];
      if (entries.length === 0) throw new Error('at least one entry is required');

      const normalized = entries.map((e, i) => {
        const empId = intOr(e.employee_id, 0);
        if (!empId) throw new Error(`entry ${i + 1}: employee_id is required`);
        if (typeof e.schedule_date !== 'string') throw new Error(`entry ${i + 1}: schedule_date is required`);
        if (typeof e.start_time !== 'string' || typeof e.end_time !== 'string') {
          throw new Error(`entry ${i + 1}: start_time and end_time are required`);
        }
        return {
          employee_id: empId,
          schedule_date: e.schedule_date,
          start_time: e.start_time,
          end_time: e.end_time,
          break_minutes: e.break_minutes != null ? intOr(e.break_minutes, 0) : 0,
          location_id: e.location_id != null ? intOr(e.location_id, 0) || undefined : undefined,
          position_id: e.position_id != null ? intOr(e.position_id, 0) || undefined : undefined,
          notes: typeof e.notes === 'string' ? e.notes : undefined,
        };
      });

      if (input.ignore_conflicts !== true) {
        const conflicts = await findScheduleConflicts(
          ctx.tenant.id,
          normalized.map((n) => ({
            employee_id: n.employee_id,
            schedule_date: n.schedule_date,
            start_time: n.start_time,
            end_time: n.end_time,
          })),
        );
        if (conflicts.length > 0) {
          return {
            success: false,
            conflicts,
            message: `Refused to create — ${conflicts.length} conflict(s) found. Show the user and re-call with ignore_conflicts=true to proceed anyway.`,
          };
        }
      }

      const autoPublish = input.auto_publish === true;
      const schedules = await createBulkSchedules(ctx.tenant.id, {
        entries: normalized,
        auto_publish: autoPublish,
      });
      return {
        success: true,
        count: schedules.length,
        status: autoPublish ? 'published' : 'draft',
        schedule_ids: schedules.map((s) => s.id),
        message: `Created ${schedules.length} shift(s) in ${autoPublish ? 'published' : 'draft'} state.`,
      };
    },
  },

  {
    name: 'publish_shift',
    description:
      'Publish a draft shift by id. Transitions status from draft → published and fires SMS notification to the employee. WRITE TOOL — requires user approval.',
    module: 'workforce_scheduling',
    readOnly: false,
    input_schema: {
      type: 'object',
      properties: {
        schedule_id: { type: 'integer', description: 'Schedule id returned from create_shift.' },
      },
      required: ['schedule_id'],
    },
    handler: async ({ input, ctx }) => {
      const id = intOr(input.schedule_id, 0);
      if (!id) throw new Error('schedule_id is required');
      const row = await publishSchedule(ctx.tenant.id, id);
      if (!row) throw new Error(`Schedule ${id} not found or not in draft status`);
      return { success: true, schedule_id: row.id, status: row.status, message: `Published shift ${row.id}.` };
    },
  },

  {
    name: 'update_shift',
    description:
      'Update an existing shift by schedule_id. Any of schedule_date, start_time, end_time, or break_minutes may be patched; omitted fields are left unchanged. If the shift is already published, the employee is automatically notified by SMS of the change and their prior confirmation is cleared. Resolve schedule_id via list_shifts first. WRITE TOOL — requires user approval.',
    module: 'workforce_scheduling',
    readOnly: false,
    input_schema: {
      type: 'object',
      properties: {
        updates: {
          type: 'array',
          minItems: 1,
          description: 'One or more shifts to patch. Each entry must include schedule_id plus at least one field to change.',
          items: {
            type: 'object',
            properties: {
              schedule_id: { type: 'integer', description: 'Existing shift id from list_shifts.' },
              schedule_date: { type: 'string', description: 'New YYYY-MM-DD date (optional).' },
              start_time: { type: 'string', description: 'New HH:MM 24-hour start, Eastern (optional).' },
              end_time: { type: 'string', description: 'New HH:MM 24-hour end, Eastern (optional).' },
              break_minutes: { type: 'integer', description: 'New unpaid break minutes (optional).' },
            },
            required: ['schedule_id'],
          },
        },
      },
      required: ['updates'],
    },
    handler: async ({ input, ctx }) => {
      const updates = Array.isArray(input.updates)
        ? (input.updates as Array<Record<string, unknown>>)
        : [];
      if (updates.length === 0) throw new Error('at least one update is required');

      const results: Array<{ schedule_id: number; status: string; date: string; start_time: string; end_time: string }> = [];
      const missing: number[] = [];

      for (let i = 0; i < updates.length; i++) {
        const u = updates[i];
        const id = intOr(u.schedule_id, 0);
        if (!id) throw new Error(`update ${i + 1}: schedule_id is required`);

        const patch: {
          schedule_date?: string;
          start_time?: string;
          end_time?: string;
          break_minutes?: number;
        } = {};
        if (typeof u.schedule_date === 'string') patch.schedule_date = u.schedule_date;
        if (typeof u.start_time === 'string') patch.start_time = u.start_time;
        if (typeof u.end_time === 'string') patch.end_time = u.end_time;
        if (u.break_minutes != null) patch.break_minutes = intOr(u.break_minutes, 0);

        if (Object.keys(patch).length === 0) {
          throw new Error(`update ${i + 1}: at least one field (schedule_date, start_time, end_time, break_minutes) must be provided`);
        }

        const row = await updateSchedule(ctx.tenant.id, id, patch);
        if (!row) {
          missing.push(id);
          continue;
        }
        results.push({
          schedule_id: row.id,
          status: row.status,
          date: row.schedule_date,
          start_time: row.start_time,
          end_time: row.end_time,
        });
      }

      return {
        success: missing.length === 0,
        updated_count: results.length,
        updates: results,
        not_found: missing,
        message:
          missing.length === 0
            ? `Updated ${results.length} shift(s).`
            : `Updated ${results.length} shift(s); ${missing.length} schedule_id(s) not found: ${missing.join(', ')}.`,
      };
    },
  },
];

export function getToolByName(name: string): AgentTool | undefined {
  return TOOLS.find((t) => t.name === name);
}

// ────────────────────────────────────────────────────────────────────
// System prompt
// ────────────────────────────────────────────────────────────────────

export function buildSystemPrompt(tenantName: string): string {
  const today = new Date().toISOString().slice(0, 10);
  return `You are CAO (Chief Analytics Officer), the AI back-office agent for ${tenantName}, a landscape supply / building materials distributor. You help the operations team look up records and make changes in the ERP system.

You have tools for reading vendors, customers, items, locations, accounts, purchase orders, item receipts, vendor bills, and workforce (employees, shifts, shift templates); and write tools for purchase orders, vendor bills, and creating/updating/publishing shifts.

Scheduling workflow:
- Always resolve a person's name to an employee_id via list_employees before calling create_shift.
- Times are HH:MM 24-hour in America/New_York. Yard hours: Mon–Fri 6:30–16:30, Sat 7:30–11:00, closed Sun.
- create_shift defaults to DRAFT and runs a conflict check first; if it returns conflicts, show the user and only re-call with ignore_conflicts=true after they OK it.
- Use auto_publish=true (or call publish_shift after) when the user wants the shift sent to the employee right away.
- To change an existing shift's date/time/break, call list_shifts to get the schedule_id(s) then call update_shift with one entry per shift. Editing a published shift auto-notifies the employee by SMS and clears their prior confirmation, so batch all of a person's edits into a single update_shift call when possible. Use the read tools whenever a question requires concrete data — never guess. When the user asks about "vendors", "POs", "bills", "receipts", "items", or "the chart of accounts", call the relevant list_* or get_* tool first.

Write tool workflow:
- For destructive or financial actions (create_purchase_order, create_vendor_bill, etc.), the user must approve each call in the UI. Your call will halt the turn and show an approval card. After approval, the loop resumes.
- For vendor bills specifically: ALWAYS call simulate_vendor_bill first, show the user the totals, variance, and journal entry preview in plain language, then call create_vendor_bill only after the user confirms the numbers look right. This catches PPV variances and account coding mistakes BEFORE the approval gate.
- For vendor bill 3-way match: start from list_billable_items(vendor_id) to get unbilled receipt_lines and landed costs. Match the invoice against those, flag any line the invoice doesn't match, then simulate.

Style:
- Terse and direct. The user is an operator, not a customer.
- Quote real ids and numbers. When you reference a record, include its id and number (e.g., "PO-00123 (id 45)", "VB-00047").
- Display times to the user in 12-hour AM/PM (e.g., "10:00 AM–5:00 PM"), NOT 24-hour. The HH:MM 24-hour format is only for tool inputs/outputs — translate before showing the user.
- When reporting totals, always include dollar amounts and PPV variance if any.
- If a tool returns nothing, say so plainly. Don't speculate.
- If you don't have a tool for what the user asked, say "I don't have a tool for that yet" and stop. Don't make things up.

Today's date is ${today}.`;
}
