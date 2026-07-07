// Items master CRUD.
//
// GET    /api/erp/items           — list items for the active tenant
// POST   /api/erp/items           — create an item
// PUT    /api/erp/items           — update an item by id
//
// Tenant + module gating handled by withTenant('inventory', ...).
// All queries use tsql so the runtime check fails loudly if anyone forgets
// to filter by tenant_id.

import { NextResponse } from 'next/server';
import { withTenant, validate } from '@/lib/api/erp';

export const runtime = 'nodejs';

interface ItemRow {
  id: number;
  item_number: string;
  name: string;
  description: string | null;
  item_type: string;
  category: string | null;
  sales_uom: string | null;
  base_uom: string | null;
  weight_per_unit: number | null;
  weight_uom: string | null;
  default_cost: number | null;
  default_sales_price: number | null;
  default_landed_cost_allocation: string | null;
  default_inventory_account_id: number | null;
  default_cogs_account_id: number | null;
  default_revenue_account_id: number | null;
  default_expense_account_id: number | null;
  uom_type_id: number | null;
  packaging_type: number | null;
  preferred_delivery_type: string | null;
  tsv_per_unit: number | null;
  is_taxable: boolean;
  is_active: boolean;
  preferred_vendor_id: number | null;
  netsuite_id: string | null;
  created_at: string;
  updated_at: string;
}

const ALLOWED_TYPES = new Set(['inventory', 'non_inventory', 'service', 'assembly']);
const ALLOWED_ALLOCATIONS = new Set(['weight', 'qty', 'value']);

export const GET = withTenant('inventory', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const search = url.searchParams.get('q')?.trim() ?? '';
  const includeInactive = url.searchParams.get('include_inactive') === '1';
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '500', 10) || 500, 2000);

  const pattern = `%${search}%`;

  const rows = (await tsql<ItemRow>`
    SELECT id, item_number, name, description, item_type, category,
           sales_uom, base_uom, weight_per_unit, weight_uom,
           default_cost, default_sales_price, default_landed_cost_allocation,
           default_inventory_account_id, default_cogs_account_id,
           default_revenue_account_id, default_expense_account_id,
           uom_type_id,
           packaging_type, preferred_delivery_type, tsv_per_unit,
           is_taxable, is_active, preferred_vendor_id, netsuite_id,
           created_at, updated_at
    FROM items
    WHERE tenant_id = ${ctx.tenant.id}
      AND (${includeInactive} OR is_active = true)
      AND (${search === ''} OR item_number ILIKE ${pattern} OR name ILIKE ${pattern})
    ORDER BY item_number
    LIMIT ${limit}
  `);

  return NextResponse.json({ items: rows, count: rows.length });
});

export const POST = withTenant('inventory', async (req, { ctx, tsql }) => {
  const body = await req.json();

  validate(body.item_number && typeof body.item_number === 'string', 'item_number is required');
  validate(body.name && typeof body.name === 'string', 'name is required');
  const itemType = body.item_type ?? 'inventory';
  validate(ALLOWED_TYPES.has(itemType), `item_type must be one of ${[...ALLOWED_TYPES].join(', ')}`);
  const allocation = body.default_landed_cost_allocation ?? 'weight';
  validate(
    ALLOWED_ALLOCATIONS.has(allocation),
    `default_landed_cost_allocation must be one of ${[...ALLOWED_ALLOCATIONS].join(', ')}`
  );

  const rows = (await tsql<{ id: number }>`
    INSERT INTO items (
      tenant_id, item_number, name, description, item_type, category,
      sales_uom, base_uom, weight_per_unit, weight_uom,
      default_cost, default_sales_price, default_landed_cost_allocation,
      default_inventory_account_id, default_cogs_account_id,
      default_revenue_account_id, default_expense_account_id,
      uom_type_id,
      packaging_type, preferred_delivery_type, tsv_per_unit,
      single_axle_max_units, tandem_axle_max_units, flatbed_max_units,
      can_be_direct_shipped, max_delivery_qty_su,
      is_taxable, is_active, preferred_vendor_id,
      sync_source
    ) VALUES (
      ${ctx.tenant.id},
      ${body.item_number.trim()},
      ${body.name.trim()},
      ${body.description ?? null},
      ${itemType},
      ${body.category ?? null},
      ${body.sales_uom ?? 'each'},
      ${body.base_uom ?? body.sales_uom ?? 'each'},
      ${body.weight_per_unit ?? null},
      ${body.weight_uom ?? 'lb'},
      ${body.default_cost ?? null},
      ${body.default_sales_price ?? null},
      ${allocation},
      ${body.default_inventory_account_id ?? null},
      ${body.default_cogs_account_id ?? null},
      ${body.default_revenue_account_id ?? null},
      ${body.default_expense_account_id ?? null},
      ${body.uom_type_id ?? null},
      ${body.packaging_type ?? null},
      ${body.preferred_delivery_type ?? null},
      ${body.tsv_per_unit ?? null},
      ${body.single_axle_max_units ?? null},
      ${body.tandem_axle_max_units ?? null},
      ${body.flatbed_max_units ?? null},
      ${body.can_be_direct_shipped ?? false},
      ${body.max_delivery_qty_su ?? null},
      ${body.is_taxable ?? true},
      ${body.is_active ?? true},
      ${body.preferred_vendor_id ?? null},
      'manual'
    )
    RETURNING id
  `);

  return NextResponse.json({ id: rows[0].id }, { status: 201 });
});

export const PUT = withTenant('inventory', async (req, { ctx, tsql }) => {
  const body = await req.json();
  validate(body.id && typeof body.id === 'number', 'id is required');

  if (body.item_type !== undefined) {
    validate(ALLOWED_TYPES.has(body.item_type), `item_type must be one of ${[...ALLOWED_TYPES].join(', ')}`);
  }
  if (body.default_landed_cost_allocation !== undefined) {
    validate(
      ALLOWED_ALLOCATIONS.has(body.default_landed_cost_allocation),
      `default_landed_cost_allocation must be one of ${[...ALLOWED_ALLOCATIONS].join(', ')}`
    );
  }

  // Use COALESCE so undefined fields don't overwrite existing values.
  const rows = (await tsql<{ id: number }>`
    UPDATE items SET
      item_number                    = COALESCE(${body.item_number ?? null}, item_number),
      name                           = COALESCE(${body.name ?? null}, name),
      description                    = COALESCE(${body.description ?? null}, description),
      item_type                      = COALESCE(${body.item_type ?? null}, item_type),
      category                       = COALESCE(${body.category ?? null}, category),
      sales_uom                      = COALESCE(${body.sales_uom ?? null}, sales_uom),
      base_uom                       = COALESCE(${body.base_uom ?? null}, base_uom),
      weight_per_unit                = COALESCE(${body.weight_per_unit ?? null}, weight_per_unit),
      weight_uom                     = COALESCE(${body.weight_uom ?? null}, weight_uom),
      default_cost                   = COALESCE(${body.default_cost ?? null}, default_cost),
      default_sales_price            = COALESCE(${body.default_sales_price ?? null}, default_sales_price),
      default_landed_cost_allocation = COALESCE(${body.default_landed_cost_allocation ?? null}, default_landed_cost_allocation),
      default_inventory_account_id   = COALESCE(${body.default_inventory_account_id ?? null}, default_inventory_account_id),
      default_cogs_account_id        = COALESCE(${body.default_cogs_account_id ?? null}, default_cogs_account_id),
      default_revenue_account_id     = COALESCE(${body.default_revenue_account_id ?? null}, default_revenue_account_id),
      default_expense_account_id     = COALESCE(${body.default_expense_account_id ?? null}, default_expense_account_id),
      uom_type_id                    = COALESCE(${body.uom_type_id ?? null}, uom_type_id),
      packaging_type                 = COALESCE(${body.packaging_type ?? null}, packaging_type),
      preferred_delivery_type        = COALESCE(${body.preferred_delivery_type ?? null}, preferred_delivery_type),
      tsv_per_unit                   = COALESCE(${body.tsv_per_unit ?? null}, tsv_per_unit),
      single_axle_max_units          = COALESCE(${body.single_axle_max_units ?? null}, single_axle_max_units),
      tandem_axle_max_units          = COALESCE(${body.tandem_axle_max_units ?? null}, tandem_axle_max_units),
      flatbed_max_units              = COALESCE(${body.flatbed_max_units ?? null}, flatbed_max_units),
      can_be_direct_shipped          = COALESCE(${body.can_be_direct_shipped ?? null}, can_be_direct_shipped),
      max_delivery_qty_su            = COALESCE(${body.max_delivery_qty_su ?? null}, max_delivery_qty_su),
      is_taxable                     = COALESCE(${body.is_taxable ?? null}, is_taxable),
      is_active                      = COALESCE(${body.is_active ?? null}, is_active),
      preferred_vendor_id            = COALESCE(${body.preferred_vendor_id ?? null}, preferred_vendor_id),
      updated_at                     = NOW()
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${body.id}
    RETURNING id
  `);

  if (rows.length === 0) {
    return NextResponse.json({ error: 'Item not found' }, { status: 404 });
  }
  return NextResponse.json({ id: rows[0].id });
});
