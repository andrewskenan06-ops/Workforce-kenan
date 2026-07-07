// GET /api/devices/pair-token/[token] — public token-validation endpoint
// used by /pair to render prefills + countdown. Returns 410 when the
// token has been used or has expired so the page can show a clear "ask
// for a new link" message rather than guessing.

import { NextRequest, NextResponse } from 'next/server';
import { findActivePairToken, findPairToken } from '@/lib/devices/pair-tokens';

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  if (!token) return NextResponse.json({ error: 'token required' }, { status: 400 });

  const active = await findActivePairToken(token);
  if (active) {
    // Compute remaining seconds on the SERVER (reliable UTC clock). The
    // client counts down from this rather than diffing expires_at against
    // its own clock — a fast/slow device clock would otherwise make the
    // link look already-expired the moment it opens.
    const expiresInSeconds = Math.max(
      0,
      Math.round((new Date(active.expires_at).getTime() - Date.now()) / 1000),
    );
    return NextResponse.json({
      valid: true,
      role: active.role,
      label: active.label,
      location: active.location,
      next_path: active.next_path,
      expires_at: active.expires_at,
      expires_in_seconds: expiresInSeconds,
    });
  }

  // Not active — was it used, expired, or never existed?
  const any = await findPairToken(token);
  if (!any) {
    return NextResponse.json({ valid: false, reason: 'not_found' }, { status: 404 });
  }
  if (any.used_at) {
    return NextResponse.json({ valid: false, reason: 'used', used_at: any.used_at }, { status: 410 });
  }
  return NextResponse.json({ valid: false, reason: 'expired', expires_at: any.expires_at }, { status: 410 });
}

export const dynamic = 'force-dynamic';
