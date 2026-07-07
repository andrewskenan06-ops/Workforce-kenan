// Terminal offline cache manifest endpoint.
//
// GET  — fetch cached manifest
// POST — refresh the manifest for today + tomorrow

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { buildTerminalManifest, getCachedManifest } from '@/lib/workforce/terminal-cache';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  const { searchParams } = new URL(req.url);
  const terminalId = searchParams.get('terminal_id');
  if (!terminalId) return NextResponse.json({ error: 'terminal_id required' }, { status: 400 });

  const cached = await getCachedManifest(ctx.tenant.id, terminalId);
  return NextResponse.json({ manifest: cached });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  const body = await req.json();
  if (!body.terminal_id) return NextResponse.json({ error: 'terminal_id required' }, { status: 400 });

  const manifest = await buildTerminalManifest(ctx.tenant.id, body.terminal_id, body.location_id ?? null);
  return NextResponse.json({ manifest });
}
