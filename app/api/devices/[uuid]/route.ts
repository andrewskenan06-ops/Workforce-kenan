import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@/lib/db';
import { getSession } from '@/lib/auth';

function isStaffAdmin(role: string | undefined): boolean {
  return role === 'owner' || role === 'admin';
}

// GET    /api/devices/[uuid] — read device config (called on every load to
//                              pick up defaults). 404 when not paired so
//                              the client knows to show the pair banner.
//                              Bumps last_seen_at.
// PATCH  /api/devices/[uuid] — admin update. Auth required.
// DELETE /api/devices/[uuid] — admin remove pairing. Auth required.

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ uuid: string }> },
) {
  const { uuid } = await params;
  if (!uuid) return NextResponse.json({ error: 'uuid required' }, { status: 400 });

  const rows = (await sql`
    SELECT id, tenant_id, device_uuid, label, location, role, is_active, last_seen_at, notes
    FROM paired_devices
    WHERE device_uuid = ${uuid} AND is_active = TRUE
    LIMIT 1
  `) as Array<Record<string, unknown>>;

  if (rows.length === 0) {
    return NextResponse.json({ error: 'not_paired', uuid }, { status: 404 });
  }

  const device = rows[0];

  // Best-effort heartbeat — failure must not affect the read path.
  try {
    await sql`UPDATE paired_devices SET last_seen_at = NOW() WHERE id = ${Number(device.id)}`;
  } catch { /* swallow */ }

  return NextResponse.json({ device });
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ uuid: string }> },
) {
  const session = await getSession();
  if (!session || !isStaffAdmin(session.role)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { uuid } = await params;
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const label = body.label === undefined ? null : String(body.label).trim().slice(0, 80);
  const location = body.location === undefined
    ? undefined
    : body.location === null || body.location === ''
      ? null
      : String(body.location).trim().slice(0, 80);
  const role = body.role === undefined
    ? undefined
    : body.role === null || body.role === ''
      ? null
      : String(body.role).trim().slice(0, 40);
  const isActive = body.is_active === undefined ? null : Boolean(body.is_active);
  const notes = body.notes === undefined
    ? undefined
    : body.notes === null || body.notes === ''
      ? null
      : String(body.notes).slice(0, 500);

  await sql`
    UPDATE paired_devices
    SET label     = COALESCE(${label}, label),
        location  = CASE WHEN ${location !== undefined}::boolean THEN ${location ?? null}::text ELSE location END,
        role      = CASE WHEN ${role !== undefined}::boolean     THEN ${role ?? null}::text     ELSE role     END,
        is_active = COALESCE(${isActive}, is_active),
        notes     = CASE WHEN ${notes !== undefined}::boolean    THEN ${notes ?? null}::text    ELSE notes    END,
        updated_at = NOW()
    WHERE device_uuid = ${uuid}
  `;

  const rows = (await sql`SELECT * FROM paired_devices WHERE device_uuid = ${uuid} LIMIT 1`) as Array<Record<string, unknown>>;
  if (rows.length === 0) return NextResponse.json({ error: 'Device not found' }, { status: 404 });
  return NextResponse.json({ success: true, device: rows[0] });
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ uuid: string }> },
) {
  const session = await getSession();
  if (!session || !isStaffAdmin(session.role)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { uuid } = await params;
  await sql`DELETE FROM paired_devices WHERE device_uuid = ${uuid}`;
  return NextResponse.json({ success: true });
}

export const dynamic = 'force-dynamic';
