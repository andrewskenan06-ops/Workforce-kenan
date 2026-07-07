import { NextResponse } from 'next/server';
import { getSession, roleModules, roleCommandPages, type Role } from '@/lib/auth';
import { getTenantContext } from '@/lib/tenant';

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ authenticated: false }, { status: 401 });
  }
  const role = session.role as Role;

  // Resolve the active tenant context (tolerant of pre-migration state).
  let tenant: {
    id: string;
    slug: string;
    name: string;
    role: string;
    isSuperAdmin: boolean;
    modules: string[];
  } | null = null;
  try {
    const ctx = await getTenantContext();
    if (ctx) {
      tenant = {
        id: ctx.tenant.id,
        slug: ctx.tenant.slug,
        name: ctx.tenant.name,
        role: ctx.role,
        isSuperAdmin: ctx.isSuperAdmin,
        modules: Array.from(ctx.modules),
      };
    }
  } catch {
    // tenant tables not yet migrated; safe to ignore
  }

  return NextResponse.json({
    authenticated: true,
    username: session.username,
    role: session.role,
    displayName: session.displayName,
    modules: roleModules[role] || ['command'],
    commandPages: roleCommandPages[role] ?? null,
    tenant,
  });
}
