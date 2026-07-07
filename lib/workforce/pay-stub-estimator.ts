// Pay stub estimator — synthesize stub-shaped objects from CLS workforce
// data when no native payroll runs and no NetSuite paycheck mirror exist.
//
// Source data:
//   - workforce_clock_events  → regular + OT hours (40h/wk OT rule)
//   - workforce_time_off_requests (approved) → PTO hours
//   - workforce_employees.pay_rate / pay_type → dollar amounts
//
// We deliberately skip taxes and deductions — we don't run a payroll
// engine, so any number we made up there would be wrong. The page surfaces
// a banner that explains what these numbers represent.

import { sql } from '@/lib/db';

export interface EstimatedStub {
  id: string;
  payroll_run_id: number;
  period_start: string;
  period_end: string;
  pay_date: string;
  regular_hours: number;
  overtime_hours: number;
  pto_hours: number;
  regular_pay: number;
  overtime_pay: number;
  pto_pay: number;
  other_pay: number;
  gross_pay: number;
  /** Per-day clocked + PTO hours, in chronological order Mon→Sun. */
  days: Array<{
    date: string;          // YYYY-MM-DD (ET)
    day_of_week: string;   // 'Mon', 'Tue', …
    clocked_hours: number; // sum of work segments that day
    pto_hours: number;     // PTO charged to that day (full-day requests = 8h)
    dollars: number;       // (clocked + pto) × base rate (OT premium tallied at week level)
  }>;
  deductions: Array<{ type: string; description: string; employee_amount: number }>;
  taxes: Array<{ type: string; description: string; employee_amount: number }>;
  total_deductions: number;
  total_taxes: number;
  net_pay: number;
  benefits_summary: Array<{ benefit: string; company_cost: number; employee_cost: number }>;
  ytd_gross: number | null;
  ytd_net: number | null;
  pdf_url: string | null;
  _source: 'estimated';
}

// Weekly Mon→Sun pay periods. PERIOD_EPOCH is a Monday so every period
// boundary lines up with start-of-week. Pay date = the Friday after the
// period closes (Sun end → Fri).
const PERIOD_EPOCH = '2024-01-01';
const PERIOD_DAYS = 7;
const PAY_DATE_OFFSET_DAYS = 5;

function ymdUtc(d: Date): string { return d.toISOString().slice(0, 10); }
function daysBetween(a: string, b: string): number {
  const A = new Date(a + 'T00:00:00Z').getTime();
  const B = new Date(b + 'T00:00:00Z').getTime();
  return Math.round((B - A) / 86_400_000);
}
function addDaysIso(date: string, days: number): string {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return ymdUtc(d);
}

function periodForIndex(idx: number): { start: string; end: string; payDate: string } {
  const start = addDaysIso(PERIOD_EPOCH, idx * PERIOD_DAYS);
  const end = addDaysIso(start, PERIOD_DAYS - 1);
  const payDate = addDaysIso(end, PAY_DATE_OFFSET_DAYS);
  return { start, end, payDate };
}

function periodIndexFor(date: string): number {
  return Math.floor(daysBetween(PERIOD_EPOCH, date) / PERIOD_DAYS);
}

/** Mon→Sun week start (ET-anchored) for an instant. Used for the 40h/wk OT
 *  rule: hours past 40 in any single ISO week count as OT × 1.5. */
function weekKeyET(t: Date): string {
  const etDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(t);
  const [y, m, d] = etDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12));
  const day = dt.getUTCDay();
  const diffToMon = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diffToMon);
  return ymdUtc(dt);
}

interface ClockEvt {
  event_type: string;
  event_time: string;
}

/** Convert a UTC instant to its ET calendar date (YYYY-MM-DD). */
function etDateKey(t: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(t);
}

/** Walk one employee's clock events and split into regular vs OT hours
 *  (40h/wk rule), and also bucket clocked time per ET calendar day so the
 *  UI can show a per-day breakdown. Excludes break time. */
function splitRegOtFromEvents(events: ClockEvt[]): {
  reg: number;
  ot: number;
  perDay: Map<string, number>; // ET date → clocked hours
} {
  const weekMs = new Map<string, number>();
  const dayMs = new Map<string, number>();
  let segmentStart: Date | null = null;
  function add(start: Date, end: Date) {
    const ms = end.getTime() - start.getTime();
    if (ms <= 0) return;
    const wk = weekKeyET(start);
    weekMs.set(wk, (weekMs.get(wk) ?? 0) + ms);
    // Per-day attribution uses the day the segment STARTED on. Cross-midnight
    // shifts are rare for a yard schedule; if needed we can split later.
    const d = etDateKey(start);
    dayMs.set(d, (dayMs.get(d) ?? 0) + ms);
  }
  for (const evt of events) {
    const t = new Date(evt.event_time);
    if (evt.event_type === 'clock_in') segmentStart = t;
    else if (evt.event_type === 'break_end') segmentStart = t;
    else if (evt.event_type === 'break_start' && segmentStart) { add(segmentStart, t); segmentStart = null; }
    else if (evt.event_type === 'clock_out' && segmentStart) { add(segmentStart, t); segmentStart = null; }
  }
  let reg = 0, ot = 0;
  for (const ms of weekMs.values()) {
    const h = Math.max(0, ms / 3_600_000);
    reg += Math.min(h, 40);
    ot += Math.max(0, h - 40);
  }
  const perDay = new Map<string, number>();
  for (const [d, ms] of dayMs) perDay.set(d, Math.round((ms / 3_600_000) * 100) / 100);
  return {
    reg: Math.round(reg * 100) / 100,
    ot: Math.round(ot * 100) / 100,
    perDay,
  };
}

/** PTO hours per ET calendar day inside [start, end] for one employee.
 *  When hours_requested is set on a single-day request we attribute it all
 *  to that day; on multi-day requests we spread evenly. When the request
 *  doesn't specify hours, we attribute 8h to each weekday it covers
 *  (matches computeRequestedHours). */
async function ptoPerDayForPeriod(
  tenantId: string,
  employeeId: number,
  startDate: string,
  endDate: string,
): Promise<Map<string, number>> {
  const rows = (await sql`
    SELECT start_date, end_date, hours_requested
    FROM workforce_time_off_requests
    WHERE tenant_id = ${tenantId}
      AND employee_id = ${employeeId}
      AND status = 'approved'
      AND start_date::date <= ${endDate}::date
      AND end_date::date   >= ${startDate}::date
  `) as Array<{ start_date: string | Date; end_date: string | Date; hours_requested: string | number | null }>;

  const perDay = new Map<string, number>();
  for (const r of rows) {
    const reqStart = String(r.start_date).slice(0, 10);
    const reqEnd = String(r.end_date).slice(0, 10);
    const overlapStart = reqStart > startDate ? reqStart : startDate;
    const overlapEnd = reqEnd < endDate ? reqEnd : endDate;

    // Walk overlap days. For "specified hours" we spread evenly across
    // calendar days in the overlap; for default we use 8h per weekday.
    const overlapDays: string[] = [];
    for (let d = new Date(overlapStart + 'T12:00:00Z'); d <= new Date(overlapEnd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) {
      overlapDays.push(d.toISOString().slice(0, 10));
    }
    if (overlapDays.length === 0) continue;

    if (r.hours_requested != null) {
      const totalDaysInRequest = Math.max(1, daysBetween(reqStart, reqEnd) + 1);
      const perDayShare = Number(r.hours_requested) / totalDaysInRequest;
      for (const d of overlapDays) {
        perDay.set(d, (perDay.get(d) ?? 0) + perDayShare);
      }
    } else {
      for (const d of overlapDays) {
        const dow = new Date(d + 'T12:00:00Z').getUTCDay();
        if (dow === 0 || dow === 6) continue; // weekends skip
        perDay.set(d, (perDay.get(d) ?? 0) + 8);
      }
    }
  }
  return perDay;
}

interface EmployeeRow {
  id: number;
  hire_date: string | Date;
  pay_rate: number | string | null;
  pay_type: string;
}

/** Generate up to `count` estimated stubs for one employee, most recent
 *  first. Skips periods entirely before the employee's hire date and any
 *  period with zero hours + zero PTO (nothing to show). */
export async function getEstimatedPayStubs(
  tenantId: string,
  employee: EmployeeRow,
  opts: { count?: number } = {},
): Promise<EstimatedStub[]> {
  const count = opts.count ?? 12;
  const today = ymdUtc(new Date());
  const currentIdx = periodIndexFor(today);
  const hireKey = employee.hire_date instanceof Date
    ? ymdUtc(employee.hire_date)
    : String(employee.hire_date).slice(0, 10);
  const hireIdx = periodIndexFor(hireKey);

  const payRate = employee.pay_rate != null ? Number(employee.pay_rate) : 0;
  const isHourly = employee.pay_type === 'hourly';

  const stubs: EstimatedStub[] = [];

  // Walk back from the current period (which is in-progress) through past
  // periods. The current one is included so the employee sees their
  // running estimate for the period they're actively working.
  for (let offset = 0; offset < count; offset += 1) {
    const idx = currentIdx - offset;
    if (idx < hireIdx) break;

    const p = periodForIndex(idx);

    // Pull this employee's clock events for the period.
    const events = (await sql`
      SELECT event_type, event_time
      FROM workforce_clock_events
      WHERE tenant_id = ${tenantId}
        AND employee_id = ${employee.id}
        AND ((event_time AT TIME ZONE 'America/New_York')::date) BETWEEN ${p.start}::date AND ${p.end}::date
      ORDER BY event_time
    `) as ClockEvt[];

    const { reg, ot, perDay: clockedPerDay } = splitRegOtFromEvents(events);
    const ptoPerDay = await ptoPerDayForPeriod(tenantId, employee.id, p.start, p.end);
    const pto = Array.from(ptoPerDay.values()).reduce((s, v) => s + v, 0);

    if (reg === 0 && ot === 0 && pto === 0) continue;

    const regularPay = isHourly ? reg * payRate : 0;
    const overtimePay = isHourly ? ot * payRate * 1.5 : 0;
    const ptoPay = isHourly ? pto * payRate : 0;
    const grossPay = Math.round((regularPay + overtimePay + ptoPay) * 100) / 100;

    // Build the day-of-week breakdown Mon→Sun. OT premium isn't broken
    // out per-day (the 40h rule is weekly); the dollars column is base
    // rate × hours. The header gross still includes the OT bonus.
    const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const days: EstimatedStub['days'] = [];
    for (let i = 0; i < PERIOD_DAYS; i += 1) {
      const dateKey = addDaysIso(p.start, i);
      const dow = new Date(dateKey + 'T12:00:00Z').getUTCDay();
      const clocked = clockedPerDay.get(dateKey) ?? 0;
      const ptoHrs = ptoPerDay.get(dateKey) ?? 0;
      const dollars = isHourly ? (clocked + ptoHrs) * payRate : 0;
      days.push({
        date: dateKey,
        day_of_week: DOW[dow],
        clocked_hours: Math.round(clocked * 100) / 100,
        pto_hours: Math.round(ptoHrs * 100) / 100,
        dollars: Math.round(dollars * 100) / 100,
      });
    }

    stubs.push({
      id: `est-${employee.id}-${idx}`,
      payroll_run_id: 0,
      period_start: p.start,
      period_end: p.end,
      pay_date: p.payDate,
      regular_hours: reg,
      overtime_hours: ot,
      pto_hours: Math.round(pto * 100) / 100,
      regular_pay: Math.round(regularPay * 100) / 100,
      overtime_pay: Math.round(overtimePay * 100) / 100,
      pto_pay: Math.round(ptoPay * 100) / 100,
      other_pay: 0,
      gross_pay: grossPay,
      days,
      deductions: [],
      taxes: [],
      total_deductions: 0,
      total_taxes: 0,
      // No real tax/deduction engine — surface gross as the only honest number.
      // Page banner explains this is an estimate.
      net_pay: grossPay,
      benefits_summary: [],
      ytd_gross: null,
      ytd_net: null,
      pdf_url: null,
      _source: 'estimated',
    });
  }

  // YTD on the most recent stub (gross only — net == gross since we don't
  // touch taxes here).
  if (stubs.length > 0) {
    const ytdStart = `${stubs[0].pay_date.slice(0, 4)}-01-01`;
    const ytdEnd = stubs[0].pay_date;
    let ytdGross = 0;
    for (const s of stubs) {
      if (s.pay_date >= ytdStart && s.pay_date <= ytdEnd) ytdGross += s.gross_pay;
    }
    stubs[0].ytd_gross = Math.round(ytdGross * 100) / 100;
    stubs[0].ytd_net = stubs[0].ytd_gross;
  }

  return stubs;
}
