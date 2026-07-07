import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@/lib/db';
import { getSession } from '@/lib/auth';
import { getTenantContext } from '@/lib/tenant';

// GET /api/admin/devices — list paired devices in the active tenant.
// Owner/admin only.

export async function GET(_req: NextRequest) {
  const session = await getSession();
  if (!session || (session.role !== 'owner' && session.role !== 'admin')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const ctx = await getTenantContext(session);
  if (!ctx) return NextResponse.json({ error: 'No tenant context' }, { status: 401 });

  const devices = await sql`
    SELECT * FROM paired_devices
    WHERE tenant_id = ${ctx.tenant.id}
    ORDER BY is_active DESC, label ASC
  `;
  return NextResponse.json({ devices });
}

export const dynamic = 'force-dynamic';
