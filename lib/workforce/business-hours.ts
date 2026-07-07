// Business hours — per-tenant operating hours that drive the auto-schedule
// fill and the Saturday-specific default in the admin scheduling UI.
//
// CLS canonical hours (see [[business-hours]] memory): Mon–Fri 6:30a–4:30p
// (ops start 6:30, public 7:30–4:30); Sat 7:30a–11:00a (public, opt-in);
// Sun closed.

import { sql } from '@/lib/db';

export interface BusinessHours {
  tenant_id: string;
  weekday_start: string;     // HH:MM:SS, tenant-local
  weekday_end: string;
  saturday_start: string;
  saturday_end: string;
  auto_schedule_weekdays: boolean;
  weeks_ahead: number;
}

const DEFAULTS = {
  weekday_start: '06:30:00',
  weekday_end: '16:30:00',
  saturday_start: '07:30:00',
  saturday_end: '11:00:00',
  auto_schedule_weekdays: true,
  weeks_ahead: 8,
};

/**
 * Returns the tenant's operating hours, falling back to CLS canonical defaults
 * if no row exists (e.g., migration 051 not yet applied on this tenant).
 */
export async function getBusinessHours(tenantId: string): Promise<BusinessHours> {
  try {
    const rows = (await sql`
      SELECT tenant_id,
             weekday_start::text   AS weekday_start,
             weekday_end::text     AS weekday_end,
             saturday_start::text  AS saturday_start,
             saturday_end::text    AS saturday_end,
             auto_schedule_weekdays,
             weeks_ahead
      FROM workforce_business_hours
      WHERE tenant_id = ${tenantId}
      LIMIT 1
    `) as unknown as Array<BusinessHours>;
    if (rows[0]) return rows[0];
  } catch (err) {
    console.warn('[business-hours] table missing, using defaults:', err);
  }
  return { tenant_id: tenantId, ...DEFAULTS };
}

/**
 * Ensure every active employee has a published Mon–Fri shift for the next
 * `weeks_ahead` weeks. Idempotent — only inserts where no shift exists for
 * that (employee, date). Does NOT touch Saturday/Sunday, draft shifts, or
 * any admin-overridden cells.
 *
 * Returns the count of rows created. Safe to call repeatedly.
 */
export async function ensureAutoSchedule(tenantId: string): Promise<{ created: number; skipped_reason?: string }> {
  // Self-heal in case migration 057 hasn't been applied yet — the
  // COALESCE below references default_start_time / default_end_time.
  try {
    await sql`ALTER TABLE workforce_employees ADD COLUMN IF NOT EXISTS default_start_time TIME`;
    await sql`ALTER TABLE workforce_employees ADD COLUMN IF NOT EXISTS default_end_time TIME`;
  } catch {
    /* ignore — INSERT below will surface a clearer error if needed */
  }
  const hours = await getBusinessHours(tenantId);
  if (!hours.auto_schedule_weekdays) {
    return { created: 0, skipped_reason: 'auto_schedule_weekdays=false' };
  }

  // Single batched INSERT: cross-join active employees × next N weekdays,
  // filtering out any date that already has a shift for that employee.
  // EXTRACT(DOW): 0=Sun, 1=Mon, ..., 6=Sat. Mon–Fri = 1..5.
  const horizonDays = hours.weeks_ahead * 7;

  const result = (await sql`
    INSERT INTO workforce_schedules
      (tenant_id, employee_id, schedule_date, start_time, end_time, position_id, status, published_at)
    SELECT
      ${tenantId}::uuid,
      e.id,
      d::date,
      COALESCE(e.default_start_time, ${hours.weekday_start}::time),
      COALESCE(e.default_end_time,   ${hours.weekday_end}::time),
      e.position_id,
      'published',
      NOW()
    FROM workforce_employees e
    CROSS JOIN generate_series(
      CURRENT_DATE,
      CURRENT_DATE + (${horizonDays} || ' days')::interval,
      '1 day'::interval
    ) AS d
    WHERE e.tenant_id = ${tenantId}
      AND e.employment_status = 'active'
      AND EXTRACT(DOW FROM d) BETWEEN 1 AND 5
      AND NOT EXISTS (
        SELECT 1 FROM workforce_schedules s
        WHERE s.tenant_id = ${tenantId}
          AND s.employee_id = e.id
          AND s.schedule_date = d::date
      )
      AND NOT EXISTS (
        -- Skip full-close holidays. Early-close / holiday-hours days still
        -- auto-fill at default times; admin can edit those individually.
        SELECT 1 FROM workforce_closures c
        WHERE c.tenant_id = ${tenantId}
          AND c.closure_date = d::date
          AND c.closure_type = 'full_close'
      )
    RETURNING id
  `) as unknown as Array<{ id: number }>;

  return { created: result.length };
}

/**
 * Update tenant business hours. Creates the row on first save.
 */
export async function setBusinessHours(
  tenantId: string,
  patch: Partial<Omit<BusinessHours, 'tenant_id'>>,
): Promise<BusinessHours> {
  const current = await getBusinessHours(tenantId);
  const next = { ...current, ...patch };

  await sql`
    INSERT INTO workforce_business_hours
      (tenant_id, weekday_start, weekday_end, saturday_start, saturday_end,
       auto_schedule_weekdays, weeks_ahead, updated_at)
    VALUES
      (${tenantId}::uuid,
       ${next.weekday_start}::time, ${next.weekday_end}::time,
       ${next.saturday_start}::time, ${next.saturday_end}::time,
       ${next.auto_schedule_weekdays}, ${next.weeks_ahead}, NOW())
    ON CONFLICT (tenant_id) DO UPDATE SET
       weekday_start          = EXCLUDED.weekday_start,
       weekday_end            = EXCLUDED.weekday_end,
       saturday_start         = EXCLUDED.saturday_start,
       saturday_end           = EXCLUDED.saturday_end,
       auto_schedule_weekdays = EXCLUDED.auto_schedule_weekdays,
       weeks_ahead            = EXCLUDED.weeks_ahead,
       updated_at             = NOW()
  `;
  return next;
}
