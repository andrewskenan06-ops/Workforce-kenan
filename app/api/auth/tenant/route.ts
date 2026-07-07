// Switch the active tenant for the current session.
//
// GET  → list tenants the current user can switch into
// POST → { tenantId } switches the active tenant by re-issuing the session cookie

import { NextRequest, NextResponse } from 'next/server';
import {
  getSession,
  createSessionToken,
  COOKIE_NAME,
  type Role,
} from '@/lib/auth';
import { sql } from '@/lib/db';
import {
  listUserTenants,
  userHasTenantAccess,
  getUserIdByUsername,
} from '@/lib/tenant';

export const runtime = 'nodejs';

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

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const userId = await getUserIdByUsername(session.username);
  if (!userId) return NextResponse.json({ error: 'User not found' }, { status: 404 });

  const tenants = await listUserTenants(userId);
  return NextResponse.json({ activeTenantId: session.tenantId, tenants });
}

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { tenantId } = await request.json();
  if (!tenantId || typeof tenantId !== 'string') {
    return NextResponse.json({ error: 'tenantId is required' }, { status: 400 });
  }

  const userId = await getUserIdByUsername(session.username);
  if (!userId) return NextResponse.json({ error: 'User not found' }, { status: 404 });

  const allowed = await userHasTenantAccess(userId, tenantId);
  if (!allowed) return NextResponse.json({ error: 'Tenant access denied' }, { status: 403 });

  const userRows = (await sql`SELECT * FROM users WHERE id = ${userId} LIMIT 1`) as UserRow[];
  if (!userRows.length) return NextResponse.json({ error: 'User not found' }, { status: 404 });
  const u = userRows[0];

  const token = createSessionToken(
    {
      id: u.id,
      username: u.username,
      password_hash: u.password_hash,
      role: u.role as Role,
      display_name: u.display_name,
      is_active: u.is_active,
      created_at: u.created_at,
      last_login: u.last_login,
    },
    tenantId,
  );

  const response = NextResponse.json({ success: true, tenantId });
  response.cookies.set(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 30,
  });
  return response;
}
