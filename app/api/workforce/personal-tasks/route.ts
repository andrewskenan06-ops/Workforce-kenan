// Personal tasks API — admin-only.
//
// GET  → list tasks for the active tenant with assignment + completion counts
// POST → create a new task and assign to N employees

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { sql } from '@/lib/db';
import { createPersonalTask, listPersonalTasks } from '@/lib/workforce/personal-tasks';

export async function GET() {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const ctx = await requireTenantContext();
  if (!ctx.modules.has('workforce')) {
    return NextResponse.json(
      { error: `Workforce module is not enabled for "${ctx.tenant.name}".` },
      { status: 403 },
    );
  }

  const tasks = await listPersonalTasks(ctx.tenant.id);
  return NextResponse.json({ tasks });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || (session.role !== 'owner' && session.role !== 'admin')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const ctx = await requireTenantContext();
  if (!ctx.modules.has('workforce')) {
    return NextResponse.json(
      { error: `Workforce module is not enabled for "${ctx.tenant.name}".` },
      { status: 403 },
    );
  }

  const body = await req.json();
  if (!body.title?.trim()) {
    return NextResponse.json({ error: 'Title is required' }, { status: 400 });
  }
  const employeeIds: number[] = Array.isArray(body.employee_ids)
    ? body.employee_ids.map((n: unknown) => Number(n)).filter((n: number) => Number.isFinite(n))
    : [];
  if (employeeIds.length === 0) {
    return NextResponse.json({ error: 'Assign at least one employee' }, { status: 400 });
  }

  // Tenant-isolation check: every assignee must belong to this tenant.
  const rows = (await sql`
    SELECT id FROM workforce_employees
    WHERE tenant_id = ${ctx.tenant.id} AND id = ANY(${employeeIds}::int[])
  `) as Array<{ id: number }>;
  if (rows.length !== employeeIds.length) {
    return NextResponse.json({ error: 'Some employees do not belong to this tenant' }, { status: 400 });
  }

  const task = await createPersonalTask(ctx.tenant.id, {
    title: body.title.trim(),
    description: body.description?.trim() || null,
    due_date: body.due_date || null,
    employee_ids: employeeIds,
    created_by_user_id: ctx.userId,
    // Rich content fields (all optional — defaults applied in createPersonalTask)
    briefing_category: body.briefing_category,
    content_type: body.content_type,
    text_content: body.text_content?.trim() || null,
    video_url: body.video_url?.trim() || null,
    video_playback_id: body.video_playback_id?.trim() || null,
    video_duration_sec: body.video_duration_sec ?? null,
    thumbnail_url: body.thumbnail_url?.trim() || null,
    audio_url: body.audio_url?.trim() || null,
    interaction_type: body.interaction_type,
    interaction_prompt: body.interaction_prompt?.trim() || null,
    checklist_items: Array.isArray(body.checklist_items)
      ? body.checklist_items.filter((i: unknown): i is string => typeof i === 'string' && i.trim().length > 0)
      : null,
    min_watch_pct: body.min_watch_pct,
    gates_clock_in: typeof body.gates_clock_in === 'boolean' ? body.gates_clock_in : undefined,
    gates_clock_out: typeof body.gates_clock_out === 'boolean' ? body.gates_clock_out : undefined,
  });

  return NextResponse.json({ task }, { status: 201 });
}
