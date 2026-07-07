import { NextRequest, NextResponse } from 'next/server';
import { getJobPostings, getJobPostingBySlug, createApplication } from '@/lib/db/hiring';
import { sendApplicationConfirmation, sendNewApplicationNotification } from '@/lib/email/hiring-emails';

// GET active job postings (public)
export async function GET(request: NextRequest) {
  const slug = request.nextUrl.searchParams.get('slug');

  if (slug) {
    const posting = await getJobPostingBySlug(slug);
    if (!posting || posting.status !== 'active') {
      return NextResponse.json({ error: 'Job posting not found' }, { status: 404 });
    }
    return NextResponse.json(posting);
  }

  const postings = await getJobPostings('active');
  return NextResponse.json(postings);
}

// Submit application (public)
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();

    if (!body.first_name || !body.last_name || !body.email) {
      return NextResponse.json({ error: 'Required fields: first_name, last_name, email' }, { status: 400 });
    }

    // Basic email validation
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) {
      return NextResponse.json({ error: 'Invalid email address' }, { status: 400 });
    }

    const application = await createApplication(body);

    // Send confirmation to applicant
    const jobTitle = body.position_applied || 'Open Position';
    await sendApplicationConfirmation(body.email, body.first_name, jobTitle, application.token);

    // Notify admin (send to default admin email)
    const adminEmail = process.env.HIRING_NOTIFICATION_EMAIL || process.env.ADMIN_EMAIL;
    if (adminEmail) {
      await sendNewApplicationNotification(
        adminEmail,
        `${body.first_name} ${body.last_name}`,
        jobTitle,
        application.id
      );
    }

    return NextResponse.json({ success: true, token: application.token });
  } catch (error) {
    console.error('Application submission error:', error);
    return NextResponse.json({ error: 'Failed to submit application' }, { status: 500 });
  }
}
