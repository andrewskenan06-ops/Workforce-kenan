import { NextResponse } from 'next/server';
import { getSession, ensureUsersTable } from '@/lib/auth';

export async function POST() {
  const session = await getSession();
  if (!session || session.role !== 'owner') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }

  await ensureUsersTable();
  return NextResponse.json({ success: true, message: 'Users table ready with seed data' });
}
