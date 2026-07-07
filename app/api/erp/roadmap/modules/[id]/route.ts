// PATCH a single roadmap module (update status / ai_status / notes).
//
// PATCH /api/erp/roadmap/modules/:id
//
// Body (any subset):
//   { status, ai_status, ai_notes, scope_notes, owner, admin_path }

import { NextResponse } from 'next/server';
import { withTenant, validate } from '@/lib/api/erp';

export const runtime = 'nodejs';

const ALLOWED_STATUS = new Set(['planned', 'in_progress', 'built', 'blocked', 'deferred']);
const ALLOWED_AI_STATUS = new Set(['none', 'planned', 'partial', 'wired']);

function getIdParam(req: Request): number {
  const url = new URL(req.url);
  const segments = url.pathname.split('/').filter(Boolean);
  return parseInt(segments[segments.length - 1], 10);
}

export const PATCH = withTenant(null, async (req, { ctx, tsql }) => {
  const id = getIdParam(req);
  validate(Number.isFinite(id), 'invalid id');

  const body = await req.json();
  if (body.status !== undefined) {
    validate(ALLOWED_STATUS.has(body.status), `status must be one of ${[...ALLOWED_STATUS].join(', ')}`);
  }
  if (body.ai_status !== undefined) {
    validate(ALLOWED_AI_STATUS.has(body.ai_status), `ai_status must be one of ${[...ALLOWED_AI_STATUS].join(', ')}`);
  }

  // Compute started_at / completed_at transitions server-side
  const now = new Date().toISOString();
  const rows = (await tsql<{ id: number }>`
    UPDATE roadmap_modules SET
      status       = COALESCE(${body.status ?? null}, status),
      ai_status    = COALESCE(${body.ai_status ?? null}, ai_status),
      ai_notes     = COALESCE(${body.ai_notes ?? null}, ai_notes),
      scope_notes  = COALESCE(${body.scope_notes ?? null}, scope_notes),
      owner        = COALESCE(${body.owner ?? null}, owner),
      admin_path   = COALESCE(${body.admin_path ?? null}, admin_path),
      started_at   = CASE
        WHEN ${body.status ?? null} = 'in_progress' AND started_at IS NULL THEN ${now}::timestamptz
        ELSE started_at
      END,
      completed_at = CASE
        WHEN ${body.status ?? null} = 'built' AND completed_at IS NULL THEN ${now}::timestamptz
        WHEN ${body.status ?? null} IN ('planned', 'in_progress', 'blocked') THEN NULL
        ELSE completed_at
      END,
      updated_at   = NOW()
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${id}
    RETURNING id
  `);
  if (rows.length === 0) {
    return NextResponse.json({ error: 'Module not found' }, { status: 404 });
  }
  return NextResponse.json({ id: rows[0].id });
});
