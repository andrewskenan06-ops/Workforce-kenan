// NetSuite payroll items.
//
// GET   — list (with optional ?type=regular|overtime filter) for the Edit
//         Employee dropdowns. By default returns only active items.
//         Pass ?include_inactive=1 to include deactivated rows (used by the
//         admin Payroll Items management page).
// POST  — register a NEW payroll item already created in NetSuite. The user
//         creates the item in NS first, then enters internal_id + name +
//         item_type + master_pay_code here so it shows up in the employee
//         dropdowns. master_pay_code = 'Overtime Premium' marks it as OT.
// PATCH — flip is_active or correct the name/item_type/master_pay_code on an
//         existing item.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { sql } from '@/lib/db';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || (session.role !== 'owner' && session.role !== 'admin')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const typeFilter = searchParams.get('type'); // 'regular' | 'overtime' | null
  const includeInactive = searchParams.get('include_inactive') === '1';

  let rows;
  if (typeFilter === 'overtime') {
    rows = await sql`
      SELECT internal_id, name, item_type, master_pay_code, is_overtime, is_active, updated_at
      FROM netsuite_payroll_items
      WHERE is_active = TRUE AND is_overtime = TRUE
      ORDER BY name ASC
    `;
  } else if (typeFilter === 'regular') {
    rows = await sql`
      SELECT internal_id, name, item_type, master_pay_code, is_overtime, is_active, updated_at
      FROM netsuite_payroll_items
      WHERE is_active = TRUE AND is_overtime = FALSE
      ORDER BY name ASC
    `;
  } else if (includeInactive) {
    rows = await sql`
      SELECT internal_id, name, item_type, master_pay_code, is_overtime, is_active, updated_at
      FROM netsuite_payroll_items
      ORDER BY is_active DESC, is_overtime ASC, name ASC
    `;
  } else {
    rows = await sql`
      SELECT internal_id, name, item_type, master_pay_code, is_overtime, is_active, updated_at
      FROM netsuite_payroll_items
      WHERE is_active = TRUE
      ORDER BY is_overtime ASC, name ASC
    `;
  }

  return NextResponse.json({ items: rows });
}

// Allowed values for the form dropdowns. Kept in sync with the seed in
// migrations/069_netsuite_payroll_items.sql.
const ITEM_TYPES = ['Wage', 'Salary', 'Sick', 'Vacation', 'Holiday'] as const;
const MASTER_PAY_CODES = [
  'Regular',
  'Overtime Premium',
  'Holiday Pay',
  'Sick Pay',
  'Paid Time Off - Taxable',
] as const;

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || (session.role !== 'owner' && session.role !== 'admin')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });

  const internalId = Number(body.internal_id);
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const itemType = typeof body.item_type === 'string' ? body.item_type.trim() : '';
  const masterPayCode = typeof body.master_pay_code === 'string' ? body.master_pay_code.trim() : '';

  if (!Number.isInteger(internalId) || internalId <= 0) {
    return NextResponse.json({ error: 'internal_id must be a positive integer (NetSuite internal ID)' }, { status: 400 });
  }
  if (!name) {
    return NextResponse.json({ error: 'name is required' }, { status: 400 });
  }
  if (!ITEM_TYPES.includes(itemType as typeof ITEM_TYPES[number])) {
    return NextResponse.json({ error: `item_type must be one of: ${ITEM_TYPES.join(', ')}` }, { status: 400 });
  }
  if (!MASTER_PAY_CODES.includes(masterPayCode as typeof MASTER_PAY_CODES[number])) {
    return NextResponse.json({ error: `master_pay_code must be one of: ${MASTER_PAY_CODES.join(', ')}` }, { status: 400 });
  }

  // Upsert so re-entering an existing internal_id revives + updates instead
  // of erroring on the PK collision.
  const rows = await sql`
    INSERT INTO netsuite_payroll_items (internal_id, name, item_type, master_pay_code, is_active, updated_at)
    VALUES (${internalId}, ${name}, ${itemType}, ${masterPayCode}, TRUE, NOW())
    ON CONFLICT (internal_id) DO UPDATE SET
      name = EXCLUDED.name,
      item_type = EXCLUDED.item_type,
      master_pay_code = EXCLUDED.master_pay_code,
      is_active = TRUE,
      updated_at = NOW()
    RETURNING internal_id, name, item_type, master_pay_code, is_overtime, is_active, updated_at
  `;

  return NextResponse.json({ item: rows[0] });
}

export async function PATCH(req: NextRequest) {
  const session = await getSession();
  if (!session || (session.role !== 'owner' && session.role !== 'admin')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });

  const internalId = Number(body.internal_id);
  if (!Number.isInteger(internalId) || internalId <= 0) {
    return NextResponse.json({ error: 'internal_id is required' }, { status: 400 });
  }

  const name = typeof body.name === 'string' ? body.name.trim() : undefined;
  const itemType = typeof body.item_type === 'string' ? body.item_type.trim() : undefined;
  const masterPayCode = typeof body.master_pay_code === 'string' ? body.master_pay_code.trim() : undefined;
  const isActive = typeof body.is_active === 'boolean' ? body.is_active : undefined;

  if (itemType !== undefined && !ITEM_TYPES.includes(itemType as typeof ITEM_TYPES[number])) {
    return NextResponse.json({ error: `item_type must be one of: ${ITEM_TYPES.join(', ')}` }, { status: 400 });
  }
  if (masterPayCode !== undefined && !MASTER_PAY_CODES.includes(masterPayCode as typeof MASTER_PAY_CODES[number])) {
    return NextResponse.json({ error: `master_pay_code must be one of: ${MASTER_PAY_CODES.join(', ')}` }, { status: 400 });
  }

  const rows = await sql`
    UPDATE netsuite_payroll_items SET
      name = COALESCE(${name ?? null}, name),
      item_type = COALESCE(${itemType ?? null}, item_type),
      master_pay_code = COALESCE(${masterPayCode ?? null}, master_pay_code),
      is_active = COALESCE(${isActive ?? null}, is_active),
      updated_at = NOW()
    WHERE internal_id = ${internalId}
    RETURNING internal_id, name, item_type, master_pay_code, is_overtime, is_active, updated_at
  `;
  if (rows.length === 0) {
    return NextResponse.json({ error: 'Payroll item not found' }, { status: 404 });
  }

  return NextResponse.json({ item: rows[0] });
}
