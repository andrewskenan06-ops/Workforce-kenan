import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext, requireModule } from '@/lib/tenant';
import { listEvents, createEvent } from '@/lib/andco/capital';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  requireModule(ctx, 'andco_lending');

  const { searchParams } = new URL(req.url);
  const direction = searchParams.get('direction') as 'in' | 'out' | null;
  const sourceParam = searchParams.get('source_id');
  const events = await listEvents(ctx.tenant.id, {
    direction: direction ?? undefined,
    sourceId: sourceParam ? Number(sourceParam) : undefined,
  });
  return NextResponse.json({ events });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  requireModule(ctx, 'andco_lending');

  const body = await req.json();
  if (!body.event_date || !body.direction || !body.event_type || body.amount === undefined) {
    return NextResponse.json({ error: 'event_date, direction, event_type, amount required' }, { status: 400 });
  }

  const event = await createEvent(ctx.tenant.id, {
    source_id: body.source_id ? Number(body.source_id) : undefined,
    event_date: body.event_date,
    direction: body.direction,
    event_type: body.event_type,
    amount: Number(body.amount),
    account: body.account,
    reference: body.reference,
    description: body.description,
    notes: body.notes,
  });
  return NextResponse.json({ event }, { status: 201 });
}
