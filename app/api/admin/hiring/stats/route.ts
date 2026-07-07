import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/hiring-auth';
import { getHiringStats } from '@/lib/db/hiring';

export async function GET() {
  const authResult = await requireAdmin();
  if (authResult instanceof NextResponse) return authResult;

  const stats = await getHiringStats();
  return NextResponse.json(stats);
}
