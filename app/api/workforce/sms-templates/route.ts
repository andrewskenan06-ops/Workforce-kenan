// SMS template management — admin-only.
//
// GET   → list every template (defaults merged with overrides)
// PUT   → upsert a template { key, title, body }
// DELETE → reset a template back to its built-in default { key }

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import {
  listTemplates,
  upsertTemplate,
  resetTemplate,
  TEMPLATE_DEFAULTS,
} from '@/lib/workforce/sms-templates';

const ALLOWED_KEYS = new Set(TEMPLATE_DEFAULTS.map((t) => t.key));

function adminGuard(role: string | undefined) {
  return role === 'owner' || role === 'admin';
}

export async function GET() {
  const session = await getSession();
  if (!session || !adminGuard(session.role)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext(session);
  const templates = await listTemplates(ctx.tenant.id);
  return NextResponse.json({ templates });
}

export async function PUT(req: NextRequest) {
  const session = await getSession();
  if (!session || !adminGuard(session.role)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext(session);
  const body = await req.json();

  const key = String(body.key ?? '');
  const title = String(body.title ?? '').trim();
  const messageBody = String(body.body ?? '').trim();

  if (!ALLOWED_KEYS.has(key)) {
    return NextResponse.json({ error: 'Unknown template key' }, { status: 400 });
  }
  if (!title) return NextResponse.json({ error: 'Title is required' }, { status: 400 });
  if (!messageBody) return NextResponse.json({ error: 'Message body is required' }, { status: 400 });

  await upsertTemplate(ctx.tenant.id, key, title, messageBody, ctx.userId);
  return NextResponse.json({ success: true });
}

export async function DELETE(req: NextRequest) {
  const session = await getSession();
  if (!session || !adminGuard(session.role)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext(session);
  const { searchParams } = new URL(req.url);
  const key = searchParams.get('key') ?? '';
  if (!ALLOWED_KEYS.has(key)) {
    return NextResponse.json({ error: 'Unknown template key' }, { status: 400 });
  }
  await resetTemplate(ctx.tenant.id, key);
  return NextResponse.json({ success: true });
}
