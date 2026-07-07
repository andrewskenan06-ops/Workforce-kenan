// Personal task detail API.
//
// GET    → task + per-assignee status
// PUT    → update task fields and/or replace assignee set
// DELETE → remove task (assignments cascade)

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { sql } from '@/lib/db';
import {
  getAssigneeStatus,
  getPersonalTask,
  updatePersonalTask,
  deletePersonalTask,
} from '@/lib/workforce/personal-tasks';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext();
  if (!ctx.modules.has('workforce')) {
    return NextResponse.json({ error: 'Workforce module not enabled' }, { status: 403 });
  }

  const { id } = await params;
  const taskId = Number(id);
  const task = await getPersonalTask(ctx.tenant.id, taskId);
  if (!task) return NextResponse.json({ error: 'Task not found' }, { status: 404 });

  const assignees = await getAssigneeStatus(ctx.tenant.id, taskId);
  return NextResponse.json({ task, assignees });
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || (session.role !== 'owner' && session.role !== 'admin')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext();
  if (!ctx.modules.has('workforce')) {
    return NextResponse.json({ error: 'Workforce module not enabled' }, { status: 403 });
  }

  const { id } = await params;
  const taskId = Number(id);
  const body = await req.json();

  let employeeIds: number[] | undefined;
  if (Array.isArray(body.employee_ids)) {
    employeeIds = body.employee_ids.map((n: unknown) => Number(n)).filter((n: number) => Number.isFinite(n));
    if (employeeIds!.length === 0) {
      return NextResponse.json({ error: 'Assign at least one employee' }, { status: 400 });
    }
    const rows = (await sql`
      SELECT id FROM workforce_employees
      WHERE tenant_id = ${ctx.tenant.id} AND id = ANY(${employeeIds}::int[])
    `) as Array<{ id: number }>;
    if (rows.length !== employeeIds!.length) {
      return NextResponse.json({ error: 'Some employees do not belong to this tenant' }, { status: 400 });
    }
  }

  const task = await updatePersonalTask(ctx.tenant.id, taskId, {
    title: body.title?.trim(),
    description: body.description !== undefined ? (body.description?.trim() || null) : undefined,
    due_date: body.due_date !== undefined ? (body.due_date || null) : undefined,
    employee_ids: employeeIds,
    // Rich content (only forward fields the client actually included)
    briefing_category: body.briefing_category,
    content_type: body.content_type,
    text_content: body.text_content !== undefined ? (body.text_content?.trim() || null) : undefined,
    video_url: body.video_url !== undefined ? (body.video_url?.trim() || null) : undefined,
    video_playback_id: body.video_playback_id !== undefined ? (body.video_playback_id?.trim() || null) : undefined,
    video_duration_sec: body.video_duration_sec,
    thumbnail_url: body.thumbnail_url !== undefined ? (body.thumbnail_url?.trim() || null) : undefined,
    audio_url: body.audio_url !== undefined ? (body.audio_url?.trim() || null) : undefined,
    interaction_type: body.interaction_type,
    interaction_prompt: body.interaction_prompt !== undefined ? (body.interaction_prompt?.trim() || null) : undefined,
    checklist_items: body.checklist_items !== undefined
      ? (Array.isArray(body.checklist_items)
          ? body.checklist_items.filter((i: unknown): i is string => typeof i === 'string' && i.trim().length > 0)
          : null)
      : undefined,
    min_watch_pct: body.min_watch_pct,
    gates_clock_in: typeof body.gates_clock_in === 'boolean' ? body.gates_clock_in : undefined,
    gates_clock_out: typeof body.gates_clock_out === 'boolean' ? body.gates_clock_out : undefined,
  });

  if (!task) return NextResponse.json({ error: 'Task not found' }, { status: 404 });
  return NextResponse.json({ task });
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || (session.role !== 'owner' && session.role !== 'admin')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext();
  if (!ctx.modules.has('workforce')) {
    return NextResponse.json({ error: 'Workforce module not enabled' }, { status: 403 });
  }

  const { id } = await params;
  const ok = await deletePersonalTask(ctx.tenant.id, Number(id));
  if (!ok) return NextResponse.json({ error: 'Task not found' }, { status: 404 });
  return NextResponse.json({ success: true });
}
