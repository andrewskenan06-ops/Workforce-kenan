// Schedules API
//
// GET  → view schedules (employee: own, admin: all)
// POST → create/publish/bulk-create schedules (admin), confirm (employee)

import { NextRequest, NextResponse } from 'next/server';
import { getSession, getEmployeeSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import {
  getWeekSchedules,
  getEmployeeSchedule,
  getCoworkersByDate,
  createSchedule,
  createBulkSchedules,
  publishWeekSchedules,
  confirmSchedule,
  adminConfirmEmployeeShifts,
  adminConfirmWeekShifts,
  updateSchedule,
  applyEmployeeDefaultsForward,
  cancelSchedule,
  copyWeekSchedule,
  copyMonthSchedule,
  applyScheduleTemplate,
  saveWeekAsTemplate,
  listScheduleTemplates,
  listShiftTemplates,
  findScheduleConflicts,
} from '@/lib/workforce/schedules';
import { getApprovedTimeOffInRange, getApprovedTimeOffForTenantInRange } from '@/lib/workforce/time-off';

// Schedules serves both portals — employees use the PIN cookie, admins the
// staff cookie. Try employee first; fall back to staff. Same pattern as
// /api/workforce/time-off.
async function getEitherSession() {
  return (await getEmployeeSession()) ?? (await getSession());
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const view = searchParams.get('view');

  // Admin schedule builder forces ?view=admin so it always uses the staff
  // session, even when the admin is also signed into the employee portal in
  // the same browser (otherwise getEitherSession would prefer the employee
  // cookie and return only the admin's own shifts).
  if (view === 'admin') {
    const session = await getSession();
    if (!session || session.role === 'employee') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const ctx = await requireTenantContext(session);
    const startDate = searchParams.get('start') ?? getMonday();
    const endDate = searchParams.get('end') ?? getSunday(startDate);
    const employeeId = searchParams.get('employee_id') ? parseInt(searchParams.get('employee_id')!) : undefined;
    const [schedules, timeOff] = await Promise.all([
      getWeekSchedules(ctx.tenant.id, startDate, endDate, { employeeId }),
      // Tenant-wide approved PTO overlapping the visible week. The grid
      // renders these as "PTO" tiles in place of the shift on those days.
      getApprovedTimeOffForTenantInRange(ctx.tenant.id, startDate, endDate).catch(() => []),
    ]);
    return NextResponse.json({ schedules, time_off: timeOff, period: { start: startDate, end: endDate } });
  }

  const session = await getEitherSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const ctx = await requireTenantContext(session);
  const startDate = searchParams.get('start') ?? getMonday();
  const endDate = searchParams.get('end') ?? getSunday(startDate);

  // Employee view: own schedule + a names-only list of coworkers per day.
  // Coworker list is first-name + last-initial only (privacy spec rule).
  if (session.role === 'employee' || session.employeeId) {
    const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
    if (!employee) return NextResponse.json({ error: 'No employee record' }, { status: 404 });

    const includeCoworkers = searchParams.get('coworkers') !== '0';
    const [schedules, coworkers, timeOff] = await Promise.all([
      getEmployeeSchedule(ctx.tenant.id, employee.id, startDate, endDate),
      includeCoworkers
        ? getCoworkersByDate(ctx.tenant.id, employee.id, startDate, endDate).catch(() => ({}))
        : Promise.resolve({} as Record<string, { first_name: string; last_initial: string }[]>),
      getApprovedTimeOffInRange(ctx.tenant.id, employee.id, startDate, endDate).catch(() => []),
    ]);
    return NextResponse.json({
      schedules,
      coworkers,
      time_off: timeOff,
      period: { start: startDate, end: endDate },
    });
  }

  const employeeId = searchParams.get('employee_id') ? parseInt(searchParams.get('employee_id')!) : undefined;
  const schedules = await getWeekSchedules(ctx.tenant.id, startDate, endDate, { employeeId });
  return NextResponse.json({ schedules, period: { start: startDate, end: endDate } });
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const { action } = body;

  // Employee-side action: confirm own shift. Try employee session first so a
  // PIN-only employee can confirm; staff session works too if it has an
  // employeeId (e.g. an admin who's also linked to an employee record).
  if (action === 'confirm') {
    const session = await getEitherSession();
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const ctx = await requireTenantContext(session);
    const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
    if (!employee) return NextResponse.json({ error: 'No employee record' }, { status: 404 });
    const schedule = await confirmSchedule(ctx.tenant.id, body.schedule_id, employee.id);
    if (!schedule) return NextResponse.json({ error: 'Schedule not found' }, { status: 404 });
    return NextResponse.json({ schedule });
  }

  // Everything else is admin-only — always use the STAFF session, never the
  // employee cookie. Otherwise an admin who's also signed into the employee
  // portal in the same browser gets bounced as Unauthorized when they try to
  // create / publish / copy schedules.
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext(session);
  const adminEmployee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);

  // Edit a single shift (time / date / break). Clears confirmation since
  // the employee needs to re-acknowledge the new times.
  if (action === 'update') {
    if (!body.schedule_id) return NextResponse.json({ error: 'schedule_id required' }, { status: 400 });
    const schedule = await updateSchedule(ctx.tenant.id, body.schedule_id, {
      schedule_date: body.schedule_date,
      start_time: body.start_time,
      end_time: body.end_time,
      break_minutes: body.break_minutes,
      // Only forward payroll_item_id if the client explicitly sent it, so
      // edits that don't touch the field don't clobber the existing value.
      ...(Object.prototype.hasOwnProperty.call(body, 'payroll_item_id')
        ? { payroll_item_id: body.payroll_item_id }
        : {}),
    });
    if (!schedule) return NextResponse.json({ error: 'Schedule not found' }, { status: 404 });
    return NextResponse.json({ schedule });
  }

  // Rewrite future Mon–Fri shifts to a new start/end window. Triggered by
  // the schedule builder when an admin saves new per-employee default
  // times — only affects today onward and skips weekends.
  if (action === 'apply_default_times_forward') {
    if (!body.employee_id || !body.start_time || !body.end_time) {
      return NextResponse.json({ error: 'employee_id, start_time, end_time required' }, { status: 400 });
    }
    const fromDate = body.from_date ?? new Date().toISOString().slice(0, 10);
    const updated = await applyEmployeeDefaultsForward(
      ctx.tenant.id,
      Number(body.employee_id),
      String(body.start_time),
      String(body.end_time),
      String(fromDate),
    );
    return NextResponse.json({ updated });
  }

  // Delete (cancel) a single shift.
  if (action === 'cancel') {
    if (!body.schedule_id) return NextResponse.json({ error: 'schedule_id required' }, { status: 400 });
    const schedule = await cancelSchedule(ctx.tenant.id, body.schedule_id);
    if (!schedule) return NextResponse.json({ error: 'Schedule not found' }, { status: 404 });
    return NextResponse.json({ schedule });
  }

  // Admin confirms shifts on behalf of an employee — used when the employee
  // verbally OK'd the schedule in person but never tapped the button.
  if (action === 'admin_confirm_all') {
    if (!body.employee_id || !body.week_start || !body.week_end) {
      return NextResponse.json({ error: 'employee_id, week_start, week_end required' }, { status: 400 });
    }
    const count = await adminConfirmEmployeeShifts(ctx.tenant.id, body.employee_id, body.week_start, body.week_end);
    return NextResponse.json({ confirmed: count });
  }

  // Admin confirms every unconfirmed published shift in the week. Optional
  // employee_ids narrows to the currently-visible department tab.
  if (action === 'admin_confirm_week') {
    if (!body.week_start || !body.week_end) {
      return NextResponse.json({ error: 'week_start, week_end required' }, { status: 400 });
    }
    const count = await adminConfirmWeekShifts(
      ctx.tenant.id,
      body.week_start,
      body.week_end,
      Array.isArray(body.employee_ids) ? body.employee_ids : undefined,
    );
    return NextResponse.json({ confirmed: count });
  }

  // Publish all draft schedules for a week
  if (action === 'publish_week') {
    const count = await publishWeekSchedules(ctx.tenant.id, body.week_start, body.week_end);
    return NextResponse.json({ published: count });
  }

  // Copy previous week to target week
  if (action === 'copy_week') {
    if (!body.source_week_start || !body.target_week_start) return NextResponse.json({ error: 'source_week_start and target_week_start required' }, { status: 400 });
    const result = await copyWeekSchedule(ctx.tenant.id, body.source_week_start, body.target_week_start, adminEmployee?.id ?? ctx.userId);
    return NextResponse.json(result, { status: 201 });
  }

  // Copy a month of schedules
  if (action === 'copy_month') {
    if (!body.source_month_start || !body.target_month_start) return NextResponse.json({ error: 'source_month_start and target_month_start required' }, { status: 400 });
    const result = await copyMonthSchedule(ctx.tenant.id, body.source_month_start, body.target_month_start, adminEmployee?.id ?? ctx.userId);
    return NextResponse.json(result, { status: 201 });
  }

  // Apply a saved template to a week
  if (action === 'apply_template') {
    if (!body.template_id || !body.target_week_start) return NextResponse.json({ error: 'template_id and target_week_start required' }, { status: 400 });
    const result = await applyScheduleTemplate(ctx.tenant.id, body.template_id, body.target_week_start, adminEmployee?.id ?? ctx.userId);
    return NextResponse.json(result, { status: 201 });
  }

  // Save current week as a template
  if (action === 'save_template') {
    if (!body.week_start || !body.name) return NextResponse.json({ error: 'week_start and name required' }, { status: 400 });
    const result = await saveWeekAsTemplate(ctx.tenant.id, body.week_start, body.name, body.department_id ?? null, adminEmployee?.id ?? ctx.userId);
    return NextResponse.json(result, { status: 201 });
  }

  // List templates
  if (action === 'list_templates') {
    const templates = await listScheduleTemplates(ctx.tenant.id, body.department_id);
    return NextResponse.json({ templates });
  }

  // List shift templates
  if (action === 'list_shift_templates') {
    const shifts = await listShiftTemplates(ctx.tenant.id);
    return NextResponse.json({ shifts });
  }

  // Pre-flight conflict check — admin calls this before bulk_create so
  // the UI can warn about approved-PTO overlaps and existing shifts that
  // intersect the candidate times. Non-blocking on its own; the modal
  // lets the admin override.
  if (action === 'check_conflicts' && Array.isArray(body.entries)) {
    const conflicts = await findScheduleConflicts(
      ctx.tenant.id,
      body.entries.map((e: any) => ({
        employee_id: Number(e.employee_id),
        schedule_date: String(e.schedule_date),
        start_time: String(e.start_time),
        end_time: String(e.end_time),
      })),
    );
    return NextResponse.json({ conflicts });
  }

  // Bulk create
  if (action === 'bulk_create' && body.entries) {
    const schedules = await createBulkSchedules(ctx.tenant.id, {
      entries: body.entries.map((e: any) => ({ ...e, created_by: adminEmployee?.id })),
      auto_publish: body.auto_publish,
    });
    return NextResponse.json({ schedules }, { status: 201 });
  }

  // Single create
  if (!body.employee_id || !body.schedule_date || !body.start_time || !body.end_time) {
    return NextResponse.json({ error: 'employee_id, schedule_date, start_time, end_time required' }, { status: 400 });
  }

  const schedule = await createSchedule(ctx.tenant.id, { ...body, created_by: adminEmployee?.id });
  return NextResponse.json({ schedule }, { status: 201 });
}

function getMonday(): string {
  const d = new Date();
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  const monday = new Date(d.setDate(diff));
  return monday.toISOString().split('T')[0];
}

function getSunday(mondayStr: string): string {
  const d = new Date(mondayStr);
  d.setDate(d.getDate() + 6);
  return d.toISOString().split('T')[0];
}
