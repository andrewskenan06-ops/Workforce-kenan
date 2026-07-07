import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@/lib/db';
import { getSession } from '@/lib/auth';
import { getTenantContext } from '@/lib/tenant';
import { consumePairToken } from '@/lib/devices/pair-tokens';

// POST /api/devices/register
//
// Pair the current browser to a device row. Idempotent — re-posting the
// same UUID updates the row and returns it.
//
// Auth model:
//   - First pair (UUID has no row), staff/admin session: open, label is
//     the audit trail.
//   - First pair, no staff session: a single-use, time-limited pairing
//     token is required (body.token). Tokens are minted at
//     /admin/devices and consumed atomically here.
//   - Re-pair (UUID already exists): always requires a staff/admin
//     session, so a guessed UUID cannot hijack a paired device.

export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const uuid = String(body.uuid ?? '').trim();
  const submittedLabel = String(body.label ?? '').trim().slice(0, 80);
  const submittedLocation = body.location ? String(body.location).trim().slice(0, 80) : null;
  const submittedRole = body.role ? String(body.role).trim().slice(0, 40) : null;
  const pairToken = body.token ? String(body.token).trim() : null;

  if (!uuid) return NextResponse.json({ error: 'uuid required' }, { status: 400 });
  if (!submittedLabel) return NextResponse.json({ error: 'label required' }, { status: 400 });

  const existing = (await sql`
    SELECT id FROM paired_devices WHERE device_uuid = ${uuid} LIMIT 1
  `) as Array<{ id: number }>;

  const session = await getSession();
  const ctx = session ? await getTenantContext(session) : null;
  const isStaffAdmin = !!session && (session.role === 'owner' || session.role === 'admin');

  if (existing.length > 0) {
    // Re-pair: admin only.
    if (!isStaffAdmin) {
      return NextResponse.json(
        { error: 'Re-pairing an existing device requires a staff or admin session.' },
        { status: 401 },
      );
    }

    await sql`
      UPDATE paired_devices
      SET label = ${submittedLabel},
          location = ${submittedLocation},
          role = ${submittedRole},
          is_active = TRUE,
          updated_at = NOW(),
          last_seen_at = NOW()
      WHERE id = ${existing[0].id}
    `;
    const rows = (await sql`SELECT * FROM paired_devices WHERE id = ${existing[0].id}`) as Array<Record<string, unknown>>;
    return NextResponse.json({ success: true, updated: true, device: rows[0] });
  }

  // First pair — requires either a staff session or a valid token.
  let consumedToken: Awaited<ReturnType<typeof consumePairToken>> = null;
  let tokenTenantId: string | null = null;

  if (!isStaffAdmin) {
    if (!pairToken) {
      return NextResponse.json(
        { error: 'Pairing requires a token. Ask an admin to generate a fresh pairing link from /admin/devices.' },
        { status: 401 },
      );
    }
    consumedToken = await consumePairToken(pairToken, uuid);
    if (!consumedToken) {
      return NextResponse.json(
        { error: 'This pairing link has expired or already been used. Ask an admin for a new one.' },
        { status: 410 },
      );
    }
    tokenTenantId = consumedToken.tenant_id;
  }

  // Token values take precedence over body-supplied prefills so a
  // tampered form can't override the admin's intent.
  const finalLabel = (consumedToken?.label ?? submittedLabel).slice(0, 80);
  const finalLocation = consumedToken?.location ?? submittedLocation;
  const finalRole = consumedToken?.role ?? submittedRole;

  const pairingUserId = ctx?.userId ?? null;
  const tenantId = tokenTenantId ?? ctx?.tenant.id ?? null;

  // When tenantId is null, the column DEFAULT (CLS) binds it server-side.
  const inserted = tenantId
    ? ((await sql`
        INSERT INTO paired_devices
          (tenant_id, device_uuid, label, location, role, paired_by_user_id, last_seen_at)
        VALUES (${tenantId}, ${uuid}, ${finalLabel}, ${finalLocation}, ${finalRole}, ${pairingUserId}, NOW())
        RETURNING *
      `) as Array<Record<string, unknown>>)
    : ((await sql`
        INSERT INTO paired_devices
          (device_uuid, label, location, role, paired_by_user_id, last_seen_at)
        VALUES (${uuid}, ${finalLabel}, ${finalLocation}, ${finalRole}, ${pairingUserId}, NOW())
        RETURNING *
      `) as Array<Record<string, unknown>>);

  return NextResponse.json({
    success: true,
    updated: false,
    device: inserted[0],
    next_path: consumedToken?.next_path ?? null,
  });
}

export const dynamic = 'force-dynamic';
