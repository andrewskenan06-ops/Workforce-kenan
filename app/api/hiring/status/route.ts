import { NextRequest, NextResponse } from 'next/server';
import { getApplicationByToken } from '@/lib/db/hiring';

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('token');
  if (!token) {
    return NextResponse.json({ error: 'Token is required' }, { status: 400 });
  }

  const application = await getApplicationByToken(token);
  if (!application) {
    return NextResponse.json({ error: 'Application not found' }, { status: 404 });
  }

  // Return limited info for public view
  return NextResponse.json({
    id: application.id,
    first_name: application.first_name,
    last_name: application.last_name,
    email: application.email,
    job_title: application.job_title,
    position_applied: application.position_applied,
    status: application.status,
    created_at: application.created_at,
  });
}
