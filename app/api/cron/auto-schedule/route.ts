// Nightly cron — for every active tenant, ensure the next N weeks of
// Mon–Fri shifts exist for every active employee. Idempotent; only fills
// missing cells. Saturdays and Sundays are not touched.

import { NextResponse } from 'next/server';
import { sql } from '@/lib/db';
import { ensureAutoSchedule } from '@/lib/workforce/business-hours';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const auth = request.headers.get('authorization');
  if (auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const tenants = (await sql`
    SELECT id, name FROM tenants WHERE status = 'active'
  `) as Array<{ id: string; name: string }>;

  const summary: Array<{ tenant: string; created: number; error?: string }> = [];
  for (const t of tenants) {
    try {
      const r = await ensureAutoSchedule(t.id);
      summary.push({ tenant: t.name, created: r.created });
    } catch (err) {
      summary.push({ tenant: t.name, created: 0, error: err instanceof Error ? err.message : String(err) });
    }
  }

  return NextResponse.json({
    ok: true,
    ran_at: new Date().toISOString(),
    summary,
    total_created: summary.reduce((n, s) => n + s.created, 0),
  });
}
