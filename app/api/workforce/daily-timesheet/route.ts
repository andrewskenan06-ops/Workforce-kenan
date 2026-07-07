// Daily timesheet API — admin only.
//
// GET ?view=day&date=YYYY-MM-DD            → single ET calendar day
// GET ?view=week&date=YYYY-MM-DD            → Mon–Sun containing date
// GET ?view=month&date=YYYY-MM-DD           → 1st–last of date's month
// GET ?start=YYYY-MM-DD&end=YYYY-MM-DD     → custom range
//
// Defaults: view=day, date=today (ET).

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getDailyTimesheet, getTimesheetForRange } from '@/lib/workforce/daily-timesheet';
import {
  getEmployeeEntriesInRange,
  getEntriesForEmployeesInRange,
  adminApproveEntry,
  adminApproveEntryForEmployee,
  adminApproveAllForEmployee,
  adminUnapproveEntry,
  adminEditPunch,
  adminOverrideHours,
  adminDeleteEntry,
  adminSetEntryPayrollItem,
} from '@/lib/workforce/daily-approvals';
import {
  syncEntryToNetSuite,
  syncEntriesToNetSuite,
  findApprovedUnsyncedInRange,
} from '@/lib/workforce/netsuite-sync';

function adminGuard(role: string | undefined) {
  return role === 'owner' || role === 'admin';
}

function todayInET(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}

function isYmd(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s);
}

/** Mon-anchored start of the ET week containing the given date. */
function startOfWeek(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay(); // 0=Sun..6=Sat
  const diffToMon = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diffToMon);
  return dt.toISOString().slice(0, 10);
}

function addDaysIso(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function startOfMonth(date: string): string {
  return date.slice(0, 7) + '-01';
}

function endOfMonth(date: string): string {
  const [y, m] = date.split('-').map(Number);
  // Day 0 of next month = last day of this month.
  const dt = new Date(Date.UTC(y, m, 0));
  return dt.toISOString().slice(0, 10);
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || !adminGuard(session.role)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const ctx = await requireTenantContext(session);
  if (!ctx.modules.has('workforce')) {
    return NextResponse.json(
      { error: `Workforce module is not enabled for "${ctx.tenant.name}".` },
      { status: 403 },
    );
  }

  const { searchParams } = new URL(req.url);
  const view = (searchParams.get('view') ?? 'day') as 'day' | 'week' | 'month';
  const anchor = searchParams.get('date') ?? todayInET();
  const explicitStart = searchParams.get('start');
  const explicitEnd = searchParams.get('end');
  const employeeIdParam = searchParams.get('employee_id');

  if (!isYmd(anchor)) {
    return NextResponse.json({ error: 'date must be YYYY-MM-DD' }, { status: 400 });
  }
  if ((explicitStart && !isYmd(explicitStart)) || (explicitEnd && !isYmd(explicitEnd))) {
    return NextResponse.json({ error: 'start/end must be YYYY-MM-DD' }, { status: 400 });
  }

  let start: string;
  let end: string;

  if (explicitStart && explicitEnd) {
    start = explicitStart;
    end = explicitEnd;
  } else if (view === 'week') {
    start = startOfWeek(anchor);
    end = addDaysIso(start, 6);
  } else if (view === 'month') {
    start = startOfMonth(anchor);
    end = endOfMonth(anchor);
  } else {
    start = anchor;
    end = anchor;
  }

  // Drawer mode: ?employee_id=X returns the per-day timesheet entries for
  // that employee in the range, so the admin can approve each day.
  if (employeeIdParam) {
    const employeeId = parseInt(employeeIdParam, 10);
    if (!Number.isFinite(employeeId)) {
      return NextResponse.json({ error: 'employee_id must be an integer' }, { status: 400 });
    }
    const entries = await getEmployeeEntriesInRange(ctx.tenant.id, employeeId, start, end);
    return NextResponse.json({ view, date: anchor, start, end, employee_id: employeeId, entries });
  }

  // Single-day still uses the (slightly cheaper) per-day helper.
  const employees = start === end
    ? await getDailyTimesheet(ctx.tenant.id, start)
    : await getTimesheetForRange(ctx.tenant.id, start, end);

  // Inline per-day entries so the admin can approve each day without a
  // separate drawer fetch. Grouped { employee_id → entries[] }.
  const employeeIds = employees.map((e) => e.employee_id);
  const allEntries = await getEntriesForEmployeesInRange(ctx.tenant.id, employeeIds, start, end);
  const entriesByEmployee: Record<number, typeof allEntries> = {};
  for (const entry of allEntries) {
    (entriesByEmployee[entry.employee_id] ??= []).push(entry);
  }

  return NextResponse.json({ view, date: anchor, start, end, employees, entriesByEmployee });
}

// ── POST: admin actions on individual timesheet entries ────────────

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || !adminGuard(session.role)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext(session);
  if (!ctx.modules.has('workforce')) {
    return NextResponse.json(
      { error: `Workforce module is not enabled for "${ctx.tenant.name}".` },
      { status: 403 },
    );
  }

  const body = await req.json();
  const { action } = body;

  if (action === 'admin_approve' || action === 'admin_unapprove') {
    if (!Number.isFinite(body.entry_id)) {
      return NextResponse.json({ error: 'entry_id is required' }, { status: 400 });
    }
    const entry = action === 'admin_approve'
      ? await adminApproveEntry(ctx.tenant.id, body.entry_id, ctx.userId, body.notes)
      : await adminUnapproveEntry(ctx.tenant.id, body.entry_id);
    if (!entry) return NextResponse.json({ error: 'Entry not found' }, { status: 404 });
    return NextResponse.json({ entry });
  }

  // Admin stamps the employee-side approval on behalf of the employee
  // (clicked the Emp pill on a day card).
  if (action === 'approve_for_employee') {
    if (!Number.isFinite(body.entry_id)) {
      return NextResponse.json({ error: 'entry_id is required' }, { status: 400 });
    }
    const entry = await adminApproveEntryForEmployee(ctx.tenant.id, body.entry_id);
    if (!entry) return NextResponse.json({ error: 'Entry not found or in an unresolved dispute' }, { status: 404 });
    return NextResponse.json({ entry });
  }

  // Bulk admin-approve every entry in a range for one employee.
  if (action === 'admin_approve_all_for_employee') {
    if (!Number.isFinite(body.employee_id) || typeof body.start !== 'string' || typeof body.end !== 'string'
        || !isYmd(body.start) || !isYmd(body.end)) {
      return NextResponse.json({ error: 'employee_id, start, end required (YYYY-MM-DD)' }, { status: 400 });
    }
    const entries = await adminApproveAllForEmployee(
      ctx.tenant.id, body.employee_id, body.start, body.end, ctx.userId,
    );
    return NextResponse.json({ entries });
  }

  // Edit (or insert) a punch time on a specific date — used when an
  // employee forgot to clock in/out. Upserts the matching clock_event,
  // then returns the refreshed timesheet entry with new hours.
  if (action === 'edit_punch') {
    const { employee_id, entry_date, event_type, event_time_hhmm, reason } = body;
    const validEvent = ['clock_in', 'clock_out', 'break_start', 'break_end'].includes(event_type);
    if (!Number.isFinite(employee_id) || typeof entry_date !== 'string'
        || !validEvent
        || typeof event_time_hhmm !== 'string' || !/^\d{2}:\d{2}$/.test(event_time_hhmm)
        || !isYmd(entry_date)) {
      return NextResponse.json({ error: 'Invalid edit_punch payload' }, { status: 400 });
    }
    // corrected_by FKs workforce_employees(id), not users(id) — pass null
    // and rely on is_manual_entry + correction_reason to flag the edit.
    const entry = await adminEditPunch(ctx.tenant.id, null, {
      employee_id, entry_date, event_type, event_time_hhmm, reason,
    });
    return NextResponse.json({ entry });
  }

  if (action === 'override_hours') {
    if (!Number.isFinite(body.entry_id)) {
      return NextResponse.json({ error: 'entry_id is required' }, { status: 400 });
    }
    const entry = await adminOverrideHours(ctx.tenant.id, {
      entry_id: body.entry_id,
      regular_hours: typeof body.regular_hours === 'number' ? body.regular_hours : undefined,
      overtime_hours: typeof body.overtime_hours === 'number' ? body.overtime_hours : undefined,
      break_hours: typeof body.break_hours === 'number' ? body.break_hours : undefined,
      reason: body.reason,
    });
    if (!entry) return NextResponse.json({ error: 'Entry not found' }, { status: 404 });
    return NextResponse.json({ entry });
  }

  // Set/clear the per-entry NetSuite payroll item override. Body:
  //   { action, entry_id, payroll_item_id: number | null }
  if (action === 'set_payroll_item') {
    if (!Number.isFinite(body.entry_id)) {
      return NextResponse.json({ error: 'entry_id is required' }, { status: 400 });
    }
    const raw = body.payroll_item_id;
    const payrollItemId = raw === null || raw === undefined || raw === ''
      ? null
      : Number(raw);
    if (payrollItemId !== null && !Number.isFinite(payrollItemId)) {
      return NextResponse.json({ error: 'payroll_item_id must be a number or null' }, { status: 400 });
    }
    const entry = await adminSetEntryPayrollItem(ctx.tenant.id, body.entry_id, payrollItemId);
    if (!entry) return NextResponse.json({ error: 'Entry not found' }, { status: 404 });
    return NextResponse.json({ entry });
  }

  if (action === 'delete_entry') {
    if (!Number.isFinite(body.entry_id)) {
      return NextResponse.json({ error: 'entry_id is required' }, { status: 400 });
    }
    const deleted = await adminDeleteEntry(ctx.tenant.id, body.entry_id);
    if (!deleted) return NextResponse.json({ error: 'Entry not found' }, { status: 404 });
    return NextResponse.json({ deleted });
  }

  // Push a single approved entry to NetSuite as a Time Bill. Idempotent — the
  // RESTlet upserts by external_id = "workforce:<id>".
  if (action === 'sync_to_netsuite') {
    if (!Number.isFinite(body.entry_id)) {
      return NextResponse.json({ error: 'entry_id is required' }, { status: 400 });
    }
    const outcome = await syncEntryToNetSuite(ctx.tenant.id, body.entry_id);
    return NextResponse.json({ outcome }, { status: outcome.ok ? 200 : 422 });
  }

  // Bulk push. Accepts either an explicit entry_ids[] OR a {start,end} range
  // (which expands to every admin-approved + not-yet-synced row in that range).
  if (action === 'sync_to_netsuite_bulk') {
    let entryIds: number[] | null = null;
    if (Array.isArray(body.entry_ids)) {
      entryIds = body.entry_ids.filter((n: unknown): n is number => Number.isFinite(n));
    } else if (typeof body.start === 'string' && typeof body.end === 'string'
               && isYmd(body.start) && isYmd(body.end)) {
      entryIds = await findApprovedUnsyncedInRange(ctx.tenant.id, body.start, body.end);
    }
    if (!entryIds) {
      return NextResponse.json({ error: 'entry_ids[] or start/end (YYYY-MM-DD) required' }, { status: 400 });
    }
    if (entryIds.length === 0) {
      return NextResponse.json({ outcomes: [], ok_count: 0, fail_count: 0, skipped_count: 0 });
    }
    const result = await syncEntriesToNetSuite(ctx.tenant.id, entryIds);
    return NextResponse.json(result);
  }

  return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
}
