import { cookies } from 'next/headers';
import crypto from 'crypto';
import { neon } from '@neondatabase/serverless';

// ── Roles & Permissions ──────────────────────────────────────────────
export type Role = 'owner' | 'admin' | 'billing' | 'operations' | 'employee';

export type Module = 'command' | 'cfo' | 'coo' | 'cmo' | 'ai' | 'admin' | 'workforce' | 'andco' | 'salestax';

// Role metadata for display
export const ROLE_META: Record<Role, { label: string; description: string; color: string }> = {
  owner:      { label: 'Owner',      description: 'Full access to all modules and settings',                    color: 'blue' },
  admin:      { label: 'Admin',      description: 'Command Center, all operations, and user management',        color: 'indigo' },
  billing:    { label: 'Billing',    description: 'Command Center AP tools: bills, POs, reconciliation, ACH',   color: 'emerald' },
  operations: { label: 'Operations', description: 'Command Center logistics: dispatch, deliveries, production', color: 'amber' },
  employee:   { label: 'Employee',   description: 'Employee portal: clock in/out, briefings, schedule, pay stubs', color: 'teal' },
};

// Which sidebar modules each role can see
export const roleModules: Record<Role, Module[]> = {
  owner:      ['command', 'cfo', 'coo', 'cmo', 'ai', 'admin', 'workforce', 'salestax'],
  admin:      ['command', 'admin', 'workforce', 'salestax'],
  billing:    ['command'],
  operations: ['command'],
  employee:   [],  // Employee portal is a separate layout, not a sidebar module
};

// Which URL prefixes each role can access
export const roleRoutes: Record<Role, string[]> = {
  owner: ['/command-center', '/cfo', '/coo', '/cmo', '/ai', '/admin', '/andco', '/api'],
  admin: [
    '/command-center', '/admin', '/andco',
    '/api/metrics/command-center', '/api/po-verification', '/api/reconciliation',
    '/api/subcontractor', '/api/admin', '/api/auth', '/api/agent/email',
    '/api/agent/dispatch', '/api/sync', '/api/logistics', '/api/customer',
    '/api/ap-management', '/api/ach', '/api/agent/email-bills', '/api/agent/autopilot',
    '/api/andco',
  ],
  billing: [
    '/command-center',
    '/api/auth', '/api/po-verification', '/api/reconciliation', '/api/ap-management',
    '/api/ach', '/api/agent/email', '/api/agent/email-bills', '/api/agent/autopilot',
    '/api/sync', '/api/metrics/command-center', '/api/subcontractor',
    '/api/email', '/api/sync/email', '/api/netsuite',
  ],
  operations: [
    '/command-center',
    '/api/auth', '/api/agent/email', '/api/agent/dispatch', '/api/logistics',
    '/api/customer', '/api/sync', '/api/metrics/command-center',
    '/api/email', '/api/sync/email',
  ],
  employee: [
    '/employee',
    '/api/auth', '/api/workforce/me',
  ],
};

// Which command-center sub-pages each role can access (null = all)
export const roleCommandPages: Record<Role, string[] | null> = {
  owner: null,
  admin: null,
  employee: [],  // No command center access
  billing: [
    '/command-center',
    '/command-center/po-verification', '/command-center/reconciliation',
    '/command-center/landed-cost', '/command-center/bank-reconciliation',
    '/command-center/pos-to-bill', '/command-center/open-bills', '/command-center/create-bill', '/command-center/ap-status',
    '/command-center/ach-export', '/command-center/subcontractor',
    '/command-center/email', '/command-center/email-todo', '/command-center/ap',
    '/command-center/data-dictionary',
  ],
  operations: [
    '/command-center',
    '/command-center/cases', '/command-center/email', '/command-center/email-todo',
    '/command-center/data-dictionary',
  ],
};

// Default landing page per role
export const roleHome: Record<Role, string> = {
  owner: '/cfo',
  admin: '/command-center',
  billing: '/command-center',
  operations: '/command-center',
  employee: '/employee',
};

// ── Database ─────────────────────────────────────────────────────────
function getDb() {
  return neon(process.env.DATABASE_URL!);
}

export interface AppUser {
  id: number;
  username: string;
  password_hash: string;
  role: Role;
  display_name: string;
  is_active: boolean;
  created_at: string;
  last_login: string | null;
}

export function hashPassword(password: string): string {
  return crypto.createHash('sha256').update(password).digest('hex');
}

// ── Table setup & seed ───────────────────────────────────────────────
export async function ensureUsersTable(): Promise<void> {
  const sql = getDb();
  await sql`
    CREATE TABLE IF NOT EXISTS users (
      id            SERIAL PRIMARY KEY,
      username      TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role          TEXT NOT NULL DEFAULT 'admin',
      display_name  TEXT NOT NULL,
      is_active     BOOLEAN NOT NULL DEFAULT true,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_login    TIMESTAMPTZ
    )
  `;

  // Seed defaults if table is empty
  const count = await sql`SELECT COUNT(*)::int AS n FROM users`;
  if (count[0].n === 0) {
    await sql`
      INSERT INTO users (username, password_hash, role, display_name) VALUES
        ('justin', ${hashPassword('cao2026')}, 'owner', 'Justin'),
        ('admin',  ${hashPassword('clsadmin')}, 'admin', 'Admin')
    `;
  }
}

// ── User queries ─────────────────────────────────────────────────────
export async function authenticateUser(username: string, password: string): Promise<AppUser | null> {
  const sql = getDb();
  const hash = hashPassword(password);
  const rows = await sql`
    SELECT * FROM users
    WHERE username = ${username} AND password_hash = ${hash} AND is_active = true
  `;
  if (rows.length === 0) return null;

  // Update last_login
  await sql`UPDATE users SET last_login = NOW() WHERE id = ${rows[0].id}`;

  return rows[0] as unknown as AppUser;
}

export async function getAllUsers(): Promise<AppUser[]> {
  const sql = getDb();
  const rows = await sql`SELECT * FROM users ORDER BY created_at ASC`;
  return rows as unknown as AppUser[];
}

export async function getUserById(id: number): Promise<AppUser | null> {
  const sql = getDb();
  const rows = await sql`SELECT * FROM users WHERE id = ${id}`;
  return rows.length ? (rows[0] as unknown as AppUser) : null;
}

export async function createUser(username: string, password: string, role: Role, displayName: string): Promise<AppUser> {
  const sql = getDb();
  const hash = hashPassword(password);
  const rows = await sql`
    INSERT INTO users (username, password_hash, role, display_name)
    VALUES (${username}, ${hash}, ${role}, ${displayName})
    RETURNING *
  `;
  return rows[0] as unknown as AppUser;
}

export async function updateUser(id: number, updates: { display_name?: string; role?: Role; is_active?: boolean; password?: string }): Promise<AppUser | null> {
  const sql = getDb();
  const user = await getUserById(id);
  if (!user) return null;

  const newDisplayName = updates.display_name ?? user.display_name;
  const newRole = updates.role ?? user.role;
  const newActive = updates.is_active ?? user.is_active;
  const newHash = updates.password ? hashPassword(updates.password) : user.password_hash;

  const rows = await sql`
    UPDATE users SET
      display_name = ${newDisplayName},
      role = ${newRole},
      is_active = ${newActive},
      password_hash = ${newHash}
    WHERE id = ${id}
    RETURNING *
  `;
  return rows.length ? (rows[0] as unknown as AppUser) : null;
}

export async function deleteUser(id: number): Promise<boolean> {
  const sql = getDb();
  const rows = await sql`DELETE FROM users WHERE id = ${id} RETURNING id`;
  return rows.length > 0;
}

// ── Session Cookie ───────────────────────────────────────────────────
const COOKIE_NAME = 'cao_session';
const SECRET = process.env.SESSION_SECRET || 'cao-default-secret-change-me';

function sign(payload: string): string {
  const hmac = crypto.createHmac('sha256', SECRET).update(payload).digest('hex');
  return `${payload}.${hmac}`;
}

function verify(token: string): string | null {
  const lastDot = token.lastIndexOf('.');
  if (lastDot === -1) return null;
  const payload = token.substring(0, lastDot);
  const expected = sign(payload);
  if (token !== expected) return null;
  return payload;
}

export interface Session {
  username: string;
  role: Role;
  displayName: string;
  /** Active tenant ID. Optional — when absent, tenant context resolves to the user's default membership. */
  tenantId?: string;
  /** Linked workforce_employees.id — only set in employee sessions (PIN login). */
  employeeId?: number;
}

export function createSessionToken(user: AppUser, tenantId?: string, employeeId?: number): string {
  const payload = JSON.stringify({
    username: user.username,
    role: user.role,
    displayName: user.display_name,
    tenantId,
    employeeId,
  });
  return sign(Buffer.from(payload).toString('base64'));
}

export function parseSessionToken(token: string): Session | null {
  const payload = verify(token);
  if (!payload) return null;
  try {
    return JSON.parse(Buffer.from(payload, 'base64').toString());
  } catch {
    return null;
  }
}

// For use in server components / API routes
export async function getSession(): Promise<Session | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(COOKIE_NAME)?.value;
  if (!token) return null;
  return parseSessionToken(token);
}

// Employee PIN sessions live in their own cookie so they can coexist with a
// staff session in the same browser. Use this for /employee/* server routes.
const EMPLOYEE_COOKIE_NAME = 'cao_employee_session';

export async function getEmployeeSession(): Promise<Session | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(EMPLOYEE_COOKIE_NAME)?.value;
  if (!token) return null;
  return parseSessionToken(token);
}

export { COOKIE_NAME, EMPLOYEE_COOKIE_NAME };
