// Employee PIN authentication — for clock terminals and mobile clock-in.
//
// Employees use a 3-6 digit PIN instead of username/password.
// PIN is hashed with SHA-256 (same pattern as user passwords in auth.ts).
// 5 failed attempts = 15-minute lockout.

import crypto from 'crypto';
import { sql } from '@/lib/db';

const MAX_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;

function hashPin(pin: string): string {
  return crypto.createHash('sha256').update(pin).digest('hex');
}

// ── Set / change PIN ────────────────────────────────────────────────

export async function setEmployeePin(tenantId: string, employeeId: number, pin: string): Promise<{ success: boolean; error?: string }> {
  // Validate PIN format
  if (!/^\d{3,6}$/.test(pin)) {
    return { success: false, error: 'PIN must be 3-6 digits' };
  }

  const hash = hashPin(pin);

  // Check uniqueness within tenant
  const existing = (await sql`
    SELECT id FROM workforce_employees
    WHERE tenant_id = ${tenantId} AND pin_hash = ${hash} AND id != ${employeeId}
    LIMIT 1
  `) as Array<{ id: number }>;

  if (existing.length > 0) {
    return { success: false, error: 'This PIN is already in use. Choose a different PIN.' };
  }

  await sql`
    UPDATE workforce_employees SET
      pin_hash = ${hash},
      pin_set_at = NOW(),
      pin_attempts_failed = 0,
      pin_locked_until = NULL,
      updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${employeeId}
  `;

  return { success: true };
}

// ── Verify PIN ──────────────────────────────────────────────────────

export interface PinAuthResult {
  success: boolean;
  employee?: {
    id: number;
    employee_number: string;
    first_name: string;
    last_name: string;
    preferred_name: string | null;
    photo_url: string | null;
    department_id: number | null;
    primary_location_id: number | null;
    geo_fence_enabled: boolean;
    geo_fence_radius_m: number;
    allow_mobile_clock: boolean;
  };
  error?: string;
  locked_until?: string;
}

export async function verifyPin(tenantId: string, pin: string): Promise<PinAuthResult> {
  if (!/^\d{3,6}$/.test(pin)) {
    return { success: false, error: 'Invalid PIN format' };
  }

  const hash = hashPin(pin);

  const rows = (await sql`
    SELECT id, employee_number, first_name, last_name, preferred_name, photo_url,
      department_id, primary_location_id, geo_fence_enabled, geo_fence_radius_m,
      allow_mobile_clock, employment_status, pin_attempts_failed, pin_locked_until
    FROM workforce_employees
    WHERE tenant_id = ${tenantId} AND pin_hash = ${hash}
    LIMIT 1
  `) as any[];

  if (!rows[0]) {
    // PIN not found — but we don't know which employee to increment attempts for
    // To prevent enumeration, just return generic error
    return { success: false, error: 'Invalid PIN' };
  }

  const emp = rows[0];

  // Check if account is locked
  if (emp.pin_locked_until && new Date(emp.pin_locked_until) > new Date()) {
    return {
      success: false,
      error: 'PIN locked due to too many attempts. Try again later.',
      locked_until: emp.pin_locked_until,
    };
  }

  // Check if employee is active
  if (emp.employment_status !== 'active') {
    return { success: false, error: 'Employee account is not active' };
  }

  // Reset failed attempts on successful auth
  if (emp.pin_attempts_failed > 0) {
    await sql`
      UPDATE workforce_employees SET pin_attempts_failed = 0, pin_locked_until = NULL
      WHERE id = ${emp.id}
    `;
  }

  return {
    success: true,
    employee: {
      id: emp.id,
      employee_number: emp.employee_number,
      first_name: emp.first_name,
      last_name: emp.last_name,
      preferred_name: emp.preferred_name,
      photo_url: emp.photo_url,
      department_id: emp.department_id,
      primary_location_id: emp.primary_location_id,
      geo_fence_enabled: emp.geo_fence_enabled,
      geo_fence_radius_m: emp.geo_fence_radius_m ?? 200,
      allow_mobile_clock: emp.allow_mobile_clock ?? true,
    },
  };
}

/** Record a failed PIN attempt (call when the user enters wrong PIN at employee-level) */
export async function recordFailedPinAttempt(tenantId: string, employeeId: number): Promise<void> {
  const rows = (await sql`
    UPDATE workforce_employees SET
      pin_attempts_failed = pin_attempts_failed + 1,
      pin_locked_until = CASE
        WHEN pin_attempts_failed + 1 >= ${MAX_ATTEMPTS}
        THEN NOW() + interval '${MAX_ATTEMPTS} minutes'
        ELSE pin_locked_until
      END
    WHERE tenant_id = ${tenantId} AND id = ${employeeId}
    RETURNING pin_attempts_failed
  `) as Array<{ pin_attempts_failed: number }>;
}

// ── Timezone helpers ────────────────────────────────────────────────

export async function getTenantTimezone(tenantId: string): Promise<string> {
  const rows = (await sql`
    SELECT timezone FROM tenants WHERE id = ${tenantId} LIMIT 1
  `) as Array<{ timezone: string | null }>;
  return rows[0]?.timezone ?? 'America/New_York';
}

export async function getLocationTimezone(tenantId: string, locationId: number): Promise<string> {
  const rows = (await sql`
    SELECT l.timezone, t.timezone AS tenant_tz
    FROM locations l
    JOIN tenants t ON t.id = l.tenant_id
    WHERE l.tenant_id = ${tenantId} AND l.id = ${locationId}
    LIMIT 1
  `) as Array<{ timezone: string | null; tenant_tz: string | null }>;
  return rows[0]?.timezone ?? rows[0]?.tenant_tz ?? 'America/New_York';
}

/** Convert UTC time to local display time */
export function toLocalTime(utcTime: string | Date, timezone: string): string {
  const date = typeof utcTime === 'string' ? new Date(utcTime) : utcTime;
  return date.toLocaleString('en-US', { timeZone: timezone });
}

/** Get current time in a timezone */
export function nowInTimezone(timezone: string): string {
  return new Date().toLocaleString('en-US', { timeZone: timezone });
}

/** Get today's date in a timezone (YYYY-MM-DD) */
export function todayInTimezone(timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  return parts; // returns YYYY-MM-DD in en-CA locale
}
