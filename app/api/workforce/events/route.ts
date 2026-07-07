// Events/Bulletins API — company events and announcements
//
// GET  → published events (employee) or all (admin)
// POST → admin: create/publish event

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import { sql } from '@/lib/db';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const ctx = await requireTenantContext();

  if (session.role === 'employee') {
    const events = await sql`
      SELECT * FROM workforce_company_events
      WHERE tenant_id = ${ctx.tenant.id} AND published = true
      ORDER BY COALESCE(event_date, created_at) DESC
      LIMIT 30
    `;
    return NextResponse.json({ events });
  }

  const events = await sql`
    SELECT * FROM workforce_company_events
    WHERE tenant_id = ${ctx.tenant.id}
    ORDER BY created_at DESC
    LIMIT 50
  `;
  return NextResponse.json({ events });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const ctx = await requireTenantContext();
  const body = await req.json();
  const admin = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);

  if (!body.title) return NextResponse.json({ error: 'title required' }, { status: 400 });

  const rows = await sql`
    INSERT INTO workforce_company_events (
      tenant_id, title, description, event_type, event_date, start_time, end_time,
      location, is_all_day, is_company_wide, image_url, attachment_url,
      published, published_at, created_by
    ) VALUES (
      ${ctx.tenant.id}, ${body.title}, ${body.description ?? null},
      ${body.event_type ?? 'bulletin'}, ${body.event_date ?? null},
      ${body.start_time ?? null}, ${body.end_time ?? null},
      ${body.location ?? null}, ${body.is_all_day ?? false},
      ${body.is_company_wide ?? true}, ${body.image_url ?? null},
      ${body.attachment_url ?? null},
      ${body.published ?? true}, ${body.published ? 'NOW()' : null},
      ${admin?.id ?? null}
    ) RETURNING *
  `;
  return NextResponse.json({ event: (rows as any[])[0] }, { status: 201 });
}
