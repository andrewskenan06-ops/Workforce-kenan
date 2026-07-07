import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/hiring-auth';
import { getApplications, getApplicationById, updateApplicationStatus } from '@/lib/db/hiring';
import { sendApplicationStatusUpdate } from '@/lib/email/hiring-emails';

export async function GET(request: NextRequest) {
  const authResult = await requireAdmin();
  if (authResult instanceof NextResponse) return authResult;

  const status = request.nextUrl.searchParams.get('status') || undefined;
  const postingId = request.nextUrl.searchParams.get('posting_id');

  const applications = await getApplications({
    status,
    job_posting_id: postingId ? parseInt(postingId) : undefined,
  });

  return NextResponse.json(applications);
}

export async function PATCH(request: NextRequest) {
  const authResult = await requireAdmin();
  if (authResult instanceof NextResponse) return authResult;

  const { id, status, notes } = await request.json();

  if (!id || !status) {
    return NextResponse.json({ error: 'ID and status are required' }, { status: 400 });
  }

  const validStatuses = ['new', 'reviewing', 'interview', 'offered', 'hired', 'rejected'];
  if (!validStatuses.includes(status)) {
    return NextResponse.json({ error: 'Invalid status' }, { status: 400 });
  }

  const application = await updateApplicationStatus(id, status, parseInt(authResult.user.id), notes);

  // Send status update email to candidate
  if (application && ['reviewing', 'interview', 'rejected'].includes(status)) {
    await sendApplicationStatusUpdate(
      application.email,
      application.first_name,
      application.job_title || application.position_applied,
      status,
      application.token
    );
  }

  return NextResponse.json(application);
}
