// Admin NetSuite employee_time history + CLS variance.
//
// GET /api/workforce/netsuite-time-history
//   ?view=employees                                       → employees with NS time rows
//   ?view=daily&employee_id=N&start=...&end=...           → per-day rows + payroll_item rollup
//   ?view=weekly&employee_id=N&start=...&end=...          → per-ISO-week totals
//   ?view=variance&employee_id=N&start=...&end=...        → NS hours vs CLS clock hours per day
//
// Joins:
//   - prefer employee_time.employee_internal_id = workforce_employees.netsuite_id
//   - fallback by name (LOWER(TRIM(employee)) = LOWER(TRIM(full_name))) for
//     rows still NULL after the migration, flagged in the response.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { sql } from '@/lib/db';

const VARIANCE_THRESHOLD = 0.25; // hours

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee' || session.employeeId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext(session);
  const { searchParams } = new URL(req.url);
  const view = searchParams.get('view') ?? 'employees';

  if (view === 'employees') {
    const rows = await sql`
      WITH ns_match AS (
        SELECT e.id,
               e.first_name, e.last_name, e.preferred_name, e.employee_number,
               e.netsuite_id,
               (
                 SELECT COUNT(*)::int FROM employee_time t
                 WHERE (t.employee_internal_id IS NOT NULL AND t.employee_internal_id = e.netsuite_id)
                    OR (t.employee_internal_id IS NULL
                        AND LOWER(TRIM(t.employee)) = LOWER(TRIM(e.first_name || ' ' || e.last_name)))
               ) AS row_count,
               (
                 SELECT MAX(t.work_date) FROM employee_time t
                 WHERE (t.employee_internal_id IS NOT NULL AND t.employee_internal_id = e.netsuite_id)
                    OR (t.employee_internal_id IS NULL
                        AND LOWER(TRIM(t.employee)) = LOWER(TRIM(e.first_name || ' ' || e.last_name)))
               ) AS latest_date,
               (
                 SELECT BOOL_OR(t.employee_internal_id IS NULL) FROM employee_time t
                 WHERE t.employee_internal_id IS NULL
                   AND LOWER(TRIM(t.employee)) = LOWER(TRIM(e.first_name || ' ' || e.last_name))
               ) AS has_name_only_rows
        FROM workforce_employees e
        WHERE e.tenant_id = ${ctx.tenant.id}
      )
      SELECT * FROM ns_match WHERE row_count > 0
      ORDER BY last_name, first_name
    `;
    return NextResponse.json({ employees: rows });
  }

  const empIdRaw = searchParams.get('employee_id');
  const start = searchParams.get('start');
  const end = searchParams.get('end');
  if (!empIdRaw || !start || !end) {
    return NextResponse.json({ error: 'employee_id, start, end required' }, { status: 400 });
  }
  const empId = parseInt(empIdRaw, 10);

  const empRows = (await sql`
    SELECT id, netsuite_id, first_name, last_name
    FROM workforce_employees
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${empId}
  `) as Array<{ id: number; netsuite_id: string | null; first_name: string; last_name: string }>;
  if (empRows.length === 0) return NextResponse.json({ error: 'Employee not found' }, { status: 404 });
  const emp = empRows[0];
  const nsId = emp.netsuite_id;
  const fullName = `${emp.first_name} ${emp.last_name}`;

  if (view === 'daily') {
    const rows = await sql`
      SELECT work_date,
             payroll_item,
             SUM(COALESCE(hours_decimal, 0)) AS hours,
             COUNT(*)::int AS entries,
             BOOL_OR(employee_internal_id IS NULL) AS name_matched
      FROM employee_time
      WHERE work_date BETWEEN ${start} AND ${end}
        AND ((${nsId}::text IS NOT NULL AND employee_internal_id = ${nsId})
             OR (employee_internal_id IS NULL
                 AND LOWER(TRIM(employee)) = LOWER(TRIM(${fullName}))))
      GROUP BY work_date, payroll_item
      ORDER BY work_date DESC, payroll_item
    `;
    return NextResponse.json({ daily: rows });
  }

  if (view === 'weekly') {
    const rows = await sql`
      SELECT DATE_TRUNC('week', work_date)::date AS week_start,
             SUM(COALESCE(hours_decimal, 0)) AS hours,
             COUNT(*)::int AS entries
      FROM employee_time
      WHERE work_date BETWEEN ${start} AND ${end}
        AND ((${nsId}::text IS NOT NULL AND employee_internal_id = ${nsId})
             OR (employee_internal_id IS NULL
                 AND LOWER(TRIM(employee)) = LOWER(TRIM(${fullName}))))
      GROUP BY week_start
      ORDER BY week_start DESC
    `;
    return NextResponse.json({ weekly: rows });
  }

  if (view === 'variance') {
    // NS hours per day (sum)
    const nsRows = (await sql`
      SELECT work_date,
             SUM(COALESCE(hours_decimal, 0))::numeric AS ns_hours
      FROM employee_time
      WHERE work_date BETWEEN ${start} AND ${end}
        AND ((${nsId}::text IS NOT NULL AND employee_internal_id = ${nsId})
             OR (employee_internal_id IS NULL
                 AND LOWER(TRIM(employee)) = LOWER(TRIM(${fullName}))))
      GROUP BY work_date
    `) as Array<{ work_date: string; ns_hours: string }>;

    // CLS hours per day from native timesheet entries
    const clsRows = (await sql`
      SELECT entry_date AS work_date,
             SUM(total_hours)::numeric AS cls_hours
      FROM workforce_timesheet_entries
      WHERE tenant_id = ${ctx.tenant.id}
        AND entry_date BETWEEN ${start} AND ${end}
        AND timesheet_id IN (
          SELECT id FROM workforce_timesheets
          WHERE tenant_id = ${ctx.tenant.id} AND employee_id = ${empId}
        )
      GROUP BY entry_date
    `) as Array<{ work_date: string; cls_hours: string }>;

    const merged = new Map<string, { ns: number; cls: number }>();
    for (const r of nsRows) {
      const k = r.work_date as unknown as string;
      const key = typeof k === 'string' ? k.slice(0, 10) : new Date(k).toISOString().slice(0, 10);
      merged.set(key, { ns: Number(r.ns_hours) || 0, cls: 0 });
    }
    for (const r of clsRows) {
      const k = r.work_date as unknown as string;
      const key = typeof k === 'string' ? k.slice(0, 10) : new Date(k).toISOString().slice(0, 10);
      const cur = merged.get(key) ?? { ns: 0, cls: 0 };
      cur.cls = Number(r.cls_hours) || 0;
      merged.set(key, cur);
    }

    const rows = [...merged.entries()]
      .map(([work_date, v]) => {
        const diff = Math.round((v.ns - v.cls) * 100) / 100;
        return {
          work_date,
          ns_hours: Math.round(v.ns * 100) / 100,
          cls_hours: Math.round(v.cls * 100) / 100,
          diff,
          flagged: Math.abs(diff) > VARIANCE_THRESHOLD,
        };
      })
      .sort((a, b) => b.work_date.localeCompare(a.work_date));

    return NextResponse.json({ variance: rows, threshold: VARIANCE_THRESHOLD });
  }

  return NextResponse.json({ error: 'Unknown view' }, { status: 400 });
}
