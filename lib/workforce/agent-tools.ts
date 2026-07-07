// Workforce agent tools — register with the CAO agent registry
// so the AI assistant can answer workforce questions and take actions.
//
// From the spec: "Who hasn't completed today's briefing?",
// "What's our overtime exposure this week?", "Who has a credential expiring?"
// "Who is scheduled but hasn't clocked in yet?"

import type { TenantContext } from '@/lib/tenant';
import { sql } from '@/lib/db';

type Tsql = (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown[]>;

interface ToolArgs {
  input: Record<string, unknown>;
  ctx: TenantContext;
  tsql: Tsql;
}

// ── Tool definitions for the agent registry ─────────────────────────

// Helper: crew health snapshot — one call, combined answer.
async function crewHealthSnapshot(tenantId: string, days = 7): Promise<Record<string, unknown>> {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const today = new Date().toISOString().split('T')[0];
  const [briefingRows, incidentRows, caseRows, goalRows, attendanceRows, streakRows, incentiveRows] = await Promise.all([
    sql`
      SELECT COUNT(*) FILTER (WHERE bc.interaction_passed = true)::int AS passed,
        COUNT(*) FILTER (WHERE bc.completed_at IS NULL)::int AS missed,
        COUNT(DISTINCT bc.employee_id)::int AS employees_engaged
      FROM workforce_briefings b
      LEFT JOIN workforce_briefing_completions bc
        ON bc.briefing_id = b.id AND bc.tenant_id = b.tenant_id
        AND bc.started_at >= ${since}
      WHERE b.tenant_id = ${tenantId} AND b.status = 'published'
        AND (b.scheduled_date >= ${since.slice(0, 10)} OR b.briefing_type = 'recurring')
    `,
    sql`
      SELECT COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE severity IN ('serious','critical'))::int AS serious,
        COUNT(*) FILTER (WHERE status = 'open')::int AS open_count
      FROM workforce_safety_incidents
      WHERE tenant_id = ${tenantId} AND occurred_at >= ${since}
    `,
    sql`
      SELECT COUNT(*) FILTER (WHERE status IN ('open','in_progress'))::int AS active,
        COUNT(*) FILTER (WHERE due_date IS NOT NULL AND due_date < CURRENT_DATE AND status IN ('open','in_progress'))::int AS overdue,
        COUNT(*) FILTER (WHERE case_type = 'kudos')::int AS kudos_week
      FROM workforce_cases
      WHERE tenant_id = ${tenantId}
        AND (created_at >= ${since} OR status IN ('open', 'in_progress'))
    `,
    sql`
      SELECT COUNT(*) FILTER (WHERE status = 'at_risk')::int AS at_risk,
        COUNT(*) FILTER (WHERE status = 'active' AND target_date < CURRENT_DATE + INTERVAL '30 days')::int AS due_soon
      FROM workforce_employee_goals
      WHERE tenant_id = ${tenantId} AND status IN ('active','at_risk')
    `,
    sql`
      SELECT COUNT(DISTINCT ce.employee_id)::int AS clocked_in,
        (SELECT COUNT(*)::int FROM workforce_schedules
         WHERE tenant_id = ${tenantId} AND schedule_date = ${today}
           AND status IN ('published','confirmed')) AS scheduled
      FROM workforce_clock_events ce
      WHERE ce.tenant_id = ${tenantId} AND ce.event_time::date = ${today}::date
        AND ce.event_type = 'clock_in'
    `,
    sql`
      SELECT (e.first_name || ' ' || e.last_name) AS employee_name,
        s.streak_type, s.current_days
      FROM workforce_employee_streaks s
      JOIN workforce_employees e ON e.id = s.employee_id
      WHERE s.tenant_id = ${tenantId} AND s.current_days >= 7
      ORDER BY s.current_days DESC LIMIT 5
    `,
    sql`
      SELECT
        COALESCE(SUM(CASE WHEN points > 0 THEN points END), 0)::int AS earned_window,
        COALESCE(SUM(CASE WHEN points < 0 THEN -points END), 0)::int AS redeemed_window,
        (SELECT COUNT(*)::int FROM workforce_incentive_redemptions
          WHERE tenant_id = ${tenantId} AND status = 'pending') AS pending_redemptions
      FROM workforce_incentive_ledger
      WHERE tenant_id = ${tenantId} AND created_at >= ${since}
    `.catch(() => [{ earned_window: 0, redeemed_window: 0, pending_redemptions: 0 }]),
  ]);
  return {
    window_days: days,
    briefings: (briefingRows as any)[0],
    incidents: (incidentRows as any)[0],
    cases: (caseRows as any)[0],
    goals: (goalRows as any)[0],
    attendance_today: (attendanceRows as any)[0],
    top_streaks: streakRows,
    incentives: (incentiveRows as any)[0],
  };
}

export const WORKFORCE_TOOLS = [
  {
    name: 'workforce_briefing_status',
    description: 'Get today\'s briefing completion status — who has completed, who hasn\'t. Use when asked about briefing compliance, training completion, or who needs to complete their briefing.',
    module: 'workforce' as const,
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'Date to check (YYYY-MM-DD). Defaults to today.' },
      },
    },
    handler: async ({ ctx }: ToolArgs) => {
      const today = new Date().toISOString().split('T')[0];
      const tid = ctx.tenant.id;

      const results = await sql`
        SELECT e.first_name, e.last_name, e.employee_number,
          b.title AS briefing_title,
          bc.completed_at IS NOT NULL AS completed,
          bc.interaction_passed,
          bc.watch_pct
        FROM workforce_employees e
        CROSS JOIN workforce_briefings b
        LEFT JOIN workforce_briefing_completions bc
          ON bc.employee_id = e.id AND bc.briefing_id = b.id AND bc.tenant_id = e.tenant_id
        WHERE e.tenant_id = ${tid}
          AND e.employment_status = 'active'
          AND b.tenant_id = ${tid}
          AND b.status = 'published'
          AND (b.scheduled_date = ${today} OR b.briefing_type = 'recurring')
        ORDER BY bc.completed_at IS NULL DESC, e.last_name
      `;
      return results;
    },
  },
  {
    name: 'workforce_overtime_exposure',
    description: 'Show current overtime hours by employee this week. Use when asked about overtime, labor costs, or weekly hours.',
    module: 'workforce' as const,
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {},
    },
    handler: async ({ ctx }: ToolArgs) => {
      const tid = ctx.tenant.id;
      const weekStart = getMonday();

      const results = await sql`
        SELECT e.first_name, e.last_name, e.employee_number,
          ts.regular_hours, ts.overtime_hours, ts.total_hours,
          ts.ai_overtime_alert
        FROM workforce_timesheets ts
        JOIN workforce_employees e ON e.id = ts.employee_id AND e.tenant_id = ts.tenant_id
        WHERE ts.tenant_id = ${tid}
          AND ts.period_start >= ${weekStart}
        ORDER BY ts.overtime_hours DESC
      `;
      return results;
    },
  },
  {
    name: 'workforce_credential_expiry',
    description: 'List credentials expiring within the next N days. Use when asked about expiring licenses, certifications, or compliance.',
    module: 'workforce' as const,
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        days: { type: 'number', description: 'Number of days to look ahead. Default 30.' },
      },
    },
    handler: async ({ input, ctx }: ToolArgs) => {
      const days = (input.days as number) ?? 30;
      const tid = ctx.tenant.id;

      const results = await sql`
        SELECT c.credential_name, c.credential_type, c.expiry_date, c.status,
          e.first_name, e.last_name, e.employee_number,
          (c.expiry_date - CURRENT_DATE)::int AS days_until_expiry
        FROM workforce_credentials c
        JOIN workforce_employees e ON e.id = c.employee_id AND e.tenant_id = c.tenant_id
        WHERE c.tenant_id = ${tid}
          AND c.expiry_date IS NOT NULL
          AND c.expiry_date <= (CURRENT_DATE + (${days} || ' days')::interval)
          AND c.status != 'revoked'
        ORDER BY c.expiry_date ASC
      `;
      return results;
    },
  },
  {
    name: 'workforce_clock_status',
    description: 'Show who is currently clocked in, on break, or scheduled but not yet clocked in. Use when asked about attendance, who\'s on site, or who\'s late.',
    module: 'workforce' as const,
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {},
    },
    handler: async ({ ctx }: ToolArgs) => {
      const tid = ctx.tenant.id;
      const today = new Date().toISOString().split('T')[0];

      // Who's clocked in
      const clockedIn = await sql`
        SELECT DISTINCT ON (ce.employee_id)
          e.first_name, e.last_name, ce.event_type, ce.event_time,
          ce.geo_verified, ce.ai_anomaly_flag
        FROM workforce_clock_events ce
        JOIN workforce_employees e ON e.id = ce.employee_id AND e.tenant_id = ce.tenant_id
        WHERE ce.tenant_id = ${tid} AND ce.event_time::date = ${today}::date
        ORDER BY ce.employee_id, ce.event_time DESC
      `;

      // Who's scheduled but not clocked in
      const scheduledNotIn = await sql`
        SELECT e.first_name, e.last_name, s.start_time, s.end_time
        FROM workforce_schedules s
        JOIN workforce_employees e ON e.id = s.employee_id AND e.tenant_id = s.tenant_id
        WHERE s.tenant_id = ${tid}
          AND s.schedule_date = ${today}
          AND s.status IN ('published', 'confirmed')
          AND NOT EXISTS (
            SELECT 1 FROM workforce_clock_events ce
            WHERE ce.employee_id = s.employee_id AND ce.tenant_id = s.tenant_id
              AND ce.event_time::date = ${today}::date
              AND ce.event_type = 'clock_in'
          )
      `;

      return { clocked_in: clockedIn, scheduled_not_clocked_in: scheduledNotIn };
    },
  },
  {
    name: 'workforce_employee_lookup',
    description: 'Look up employee details by name or number. Use when asked about a specific employee.',
    module: 'workforce' as const,
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Employee name or number to search for' },
      },
      required: ['query'],
    },
    handler: async ({ input, ctx }: ToolArgs) => {
      const q = input.query as string;
      const tid = ctx.tenant.id;
      const pattern = `%${q}%`;

      const results = await sql`
        SELECT id, employee_number, first_name, last_name, preferred_name,
          email, phone, employment_type, employment_status, hire_date,
          pay_type, pay_rate, department_id, position_id
        FROM workforce_employees
        WHERE tenant_id = ${tid}
          AND (
            first_name ILIKE ${pattern}
            OR last_name ILIKE ${pattern}
            OR employee_number ILIKE ${pattern}
            OR preferred_name ILIKE ${pattern}
          )
        LIMIT 10
      `;
      return results;
    },
  },
  {
    name: 'workforce_time_off_summary',
    description: 'Summarize time off requests and PTO balances. Use when asked about time off, PTO, vacation days, or leave.',
    module: 'workforce' as const,
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        employee_id: { type: 'number', description: 'Optional: specific employee ID' },
      },
    },
    handler: async ({ input, ctx }: ToolArgs) => {
      const tid = ctx.tenant.id;

      if (input.employee_id) {
        const [requests, accruals] = await Promise.all([
          sql`SELECT leave_type, start_date, end_date, hours_requested, status
            FROM workforce_time_off_requests
            WHERE tenant_id = ${tid} AND employee_id = ${input.employee_id}
            ORDER BY start_date DESC LIMIT 10`,
          sql`SELECT accrual_type, balance_hours, accrued_ytd, used_ytd, max_balance
            FROM workforce_time_accruals
            WHERE tenant_id = ${tid} AND employee_id = ${input.employee_id}`,
        ]);
        return { requests, accruals };
      }

      // Summary across all employees
      const summary = await sql`
        SELECT
          COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
          COUNT(*) FILTER (WHERE status = 'approved')::int AS approved_total,
          COUNT(*) FILTER (WHERE status = 'denied')::int AS denied_total
        FROM workforce_time_off_requests WHERE tenant_id = ${tid}
      `;
      return summary;
    },
  },
  // ── World-class additions ─────────────────────────────────────────
  {
    name: 'workforce_crew_health',
    description: 'Pull a full crew-health snapshot for the last N days: briefing compliance, incidents, open cases, at-risk goals, who clocked in today, top streaks. Use when asked "what is happening on the crew", "how is the team doing", "weekly briefing on the crew".',
    module: 'workforce' as const,
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        days: { type: 'number', description: 'Window size in days. Default 7.' },
      },
    },
    handler: async ({ input, ctx }: ToolArgs) => {
      const days = (input.days as number) ?? 7;
      return crewHealthSnapshot(ctx.tenant.id, days);
    },
  },
  {
    name: 'workforce_case_lookup',
    description: 'List cases (observations, kudos, concerns, near-miss, coaching, disciplinary) for an employee or with a given status. Use when asked "what cases are open on X", "what kudos does Y have", "any concerns about Z".',
    module: 'workforce' as const,
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        employee_id: { type: 'number' },
        status: { type: 'string', enum: ['open', 'in_progress', 'resolved', 'closed', 'dismissed'] },
        case_type: { type: 'string' },
        overdue_only: { type: 'boolean' },
      },
    },
    handler: async ({ input, ctx }: ToolArgs) => {
      const tid = ctx.tenant.id;
      if (input.overdue_only) {
        return sql`SELECT c.*, (e.first_name || ' ' || e.last_name) AS employee_name
          FROM workforce_cases c JOIN workforce_employees e ON e.id = c.employee_id
          WHERE c.tenant_id = ${tid} AND c.status IN ('open','in_progress')
            AND c.due_date IS NOT NULL AND c.due_date < CURRENT_DATE
          ORDER BY c.due_date ASC LIMIT 25`;
      }
      if (input.employee_id) {
        return sql`SELECT * FROM workforce_cases
          WHERE tenant_id = ${tid} AND employee_id = ${input.employee_id}
          ORDER BY created_at DESC LIMIT 25`;
      }
      if (input.status && input.case_type) {
        return sql`SELECT c.*, (e.first_name || ' ' || e.last_name) AS employee_name
          FROM workforce_cases c JOIN workforce_employees e ON e.id = c.employee_id
          WHERE c.tenant_id = ${tid} AND c.status = ${input.status as string}
            AND c.case_type = ${input.case_type as string}
          ORDER BY c.created_at DESC LIMIT 25`;
      }
      if (input.status) {
        return sql`SELECT c.*, (e.first_name || ' ' || e.last_name) AS employee_name
          FROM workforce_cases c JOIN workforce_employees e ON e.id = c.employee_id
          WHERE c.tenant_id = ${tid} AND c.status = ${input.status as string}
          ORDER BY c.created_at DESC LIMIT 25`;
      }
      if (input.case_type) {
        return sql`SELECT c.*, (e.first_name || ' ' || e.last_name) AS employee_name
          FROM workforce_cases c JOIN workforce_employees e ON e.id = c.employee_id
          WHERE c.tenant_id = ${tid} AND c.case_type = ${input.case_type as string}
          ORDER BY c.created_at DESC LIMIT 25`;
      }
      return sql`SELECT c.*, (e.first_name || ' ' || e.last_name) AS employee_name
        FROM workforce_cases c JOIN workforce_employees e ON e.id = c.employee_id
        WHERE c.tenant_id = ${tid}
        ORDER BY c.created_at DESC LIMIT 25`;
    },
  },
  {
    name: 'workforce_goal_status',
    description: 'Show goal progress for an employee, or at-risk goals across the company. Use when asked about goals, OKRs, performance targets, or what is at risk.',
    module: 'workforce' as const,
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        employee_id: { type: 'number' },
        at_risk_only: { type: 'boolean' },
      },
    },
    handler: async ({ input, ctx }: ToolArgs) => {
      const tid = ctx.tenant.id;
      if (input.at_risk_only) {
        return sql`SELECT g.*, (e.first_name || ' ' || e.last_name) AS employee_name
          FROM workforce_employee_goals g JOIN workforce_employees e ON e.id = g.employee_id
          WHERE g.tenant_id = ${tid} AND g.status = 'at_risk'
          ORDER BY g.ai_risk_score DESC NULLS LAST LIMIT 25`;
      }
      if (input.employee_id) {
        return sql`SELECT * FROM workforce_employee_goals
          WHERE tenant_id = ${tid} AND employee_id = ${input.employee_id}
          ORDER BY target_date ASC`;
      }
      return sql`SELECT g.*, (e.first_name || ' ' || e.last_name) AS employee_name
        FROM workforce_employee_goals g JOIN workforce_employees e ON e.id = g.employee_id
        WHERE g.tenant_id = ${tid} AND g.status IN ('active','at_risk')
        ORDER BY g.target_date ASC LIMIT 25`;
    },
  },
  {
    name: 'workforce_knowledge_gaps',
    description: 'Identify which topics the fleet is weakest on and which employees need refresher training. Use when asked about training gaps, weak spots, who needs refresher, what topics to cover next.',
    module: 'workforce' as const,
    readOnly: true,
    input_schema: { type: 'object', properties: {} },
    handler: async ({ ctx }: ToolArgs) => {
      const tid = ctx.tenant.id;
      const [fleetWeak, individuals] = await Promise.all([
        sql`SELECT kt.slug, kt.label,
            COUNT(*) FILTER (WHERE tm.mastery_score < 0.5)::int AS employees_weak,
            COALESCE(AVG(tm.mastery_score), 0)::numeric(3,2) AS avg_mastery
          FROM workforce_knowledge_topics kt
          LEFT JOIN workforce_topic_mastery tm ON tm.topic_id = kt.id AND tm.tenant_id = ${tid}
          WHERE kt.tenant_id = ${tid}
          GROUP BY kt.id
          HAVING COUNT(*) FILTER (WHERE tm.mastery_score < 0.5) > 0
          ORDER BY employees_weak DESC LIMIT 10`,
        sql`SELECT (e.first_name || ' ' || e.last_name) AS employee_name,
            COUNT(*) FILTER (WHERE tm.next_review_due <= NOW())::int AS topics_due,
            COALESCE(AVG(tm.mastery_score), 0)::numeric(3,2) AS avg_mastery
          FROM workforce_employees e
          LEFT JOIN workforce_topic_mastery tm ON tm.employee_id = e.id
          WHERE e.tenant_id = ${tid} AND e.employment_status = 'active'
          GROUP BY e.id, e.first_name, e.last_name
          HAVING COUNT(*) FILTER (WHERE tm.next_review_due <= NOW()) > 0
          ORDER BY topics_due DESC LIMIT 10`,
      ]);
      return { fleet_weak_topics: fleetWeak, employees_with_due_topics: individuals };
    },
  },
  {
    name: 'workforce_incident_trend',
    description: 'Show safety incident trend by category and severity. Use when asked about safety performance, recent incidents, incident patterns.',
    module: 'workforce' as const,
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        days: { type: 'number', description: 'Window. Default 90.' },
      },
    },
    handler: async ({ input, ctx }: ToolArgs) => {
      const days = (input.days as number) ?? 90;
      const tid = ctx.tenant.id;
      const since = new Date(Date.now() - days * 86_400_000).toISOString();
      const [summary, byCategory, recent] = await Promise.all([
        sql`SELECT severity, COUNT(*)::int AS n
          FROM workforce_safety_incidents
          WHERE tenant_id = ${tid} AND occurred_at >= ${since}
          GROUP BY severity ORDER BY severity`,
        sql`SELECT category, COUNT(*)::int AS n
          FROM workforce_safety_incidents
          WHERE tenant_id = ${tid} AND occurred_at >= ${since}
          GROUP BY category ORDER BY n DESC`,
        sql`SELECT incident_number, occurred_at, severity, category, summary, status
          FROM workforce_safety_incidents
          WHERE tenant_id = ${tid} AND occurred_at >= ${since}
          ORDER BY occurred_at DESC LIMIT 10`,
      ]);
      return { window_days: days, by_severity: summary, by_category: byCategory, recent };
    },
  },
  {
    name: 'workforce_employee_full_profile',
    description: 'Full profile for one employee: briefing completion last 30 days, active cases, goals, recognition, coaching sessions, streaks, mastery. Use when a manager wants the complete picture before a 1:1 or review.',
    module: 'workforce' as const,
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        employee_id: { type: 'number' },
      },
      required: ['employee_id'],
    },
    handler: async ({ input, ctx }: ToolArgs) => {
      const tid = ctx.tenant.id;
      const empId = input.employee_id as number;
      const [emp, briefings, cases, goals, coaching, recognition, streaks, mastery] = await Promise.all([
        sql`SELECT id, first_name, last_name, employee_number, position_id, department_id, hire_date
          FROM workforce_employees WHERE tenant_id = ${tid} AND id = ${empId} LIMIT 1`,
        sql`SELECT COUNT(*) FILTER (WHERE bc.interaction_passed = true)::int AS passed,
            COUNT(*) FILTER (WHERE bc.completed_at IS NULL)::int AS missed,
            COUNT(*)::int AS total
          FROM workforce_briefings b
          LEFT JOIN workforce_briefing_completions bc
            ON bc.briefing_id = b.id AND bc.employee_id = ${empId} AND bc.tenant_id = b.tenant_id
          WHERE b.tenant_id = ${tid} AND b.status = 'published'
            AND b.scheduled_date >= CURRENT_DATE - INTERVAL '30 days'`,
        sql`SELECT id, case_type, severity, title, status, created_at
          FROM workforce_cases WHERE tenant_id = ${tid} AND employee_id = ${empId}
          ORDER BY created_at DESC LIMIT 10`,
        sql`SELECT id, title, status, progress_pct, ai_risk_score, target_date
          FROM workforce_employee_goals WHERE tenant_id = ${tid} AND employee_id = ${empId}
          ORDER BY target_date ASC LIMIT 10`,
        sql`SELECT id, session_date, session_type, ai_summary
          FROM workforce_coaching_sessions
          WHERE tenant_id = ${tid} AND employee_id = ${empId}
          ORDER BY session_date DESC LIMIT 5`,
        sql`SELECT recognition_type, title, message, created_at
          FROM workforce_recognition WHERE tenant_id = ${tid} AND to_employee_id = ${empId}
          ORDER BY created_at DESC LIMIT 5`,
        sql`SELECT streak_type, current_days, longest_days
          FROM workforce_employee_streaks WHERE tenant_id = ${tid} AND employee_id = ${empId}`,
        sql`SELECT kt.slug, kt.label, tm.mastery_score, tm.next_review_due
          FROM workforce_topic_mastery tm
          JOIN workforce_knowledge_topics kt ON kt.id = tm.topic_id
          WHERE tm.tenant_id = ${tid} AND tm.employee_id = ${empId}
          ORDER BY tm.mastery_score ASC LIMIT 10`,
      ]);
      return {
        employee: (emp as any)[0],
        briefings_last_30d: (briefings as any)[0],
        cases,
        goals,
        recent_coaching: coaching,
        recent_recognition: recognition,
        streaks,
        knowledge: mastery,
      };
    },
  },
  {
    name: 'workforce_open_case',
    description: 'Open a new case (observation, kudos, concern, near-miss, coaching, disciplinary) for an employee. Write tool — requires approval.',
    module: 'workforce' as const,
    readOnly: false,
    input_schema: {
      type: 'object',
      properties: {
        employee_id: { type: 'number' },
        case_type: { type: 'string', enum: ['observation', 'kudos', 'concern', 'near_miss', 'disciplinary', 'coaching'] },
        title: { type: 'string' },
        description: { type: 'string' },
        severity: { type: 'string', enum: ['info', 'low', 'med', 'high', 'critical'] },
        assigned_to: { type: 'number' },
        due_date: { type: 'string' },
      },
      required: ['employee_id', 'case_type', 'title', 'description'],
    },
    handler: async ({ input, ctx }: ToolArgs) => {
      const { createCase } = await import('./cases');
      return createCase(ctx.tenant.id, {
        employee_id: input.employee_id as number,
        case_type: input.case_type as 'observation' | 'kudos' | 'concern' | 'near_miss' | 'disciplinary' | 'coaching',
        title: input.title as string,
        description: input.description as string,
        severity: input.severity as 'info' | 'low' | 'med' | 'high' | 'critical' | undefined,
        assigned_to: input.assigned_to as number | undefined,
        due_date: input.due_date as string | undefined,
        ai_suggest: true,
      });
    },
  },
  {
    name: 'workforce_give_kudos',
    description: 'Publicly recognize an employee on the recognition wall. Write tool — requires approval.',
    module: 'workforce' as const,
    readOnly: false,
    input_schema: {
      type: 'object',
      properties: {
        to_employee_id: { type: 'number' },
        message: { type: 'string' },
        value: { type: 'string', description: 'Company value tag (optional)' },
      },
      required: ['to_employee_id', 'message'],
    },
    handler: async ({ input, ctx }: ToolArgs) => {
      const { giveKudos } = await import('./recognition');
      return giveKudos(ctx.tenant.id, {
        to_employee_id: input.to_employee_id as number,
        message: input.message as string,
        value: input.value as string | undefined,
      });
    },
  },
  {
    name: 'workforce_incentive_balance',
    description: "Get an employee's current incentive-points balance and recent ledger entries. Use when asked about points, rewards balance, or incentive history for someone.",
    module: 'workforce' as const,
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        employee_id: { type: 'number' },
        limit: { type: 'number', description: 'Max ledger entries to return. Default 25.' },
      },
      required: ['employee_id'],
    },
    handler: async ({ input, ctx }: ToolArgs) => {
      const { getBalance, getLedger } = await import('./incentives');
      const empId = input.employee_id as number;
      const limit = (input.limit as number | undefined) ?? 25;
      const [balance, ledger] = await Promise.all([
        getBalance(ctx.tenant.id, empId),
        getLedger(ctx.tenant.id, empId, limit),
      ]);
      return { employee_id: empId, balance, ledger };
    },
  },
  {
    name: 'workforce_incentive_leaderboard',
    description: 'Show the incentive points leaderboard. Use when asked who is earning the most points, who is on top this month, or for an overview of incentive engagement.',
    module: 'workforce' as const,
    readOnly: true,
    input_schema: {
      type: 'object',
      properties: {
        period_days: { type: 'number', description: 'Window for "earned this period". Default 30.' },
        limit: { type: 'number', description: 'Max rows. Default 10.' },
      },
    },
    handler: async ({ input, ctx }: ToolArgs) => {
      const { getLeaderboard } = await import('./incentives');
      return getLeaderboard(ctx.tenant.id, {
        period_days: input.period_days as number | undefined,
        limit: input.limit as number | undefined,
      });
    },
  },
  {
    name: 'workforce_award_points',
    description: 'Award incentive points to an employee for something noteworthy (great call on a customer, helped a teammate, caught a safety issue). Write tool — requires approval. Use trigger="agent_award" when you (the AI) are awarding on your own judgment; "manager_award" when relaying a manager request.',
    module: 'workforce' as const,
    readOnly: false,
    input_schema: {
      type: 'object',
      properties: {
        employee_id: { type: 'number' },
        points: { type: 'number', description: 'Positive integer (negative = correction).' },
        reason: { type: 'string', description: 'Short explanation that shows on the ledger.' },
        trigger: { type: 'string', enum: ['manager_award', 'agent_award'], description: 'Default agent_award.' },
      },
      required: ['employee_id', 'points', 'reason'],
    },
    handler: async ({ input, ctx }: ToolArgs) => {
      const { awardPoints } = await import('./incentives');
      return awardPoints(ctx.tenant.id, {
        employee_id: input.employee_id as number,
        trigger: (input.trigger as 'manager_award' | 'agent_award' | undefined) ?? 'agent_award',
        points: input.points as number,
        reason: input.reason as string,
        awarded_by_kind: 'agent',
      });
    },
  },
  {
    name: 'workforce_incentive_sweep_no_incident',
    description: 'Run the weekly no-incident sweep — awards configured points to every active employee with zero serious safety incidents AND zero open disciplinary cases in the last 7 days. Idempotent per ISO week. Write tool — requires approval. Typically run Monday morning.',
    module: 'workforce' as const,
    readOnly: false,
    input_schema: { type: 'object', properties: {} },
    handler: async ({ ctx }: ToolArgs) => {
      const { sweepWeeklyNoIncident } = await import('./incentives');
      return sweepWeeklyNoIncident(ctx.tenant.id);
    },
  },
  {
    name: 'workforce_incentive_rewards_catalog',
    description: "List the active rewards catalog (what employees can redeem points for). Use when asked what's available, what someone can buy, or to discuss reward options.",
    module: 'workforce' as const,
    readOnly: true,
    input_schema: { type: 'object', properties: {} },
    handler: async ({ ctx }: ToolArgs) => {
      const { listRewards } = await import('./incentives');
      return listRewards(ctx.tenant.id, { active_only: true });
    },
  },
  {
    name: 'workforce_incentive_pending_redemptions',
    description: 'List incentive redemption requests waiting for admin approval. Use when asked what redemptions are pending, who is waiting on a reward, or to clear the queue.',
    module: 'workforce' as const,
    readOnly: true,
    input_schema: { type: 'object', properties: {} },
    handler: async ({ ctx }: ToolArgs) => {
      const { listRedemptions } = await import('./incentives');
      return listRedemptions(ctx.tenant.id, { status: 'pending', limit: 50 });
    },
  },
  {
    name: 'workforce_incentive_decide_redemption',
    description: 'Approve, reject, or mark-fulfilled a pending redemption. Approve debits the employee\'s points and locks in the reward; reject sends it back. Write tool — requires approval.',
    module: 'workforce' as const,
    readOnly: false,
    input_schema: {
      type: 'object',
      properties: {
        redemption_id: { type: 'number' },
        action: { type: 'string', enum: ['approve', 'reject', 'fulfill'] },
        decided_by_employee_id: { type: 'number', description: 'Admin/manager employee id making the call.' },
        notes: { type: 'string' },
      },
      required: ['redemption_id', 'action', 'decided_by_employee_id'],
    },
    handler: async ({ input, ctx }: ToolArgs) => {
      const { approveRedemption, rejectRedemption, markRedemptionFulfilled } = await import('./incentives');
      const rid = input.redemption_id as number;
      const by = input.decided_by_employee_id as number;
      const action = input.action as 'approve' | 'reject' | 'fulfill';
      if (action === 'approve') return approveRedemption(ctx.tenant.id, rid, by);
      if (action === 'reject') return rejectRedemption(ctx.tenant.id, rid, by, input.notes as string | undefined);
      return markRedemptionFulfilled(ctx.tenant.id, rid);
    },
  },
  {
    name: 'workforce_incentive_configure_rule',
    description: 'Create or update an incentive rule (e.g. bump on-time daily points from 5 to 8). Write tool — requires approval. Trigger types: on_time_clock_in, briefing_on_time, no_incident_week, no_case_month, kudos_received, kudos_given, manager_award, agent_award, streak_milestone.',
    module: 'workforce' as const,
    readOnly: false,
    input_schema: {
      type: 'object',
      properties: {
        rule_code: { type: 'string', description: 'Unique slug per tenant.' },
        trigger_type: { type: 'string' },
        label: { type: 'string' },
        points: { type: 'number' },
        cooldown_sec: { type: 'number', description: 'Seconds between two awards for the same employee+rule.' },
        active: { type: 'boolean' },
      },
      required: ['rule_code', 'trigger_type', 'label', 'points'],
    },
    handler: async ({ input, ctx }: ToolArgs) => {
      const { upsertRule } = await import('./incentives');
      return upsertRule(ctx.tenant.id, {
        rule_code: input.rule_code as string,
        trigger_type: input.trigger_type as
          | 'on_time_clock_in' | 'briefing_on_time' | 'no_incident_week' | 'no_case_month'
          | 'kudos_received' | 'kudos_given' | 'manager_award' | 'agent_award' | 'streak_milestone',
        label: input.label as string,
        points: input.points as number,
        cooldown_sec: input.cooldown_sec as number | undefined,
        active: input.active as boolean | undefined,
      });
    },
  },
];

function getMonday(): string {
  const d = new Date();
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  return new Date(d.setDate(diff)).toISOString().split('T')[0];
}
