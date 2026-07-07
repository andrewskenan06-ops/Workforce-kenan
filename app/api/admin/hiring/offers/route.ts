import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/hiring-auth';
import {
  getOfferLetters, getOfferLetterById, createOfferLetter,
  updateOfferLetterStatus, getApplicationById,
  getDocumentTemplates, createDocumentSubmissions
} from '@/lib/db/hiring';
import { sendOfferLetterEmail, sendDocumentsReadyEmail } from '@/lib/email/hiring-emails';

const BASE_URL = process.env.NEXTAUTH_URL || 'https://www.cumminlandscapesupply.com';

export async function GET(request: NextRequest) {
  const authResult = await requireAdmin();
  if (authResult instanceof NextResponse) return authResult;

  const status = request.nextUrl.searchParams.get('status') || undefined;
  const offers = await getOfferLetters(status);
  return NextResponse.json(offers);
}

export async function POST(request: NextRequest) {
  const authResult = await requireAdmin();
  if (authResult instanceof NextResponse) return authResult;

  const body = await request.json();

  if (!body.application_id || !body.position_title || !body.pay_rate) {
    return NextResponse.json({ error: 'application_id, position_title, and pay_rate are required' }, { status: 400 });
  }

  // Generate default offer letter content if not provided
  if (!body.letter_content) {
    const app = await getApplicationById(body.application_id);
    body.letter_content = generateOfferLetterContent({
      firstName: app?.first_name || '',
      lastName: app?.last_name || '',
      positionTitle: body.position_title,
      payRate: body.pay_rate,
      payType: body.pay_type || 'hourly',
      startDate: body.start_date,
      schedule: body.schedule,
      additionalTerms: body.additional_terms,
    });
  }

  const offer = await createOfferLetter({
    ...body,
    created_by: parseInt(authResult.user.id),
  });

  return NextResponse.json(offer);
}

export async function PATCH(request: NextRequest) {
  const authResult = await requireAdmin();
  if (authResult instanceof NextResponse) return authResult;

  const { id, action } = await request.json();

  if (!id || !action) {
    return NextResponse.json({ error: 'ID and action are required' }, { status: 400 });
  }

  if (action === 'send') {
    // Send the offer letter email
    const offer = await getOfferLetterById(id);
    if (!offer) return NextResponse.json({ error: 'Offer not found' }, { status: 404 });

    await updateOfferLetterStatus(id, 'sent');
    await sendOfferLetterEmail(offer.email, offer.first_name, offer.position_title, offer.token);

    // Also update application status to 'offered'
    if (offer.application_id) {
      const { updateApplicationStatus } = await import('@/lib/db/hiring');
      await updateApplicationStatus(offer.application_id, 'offered');
    }

    return NextResponse.json({ success: true });
  }

  if (action === 'send_documents') {
    // Create document submissions for this hire and send email
    const offer = await getOfferLetterById(id);
    if (!offer) return NextResponse.json({ error: 'Offer not found' }, { status: 404 });

    // Get applicable templates (include driver-only if driver position)
    const app = await getApplicationById(offer.application_id);
    const templates = await getDocumentTemplates(app?.is_driver_position);
    const templateIds = templates.map((t: Record<string, any>) => t.id as number);

    const submissions = await createDocumentSubmissions(id, templateIds);

    // Send email with first submission token as entry point
    if (submissions.length > 0) {
      const documentsUrl = `${BASE_URL}/hiring/documents/${submissions[0].token}`;
      await sendDocumentsReadyEmail(offer.email, offer.first_name, offer.position_title, documentsUrl);
    }

    return NextResponse.json({ success: true, submissions });
  }

  return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
}

function generateOfferLetterContent(data: {
  firstName: string;
  lastName: string;
  positionTitle: string;
  payRate: string;
  payType: string;
  startDate?: string;
  schedule?: string;
  additionalTerms?: string;
}): string {
  const startDateFormatted = data.startDate
    ? new Date(data.startDate).toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })
    : '[Start Date TBD]';

  return `
    <p>Dear ${data.firstName} ${data.lastName},</p>

    <p>We are pleased to offer you the position of <strong>${data.positionTitle}</strong> at Cummin Landscape Supply, located at 4180 Moreland Avenue, Conley, GA 30288.</p>

    <h3>Position Details</h3>
    <ul>
      <li><strong>Position:</strong> ${data.positionTitle}</li>
      <li><strong>Pay Rate:</strong> $${data.payRate} ${data.payType}</li>
      <li><strong>Start Date:</strong> ${startDateFormatted}</li>
      ${data.schedule ? `<li><strong>Schedule:</strong> ${data.schedule}</li>` : ''}
    </ul>

    <h3>Employment Terms</h3>
    <p>This is an at-will employment offer, meaning either party may terminate the employment relationship at any time, with or without cause or notice.</p>

    <p>Your employment is contingent upon:</p>
    <ul>
      <li>Successful completion of a background check</li>
      <li>Verification of employment eligibility (I-9)</li>
      <li>Passing a drug screening</li>
      <li>Completion of all required new hire documents</li>
    </ul>

    ${data.additionalTerms ? `<h3>Additional Terms</h3><p>${data.additionalTerms}</p>` : ''}

    <p>To accept this offer, please sign below. Upon acceptance, you will receive a link to complete your new hire documents electronically.</p>

    <p>We look forward to having you on our team!</p>

    <p>Sincerely,<br/>
    Cummin Landscape Supply<br/>
    4180 Moreland Avenue<br/>
    Conley, GA 30288<br/>
    404-221-9285</p>
  `;
}
