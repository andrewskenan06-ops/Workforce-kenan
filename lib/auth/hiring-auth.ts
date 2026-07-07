// Shim: hiring module expects requireAdmin() returning AdminSession | NextResponse.
// CAO has getSession() returning {userId, role, ...} | null. Bridge here.

import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { sql } from '@/lib/db';

const ADMIN_ROLES = ['owner', 'admin', 'manager'];

async function lookupUserId(username: string): Promise<number | null> {
  const rows = (await sql`SELECT id FROM users WHERE username = ${username} LIMIT 1`) as Array<{ id: number }>;
  return rows[0]?.id ?? null;
}

export interface AdminSession {
  user: {
    id: string;
    email: string;
    name?: string | null;
    role: string;
    isStaff: boolean;
  };
}

export function isAdminRole(role: string | undefined | null): boolean {
  if (!role) return false;
  return ADMIN_ROLES.includes(role.toLowerCase());
}

export async function requireAdmin(): Promise<AdminSession | NextResponse> {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  if (!isAdminRole(session.role)) {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
  }
  const userId = await lookupUserId(session.username);
  return {
    user: {
      id: String(userId ?? ''),
      email: '',
      name: session.displayName ?? null,
      role: session.role,
      isStaff: true,
    },
  };
}

export async function getAdminSession(): Promise<AdminSession | null> {
  const r = await requireAdmin();
  if (r instanceof NextResponse) return null;
  return r;
}
