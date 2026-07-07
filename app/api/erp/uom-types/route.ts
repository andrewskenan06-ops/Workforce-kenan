// UOM Types — list + create + detail (with nested units).
//
// GET  /api/erp/uom-types          — list all types with their units nested
// POST /api/erp/uom-types          — create a new type (units are added separately)
//
// Module gating: 'inventory' (UOM is inventory-adjacent).

import { NextResponse } from 'next/server';
import { withTenant, validate } from '@/lib/api/erp';

export const runtime = 'nodejs';

interface UomType {
  id: number;
  name: string;
  description: string | null;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

interface UomUnit {
  id: number;
  uom_type_id: number;
  name: string;
  plural_name: string | null;
  abbreviation: string | null;
  plural_abbreviation: string | null;
  conversion_rate: number;
  is_base: boolean;
  sort_order: number;
  is_active: boolean;
}

interface UomTypeWithUnits extends UomType {
  units: UomUnit[];
}

export const GET = withTenant('inventory', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const includeInactive = url.searchParams.get('include_inactive') === '1';

  const types = (await tsql<UomType>`
    SELECT id, name, description, is_active, sort_order, created_at, updated_at
    FROM uom_types
    WHERE tenant_id = ${ctx.tenant.id}
      AND (${includeInactive} OR is_active = true)
    ORDER BY sort_order, name
  `);

  const units = (await tsql<UomUnit>`
    SELECT id, uom_type_id, name, plural_name, abbreviation, plural_abbreviation,
           conversion_rate, is_base, sort_order, is_active
    FROM uom_units
    WHERE tenant_id = ${ctx.tenant.id}
      AND (${includeInactive} OR is_active = true)
    ORDER BY uom_type_id, sort_order, name
  `);

  // Stitch units into their parent type
  const byType = new Map<number, UomUnit[]>();
  for (const u of units) {
    if (!byType.has(u.uom_type_id)) byType.set(u.uom_type_id, []);
    byType.get(u.uom_type_id)!.push(u);
  }
  const result: UomTypeWithUnits[] = types.map((t) => ({
    ...t,
    units: byType.get(t.id) ?? [],
  }));

  return NextResponse.json({ uom_types: result, count: result.length });
});

export const POST = withTenant('inventory', async (req, { ctx, tsql }) => {
  const body = await req.json();
  validate(body.name && typeof body.name === 'string', 'name is required');
  validate(body.base_unit_name && typeof body.base_unit_name === 'string', 'base_unit_name is required');

  // Create the type
  const typeRows = (await tsql<{ id: number }>`
    INSERT INTO uom_types (tenant_id, name, description, sort_order)
    VALUES (
      ${ctx.tenant.id},
      ${body.name.trim()},
      ${body.description ?? null},
      ${body.sort_order ?? 0}
    )
    RETURNING id
  `);
  const typeId = typeRows[0].id;

  // Add the base unit
  await tsql`
    INSERT INTO uom_units (
      tenant_id, uom_type_id, name, plural_name,
      abbreviation, plural_abbreviation, conversion_rate, is_base, sort_order
    ) VALUES (
      ${ctx.tenant.id},
      ${typeId},
      ${body.base_unit_name.trim()},
      ${body.base_unit_plural ?? body.base_unit_name},
      ${body.base_unit_abbr ?? body.base_unit_name},
      ${body.base_unit_plural_abbr ?? body.base_unit_plural ?? body.base_unit_name},
      ${1},
      ${true},
      ${0}
    )
  `;

  return NextResponse.json({ id: typeId }, { status: 201 });
});
