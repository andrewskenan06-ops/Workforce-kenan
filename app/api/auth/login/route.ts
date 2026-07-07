import { NextRequest, NextResponse } from 'next/server';
import { authenticateUser, createSessionToken, COOKIE_NAME, roleHome, ensureUsersTable } from '@/lib/auth';
import { sql } from '@/lib/db';

export async function POST(request: NextRequest) {
  const { username, password } = await request.json();

  // Auto-create table + seed on first login attempt
  await ensureUsersTable();

  const user = await authenticateUser(username, password);
  if (!user) {
    return NextResponse.json({ error: 'Invalid username or password' }, { status: 401 });
  }

  // Resolve the user's default tenant if the tenant tables exist (post-migration 001).
  // Tolerant of pre-migration state so the existing app keeps working.
  let defaultTenantId: string | undefined;
  try {
    const rows = (await sql`
      SELECT tenant_id FROM tenant_users
      WHERE user_id = ${user.id}
      ORDER BY is_default DESC, joined_at ASC
      LIMIT 1
    `) as Array<{ tenant_id: string }>;
    if (rows.length) defaultTenantId = rows[0].tenant_id;
  } catch {
    // tenant_users table doesn't exist yet — pre-migration
  }

  const token = createSessionToken(user, defaultTenantId);
  const response = NextResponse.json({
    success: true,
    role: user.role,
    displayName: user.display_name,
    redirectTo: roleHome[user.role as keyof typeof roleHome],
  });

  response.cookies.set(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 30, // 30 days
  });

  return response;
}
