// Per-tenant filter for schedule-related SMS notifications.
//
// Default (no row) = the historical behavior: text everyone on every event.
// The schedule page surfaces a gear popover that lets admins narrow this
// down by day-of-week, department, and individual employee, plus toggle
// per-event notifications.

import { sql } from '@/lib/db';

export interface ScheduleSmsSettings {
  // ISO day-of-week numbers — 1=Mon ... 7=Sun. null = all days allowed.
  daysOfWeek: number[] | null;
  // Department IDs to notify. null = all departments.
  departmentIds: number[] | null;
  // Employee IDs to notify. null = no employee-level restriction.
  employeeIds: number[] | null;
  onPublish: boolean;
  onUpdate: boolean;
  onCancel: boolean;
}

export const DEFAULT_SCHEDULE_SMS_SETTINGS: ScheduleSmsSettings = {
  daysOfWeek: null,
  departmentIds: null,
  employeeIds: null,
  onPublish: true,
  onUpdate: true,
  onCancel: true,
};

interface DbRow {
  days_of_week: number[] | null;
  department_ids: number[] | null;
  employee_ids: number[] | null;
  on_publish: boolean;
  on_update: boolean;
  on_cancel: boolean;
}

export async function getScheduleSmsSettings(tenantId: string): Promise<ScheduleSmsSettings> {
  const rows = (await sql`
    SELECT days_of_week, department_ids, employee_ids, on_publish, on_update, on_cancel
    FROM workforce_schedule_sms_settings
    WHERE tenant_id = ${tenantId}
    LIMIT 1
  `) as DbRow[];
  const r = rows[0];
  if (!r) return DEFAULT_SCHEDULE_SMS_SETTINGS;
  return {
    daysOfWeek: r.days_of_week ?? null,
    departmentIds: r.department_ids ?? null,
    employeeIds: r.employee_ids ?? null,
    onPublish: r.on_publish,
    onUpdate: r.on_update,
    onCancel: r.on_cancel,
  };
}

export async function upsertScheduleSmsSettings(
  tenantId: string,
  settings: ScheduleSmsSettings,
  userId: number | null,
): Promise<void> {
  await sql`
    INSERT INTO workforce_schedule_sms_settings
      (tenant_id, days_of_week, department_ids, employee_ids, on_publish, on_update, on_cancel, updated_by)
    VALUES
      (${tenantId}, ${settings.daysOfWeek}, ${settings.departmentIds}, ${settings.employeeIds},
       ${settings.onPublish}, ${settings.onUpdate}, ${settings.onCancel}, ${userId})
    ON CONFLICT (tenant_id) DO UPDATE SET
      days_of_week   = EXCLUDED.days_of_week,
      department_ids = EXCLUDED.department_ids,
      employee_ids   = EXCLUDED.employee_ids,
      on_publish     = EXCLUDED.on_publish,
      on_update      = EXCLUDED.on_update,
      on_cancel      = EXCLUDED.on_cancel,
      updated_by     = EXCLUDED.updated_by,
      updated_at     = NOW()
  `;
}

// Decide whether a given schedule row should trigger an SMS for the
// requested event. Returns false fast so the caller can skip the notify
// call entirely (in-app notifications still fire upstream of this gate).
export function shouldNotifyForSchedule(
  settings: ScheduleSmsSettings,
  event: 'publish' | 'update' | 'cancel',
  scheduleDate: string,
  employeeDepartmentId: number | null,
  employeeId: number | null = null,
): boolean {
  if (event === 'publish' && !settings.onPublish) return false;
  if (event === 'update'  && !settings.onUpdate)  return false;
  if (event === 'cancel'  && !settings.onCancel)  return false;

  if (settings.daysOfWeek && settings.daysOfWeek.length > 0) {
    // JS getUTCDay: Sun=0..Sat=6 → convert to ISO Mon=1..Sun=7
    const jsDay = new Date(`${scheduleDate}T12:00:00Z`).getUTCDay();
    const iso = jsDay === 0 ? 7 : jsDay;
    if (!settings.daysOfWeek.includes(iso)) return false;
  }

  if (settings.departmentIds && settings.departmentIds.length > 0) {
    if (employeeDepartmentId == null) return false;
    if (!settings.departmentIds.includes(employeeDepartmentId)) return false;
  }

  if (settings.employeeIds && settings.employeeIds.length > 0) {
    if (employeeId == null) return false;
    if (!settings.employeeIds.includes(employeeId)) return false;
  }

  return true;
}
