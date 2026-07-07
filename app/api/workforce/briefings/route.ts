// Briefings API
//
// GET  → list briefings (admin: all, employee: today's published)
// POST → create briefing (admin only)

import { NextRequest, NextResponse } from 'next/server';
import { getSession, getEmployeeSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import {
  listBriefings,
  createBriefing,
  publishBriefing,
  archiveBriefing,
  setBriefingActive,
  updateBriefing,
  deleteBriefing,
  getTodaysBriefings,
  getClockOutBriefings,
} from '@/lib/workforce/briefings';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const adminView = searchParams.get('view') === 'admin';

  // Prefer the employee cookie so an admin who's also signed into the
  // employee portal in the same browser sees their OWN briefings here
  // (matches what /api/workforce/me serves). Without this preference the
  // dashboard's "complete" state and this page's per-briefing state can
  // disagree because they resolved to different employee_ids.
  //
  // Exception: the admin management page passes ?view=admin so it can list
  // ALL briefings (including drafts) even when an employee cookie also
  // exists. Without this, freshly-created drafts "disappear" because the
  // employee branch only returns today's published briefings.
  const employeeSession = await getEmployeeSession();
  const staffSession = await getSession();
  const session = adminView ? staffSession : (employeeSession ?? staffSession);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (adminView && session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const ctx = await requireTenantContext(session);

  // Employee view — only today's published briefings.
  if (!adminView && (session.role === 'employee' || session.employeeId)) {
    const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
    if (!employee) return NextResponse.json({ error: 'No employee record' }, { status: 404 });

    const today = new Date().toISOString().split('T')[0];
    const context = searchParams.get('context');
    const briefings = context === 'clock_out'
      ? await getClockOutBriefings(ctx.tenant.id, employee.id, today)
      : await getTodaysBriefings(ctx.tenant.id, employee.id, today);
    return NextResponse.json({ briefings, today, context: context ?? 'clock_in' });
  }

  // Admin view — all briefings with filters
  const status = searchParams.get('status') ?? undefined;
  const date = searchParams.get('date') ?? undefined;
  const briefings = await listBriefings(ctx.tenant.id, { status, date });
  return NextResponse.json({ briefings });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const ctx = await requireTenantContext();
  const body = await req.json();
  const { action } = body;

  // Publish action
  if (action === 'publish' && body.id) {
    const briefing = await publishBriefing(ctx.tenant.id, body.id);
    if (!briefing) return NextResponse.json({ error: 'Briefing not found or already published' }, { status: 404 });
    return NextResponse.json({ briefing });
  }

  // Archive action
  if (action === 'archive' && body.id) {
    const briefing = await archiveBriefing(ctx.tenant.id, body.id);
    if (!briefing) return NextResponse.json({ error: 'Briefing not found' }, { status: 404 });
    return NextResponse.json({ briefing });
  }

  // Delete action — hard delete. Completions cascade; cases/incidents are
  // unlinked first so the FK doesn't block the row removal.
  if (action === 'delete' && body.id) {
    const deleted = await deleteBriefing(ctx.tenant.id, body.id);
    if (!deleted) return NextResponse.json({ error: 'Briefing not found' }, { status: 404 });
    return NextResponse.json({ ok: true });
  }

  // Active toggle (published <-> archived; drafts get promoted to published)
  if (action === 'set_active' && body.id !== undefined) {
    const briefing = await setBriefingActive(ctx.tenant.id, body.id, !!body.active);
    if (!briefing) return NextResponse.json({ error: 'Briefing not found' }, { status: 404 });
    return NextResponse.json({ briefing });
  }

  // Reset completions for a briefing (admin testing aid). Wipes either all
  // employees' completion rows for this briefing, or just the admin's own.
  if (action === 'reset_completions' && body.id) {
    const { sql } = await import('@/lib/db');
    if (body.scope === 'mine') {
      const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
      if (!employee) return NextResponse.json({ error: 'No employee record' }, { status: 404 });
      await sql`
        DELETE FROM workforce_briefing_completions
        WHERE tenant_id = ${ctx.tenant.id} AND briefing_id = ${body.id} AND employee_id = ${employee.id}
      `;
      return NextResponse.json({ ok: true, scope: 'mine', employee_id: employee.id });
    }
    if (body.employee_id) {
      await sql`
        DELETE FROM workforce_briefing_completions
        WHERE tenant_id = ${ctx.tenant.id} AND briefing_id = ${body.id} AND employee_id = ${body.employee_id}
      `;
      return NextResponse.json({ ok: true, scope: 'employee', employee_id: body.employee_id });
    }
    // All employees
    const result = await sql`
      DELETE FROM workforce_briefing_completions
      WHERE tenant_id = ${ctx.tenant.id} AND briefing_id = ${body.id}
    ` as unknown as { rowCount?: number };
    return NextResponse.json({ ok: true, scope: 'all', deleted: result.rowCount ?? 0 });
  }

  // Update action — patch existing briefing
  if (action === 'update' && body.id) {
    const briefing = await updateBriefing(ctx.tenant.id, body.id, {
      title: body.title,
      description: body.description,
      content_type: body.content_type,
      video_url: body.video_url,
      video_playback_id: body.video_playback_id,
      video_duration_sec: body.video_duration_sec,
      audio_url: body.audio_url,
      audio_duration_sec: body.audio_duration_sec,
      text_content: body.text_content,
      thumbnail_url: body.thumbnail_url,
      interaction_required: body.interaction_required,
      interaction_type: body.interaction_type,
      interaction_prompt: body.interaction_prompt,
      interaction_config: body.interaction_config,
      min_watch_pct: body.min_watch_pct,
      briefing_type: body.briefing_type,
      scheduled_date: body.scheduled_date,
      target_audience: body.target_audience,
      target_ids: body.target_ids,
      gates_clock_in: body.gates_clock_in,
      gates_clock_out: body.gates_clock_out,
      briefing_category: body.briefing_category,
      always_show: body.always_show,
    });
    if (!briefing) return NextResponse.json({ error: 'Briefing not found' }, { status: 404 });
    return NextResponse.json({ briefing });
  }

  // Get admin's employee record for created_by
  const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);

  // Create new briefing
  const briefing = await createBriefing(ctx.tenant.id, {
    title: body.title,
    description: body.description,
    content_type: body.content_type ?? 'text',
    video_url: body.video_url,
    video_playback_id: body.video_playback_id,
    video_duration_sec: body.video_duration_sec,
    audio_url: body.audio_url,
    audio_duration_sec: body.audio_duration_sec,
    text_content: body.text_content,
    thumbnail_url: body.thumbnail_url,
    interaction_required: body.interaction_required,
    interaction_type: body.interaction_type,
    interaction_prompt: body.interaction_prompt,
    interaction_config: body.interaction_config,
    min_watch_pct: body.min_watch_pct,
    briefing_type: body.briefing_type,
    scheduled_date: body.scheduled_date,
    target_audience: body.target_audience,
    target_ids: body.target_ids,
    gates_clock_in: body.gates_clock_in,
    gates_clock_out: body.gates_clock_out,
    briefing_category: body.briefing_category,
    always_show: body.always_show,
    training_program_id: body.training_program_id,
    sequence_order: body.sequence_order,
    created_by: employee?.id,
  });

  return NextResponse.json({ briefing }, { status: 201 });
}
