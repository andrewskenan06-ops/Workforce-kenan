// UOM units — per-type add / edit / delete.
//
// POST   /api/erp/uom-types/:id/units        — add a new unit to this type
// PATCH  /api/erp/uom-types/:id/units        — update a unit by body.id
// DELETE /api/erp/uom-types/:id/units        — delete a unit by body.id (base unit cannot be deleted)

import { NextResponse } from 'next/server';
import { withTenant, validate } from '@/lib/api/erp';

export const runtime = 'nodejs';

function getTypeIdParam(req: Request): number {
  const url = new URL(req.url);
  const segments = url.pathname.split('/').filter(Boolean);
  // Path: /api/erp/uom-types/:id/units — :id is second-to-last
  return parseInt(segments[segments.length - 2], 10);
}

export const POST = withTenant('inventory', async (req, { ctx, tsql }) => {
  const typeId = getTypeIdParam(req);
  validate(Number.isFinite(typeId), 'invalid type id');

  const body = await req.json();
  validate(body.name && typeof body.name === 'string', 'name is required');
  validate(typeof body.conversion_rate === 'number' && body.conversion_rate > 0, 'conversion_rate must be > 0');
  const isBase = Boolean(body.is_base);

  // Verify type exists for this tenant
  const type = (await tsql<{ id: number }>`
    SELECT id FROM uom_types WHERE tenant_id = ${ctx.tenant.id} AND id = ${typeId} LIMIT 1
  `);
  if (type.length === 0) {
    return NextResponse.json({ error: 'UOM type not found' }, { status: 404 });
  }

  // If the caller is flipping a new unit to base, unbase any existing base unit first
  if (isBase) {
    await tsql`
      UPDATE uom_units SET is_base = false, updated_at = NOW()
      WHERE tenant_id = ${ctx.tenant.id} AND uom_type_id = ${typeId} AND is_base = true
    `;
  }

  const rows = (await tsql<{ id: number }>`
    INSERT INTO uom_units (
      tenant_id, uom_type_id, name, plural_name,
      abbreviation, plural_abbreviation, conversion_rate, is_base, sort_order
    ) VALUES (
      ${ctx.tenant.id},
      ${typeId},
      ${body.name.trim()},
      ${body.plural_name ?? body.name},
      ${body.abbreviation ?? body.name},
      ${body.plural_abbreviation ?? body.plural_name ?? body.name},
      ${body.conversion_rate},
      ${isBase},
      ${body.sort_order ?? 999}
    )
    RETURNING id
  `);

  return NextResponse.json({ id: rows[0].id }, { status: 201 });
});

export const PATCH = withTenant('inventory', async (req, { ctx, tsql }) => {
  const typeId = getTypeIdParam(req);
  validate(Number.isFinite(typeId), 'invalid type id');
  const body = await req.json();
  validate(body.id && Number.isInteger(body.id), 'unit id is required');

  // If promoting a unit to base, demote the current base first
  if (body.is_base === true) {
    await tsql`
      UPDATE uom_units SET is_base = false, updated_at = NOW()
      WHERE tenant_id = ${ctx.tenant.id} AND uom_type_id = ${typeId} AND is_base = true AND id <> ${body.id}
    `;
  }

  const rows = (await tsql<{ id: number }>`
    UPDATE uom_units SET
      name                = COALESCE(${body.name ?? null}, name),
      plural_name         = COALESCE(${body.plural_name ?? null}, plural_name),
      abbreviation        = COALESCE(${body.abbreviation ?? null}, abbreviation),
      plural_abbreviation = COALESCE(${body.plural_abbreviation ?? null}, plural_abbreviation),
      conversion_rate     = COALESCE(${body.conversion_rate ?? null}, conversion_rate),
      is_base             = COALESCE(${body.is_base ?? null}, is_base),
      sort_order          = COALESCE(${body.sort_order ?? null}, sort_order),
      is_active           = COALESCE(${body.is_active ?? null}, is_active),
      updated_at          = NOW()
    WHERE tenant_id = ${ctx.tenant.id} AND uom_type_id = ${typeId} AND id = ${body.id}
    RETURNING id
  `);
  if (rows.length === 0) {
    return NextResponse.json({ error: 'Unit not found' }, { status: 404 });
  }
  return NextResponse.json({ id: rows[0].id });
});

export const DELETE = withTenant('inventory', async (req, { ctx, tsql }) => {
  const typeId = getTypeIdParam(req);
  validate(Number.isFinite(typeId), 'invalid type id');
  const body = await req.json();
  validate(body.id && Number.isInteger(body.id), 'unit id is required');

  // Block deletion of the base unit — it must exist
  const unit = (await tsql<{ is_base: boolean }>`
    SELECT is_base FROM uom_units
    WHERE tenant_id = ${ctx.tenant.id} AND uom_type_id = ${typeId} AND id = ${body.id}
    LIMIT 1
  `);
  if (unit.length === 0) {
    return NextResponse.json({ error: 'Unit not found' }, { status: 404 });
  }
  if (unit[0].is_base) {
    return NextResponse.json({ error: 'Cannot delete the base unit. Promote another unit to base first.' }, { status: 409 });
  }

  await tsql`
    DELETE FROM uom_units
    WHERE tenant_id = ${ctx.tenant.id} AND uom_type_id = ${typeId} AND id = ${body.id}
  `;
  return NextResponse.json({ id: body.id });
});
