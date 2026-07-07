// POST /api/admin/device-pair-tokens — mint a short-lived, single-use
// pairing link for an admin to send to a device that needs to be paired.
//
// Owner/admin only. The URL form is /pair?token=<token>. Default TTL
// is 2 minutes; the token is consumed atomically on the first successful
// /api/devices/register.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getTenantContext } from '@/lib/tenant';
import { createPairToken, DEFAULT_PAIR_TOKEN_TTL_SECONDS } from '@/lib/devices/pair-tokens';

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || (session.role !== 'owner' && session.role !== 'admin')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const ctx = await getTenantContext(session);
  if (!ctx) return NextResponse.json({ error: 'No tenant context' }, { status: 401 });

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { /* empty body OK */ }

  const role = body.role ? String(body.role).trim().slice(0, 40) : null;
  const label = body.label ? String(body.label).trim().slice(0, 80) : null;
  const location = body.location ? String(body.location).trim().slice(0, 80) : null;
  const next_path = body.next_path ? String(body.next_path).trim().slice(0, 200) : null;
  const ttl_seconds = typeof body.ttl_seconds === 'number'
    ? body.ttl_seconds
    : DEFAULT_PAIR_TOKEN_TTL_SECONDS;

  try {
    const token = await createPairToken(ctx.tenant.id, ctx.userId, {
      role, label, location, next_path, ttl_seconds,
    });
    return NextResponse.json({
      token: token.token,
      expires_at: token.expires_at,
      role: token.role,
      label: token.label,
      location: token.location,
      next_path: token.next_path,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    // Surface the real cause so the admin UI can show it instead of a
    // generic 'Failed to generate link'. Most common: migration 050
    // has not been applied, so device_pair_tokens does not exist.
    const isMissingTable = /device_pair_tokens.*does not exist|relation .* does not exist/i.test(message);
    return NextResponse.json(
      {
        error: isMissingTable
          ? 'device_pair_tokens table is missing. Run pending migrations: POST /api/admin/migrations.'
          : `Could not create pair token: ${message}`,
      },
      { status: 500 },
    );
  }
}

export const dynamic = 'force-dynamic';
