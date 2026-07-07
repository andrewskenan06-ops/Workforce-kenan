// Locations master CRUD.
//
// GET    /api/erp/locations  — list
// POST   /api/erp/locations  — create
// PUT    /api/erp/locations  — update by id
//
// Tenant + module gating: 'inventory' (locations are stocking sites).

import { NextResponse } from 'next/server';
import { withTenant, validate } from '@/lib/api/erp';

export const runtime = 'nodejs';

interface LocationRow {
  id: number;
  code: string;
  name: string;
  type: string;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  latitude: number | null;
  longitude: number | null;
  is_active: boolean;
  is_default: boolean;
  netsuite_id: string | null;
  created_at: string;
  updated_at: string;
}

const ALLOWED_TYPES = new Set(['warehouse', 'yard', 'office', 'site', 'transit']);

export const GET = withTenant('inventory', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const includeInactive = url.searchParams.get('include_inactive') === '1';

  const rows = (await tsql<LocationRow>`
    SELECT id, code, name, type,
           address_line1, address_line2, city, state, postal_code,
           latitude, longitude, is_active, is_default, netsuite_id,
           created_at, updated_at
    FROM locations
    WHERE tenant_id = ${ctx.tenant.id}
      AND (${includeInactive} OR is_active = true)
    ORDER BY is_default DESC, code
  `);

  return NextResponse.json({ locations: rows, count: rows.length });
});

export const POST = withTenant('inventory', async (req, { ctx, tsql }) => {
  const body = await req.json();

  validate(body.code && typeof body.code === 'string', 'code is required');
  validate(body.name && typeof body.name === 'string', 'name is required');
  const type = body.type ?? 'warehouse';
  validate(ALLOWED_TYPES.has(type), `type must be one of ${[...ALLOWED_TYPES].join(', ')}`);

  const rows = (await tsql<{ id: number }>`
    INSERT INTO locations (
      tenant_id, code, name, type,
      address_line1, address_line2, city, state, postal_code, country,
      latitude, longitude, is_active, is_default, sync_source
    ) VALUES (
      ${ctx.tenant.id},
      ${body.code.trim()},
      ${body.name.trim()},
      ${type},
      ${body.address_line1 ?? null},
      ${body.address_line2 ?? null},
      ${body.city ?? null},
      ${body.state ?? null},
      ${body.postal_code ?? null},
      ${body.country ?? 'US'},
      ${body.latitude ?? null},
      ${body.longitude ?? null},
      ${body.is_active ?? true},
      ${body.is_default ?? false},
      'manual'
    )
    RETURNING id
  `);

  return NextResponse.json({ id: rows[0].id }, { status: 201 });
});

export const PUT = withTenant('inventory', async (req, { ctx, tsql }) => {
  const body = await req.json();
  validate(body.id && typeof body.id === 'number', 'id is required');

  if (body.type !== undefined) {
    validate(ALLOWED_TYPES.has(body.type), `type must be one of ${[...ALLOWED_TYPES].join(', ')}`);
  }

  const rows = (await tsql<{ id: number }>`
    UPDATE locations SET
      code          = COALESCE(${body.code ?? null}, code),
      name          = COALESCE(${body.name ?? null}, name),
      type          = COALESCE(${body.type ?? null}, type),
      address_line1 = COALESCE(${body.address_line1 ?? null}, address_line1),
      address_line2 = COALESCE(${body.address_line2 ?? null}, address_line2),
      city          = COALESCE(${body.city ?? null}, city),
      state         = COALESCE(${body.state ?? null}, state),
      postal_code   = COALESCE(${body.postal_code ?? null}, postal_code),
      latitude      = COALESCE(${body.latitude ?? null}, latitude),
      longitude     = COALESCE(${body.longitude ?? null}, longitude),
      is_active     = COALESCE(${body.is_active ?? null}, is_active),
      is_default    = COALESCE(${body.is_default ?? null}, is_default),
      updated_at    = NOW()
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${body.id}
    RETURNING id
  `);

  if (rows.length === 0) {
    return NextResponse.json({ error: 'Location not found' }, { status: 404 });
  }
  return NextResponse.json({ id: rows[0].id });
});
