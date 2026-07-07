// Single UOM type — fetch with nested units, update, delete.
//
// GET    /api/erp/uom-types/:id
// PATCH  /api/erp/uom-types/:id                    — rename / toggle active
// DELETE /api/erp/uom-types/:id                    — blocked if any items reference it

import { NextResponse } from 'next/server';
import { withTenant, validate } from '@/lib/api/erp';

export const runtime = 'nodejs';

function getIdParam(req: Request): number {
  const url = new URL(req.url);
  const segments = url.pathname.split('/').filter(Boolean);
  // Path: /api/erp/uom-types/:id — take the last numeric-ish segment
  return parseInt(segments[segments.length - 1], 10);
}

export const GET = withTenant('inventory', async (req, { ctx, tsql }) => {
  const id = getIdParam(req);
  validate(Number.isFinite(id), 'invalid id');

  const types = (await tsql<{ id: number; name: string; description: string | null; is_active: boolean; sort_order: number; created_at: string; updated_at: string }>`
    SELECT id, name, description, is_active, sort_order, created_at, updated_at
    FROM uom_types
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${id}
    LIMIT 1
  `);
  if (types.length === 0) {
    return NextResponse.json({ error: 'UOM type not found' }, { status: 404 });
  }

  const units = (await tsql<{
    id: number; name: string; plural_name: string | null; abbreviation: string | null;
    plural_abbreviation: string | null; conversion_rate: number; is_base: boolean;
    sort_order: number; is_active: boolean;
  }>`
    SELECT id, name, plural_name, abbreviation, plural_abbreviation,
           conversion_rate, is_base, sort_order, is_active
    FROM uom_units
    WHERE tenant_id = ${ctx.tenant.id} AND uom_type_id = ${id}
    ORDER BY sort_order, name
  `);

  const usageRows = (await tsql<{ n: number }>`
    SELECT COUNT(*)::int AS n FROM items WHERE tenant_id = ${ctx.tenant.id} AND uom_type_id = ${id}
  `);

  return NextResponse.json({
    uom_type: { ...types[0], units },
    items_using: usageRows[0]?.n ?? 0,
  });
});

export const PATCH = withTenant('inventory', async (req, { ctx, tsql }) => {
  const id = getIdParam(req);
  validate(Number.isFinite(id), 'invalid id');
  const body = await req.json();

  const rows = (await tsql<{ id: number }>`
    UPDATE uom_types SET
      name        = COALESCE(${body.name ?? null}, name),
      description = COALESCE(${body.description ?? null}, description),
      is_active   = COALESCE(${body.is_active ?? null}, is_active),
      sort_order  = COALESCE(${body.sort_order ?? null}, sort_order),
      updated_at  = NOW()
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${id}
    RETURNING id
  `);
  if (rows.length === 0) {
    return NextResponse.json({ error: 'UOM type not found' }, { status: 404 });
  }
  return NextResponse.json({ id: rows[0].id });
});

export const DELETE = withTenant('inventory', async (req, { ctx, tsql }) => {
  const id = getIdParam(req);
  validate(Number.isFinite(id), 'invalid id');

  const usage = (await tsql<{ n: number }>`
    SELECT COUNT(*)::int AS n FROM items WHERE tenant_id = ${ctx.tenant.id} AND uom_type_id = ${id}
  `);
  if ((usage[0]?.n ?? 0) > 0) {
    return NextResponse.json(
      { error: `Cannot delete: ${usage[0].n} item(s) reference this UOM type.` },
      { status: 409 }
    );
  }

  const rows = (await tsql<{ id: number }>`
    DELETE FROM uom_types
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${id}
    RETURNING id
  `);
  if (rows.length === 0) {
    return NextResponse.json({ error: 'UOM type not found' }, { status: 404 });
  }
  return NextResponse.json({ id: rows[0].id });
});
