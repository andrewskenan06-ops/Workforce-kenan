// Tenant context — the multi-tenant scoping layer for the ERP platform.
//
// Convention: every query that touches tenant data MUST filter by
// `tenant_id = ${ctx.tenant.id}`. This file does NOT magically scope
// queries; it provides the context object and resolution helpers.
// Tenant isolation is enforced at the query layer by reviewers and tests.

import { sql } from '@/lib/db';
import { getSession, type Session } from '@/lib/auth';

export type TenantRole = 'owner' | 'admin' | 'billing' | 'operations' | 'viewer' | 'employee';

export type TenantModule =
  | 'gl'
  | 'ap'
  | 'ar'
  | 'inventory'
  | 'receiving'
  | 'assemblies'
  | 'timetracking'
  | 'agent'
  | 'workforce'
  | 'workforce_training'
  | 'workforce_scheduling'
  | 'workforce_payroll'
  | 'andco_lending';

export interface Tenant {
  id: string;
  slug: string;
  name: string;
  status: string;
  plan: string;
  settings: Record<string, unknown>;
}

export interface TenantContext {
  tenant: Tenant;
  userId: number;
  role: TenantRole;
  isSuperAdmin: boolean;
  modules: Set<TenantModule>;
}

interface UserRow {
  id: number;
  is_super_admin: boolean;
}

interface TenantRow {
  id: string;
  slug: string;
  name: string;
  status: string;
  plan: string;
  settings: Record<string, unknown> | null;
  role: string;
}

/**
 * Resolve the active tenant context for the current request.
 * Returns null if there is no session or the user has no tenant memberships.
 *
 * Pass an explicit session to resolve from a non-default cookie (e.g. the
 * employee PIN session). When omitted, reads the staff cookie via getSession().
 */
export async function getTenantContext(explicitSession?: Session | null): Promise<TenantContext | null> {
  const session = explicitSession ?? await getSession();
  if (!session) return null;

  const userRows = (await sql`
    SELECT id, is_super_admin FROM users WHERE username = ${session.username} LIMIT 1
  `) as UserRow[];
  if (!userRows.length) return null;
  const user = userRows[0];

  // Prefer the tenant the session was minted for; fall back to the user's default membership.
  let row: TenantRow | undefined;
  if (session.tenantId) {
    const r = (await sql`
      SELECT t.id, t.slug, t.name, t.status, t.plan, t.settings, tu.role
      FROM tenants t
      JOIN tenant_users tu ON tu.tenant_id = t.id
      WHERE t.id = ${session.tenantId} AND tu.user_id = ${user.id}
      LIMIT 1
    `) as TenantRow[];
    row = r[0];
  }
  if (!row) {
    const r = (await sql`
      SELECT t.id, t.slug, t.name, t.status, t.plan, t.settings, tu.role
      FROM tenants t
      JOIN tenant_users tu ON tu.tenant_id = t.id
      WHERE tu.user_id = ${user.id}
      ORDER BY tu.is_default DESC, tu.joined_at ASC
      LIMIT 1
    `) as TenantRow[];
    row = r[0];
  }
  if (!row) return null;

  const moduleRows = (await sql`
    SELECT module FROM tenant_modules WHERE tenant_id = ${row.id} AND enabled = true
  `) as Array<{ module: string }>;

  return {
    tenant: {
      id: row.id,
      slug: row.slug,
      name: row.name,
      status: row.status,
      plan: row.plan,
      settings: row.settings ?? {},
    },
    userId: user.id,
    role: row.role as TenantRole,
    isSuperAdmin: Boolean(user.is_super_admin),
    modules: new Set(moduleRows.map((r) => r.module as TenantModule)),
  };
}

/**
 * Resolve the active tenant context or throw. Use in API routes that require
 * a tenant — they should not silently fall back to "all tenants" or "no scope".
 */
export async function requireTenantContext(explicitSession?: Session | null): Promise<TenantContext> {
  const ctx = await getTenantContext(explicitSession);
  if (!ctx) throw new Error('No tenant context — request requires an authenticated user with a tenant membership.');
  return ctx;
}

/**
 * Throw if the active tenant does not have the named module enabled.
 * Use at the top of any route that belongs to an optional ERP module.
 */
export function requireModule(ctx: TenantContext, module: TenantModule): void {
  if (!ctx.modules.has(module)) {
    throw new Error(`Module "${module}" is not enabled for tenant "${ctx.tenant.slug}".`);
  }
}

export interface UserTenant extends Tenant {
  role: TenantRole;
  isDefault: boolean;
}

/** List every tenant a user belongs to (for tenant switcher UI). */
export async function listUserTenants(userId: number): Promise<UserTenant[]> {
  const rows = (await sql`
    SELECT t.id, t.slug, t.name, t.status, t.plan, t.settings, tu.role, tu.is_default
    FROM tenants t
    JOIN tenant_users tu ON tu.tenant_id = t.id
    WHERE tu.user_id = ${userId}
    ORDER BY tu.is_default DESC, t.name ASC
  `) as Array<TenantRow & { is_default: boolean }>;

  return rows.map((r) => ({
    id: r.id,
    slug: r.slug,
    name: r.name,
    status: r.status,
    plan: r.plan,
    settings: r.settings ?? {},
    role: r.role as TenantRole,
    isDefault: r.is_default,
  }));
}

/** Verify a user has access to a tenant. Used by the tenant switcher endpoint. */
export async function userHasTenantAccess(userId: number, tenantId: string): Promise<boolean> {
  const rows = (await sql`
    SELECT 1 FROM tenant_users WHERE user_id = ${userId} AND tenant_id = ${tenantId} LIMIT 1
  `) as Array<{ '?column?': number }>;
  return rows.length > 0;
}

/** Look up a user's id by username. */
export async function getUserIdByUsername(username: string): Promise<number | null> {
  const rows = (await sql`SELECT id FROM users WHERE username = ${username} LIMIT 1`) as Array<{ id: number }>;
  return rows.length ? rows[0].id : null;
}
