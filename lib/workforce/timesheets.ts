import { sql } from '@/lib/db';

// ── Types ───────────────────────────────────────────────────────────

export interface Timesheet {
  id: number;
  tenant_id: string;
  employee_id: number;
  period_start: string;
  period_end: string;
  regular_hours: number;
  overtime_hours: number;
  double_time_hours: number;
  break_hours: number;
  total_hours: number;
  status: 'open' | 'submitted' | 'approved' | 'rejected' | 'paid';
  submitted_at: string | null;
  approved_by: number | null;
  approved_at: string | null;
  rejection_reason: string | null;
  ai_anomaly_flags: Array<{ type: string; description: string; severity: string }>;
  ai_overtime_alert: boolean;
  notes: string | null;
  created_at: string;
  // Joined
  employee_first_name?: string;
  employee_last_name?: string;
}

export interface TimesheetEntry {
  id: number;
  tenant_id: string;
  timesheet_id: number;
  entry_date: string;
  clock_in_id: number | null;
  clock_out_id: number | null;
  regular_hours: number;
  overtime_hours: number;
  break_hours: number;
  total_hours: number;
  is_manual: boolean;
  manual_reason: string | null;
  notes: string | null;
}

// ── Timesheet generation ────────────────────────────────────────────

/** Generate a timesheet from clock events for a given period */
export async function generateTimesheet(
  tenantId: string,
  employeeId: number,
  periodStart: string,
  periodEnd: string,
  overtimeThreshold = 40 // hours per week before overtime kicks in
): Promise<Timesheet> {
  // Check for existing timesheet
  const existing = (await sql`
    SELECT * FROM workforce_timesheets
    WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId} AND period_start = ${periodStart}
    LIMIT 1
  `) as unknown as Timesheet[];

  if (existing[0]) return existing[0];

  // Get all clock events for the period (ET-day inclusive on both ends).
  // Using a UTC range here splits late-evening shifts across two days for
  // payroll: a clock-out at 8 PM ET on Friday has event_time = Sat 00:00 UTC,
  // so its hours roll up under Saturday and can skew the weekly OT cliff.
  const events = (await sql`
    SELECT * FROM workforce_clock_events
    WHERE tenant_id = ${tenantId}
      AND employee_id = ${employeeId}
      AND (event_time AT TIME ZONE 'America/New_York')::date BETWEEN ${periodStart}::date AND ${periodEnd}::date
    ORDER BY event_time ASC
  `) as unknown as Array<{
    id: number;
    event_type: string;
    event_time: string;
  }>;

  // Group by Eastern calendar day (not UTC date prefix of the ISO string).
  const etDayFmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric', month: '2-digit', day: '2-digit',
  });
  const etDayOf = (iso: string) => etDayFmt.format(new Date(iso));

  const dayMap = new Map<string, { clockInId: number | null; clockOutId: number | null; workMs: number; breakMs: number }>();
  let currentClockIn: { id: number; time: Date } | null = null;
  let currentBreakStart: Date | null = null;

  for (const evt of events) {
    const day = etDayOf(evt.event_time);
    if (!dayMap.has(day)) dayMap.set(day, { clockInId: null, clockOutId: null, workMs: 0, breakMs: 0 });
    const dayEntry = dayMap.get(day)!;

    if (evt.event_type === 'clock_in') {
      currentClockIn = { id: evt.id, time: new Date(evt.event_time) };
      if (!dayEntry.clockInId) dayEntry.clockInId = evt.id;
    } else if (evt.event_type === 'clock_out' && currentClockIn) {
      dayEntry.workMs += new Date(evt.event_time).getTime() - currentClockIn.time.getTime();
      dayEntry.clockOutId = evt.id;
      currentClockIn = null;
    } else if (evt.event_type === 'break_start') {
      currentBreakStart = new Date(evt.event_time);
    } else if (evt.event_type === 'break_end' && currentBreakStart) {
      dayEntry.breakMs += new Date(evt.event_time).getTime() - currentBreakStart.getTime();
      currentBreakStart = null;
    }
  }

  // Create timesheet
  let totalRegular = 0;
  let totalOvertime = 0;
  let totalBreak = 0;
  let totalAll = 0;

  const timesheetRows = (await sql`
    INSERT INTO workforce_timesheets (
      tenant_id, employee_id, period_start, period_end, status
    ) VALUES (
      ${tenantId}, ${employeeId}, ${periodStart}, ${periodEnd}, 'open'
    ) RETURNING *
  `) as unknown as Timesheet[];

  const timesheet = timesheetRows[0];

  // Create daily entries
  let cumulativeHours = 0;
  const sortedDays = [...dayMap.entries()].sort(([a], [b]) => a.localeCompare(b));

  for (const [day, data] of sortedDays) {
    const workHours = Math.round((data.workMs / 3600000) * 100) / 100;
    const breakHours = Math.round((data.breakMs / 3600000) * 100) / 100;
    const netHours = Math.max(workHours - breakHours, 0);

    // Calculate OT: anything over the threshold for the week
    let dayRegular = netHours;
    let dayOvertime = 0;
    if (cumulativeHours + netHours > overtimeThreshold) {
      const otStart = Math.max(overtimeThreshold - cumulativeHours, 0);
      dayRegular = otStart;
      dayOvertime = netHours - otStart;
    }
    cumulativeHours += netHours;

    totalRegular += dayRegular;
    totalOvertime += dayOvertime;
    totalBreak += breakHours;
    totalAll += netHours;

    await sql`
      INSERT INTO workforce_timesheet_entries (
        tenant_id, timesheet_id, entry_date,
        clock_in_id, clock_out_id,
        regular_hours, overtime_hours, break_hours, total_hours
      ) VALUES (
        ${tenantId}, ${timesheet.id}, ${day},
        ${data.clockInId}, ${data.clockOutId},
        ${dayRegular}, ${dayOvertime}, ${breakHours}, ${netHours}
      )
    `;
  }

  // Update timesheet totals
  const aiOvertimeAlert = totalOvertime > 0;
  const aiAnomalyFlags: Array<{ type: string; description: string; severity: string }> = [];
  if (totalOvertime > 10) aiAnomalyFlags.push({ type: 'excessive_overtime', description: `${totalOvertime.toFixed(1)}h overtime this period`, severity: 'high' });
  if (totalAll < 20 && sortedDays.length >= 3) aiAnomalyFlags.push({ type: 'low_hours', description: `Only ${totalAll.toFixed(1)}h across ${sortedDays.length} days`, severity: 'medium' });

  await sql`
    UPDATE workforce_timesheets SET
      regular_hours = ${totalRegular},
      overtime_hours = ${totalOvertime},
      break_hours = ${totalBreak},
      total_hours = ${totalAll},
      ai_overtime_alert = ${aiOvertimeAlert},
      ai_anomaly_flags = ${JSON.stringify(aiAnomalyFlags)},
      updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${timesheet.id}
  `;

  return { ...timesheet, regular_hours: totalRegular, overtime_hours: totalOvertime, break_hours: totalBreak, total_hours: totalAll, ai_overtime_alert: aiOvertimeAlert, ai_anomaly_flags: aiAnomalyFlags };
}

// ── Timesheet queries ───────────────────────────────────────────────

export async function getTimesheet(tenantId: string, timesheetId: number): Promise<Timesheet | null> {
  const rows = (await sql`
    SELECT * FROM workforce_timesheets WHERE tenant_id = ${tenantId} AND id = ${timesheetId} LIMIT 1
  `) as unknown as Timesheet[];
  return rows[0] ?? null;
}

export async function getTimesheetEntries(tenantId: string, timesheetId: number): Promise<TimesheetEntry[]> {
  return (await sql`
    SELECT * FROM workforce_timesheet_entries
    WHERE tenant_id = ${tenantId} AND timesheet_id = ${timesheetId}
    ORDER BY entry_date ASC
  `) as unknown as TimesheetEntry[];
}

export async function getEmployeeTimesheets(
  tenantId: string,
  employeeId: number,
  opts: { status?: string; limit?: number } = {}
): Promise<Timesheet[]> {
  const { status, limit = 20 } = opts;

  if (status) {
    return (await sql`
      SELECT * FROM workforce_timesheets
      WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId} AND status = ${status}
      ORDER BY period_start DESC
      LIMIT ${limit}
    `) as unknown as Timesheet[];
  }

  return (await sql`
    SELECT * FROM workforce_timesheets
    WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId}
    ORDER BY period_start DESC
    LIMIT ${limit}
  `) as unknown as Timesheet[];
}

export async function getPendingTimesheets(tenantId: string): Promise<Timesheet[]> {
  return (await sql`
    SELECT ts.*, e.first_name AS employee_first_name, e.last_name AS employee_last_name
    FROM workforce_timesheets ts
    JOIN workforce_employees e ON e.id = ts.employee_id AND e.tenant_id = ts.tenant_id
    WHERE ts.tenant_id = ${tenantId} AND ts.status = 'submitted'
    ORDER BY ts.period_start ASC
  `) as unknown as Timesheet[];
}

// ── Timesheet approval workflow ─────────────────────────────────────

export async function submitTimesheet(tenantId: string, timesheetId: number, employeeId: number): Promise<Timesheet | null> {
  const rows = (await sql`
    UPDATE workforce_timesheets SET
      status = 'submitted', submitted_at = NOW(), updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${timesheetId} AND employee_id = ${employeeId} AND status = 'open'
    RETURNING *
  `) as unknown as Timesheet[];
  return rows[0] ?? null;
}

export async function approveTimesheet(tenantId: string, timesheetId: number, approverId: number): Promise<Timesheet | null> {
  const rows = (await sql`
    UPDATE workforce_timesheets SET
      status = 'approved', approved_by = ${approverId}, approved_at = NOW(), updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${timesheetId} AND status = 'submitted'
    RETURNING *
  `) as unknown as Timesheet[];
  return rows[0] ?? null;
}

export async function rejectTimesheet(tenantId: string, timesheetId: number, approverId: number, reason: string): Promise<Timesheet | null> {
  const rows = (await sql`
    UPDATE workforce_timesheets SET
      status = 'rejected', approved_by = ${approverId}, rejection_reason = ${reason}, updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${timesheetId} AND status = 'submitted'
    RETURNING *
  `) as unknown as Timesheet[];
  return rows[0] ?? null;
}

// ── Manual timesheet entry (admin correction) ───────────────────────

export async function addManualEntry(
  tenantId: string,
  timesheetId: number,
  input: { entry_date: string; regular_hours: number; overtime_hours?: number; break_hours?: number; reason: string; entered_by: number }
): Promise<TimesheetEntry> {
  const totalHours = input.regular_hours + (input.overtime_hours ?? 0);
  const rows = (await sql`
    INSERT INTO workforce_timesheet_entries (
      tenant_id, timesheet_id, entry_date,
      regular_hours, overtime_hours, break_hours, total_hours,
      is_manual, manual_reason, entered_by
    ) VALUES (
      ${tenantId}, ${timesheetId}, ${input.entry_date},
      ${input.regular_hours}, ${input.overtime_hours ?? 0}, ${input.break_hours ?? 0}, ${totalHours},
      true, ${input.reason}, ${input.entered_by}
    ) RETURNING *
  `) as unknown as TimesheetEntry[];

  // Recalculate timesheet totals
  await recalculateTimesheetTotals(tenantId, timesheetId);

  return rows[0];
}

async function recalculateTimesheetTotals(tenantId: string, timesheetId: number): Promise<void> {
  await sql`
    UPDATE workforce_timesheets SET
      regular_hours = COALESCE((SELECT SUM(regular_hours) FROM workforce_timesheet_entries WHERE tenant_id = ${tenantId} AND timesheet_id = ${timesheetId}), 0),
      overtime_hours = COALESCE((SELECT SUM(overtime_hours) FROM workforce_timesheet_entries WHERE tenant_id = ${tenantId} AND timesheet_id = ${timesheetId}), 0),
      break_hours = COALESCE((SELECT SUM(break_hours) FROM workforce_timesheet_entries WHERE tenant_id = ${tenantId} AND timesheet_id = ${timesheetId}), 0),
      total_hours = COALESCE((SELECT SUM(total_hours) FROM workforce_timesheet_entries WHERE tenant_id = ${tenantId} AND timesheet_id = ${timesheetId}), 0),
      updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${timesheetId}
  `;
}
