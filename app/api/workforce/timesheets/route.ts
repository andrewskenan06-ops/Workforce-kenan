// Timesheets API
//
// GET  → list timesheets (employee: own, admin: pending for approval)
// POST → generate, submit, approve, reject, add manual entry

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import {
  generateTimesheet,
  getTimesheet,
  getTimesheetEntries,
  getEmployeeTimesheets,
  getPendingTimesheets,
  submitTimesheet,
  approveTimesheet,
  rejectTimesheet,
  addManualEntry,
} from '@/lib/workforce/timesheets';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const ctx = await requireTenantContext();
  const { searchParams } = new URL(req.url);

  // Get specific timesheet with entries
  const timesheetId = searchParams.get('id');
  if (timesheetId) {
    const ts = await getTimesheet(ctx.tenant.id, parseInt(timesheetId));
    if (!ts) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const entries = await getTimesheetEntries(ctx.tenant.id, ts.id);
    return NextResponse.json({ timesheet: ts, entries });
  }

  if (session.role === 'employee') {
    const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
    if (!employee) return NextResponse.json({ error: 'No employee record' }, { status: 404 });
    const timesheets = await getEmployeeTimesheets(ctx.tenant.id, employee.id);
    return NextResponse.json({ timesheets });
  }

  // Admin: pending for approval
  const pending = await getPendingTimesheets(ctx.tenant.id);
  return NextResponse.json({ pending });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const ctx = await requireTenantContext();
  const body = await req.json();
  const { action } = body;
  const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);

  // Generate timesheet from clock events
  if (action === 'generate') {
    const targetEmployeeId = body.employee_id ?? employee?.id;
    if (!targetEmployeeId) return NextResponse.json({ error: 'employee_id required' }, { status: 400 });
    if (!body.period_start || !body.period_end) return NextResponse.json({ error: 'period_start and period_end required' }, { status: 400 });

    // Only admin can generate for other employees
    if (body.employee_id && body.employee_id !== employee?.id && session.role === 'employee') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const ts = await generateTimesheet(ctx.tenant.id, targetEmployeeId, body.period_start, body.period_end, body.overtime_threshold);
    const entries = await getTimesheetEntries(ctx.tenant.id, ts.id);
    return NextResponse.json({ timesheet: ts, entries }, { status: 201 });
  }

  // Employee: submit timesheet for approval
  if (action === 'submit') {
    if (!employee) return NextResponse.json({ error: 'No employee record' }, { status: 404 });
    const ts = await submitTimesheet(ctx.tenant.id, body.timesheet_id, employee.id);
    if (!ts) return NextResponse.json({ error: 'Timesheet not found or already submitted' }, { status: 404 });
    return NextResponse.json({ timesheet: ts });
  }

  // Admin: approve
  if (action === 'approve') {
    if (session.role === 'employee') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const ts = await approveTimesheet(ctx.tenant.id, body.timesheet_id, employee?.id ?? ctx.userId);
    if (!ts) return NextResponse.json({ error: 'Timesheet not found or not submitted' }, { status: 404 });
    return NextResponse.json({ timesheet: ts });
  }

  // Admin: reject
  if (action === 'reject') {
    if (session.role === 'employee') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (!body.reason) return NextResponse.json({ error: 'reason required' }, { status: 400 });
    const ts = await rejectTimesheet(ctx.tenant.id, body.timesheet_id, employee?.id ?? ctx.userId, body.reason);
    if (!ts) return NextResponse.json({ error: 'Timesheet not found or not submitted' }, { status: 404 });
    return NextResponse.json({ timesheet: ts });
  }

  // Admin: add manual entry
  if (action === 'manual_entry') {
    if (session.role === 'employee') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (!body.timesheet_id || !body.entry_date || body.regular_hours == null || !body.reason) {
      return NextResponse.json({ error: 'timesheet_id, entry_date, regular_hours, reason required' }, { status: 400 });
    }
    const entry = await addManualEntry(ctx.tenant.id, body.timesheet_id, {
      entry_date: body.entry_date,
      regular_hours: body.regular_hours,
      overtime_hours: body.overtime_hours,
      break_hours: body.break_hours,
      reason: body.reason,
      entered_by: employee?.id ?? ctx.userId,
    });
    return NextResponse.json({ entry }, { status: 201 });
  }

  return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
}
