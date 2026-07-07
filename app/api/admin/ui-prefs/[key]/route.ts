// Tenant-scoped UI preferences (drag-to-reorder tab strips, etc.).
// Admin/owner only — these are tenant-wide.
//
// GET  /api/admin/ui-prefs/:key  → { value: <jsonb> | null }
// PUT  /api/admin/ui-prefs/:key  body { value }  → { ok: true }

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { sql } from '@/lib/db';

export const dynamic = 'force-dynamic';

function forbidden() {
  return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
}

async function gateAdmin() {
  const session = await getSession();
  if (!session) return { error: forbidden() } as const;
  if (session.role !== 'owner' && session.role !== 'admin') return { error: forbidden() } as const;
  const ctx = await requireTenantContext();
  return { tenantId: ctx.tenant.id } as const;
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  const gate = await gateAdmin();
  if ('error' in gate) return gate.error;
  const { key } = await params;
  const rows = (await sql`
    SELECT value FROM tenant_ui_prefs
    WHERE tenant_id = ${gate.tenantId} AND pref_key = ${key}
    LIMIT 1
  `) as Array<{ value: unknown }>;
  return NextResponse.json({ value: rows[0]?.value ?? null });
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  const gate = await gateAdmin();
  if ('error' in gate) return gate.error;
  const { key } = await params;
  const body = await req.json().catch(() => null);
  if (!body || body.value === undefined) {
    return NextResponse.json({ error: 'value required' }, { status: 400 });
  }
  await sql`
    INSERT INTO tenant_ui_prefs (tenant_id, pref_key, value, updated_at)
    VALUES (${gate.tenantId}, ${key}, ${JSON.stringify(body.value)}::jsonb, NOW())
    ON CONFLICT (tenant_id, pref_key)
    DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
  `;
  return NextResponse.json({ ok: true });
}
