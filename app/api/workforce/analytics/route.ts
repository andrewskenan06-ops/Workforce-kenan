// Workforce Analytics API — real-time dashboard data
//
// GET → aggregate stats across all workforce tables

import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { sql } from '@/lib/db';

export async function GET() {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const ctx = await requireTenantContext();
  const tid = ctx.tenant.id;
  const today = new Date().toISOString().split('T')[0];
  const monthStart = today.slice(0, 8) + '01';
  const yearStart = today.slice(0, 5) + '01-01';

  // Run all queries in parallel
  const [
    headcount,
    attendance,
    briefings,
    timeoff,
    credentials,
    timesheets,
  ] = await Promise.all([
    // Headcount
    sql`SELECT
      COUNT(*) FILTER (WHERE employment_status = 'active')::int AS active,
      COUNT(*) FILTER (WHERE employment_status = 'on_leave')::int AS on_leave,
      COUNT(*) FILTER (WHERE employment_status = 'terminated' AND termination_date >= ${yearStart})::int AS terminated_ytd,
      COUNT(*) FILTER (WHERE employment_status = 'active' AND hire_date >= ${monthStart})::int AS new_this_month
    FROM workforce_employees WHERE tenant_id = ${tid}`,

    // Attendance
    sql`SELECT
      COUNT(DISTINCT ce.employee_id) FILTER (
        WHERE ce.event_type = 'clock_in'
        AND NOT EXISTS (
          SELECT 1 FROM workforce_clock_events co
          WHERE co.employee_id = ce.employee_id AND co.tenant_id = ce.tenant_id
            AND co.event_type = 'clock_out' AND co.event_time > ce.event_time
            AND co.event_time::date = ${today}::date
        )
      )::int AS clocked_in_now,
      COALESCE(AVG(EXTRACT(EPOCH FROM (co.event_time - ci.event_time)) / 3600), 0)::numeric(6,1) AS avg_hours_per_day
    FROM workforce_clock_events ce
    LEFT JOIN workforce_clock_events ci ON ci.id = ce.id AND ci.event_type = 'clock_in'
    LEFT JOIN LATERAL (
      SELECT event_time FROM workforce_clock_events
      WHERE employee_id = ci.employee_id AND tenant_id = ci.tenant_id
        AND event_type = 'clock_out' AND event_time > ci.event_time
      ORDER BY event_time LIMIT 1
    ) co ON true
    WHERE ce.tenant_id = ${tid} AND ce.event_time::date = ${today}::date`,

    // Briefings
    sql`SELECT
      COUNT(*) FILTER (WHERE b.status = 'published' AND (b.scheduled_date = ${today} OR b.briefing_type = 'recurring'))::int AS published_today,
      CASE WHEN COUNT(bc.*) > 0 THEN
        (COUNT(*) FILTER (WHERE bc.interaction_passed = true) * 100 / GREATEST(COUNT(bc.*), 1))::int
      ELSE 0 END AS completion_rate_pct,
      COALESCE(AVG(bc.ai_engagement_score), 0)::numeric(3,2) AS avg_engagement_score
    FROM workforce_briefings b
    LEFT JOIN workforce_briefing_completions bc ON bc.briefing_id = b.id AND bc.tenant_id = b.tenant_id
    WHERE b.tenant_id = ${tid}
      AND b.status = 'published'
      AND (b.scheduled_date = ${today} OR b.briefing_type = 'recurring')`,

    // Time off
    sql`SELECT
      COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_requests,
      COUNT(*) FILTER (WHERE status = 'approved' AND reviewed_at >= ${monthStart})::int AS approved_this_month,
      COUNT(*) FILTER (WHERE status = 'denied' AND reviewed_at >= ${monthStart})::int AS denied_this_month
    FROM workforce_time_off_requests WHERE tenant_id = ${tid}`,

    // Credentials
    sql`SELECT
      COUNT(*) FILTER (WHERE status = 'active')::int AS total_active,
      COUNT(*) FILTER (WHERE status = 'active' AND expiry_date IS NOT NULL AND expiry_date <= (CURRENT_DATE + interval '30 days') AND expiry_date > CURRENT_DATE)::int AS expiring_30_days,
      COUNT(*) FILTER (WHERE status = 'expired' OR (expiry_date IS NOT NULL AND expiry_date < CURRENT_DATE))::int AS expired
    FROM workforce_credentials WHERE tenant_id = ${tid}`,

    // Timesheets
    sql`SELECT
      COUNT(*) FILTER (WHERE status = 'submitted')::int AS pending_approval,
      COALESCE(AVG(total_hours) FILTER (WHERE status IN ('approved', 'paid')), 0)::numeric(6,1) AS avg_weekly_hours
    FROM workforce_timesheets WHERE tenant_id = ${tid}`,
  ]);

  // Simple overtime query
  const weekStart = getMonday();
  const otRows = (await sql`
    SELECT COALESCE(SUM(overtime_hours), 0)::numeric(6,1) AS ot
    FROM workforce_timesheets
    WHERE tenant_id = ${tid} AND period_start >= ${weekStart}
  `) as Array<{ ot: number }>;

  return NextResponse.json({
    headcount: (headcount as any[])[0],
    attendance: {
      clocked_in_now: (attendance as any[])[0]?.clocked_in_now ?? 0,
      avg_hours_per_day: parseFloat((attendance as any[])[0]?.avg_hours_per_day ?? 0),
      overtime_this_week: parseFloat(String(otRows[0]?.ot ?? 0)),
    },
    briefings: {
      published_today: (briefings as any[])[0]?.published_today ?? 0,
      completion_rate_pct: (briefings as any[])[0]?.completion_rate_pct ?? 0,
      avg_engagement_score: parseFloat((briefings as any[])[0]?.avg_engagement_score ?? 0),
    },
    timeoff: (timeoff as any[])[0],
    credentials: (credentials as any[])[0],
    timesheets: {
      pending_approval: (timesheets as any[])[0]?.pending_approval ?? 0,
      avg_weekly_hours: parseFloat((timesheets as any[])[0]?.avg_weekly_hours ?? 0),
    },
  });
}

function getMonday(): string {
  const d = new Date();
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  return new Date(d.setDate(diff)).toISOString().split('T')[0];
}
