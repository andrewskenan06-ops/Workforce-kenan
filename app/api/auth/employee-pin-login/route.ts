// Employee PIN login.
//
// POST { pin } → mint a session for the employee identified by this PIN.
// IMPORTANT: this does NOT clock the employee in. Clock-in is only available
// at the shared /clock-terminal kiosk. This endpoint exists so an employee
// can sign into their personal portal at /employee/* using just their PIN
// (instead of a username + password) so they can see pay, schedule, briefings,
// tasks, etc.

import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@/lib/db';
import { EMPLOYEE_COOKIE_NAME, createSessionToken, type AppUser } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;

function hashPin(pin: string): string {
  return crypto.createHash('sha256').update(pin).digest('hex');
}

interface EmployeeRow {
  id: number;
  tenant_id: string;
  employee_number: string;
  first_name: string;
  last_name: string;
  preferred_name: string | null;
  user_id: number | null;
  employment_status: string;
  pin_attempts_failed: number;
  pin_locked_until: string | null;
}

interface UserRow {
  id: number;
  username: string;
  password_hash: string;
  role: string;
  display_name: string;
  is_active: boolean;
  created_at: string;
  last_login: string | null;
}

export async function POST(req: NextRequest) {
  const { pin } = await req.json().catch(() => ({}));

  if (typeof pin !== 'string' || !/^\d{3,6}$/.test(pin)) {
    return NextResponse.json({ error: 'PIN must be 3-6 digits' }, { status: 400 });
  }

  const hash = hashPin(pin);

  // PIN uniqueness is per-tenant, not global — so we may match more than one
  // row across tenants. We pick the first active hit. This mirrors the kiosk's
  // global "first active tenant" resolution.
  const rows = (await sql`
    SELECT id, tenant_id, employee_number, first_name, last_name, preferred_name,
           user_id, employment_status, pin_attempts_failed, pin_locked_until
    FROM workforce_employees
    WHERE pin_hash = ${hash}
    ORDER BY (employment_status = 'active') DESC, id ASC
    LIMIT 1
  `) as EmployeeRow[];

  const employee = rows[0];
  if (!employee) {
    // Generic error — no enumeration.
    return NextResponse.json({ error: 'Invalid PIN' }, { status: 401 });
  }

  if (employee.pin_locked_until && new Date(employee.pin_locked_until) > new Date()) {
    return NextResponse.json(
      { error: 'PIN locked due to too many attempts. Try again later.' },
      { status: 423 },
    );
  }

  if (employee.employment_status !== 'active') {
    await recordFailedAttempt(employee.id);
    return NextResponse.json({ error: 'Employee account is not active' }, { status: 403 });
  }

  // Reset failed-attempt counter on success.
  if (employee.pin_attempts_failed > 0) {
    await sql`
      UPDATE workforce_employees
      SET pin_attempts_failed = 0, pin_locked_until = NULL, updated_at = NOW()
      WHERE id = ${employee.id}
    `;
  }

  // Find the linked user row, or auto-create one. Username uses the global
  // employee id so it stays unique across tenants.
  let user = await getLinkedUser(employee.user_id);
  if (!user) {
    user = await createEmployeeUser(employee);
    await sql`
      UPDATE workforce_employees SET user_id = ${user.id}, updated_at = NOW()
      WHERE id = ${employee.id}
    `;
  }

  // Ensure a tenant_users row exists for this user in the employee's tenant
  // so requireTenantContext resolves cleanly on the first request.
  await sql`
    INSERT INTO tenant_users (tenant_id, user_id, role, is_default, joined_at)
    VALUES (${employee.tenant_id}, ${user.id}, 'employee', true, NOW())
    ON CONFLICT (tenant_id, user_id) DO NOTHING
  `;

  // Update last_login for the user (non-blocking semantics — okay to await).
  await sql`UPDATE users SET last_login = NOW() WHERE id = ${user.id}`;

  // Force role='employee' on this token regardless of the linked user's actual
  // role. A manager who is also an employee has an owner/admin user row, but
  // when they sign in via PIN they're entering the employee portal — middleware
  // rejects any non-'employee' role on /employee/*, so without this override
  // the post-login redirect bounces straight back to /employee/login.
  const employeeUser: AppUser = { ...(user as AppUser), role: 'employee' };
  const token = createSessionToken(employeeUser, employee.tenant_id, employee.id);
  const response = NextResponse.json({
    success: true,
    redirectTo: '/employee',
    employee: {
      id: employee.id,
      first_name: employee.first_name,
      last_name: employee.last_name,
      preferred_name: employee.preferred_name,
    },
  });
  response.cookies.set(EMPLOYEE_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 30,
  });
  return response;
}

async function recordFailedAttempt(employeeId: number): Promise<void> {
  await sql`
    UPDATE workforce_employees SET
      pin_attempts_failed = pin_attempts_failed + 1,
      pin_locked_until = CASE
        WHEN pin_attempts_failed + 1 >= ${MAX_ATTEMPTS}
        THEN NOW() + (${LOCKOUT_MINUTES} || ' minutes')::interval
        ELSE pin_locked_until
      END,
      updated_at = NOW()
    WHERE id = ${employeeId}
  `;
}

async function getLinkedUser(userId: number | null): Promise<UserRow | null> {
  if (!userId) return null;
  const rows = (await sql`SELECT * FROM users WHERE id = ${userId} LIMIT 1`) as UserRow[];
  return rows[0] ?? null;
}

async function createEmployeeUser(employee: EmployeeRow): Promise<UserRow> {
  const username = `emp-${employee.id}`;
  // Random 32-char hex — they only sign in via PIN, never with this password.
  const passwordHash = crypto.randomBytes(32).toString('hex');
  const displayName =
    (employee.preferred_name ?? employee.first_name) + ' ' + employee.last_name;

  const rows = (await sql`
    INSERT INTO users (username, password_hash, role, display_name, is_active)
    VALUES (${username}, ${passwordHash}, 'employee', ${displayName}, true)
    ON CONFLICT (username) DO UPDATE SET role = EXCLUDED.role
    RETURNING *
  `) as UserRow[];

  return rows[0];
}
