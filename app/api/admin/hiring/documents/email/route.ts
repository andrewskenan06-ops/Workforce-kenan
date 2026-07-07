import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/hiring-auth';
import {
  getApplicationById,
  getDocumentSubmissions,
  getOfferLetterById,
} from '@/lib/db/hiring';
import { buildHiringPacketPdf, fetchResumeAttachment } from '@/lib/hiring/documents-pdf';
import { sendHiringDocumentsPacketEmail } from '@/lib/email/hiring-emails';

// PDF generation + image fetching needs Node runtime + generous time budget
export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const authResult = await requireAdmin();
  if (authResult instanceof NextResponse) return authResult;

  const body = await request.json().catch(() => ({}));
  const { offer_id, recipient_email, message, include_resume } = body as {
    offer_id?: number;
    recipient_email?: string;
    message?: string;
    include_resume?: boolean;
  };

  if (!offer_id || !recipient_email) {
    return NextResponse.json(
      { error: 'offer_id and recipient_email are required' },
      { status: 400 },
    );
  }

  // Basic email sanity check
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(recipient_email)) {
    return NextResponse.json({ error: 'Invalid recipient email' }, { status: 400 });
  }

  const offer = await getOfferLetterById(offer_id);
  if (!offer) {
    return NextResponse.json({ error: 'Offer not found' }, { status: 404 });
  }

  const application = offer.application_id ? await getApplicationById(offer.application_id) : null;
  if (!application) {
    return NextResponse.json({ error: 'Application not found' }, { status: 404 });
  }

  const submissions = await getDocumentSubmissions(offer_id);

  const pdfBytes = await buildHiringPacketPdf({
    application: application as Record<string, any>,
    offer: offer as Record<string, any>,
    submissions: submissions as Array<Record<string, any>>,
  });

  const extras: Array<{ filename: string; content: Buffer }> = [];
  if (include_resume && application.resume_url) {
    const resume = await fetchResumeAttachment(application.resume_url as string);
    if (resume) extras.push(resume);
  }

  const applicantName = `${application.first_name || ''} ${application.last_name || ''}`.trim() || 'New Hire';

  const result = await sendHiringDocumentsPacketEmail(
    recipient_email,
    applicantName,
    (offer.position_title as string) || 'New Hire',
    pdfBytes,
    extras,
    message,
  );

  if (!result.success) {
    return NextResponse.json({ error: 'Failed to send email' }, { status: 500 });
  }

  return NextResponse.json({
    success: true,
    sent_to: recipient_email,
    attachments: 1 + extras.length,
  });
}
