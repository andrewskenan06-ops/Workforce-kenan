import { NextRequest, NextResponse } from 'next/server';
import { getOfferLetterByToken, signOfferLetter, updateOfferLetterStatus } from '@/lib/db/hiring';

// GET offer letter by token (public - candidate view)
export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('token');
  if (!token) {
    return NextResponse.json({ error: 'Token is required' }, { status: 400 });
  }

  const offer = await getOfferLetterByToken(token);
  if (!offer) {
    return NextResponse.json({ error: 'Offer not found' }, { status: 404 });
  }

  // Mark as viewed if first time
  if (offer.status === 'sent' && !offer.viewed_at) {
    await updateOfferLetterStatus(offer.id, 'viewed');
  }

  return NextResponse.json(offer);
}

// Accept and sign offer letter (public)
export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const token = formData.get('token') as string;
    const signedName = formData.get('signed_name') as string;
    const signatureFile = formData.get('signature') as File;

    if (!token || !signedName || !signatureFile) {
      return NextResponse.json({ error: 'Token, signed_name, and signature are required' }, { status: 400 });
    }

    // Try uploading signature to Vercel Blob, fall back to data URL
    let signatureUrl = '';
    try {
      const { put } = await import('@vercel/blob');
      const timestamp = Date.now();
      const blob = await put(`hiring/signatures/offer-${timestamp}.png`, signatureFile, {
        access: 'public',
        token: process.env.BLOB_READ_WRITE_TOKEN,
      });
      signatureUrl = blob.url;
    } catch (blobError) {
      console.error('Blob upload failed, using data URL fallback:', blobError);
      // Convert to base64 data URL as fallback
      const buffer = await signatureFile.arrayBuffer();
      const base64 = Buffer.from(buffer).toString('base64');
      signatureUrl = `data:image/png;base64,${base64}`;
    }

    const offer = await signOfferLetter(token, signatureUrl, signedName);
    if (!offer) {
      return NextResponse.json({ error: 'Unable to sign offer. It may have already been signed or expired.' }, { status: 400 });
    }

    // Auto-send new hire documents immediately after acceptance
    try {
      const { getApplicationById, getOfferLetterById, getDocumentTemplates, createDocumentSubmissions, updateApplicationStatus } = await import('@/lib/db/hiring');
      const { sendDocumentsReadyEmail } = await import('@/lib/email/hiring-emails');

      // Get full offer with joined application data
      const fullOffer = await getOfferLetterById(offer.id);
      const app = await getApplicationById(fullOffer?.application_id || offer.application_id);

      const candidateEmail = fullOffer?.email || app?.email;
      const candidateName = fullOffer?.first_name || app?.first_name;
      const positionTitle = fullOffer?.position_title || offer.position_title;
      const isDriver = app?.is_driver_position || false;

      if (!candidateEmail) {
        console.error('No email found for candidate, cannot send documents');
      } else {
        const templates = await getDocumentTemplates(isDriver);
        const templateIds = (templates as any[]).map((t: any) => t.id as number);
        const submissions = await createDocumentSubmissions(offer.id, templateIds);

        if (submissions.length > 0) {
          const BASE_URL = process.env.NEXTAUTH_URL || 'https://www.cumminlandscapesupply.com';
          const documentsUrl = `${BASE_URL}/hiring/documents/${submissions[0].token}`;
          await sendDocumentsReadyEmail(candidateEmail, candidateName, positionTitle, documentsUrl);
          console.log(`Auto-sent ${submissions.length} documents to ${candidateEmail}`);
        } else {
          console.error('No document submissions created — are templates seeded?');
        }
      }

      // Update application status to hired
      await updateApplicationStatus(fullOffer?.application_id || offer.application_id, 'hired');
    } catch (docError) {
      // Don't fail the offer acceptance if document sending fails
      console.error('Auto-send documents failed (offer still accepted):', docError);
    }

    return NextResponse.json({ success: true, offer });
  } catch (error) {
    console.error('Offer signing error:', error);
    return NextResponse.json({ error: 'Failed to sign offer: ' + (error instanceof Error ? error.message : 'Unknown error') }, { status: 500 });
  }
}
