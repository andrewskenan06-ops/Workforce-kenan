import { NextRequest, NextResponse } from 'next/server';
import { getSession, getAllUsers, createUser, updateUser, deleteUser, type Role } from '@/lib/auth';

// Only owners can manage users
async function requireOwner() {
  const session = await getSession();
  if (!session || session.role !== 'owner') return null;
  return session;
}

// GET — list all users
export async function GET() {
  if (!(await requireOwner())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }

  const users = await getAllUsers();
  // Strip password hashes from response
  const safe = users.map(({ password_hash, ...u }) => u);
  return NextResponse.json(safe);
}

// POST — create new user
export async function POST(request: NextRequest) {
  if (!(await requireOwner())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }

  const { username, password, role, display_name } = await request.json();

  if (!username || !password || !display_name) {
    return NextResponse.json({ error: 'Username, password, and display name are required' }, { status: 400 });
  }

  if (!['owner', 'admin', 'billing', 'operations', 'employee'].includes(role)) {
    return NextResponse.json({ error: 'Role must be owner, admin, billing, operations, or employee' }, { status: 400 });
  }

  try {
    const user = await createUser(username.toLowerCase().trim(), password, role as Role, display_name.trim());
    const { password_hash, ...safe } = user;
    return NextResponse.json(safe, { status: 201 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    if (msg.includes('unique') || msg.includes('duplicate')) {
      return NextResponse.json({ error: 'Username already exists' }, { status: 409 });
    }
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

// PUT — update existing user
export async function PUT(request: NextRequest) {
  if (!(await requireOwner())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }

  const { id, display_name, role, is_active, password } = await request.json();
  if (!id) {
    return NextResponse.json({ error: 'User id is required' }, { status: 400 });
  }

  const updates: { display_name?: string; role?: Role; is_active?: boolean; password?: string } = {};
  if (display_name !== undefined) updates.display_name = display_name.trim();
  if (role !== undefined) updates.role = role;
  if (is_active !== undefined) updates.is_active = is_active;
  if (password) updates.password = password;

  const user = await updateUser(id, updates);
  if (!user) {
    return NextResponse.json({ error: 'User not found' }, { status: 404 });
  }

  const { password_hash, ...safe } = user;
  return NextResponse.json(safe);
}

// DELETE — remove user
export async function DELETE(request: NextRequest) {
  if (!(await requireOwner())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }

  const { id } = await request.json();
  if (!id) {
    return NextResponse.json({ error: 'User id is required' }, { status: 400 });
  }

  const deleted = await deleteUser(id);
  if (!deleted) {
    return NextResponse.json({ error: 'User not found' }, { status: 404 });
  }

  return NextResponse.json({ success: true });
}
