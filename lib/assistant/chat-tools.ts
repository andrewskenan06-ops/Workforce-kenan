// Tool definitions + tenant-scoped handlers for the AI chat assistant.
//
// Read tools surface schedule + roster + PTO data. Write tools let an admin
// approve/deny PTO, create/edit/cancel schedule shifts. Every tool is scoped
// server-side to ctx.tenantId — Claude never picks the tenant.

import { sql } from '@/lib/db';
import {
  createSchedule,
  updateSchedule,
  cancelSchedule,
} from '@/lib/workforce/schedules';
import {
  getPendingTimeOffRequests,
  getApprovedOverlapForRange,
  approveTimeOff,
  denyTimeOff,
} from '@/lib/workforce/time-off';

export interface ToolContext {
  tenantId: string;
  /** Tenant-local IANA timezone. Defaults to America/New_York. */
  timezone?: string;
  /** Workforce employee id of the signed-in admin (reviewer/created_by). */
  adminEmployeeId?: number;
  /** Fallback when the admin has no employee record. */
  userId?: number;
}

// Anthropic tool definition (raw JSON, matches /v1/messages tools[] shape).
export const CHAT_TOOLS = [
  {
    name: 'list_workforce_schedules',
    description:
      'List scheduled shifts in a date range. Returns each shift with the employee name, date, start/end times, location, and status (draft/published/confirmed/cancelled). Use this when asked who is working a particular day, suggesting fills for an open shift, or comparing coverage across days.',
    input_schema: {
      type: 'object',
      properties: {
        start_date: { type: 'string', description: 'YYYY-MM-DD, inclusive. Tenant-local date.' },
        end_date:   { type: 'string', description: 'YYYY-MM-DD, inclusive. Tenant-local date.' },
        employee_id: { type: 'integer', description: 'Optional. Filter to one employee.' },
        statuses: {
          type: 'array',
          items: { type: 'string', enum: ['draft', 'published', 'confirmed', 'cancelled'] },
          description: 'Optional. Defaults to ["published","confirmed"] (i.e. real shifts only).',
        },
      },
      required: ['start_date', 'end_date'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_employees',
    description:
      'List employees with department, position, employment status, and current PTO balance. Use to see who is on staff before suggesting a schedule, or to look up a specific person.',
    input_schema: {
      type: 'object',
      properties: {
        department: { type: 'string', description: 'Optional department name substring (case-insensitive).' },
        active_only: { type: 'boolean', description: 'Default true. When true, returns only employment_status = active.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'list_pending_time_off',
    description:
      'List all pending PTO requests awaiting admin review. Returns request_id, employee name + id, leave_type, start/end dates, hours_requested, reason, and any other-employee overlaps that are already approved off in the same window.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'approve_time_off',
    description:
      'Approve a pending PTO request. Deducts hours from the employee\'s accrual bucket. If approving this would put more than one employee off on overlapping dates, the call fails with coverage_conflict — re-call with coverage_confirmed=true after confirming with the user that they\'re OK with the overlap.',
    input_schema: {
      type: 'object',
      properties: {
        request_id: { type: 'integer', description: 'PTO request id (from list_pending_time_off).' },
        notes: { type: 'string', description: 'Optional reviewer note shown to the employee.' },
        coverage_confirmed: { type: 'boolean', description: 'Set true to override a coverage overlap conflict.' },
      },
      required: ['request_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'deny_time_off',
    description: 'Deny a pending PTO request. Notes are surfaced to the employee.',
    input_schema: {
      type: 'object',
      properties: {
        request_id: { type: 'integer' },
        notes: { type: 'string', description: 'Reason shown to the employee.' },
      },
      required: ['request_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'create_schedule_shift',
    description:
      'Create a new scheduled shift for an employee. Created in `draft` status — call publish_week from the UI when the admin is ready. Times are 24-hour HH:MM in tenant-local time.',
    input_schema: {
      type: 'object',
      properties: {
        employee_id: { type: 'integer' },
        schedule_date: { type: 'string', description: 'YYYY-MM-DD' },
        start_time: { type: 'string', description: 'HH:MM (24h)' },
        end_time: { type: 'string', description: 'HH:MM (24h)' },
        break_minutes: { type: 'integer' },
        position_id: { type: 'integer' },
        location_id: { type: 'integer' },
        notes: { type: 'string' },
      },
      required: ['employee_id', 'schedule_date', 'start_time', 'end_time'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_schedule_shift',
    description:
      'Edit an existing shift\'s date, start, end, or break. Use schedule_id from list_workforce_schedules. Editing clears the employee\'s prior confirmation since they need to re-acknowledge the new times.',
    input_schema: {
      type: 'object',
      properties: {
        schedule_id: { type: 'integer' },
        schedule_date: { type: 'string', description: 'YYYY-MM-DD' },
        start_time: { type: 'string', description: 'HH:MM (24h)' },
        end_time: { type: 'string', description: 'HH:MM (24h)' },
        break_minutes: { type: 'integer' },
      },
      required: ['schedule_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'cancel_schedule_shift',
    description: 'Cancel/remove a scheduled shift by schedule_id. Use this when an admin says "drop", "remove", "cancel" a shift.',
    input_schema: {
      type: 'object',
      properties: { schedule_id: { type: 'integer' } },
      required: ['schedule_id'],
      additionalProperties: false,
    },
  },
] as const;

// ── Handlers ─────────────────────────────────────────────────────────

interface ListSchedulesInput {
  start_date: string;
  end_date: string;
  employee_id?: number;
  statuses?: string[];
}

async function listWorkforceSchedules(input: ListSchedulesInput, ctx: ToolContext) {
  const statuses = input.statuses && input.statuses.length > 0
    ? input.statuses
    : ['published', 'confirmed'];

  const employeeFilter = input.employee_id ?? null;

  const rows = (await sql`
    SELECT s.id, s.schedule_date, s.start_time, s.end_time, s.status, s.confirmed_by_emp,
           s.employee_id,
           e.first_name, e.last_name, e.preferred_name, e.employee_number,
           l.name AS location_name,
           p.title AS position_name
    FROM workforce_schedules s
    JOIN workforce_employees e ON e.id = s.employee_id AND e.tenant_id = s.tenant_id
    LEFT JOIN locations l ON l.id = s.location_id
    LEFT JOIN workforce_positions p ON p.id = s.position_id
    WHERE s.tenant_id = ${ctx.tenantId}
      AND s.schedule_date >= ${input.start_date}::date
      AND s.schedule_date <= ${input.end_date}::date
      AND s.status = ANY(${statuses}::text[])
      AND (${employeeFilter}::integer IS NULL OR s.employee_id = ${employeeFilter}::integer)
    ORDER BY s.schedule_date ASC, s.start_time ASC, e.last_name ASC
    LIMIT 500
  `) as Array<{
    id: number;
    schedule_date: string;
    start_time: string;
    end_time: string;
    status: string;
    confirmed_by_emp: boolean;
    employee_id: number;
    first_name: string;
    last_name: string;
    preferred_name: string | null;
    employee_number: string;
    location_name: string | null;
    position_name: string | null;
  }>;

  return {
    count: rows.length,
    shifts: rows.map((r) => ({
      schedule_id: r.id,
      date: r.schedule_date,
      start_time: r.start_time,
      end_time: r.end_time,
      employee_id: r.employee_id,
      employee_name: r.preferred_name || `${r.first_name} ${r.last_name}`,
      employee_number: r.employee_number,
      position: r.position_name,
      location: r.location_name,
      status: r.status,
      employee_confirmed: r.confirmed_by_emp,
    })),
  };
}

interface ListEmployeesInput {
  department?: string;
  active_only?: boolean;
}

async function listEmployees(input: ListEmployeesInput, ctx: ToolContext) {
  const activeOnly = input.active_only !== false;
  const deptFilter = input.department?.trim() ? `%${input.department.trim()}%` : null;

  const rows = (await sql`
    SELECT e.id, e.employee_number, e.first_name, e.last_name, e.preferred_name,
           e.employment_status, e.employment_type, e.hire_date,
           d.name AS department_name,
           p.title AS position_name,
           COALESCE(SUM(a.balance_hours), 0)::numeric AS pto_balance_hours
    FROM workforce_employees e
    LEFT JOIN workforce_departments d ON d.id = e.department_id
    LEFT JOIN workforce_positions   p ON p.id = e.position_id
    LEFT JOIN workforce_time_accruals a
      ON a.employee_id = e.id AND a.tenant_id = e.tenant_id
    WHERE e.tenant_id = ${ctx.tenantId}
      AND (NOT ${activeOnly}::boolean OR e.employment_status = 'active')
      AND (${deptFilter}::text IS NULL OR d.name ILIKE ${deptFilter}::text)
    GROUP BY e.id, d.name, p.title
    ORDER BY e.last_name ASC, e.first_name ASC
    LIMIT 500
  `) as Array<{
    id: number;
    employee_number: string;
    first_name: string;
    last_name: string;
    preferred_name: string | null;
    employment_status: string;
    employment_type: string;
    hire_date: string;
    department_name: string | null;
    position_name: string | null;
    pto_balance_hours: string;
  }>;

  return {
    count: rows.length,
    employees: rows.map((r) => ({
      employee_id: r.id,
      employee_number: r.employee_number,
      name: r.preferred_name || `${r.first_name} ${r.last_name}`,
      department: r.department_name,
      position: r.position_name,
      employment_status: r.employment_status,
      employment_type: r.employment_type,
      hire_date: r.hire_date,
      pto_balance_hours: Number(r.pto_balance_hours),
    })),
  };
}

// ── Write tool handlers ──────────────────────────────────────────────

function reviewerId(ctx: ToolContext): number | null {
  return ctx.adminEmployeeId ?? ctx.userId ?? null;
}

async function listPendingTimeOff(ctx: ToolContext) {
  const pending = await getPendingTimeOffRequests(ctx.tenantId);

  // Surface other-employee overlaps so Claude can warn before approving.
  const withOverlaps = await Promise.all(
    pending.map(async (r) => {
      const ymd = (v: string | Date) =>
        v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
      const overlaps = await getApprovedOverlapForRange(
        ctx.tenantId,
        r.employee_id,
        ymd(r.start_date as unknown as string | Date),
        ymd(r.end_date as unknown as string | Date),
      ).catch(() => [] as unknown[]);
      const anyR = r as unknown as Record<string, unknown>;
      return {
        request_id: r.id,
        employee_id: r.employee_id,
        employee_name: `${anyR.employee_first_name ?? ''} ${anyR.employee_last_name ?? ''}`.trim(),
        leave_type: r.leave_type,
        start_date: r.start_date,
        end_date: r.end_date,
        hours_requested: r.hours_requested,
        reason: r.reason,
        created_at: r.created_at,
        approved_overlaps: overlaps,
      };
    }),
  );

  return { count: withOverlaps.length, pending: withOverlaps };
}

async function approveTimeOffTool(
  input: { request_id: number; notes?: string; coverage_confirmed?: boolean },
  ctx: ToolContext,
) {
  const rid = reviewerId(ctx);
  if (rid == null) return { error: 'No reviewer context — cannot approve.' };

  // Look up the request to coverage-check overlapping approved PTO first.
  const reqRows = (await sql`
    SELECT employee_id, start_date, end_date
    FROM workforce_time_off_requests
    WHERE tenant_id = ${ctx.tenantId} AND id = ${input.request_id} AND status = 'pending'
    LIMIT 1
  `) as Array<{ employee_id: number; start_date: string | Date; end_date: string | Date }>;
  const r = reqRows[0];
  if (!r) return { error: 'Request not found or already processed.' };

  if (!input.coverage_confirmed) {
    const ymd = (v: string | Date) =>
      v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
    const overlaps = await getApprovedOverlapForRange(
      ctx.tenantId,
      r.employee_id,
      ymd(r.start_date),
      ymd(r.end_date),
    );
    if (overlaps.length > 0) {
      return {
        error: 'coverage_conflict',
        message: 'Other employees are already approved off during these dates. Confirm with the user, then re-call approve_time_off with coverage_confirmed=true.',
        overlaps,
      };
    }
  }

  const result = await approveTimeOff(ctx.tenantId, input.request_id, rid, input.notes);
  if (!result) return { error: 'Approve failed — request may have been processed concurrently.' };
  return { success: true, request: result };
}

async function denyTimeOffTool(
  input: { request_id: number; notes?: string },
  ctx: ToolContext,
) {
  const rid = reviewerId(ctx);
  if (rid == null) return { error: 'No reviewer context — cannot deny.' };
  const result = await denyTimeOff(ctx.tenantId, input.request_id, rid, input.notes);
  if (!result) return { error: 'Deny failed — request not found or already processed.' };
  return { success: true, request: result };
}

interface CreateShiftInput {
  employee_id: number;
  schedule_date: string;
  start_time: string;
  end_time: string;
  break_minutes?: number;
  position_id?: number;
  location_id?: number;
  notes?: string;
}

async function createShiftTool(input: CreateShiftInput, ctx: ToolContext) {
  const schedule = await createSchedule(ctx.tenantId, {
    ...input,
    created_by: ctx.adminEmployeeId,
  });
  return { success: true, schedule };
}

interface UpdateShiftInput {
  schedule_id: number;
  schedule_date?: string;
  start_time?: string;
  end_time?: string;
  break_minutes?: number;
}

async function updateShiftTool(input: UpdateShiftInput, ctx: ToolContext) {
  const { schedule_id, ...patch } = input;
  const schedule = await updateSchedule(ctx.tenantId, schedule_id, patch);
  if (!schedule) return { error: 'Schedule not found.' };
  return { success: true, schedule };
}

async function cancelShiftTool(input: { schedule_id: number }, ctx: ToolContext) {
  const schedule = await cancelSchedule(ctx.tenantId, input.schedule_id);
  if (!schedule) return { error: 'Schedule not found.' };
  return { success: true, schedule };
}

// ── Public dispatch ─────────────────────────────────────────────────

export async function runChatTool(
  name: string,
  input: Record<string, unknown>,
  ctx: ToolContext,
): Promise<unknown> {
  switch (name) {
    case 'list_workforce_schedules':
      return listWorkforceSchedules(input as unknown as ListSchedulesInput, ctx);
    case 'list_employees':
      return listEmployees(input as unknown as ListEmployeesInput, ctx);
    case 'list_pending_time_off':
      return listPendingTimeOff(ctx);
    case 'approve_time_off':
      return approveTimeOffTool(input as unknown as { request_id: number; notes?: string; coverage_confirmed?: boolean }, ctx);
    case 'deny_time_off':
      return denyTimeOffTool(input as unknown as { request_id: number; notes?: string }, ctx);
    case 'create_schedule_shift':
      return createShiftTool(input as unknown as CreateShiftInput, ctx);
    case 'update_schedule_shift':
      return updateShiftTool(input as unknown as UpdateShiftInput, ctx);
    case 'cancel_schedule_shift':
      return cancelShiftTool(input as unknown as { schedule_id: number }, ctx);
    default:
      return { error: `Unknown tool: ${name}` };
  }
}
