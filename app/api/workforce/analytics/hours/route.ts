// Hours Worked Analytics API — detailed breakdown by employee, department, period
//
// GET ?view=daily|weekly|employee|department|overtime
//     &start=YYYY-MM-DD&end=YYYY-MM-DD
//     &employee_id=X&department_id=X

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { sql } from '@/lib/db';
import { getRangeLiveHours, getEmployeePunchDetail } from '@/lib/workforce/daily-timesheet';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const ctx = await requireTenantContext();
  const { searchParams } = new URL(req.url);
  const view = searchParams.get('view') ?? 'weekly';
  const tid = ctx.tenant.id;

  // Default to last 4 weeks
  const end = searchParams.get('end') ?? new Date().toISOString().split('T')[0];
  const defaultStart = new Date();
  defaultStart.setDate(defaultStart.getDate() - 28);
  const start = searchParams.get('start') ?? defaultStart.toISOString().split('T')[0];

  const employeeId = searchParams.get('employee_id');
  const departmentId = searchParams.get('department_id');

  switch (view) {
    case 'daily':
      return NextResponse.json(await getDailyHours(tid, start, end, employeeId, departmentId));
    case 'weekly':
      return NextResponse.json(await getWeeklyHours(tid, start, end, employeeId, departmentId));
    case 'employee':
      return NextResponse.json(await getEmployeeHoursSummary(tid, start, end, departmentId));
    case 'department':
      return NextResponse.json(await getDepartmentHours(tid, start, end));
    case 'overtime':
      return NextResponse.json(await getOvertimeReport(tid, start, end));
    case 'punches': {
      if (!employeeId) {
        return NextResponse.json({ error: 'employee_id required' }, { status: 400 });
      }
      const days = await getEmployeePunchDetail(tid, parseInt(employeeId), start, end);
      return NextResponse.json({ view: 'punches', period: { start, end }, employee_id: parseInt(employeeId), data: days });
    }
    case 'today_tiles':
      return NextResponse.json(await getTodayTiles(tid, start));
    default:
      return NextResponse.json({ error: 'Invalid view' }, { status: 400 });
  }
}

// ── Today tiles: one row per active employee for a single date ──────
//
// Returns punch detail (first_clock_in, lunch_start/end, last_clock_out,
// work_hours) plus pay-rate-driven estimated pay and live on-clock status.
// Employees with no events on the given date still appear so the page
// shows the whole roster.

interface TodayTileRow {
  employee_id: number;
  employee_number: string;
  first_name: string;
  last_name: string;
  department_name: string | null;
  pay_rate: number;
  pay_type: string;
  first_clock_in: string | null;
  lunch_start: string | null;
  lunch_end: string | null;
  last_clock_out: string | null;
  work_hours: number;
  break_hours: number;
  estimated_pay: number;
  is_on_clock: boolean;
  is_on_break: boolean;
  // Approval state (null if no timesheet entry yet exists for this day)
  entry_id: number | null;
  admin_approved_at: string | null;
  employee_approved_at: string | null;
}

async function getTodayTiles(tid: string, date: string) {
  const employees = (await sql`
    SELECT
      e.id AS employee_id,
      e.employee_number,
      e.first_name,
      e.last_name,
      e.pay_type,
      e.pay_rate,
      d.name AS department_name
    FROM workforce_employees e
    LEFT JOIN workforce_departments d ON d.id = e.department_id AND d.tenant_id = e.tenant_id
    WHERE e.tenant_id = ${tid} AND e.employment_status = 'active'
    ORDER BY e.last_name, e.first_name
  `) as Array<{
    employee_id: number;
    employee_number: string;
    first_name: string;
    last_name: string;
    pay_type: string;
    pay_rate: number | string | null;
    department_name: string | null;
  }>;

  const events = (await sql`
    SELECT
      employee_id,
      event_type,
      event_time
    FROM workforce_clock_events
    WHERE tenant_id = ${tid}
      AND ((event_time AT TIME ZONE 'America/New_York')::date) = ${date}::date
    ORDER BY event_time
  `) as Array<{ employee_id: number; event_type: 'clock_in' | 'clock_out' | 'break_start' | 'break_end'; event_time: string }>;

  const entries = (await sql`
    SELECT id, employee_id, admin_approved_at, employee_approved_at
    FROM workforce_timesheet_entries
    WHERE tenant_id = ${tid} AND entry_date = ${date}::date
  `) as Array<{
    id: number;
    employee_id: number;
    admin_approved_at: string | null;
    employee_approved_at: string | null;
  }>;
  const entryByEmp = new Map(entries.map((e) => [e.employee_id, e]));

  const byEmp = new Map<number, typeof events>();
  for (const ev of events) {
    const arr = byEmp.get(ev.employee_id) ?? [];
    arr.push(ev);
    byEmp.set(ev.employee_id, arr);
  }

  const now = Date.now();
  const tiles: TodayTileRow[] = employees.map((e) => {
    const evts = byEmp.get(e.employee_id) ?? [];
    const payRate = e.pay_rate != null ? Number(e.pay_rate) : 0;

    let firstClockIn: string | null = null;
    let lastClockOut: string | null = null;
    let lunchStart: string | null = null;
    let lunchEnd: string | null = null;
    let workMs = 0;
    let breakMs = 0;
    let segmentStart: Date | null = null;
    let breakStart: Date | null = null;

    for (const evt of evts) {
      const t = new Date(evt.event_time);
      if (evt.event_type === 'clock_in') {
        if (!firstClockIn) firstClockIn = evt.event_time;
        segmentStart = t;
        breakStart = null;
      } else if (evt.event_type === 'break_start' && segmentStart) {
        workMs += t.getTime() - segmentStart.getTime();
        if (!lunchStart) lunchStart = evt.event_time;
        breakStart = t;
        segmentStart = null;
      } else if (evt.event_type === 'break_end') {
        if (breakStart) {
          breakMs += t.getTime() - breakStart.getTime();
          // Only record the FIRST lunch-end. Some clock terminals auto-inject
          // a break_end at clock_out time, which would otherwise overwrite the
          // real return-from-lunch time with the end of the workday.
          if (!lunchEnd) lunchEnd = evt.event_time;
          breakStart = null;
        }
        segmentStart = t;
      } else if (evt.event_type === 'clock_out' && segmentStart) {
        workMs += t.getTime() - segmentStart.getTime();
        lastClockOut = evt.event_time;
        segmentStart = null;
      }
    }

    const isOnClock = segmentStart != null;
    const isOnBreak = breakStart != null;
    if (segmentStart) workMs += now - segmentStart.getTime();
    if (breakStart) breakMs += now - breakStart.getTime();

    const workHours = Math.max(0, workMs / 3_600_000);
    const breakHours = Math.max(0, breakMs / 3_600_000);
    const estimatedPay = e.pay_type === 'hourly' ? workHours * payRate : 0;
    const entry = entryByEmp.get(e.employee_id);

    return {
      employee_id: e.employee_id,
      employee_number: e.employee_number,
      first_name: e.first_name,
      last_name: e.last_name,
      department_name: e.department_name,
      pay_rate: payRate,
      pay_type: e.pay_type,
      first_clock_in: firstClockIn,
      lunch_start: lunchStart,
      lunch_end: lunchEnd,
      last_clock_out: lastClockOut,
      work_hours: Math.round(workHours * 100) / 100,
      break_hours: Math.round(breakHours * 100) / 100,
      estimated_pay: Math.round(estimatedPay * 100) / 100,
      is_on_clock: isOnClock,
      is_on_break: isOnBreak,
      entry_id: entry?.id ?? null,
      admin_approved_at: entry?.admin_approved_at ?? null,
      employee_approved_at: entry?.employee_approved_at ?? null,
    };
  });

  // Sort: on-clock first, then employees who worked, then everyone else
  tiles.sort((a, b) => {
    if (a.is_on_clock !== b.is_on_clock) return a.is_on_clock ? -1 : 1;
    if ((a.work_hours > 0) !== (b.work_hours > 0)) return a.work_hours > 0 ? -1 : 1;
    return b.work_hours - a.work_hours;
  });

  return { view: 'today_tiles', date, data: tiles };
}

// ── Daily hours breakdown ───────────────────────────────────────────

async function getDailyHours(tid: string, start: string, end: string, empId: string | null, deptId: string | null) {
  const empFilter = empId ? `AND e.id = ${parseInt(empId)}` : '';
  const deptFilter = deptId ? `AND e.department_id = ${parseInt(deptId)}` : '';

  const rows = await sql`
    SELECT
      te.entry_date,
      COUNT(DISTINCT ts.employee_id)::int AS employee_count,
      COALESCE(SUM(te.regular_hours), 0)::numeric(8,2) AS regular_hours,
      COALESCE(SUM(te.overtime_hours), 0)::numeric(8,2) AS overtime_hours,
      COALESCE(SUM(te.break_hours), 0)::numeric(8,2) AS break_hours,
      COALESCE(SUM(te.total_hours), 0)::numeric(8,2) AS total_hours
    FROM workforce_timesheet_entries te
    JOIN workforce_timesheets ts ON ts.id = te.timesheet_id AND ts.tenant_id = te.tenant_id
    JOIN workforce_employees e ON e.id = ts.employee_id AND e.tenant_id = ts.tenant_id
    WHERE te.tenant_id = ${tid}
      AND te.entry_date >= ${start}
      AND te.entry_date <= ${end}
    GROUP BY te.entry_date
    ORDER BY te.entry_date
  `;
  return { view: 'daily', period: { start, end }, data: rows };
}

// ── Weekly totals ───────────────────────────────────────────────────

async function getWeeklyHours(tid: string, start: string, end: string, empId: string | null, deptId: string | null) {
  const rows = await sql`
    SELECT
      ts.period_start AS week_start,
      ts.period_end AS week_end,
      COUNT(DISTINCT ts.employee_id)::int AS employee_count,
      COALESCE(SUM(ts.regular_hours), 0)::numeric(8,2) AS regular_hours,
      COALESCE(SUM(ts.overtime_hours), 0)::numeric(8,2) AS overtime_hours,
      COALESCE(SUM(ts.total_hours), 0)::numeric(8,2) AS total_hours,
      COALESCE(AVG(ts.total_hours), 0)::numeric(6,2) AS avg_hours_per_employee
    FROM workforce_timesheets ts
    JOIN workforce_employees e ON e.id = ts.employee_id AND e.tenant_id = ts.tenant_id
    WHERE ts.tenant_id = ${tid}
      AND ts.period_start >= ${start}
      AND ts.period_end <= ${end}
    GROUP BY ts.period_start, ts.period_end
    ORDER BY ts.period_start
  `;
  return { view: 'weekly', period: { start, end }, data: rows };
}

// ── Per-employee summary ────────────────────────────────────────────

async function getEmployeeHoursSummary(tid: string, start: string, end: string, deptId: string | null) {
  const rows = (await sql`
    SELECT
      e.id AS employee_id,
      e.employee_number,
      e.first_name,
      e.last_name,
      e.department_id,
      d.name AS department_name,
      e.pay_type,
      e.pay_rate,
      COALESCE(SUM(ts.regular_hours), 0)::numeric(8,2) AS total_regular,
      COALESCE(SUM(ts.overtime_hours), 0)::numeric(8,2) AS total_overtime,
      COALESCE(SUM(ts.total_hours), 0)::numeric(8,2) AS total_hours,
      COUNT(ts.id)::int AS weeks_worked,
      COALESCE(AVG(ts.total_hours), 0)::numeric(6,2) AS avg_weekly_hours,
      COALESCE(SUM(ts.regular_hours) * e.pay_rate, 0)::numeric(12,2) AS estimated_regular_pay,
      COALESCE(SUM(ts.overtime_hours) * e.pay_rate * 1.5, 0)::numeric(12,2) AS estimated_ot_pay
    FROM workforce_employees e
    LEFT JOIN workforce_timesheets ts
      ON ts.employee_id = e.id AND ts.tenant_id = e.tenant_id
      AND ts.period_start >= ${start} AND ts.period_end <= ${end}
    LEFT JOIN workforce_departments d ON d.id = e.department_id AND d.tenant_id = e.tenant_id
    WHERE e.tenant_id = ${tid} AND e.employment_status = 'active'
    GROUP BY e.id, e.employee_number, e.first_name, e.last_name, e.department_id,
      d.name, e.pay_type, e.pay_rate
    ORDER BY total_hours DESC
  `) as Array<{
    employee_id: number;
    pay_rate: number | string | null;
    pay_type: string;
    total_regular: number | string;
    total_overtime: number | string;
    total_hours: number | string;
    estimated_regular_pay: number | string;
    estimated_ot_pay: number | string;
    [key: string]: unknown;
  }>;

  // Layer in live clock-event hours for the same range so an employee who's
  // currently on the clock (and has no timesheet row yet) actually shows up.
  // Fail-soft: if the clock events query throws we still return timesheet data.
  const live = await getRangeLiveHours(tid, start, end).catch(() => new Map());

  const enriched = rows.map((r) => {
    const liveRow = live.get(r.employee_id);
    const liveHours = liveRow?.live_hours ?? 0;
    const tsHours = Number(r.total_hours);
    // Use whichever is bigger — timesheets win once they exist (because they
    // factor in OT classification). Live wins when the timesheet is still 0.
    const effectiveHours = Math.max(tsHours, liveHours);
    const tsRegular = Number(r.total_regular);
    const liveOnly = effectiveHours > tsHours;
    const effectiveRegular = liveOnly ? effectiveHours : tsRegular;
    const payRate = r.pay_rate != null ? Number(r.pay_rate) : 0;
    const liveEstimatedPay = liveOnly && r.pay_type === 'hourly'
      ? effectiveRegular * payRate
      : Number(r.estimated_regular_pay) + Number(r.estimated_ot_pay);
    return {
      ...r,
      total_hours: Math.round(effectiveHours * 100) / 100,
      total_regular: Math.round(effectiveRegular * 100) / 100,
      live_hours: Math.round(liveHours * 100) / 100,
      is_currently_clocked_in: liveRow?.is_currently_clocked_in ?? false,
      is_on_break: liveRow?.is_on_break ?? false,
      // Prefer the richer regular+OT pay total from timesheets when present.
      estimated_pay: Math.round(liveEstimatedPay * 100) / 100,
    };
  });

  // Re-sort so on-the-clock employees rise to the top, then by hours desc.
  enriched.sort((a, b) => {
    if (a.is_currently_clocked_in !== b.is_currently_clocked_in) {
      return a.is_currently_clocked_in ? -1 : 1;
    }
    return Number(b.total_hours) - Number(a.total_hours);
  });

  return { view: 'employee', period: { start, end }, data: enriched };
}

// ── Department breakdown ────────────────────────────────────────────

async function getDepartmentHours(tid: string, start: string, end: string) {
  const rows = await sql`
    SELECT
      d.id AS department_id,
      d.name AS department_name,
      COUNT(DISTINCT ts.employee_id)::int AS employee_count,
      COALESCE(SUM(ts.regular_hours), 0)::numeric(8,2) AS total_regular,
      COALESCE(SUM(ts.overtime_hours), 0)::numeric(8,2) AS total_overtime,
      COALESCE(SUM(ts.total_hours), 0)::numeric(8,2) AS total_hours,
      COALESCE(AVG(ts.total_hours), 0)::numeric(6,2) AS avg_per_employee,
      COALESCE(SUM(ts.regular_hours * e.pay_rate) + SUM(ts.overtime_hours * e.pay_rate * 1.5), 0)::numeric(14,2) AS estimated_labor_cost
    FROM workforce_departments d
    LEFT JOIN workforce_employees e ON e.department_id = d.id AND e.tenant_id = d.tenant_id AND e.employment_status = 'active'
    LEFT JOIN workforce_timesheets ts
      ON ts.employee_id = e.id AND ts.tenant_id = e.tenant_id
      AND ts.period_start >= ${start} AND ts.period_end <= ${end}
    WHERE d.tenant_id = ${tid}
    GROUP BY d.id, d.name
    ORDER BY total_hours DESC
  `;
  return { view: 'department', period: { start, end }, data: rows };
}

// ── Overtime report ─────────────────────────────────────────────────

async function getOvertimeReport(tid: string, start: string, end: string) {
  const rows = await sql`
    SELECT
      e.id AS employee_id,
      e.employee_number,
      e.first_name,
      e.last_name,
      d.name AS department_name,
      e.pay_rate,
      ts.period_start AS week_start,
      ts.regular_hours,
      ts.overtime_hours,
      ts.total_hours,
      ts.ai_overtime_alert,
      ts.ai_anomaly_flags,
      (ts.overtime_hours * e.pay_rate * 0.5)::numeric(10,2) AS ot_premium_cost
    FROM workforce_timesheets ts
    JOIN workforce_employees e ON e.id = ts.employee_id AND e.tenant_id = ts.tenant_id
    LEFT JOIN workforce_departments d ON d.id = e.department_id AND d.tenant_id = e.tenant_id
    WHERE ts.tenant_id = ${tid}
      AND ts.period_start >= ${start}
      AND ts.period_end <= ${end}
      AND ts.overtime_hours > 0
    ORDER BY ts.overtime_hours DESC
  `;

  // Summary
  const summary = await sql`
    SELECT
      COALESCE(SUM(ts.overtime_hours), 0)::numeric(8,2) AS total_ot_hours,
      COALESCE(SUM(ts.overtime_hours * e.pay_rate * 0.5), 0)::numeric(12,2) AS total_ot_premium_cost,
      COUNT(DISTINCT ts.employee_id)::int AS employees_with_ot,
      COALESCE(MAX(ts.overtime_hours), 0)::numeric(6,2) AS max_ot_hours
    FROM workforce_timesheets ts
    JOIN workforce_employees e ON e.id = ts.employee_id AND e.tenant_id = ts.tenant_id
    WHERE ts.tenant_id = ${tid}
      AND ts.period_start >= ${start}
      AND ts.period_end <= ${end}
      AND ts.overtime_hours > 0
  `;

  return {
    view: 'overtime',
    period: { start, end },
    summary: (summary as any[])[0],
    data: rows,
  };
}
