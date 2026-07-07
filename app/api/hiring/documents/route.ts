import { NextRequest, NextResponse } from 'next/server';
import { getDocumentSubmissionByToken, getDocumentSubmissions, submitDocument, getOfferLetterByToken } from '@/lib/db/hiring';
import { sendDocumentsCompletedNotification } from '@/lib/email/hiring-emails';

// GET document submission by token (public - candidate view)
export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('token');
  const offerToken = request.nextUrl.searchParams.get('offer_token');

  // Load single doc + all siblings for the same offer
  if (token) {
    const submission = await getDocumentSubmissionByToken(token);
    if (!submission) {
      return NextResponse.json({ error: 'Document not found' }, { status: 404 });
    }
    // Load all sibling submissions for progress + pre-fill from completed docs
    const allSubmissions = await getDocumentSubmissions(submission.offer_letter_id);

    // Gather pre-fill data from application + completed sibling docs
    const prefill: Record<string, string> = {};

    // From application data
    if (submission.first_name) prefill.first_name = submission.first_name;
    if (submission.last_name) prefill.last_name = submission.last_name;
    if (submission.email) prefill.email = submission.email;
    if (submission.phone) prefill.phone = submission.phone;
    if (submission.address) prefill.address = submission.address;
    if (submission.city) prefill.city = submission.city;
    if (submission.state) prefill.state = submission.state;
    if (submission.zip_code) prefill.zip_code = submission.zip_code;
    if (submission.date_of_birth) prefill.date_of_birth = submission.date_of_birth;
    if (submission.first_name && submission.last_name) {
      prefill.full_name = `${submission.last_name}, ${submission.first_name}`;
      prefill.employee_name = `${submission.first_name} ${submission.last_name}`;
    }
    if (submission.city && submission.state && submission.zip_code) {
      prefill.city_state_zip = `${submission.city}, ${submission.state} ${submission.zip_code}`;
    }

    // From previously completed documents (carry SSN, address, etc.)
    for (const sub of allSubmissions as any[]) {
      if (sub.status === 'completed' && sub.form_data) {
        const data = typeof sub.form_data === 'string' ? JSON.parse(sub.form_data) : sub.form_data;
        // Carry over key fields
        if (data.ssn && !prefill.ssn) prefill.ssn = data.ssn;
        if (data.employee_ssn && !prefill.employee_ssn) prefill.employee_ssn = data.ssn || data.employee_ssn;
        if (data.address && !prefill.address) prefill.address = data.address;
        if (data.date_of_birth && !prefill.date_of_birth) prefill.date_of_birth = data.date_of_birth;
      }
    }

    return NextResponse.json({ ...submission, all_submissions: allSubmissions, prefill });
  }

  if (offerToken) {
    // Get all document submissions for this offer
    const offer = await getOfferLetterByToken(offerToken);
    if (!offer) {
      return NextResponse.json({ error: 'Offer not found' }, { status: 404 });
    }
    const submissions = await getDocumentSubmissions(offer.id);
    return NextResponse.json({ offer, submissions });
  }

  return NextResponse.json({ error: 'Token or offer_token is required' }, { status: 400 });
}

// Submit completed document (public)
export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const token = formData.get('token') as string;
    const formDataJson = formData.get('form_data') as string;
    const signedName = formData.get('signed_name') as string;
    const signatureFile = formData.get('signature') as File;

    if (!token || !formDataJson || !signedName || !signatureFile) {
      return NextResponse.json({ error: 'token, form_data, signed_name, and signature are required' }, { status: 400 });
    }

    let parsedFormData;
    try {
      parsedFormData = JSON.parse(formDataJson);
    } catch {
      return NextResponse.json({ error: 'Invalid form_data JSON' }, { status: 400 });
    }

    // Upload signature — try Blob, fall back to data URL
    let signatureUrl = '';
    try {
      const { put } = await import('@vercel/blob');
      const timestamp = Date.now();
      const blob = await put(`hiring/signatures/doc-${timestamp}.png`, signatureFile, {
        access: 'public',
        token: process.env.BLOB_READ_WRITE_TOKEN,
      });
      signatureUrl = blob.url;
    } catch (blobError) {
      console.error('Blob upload failed, using data URL fallback:', blobError);
      const buffer = await signatureFile.arrayBuffer();
      const base64 = Buffer.from(buffer).toString('base64');
      signatureUrl = `data:image/png;base64,${base64}`;
    }

    const submission = await submitDocument(token, parsedFormData, signatureUrl, signedName);
    if (!submission) {
      return NextResponse.json({ error: 'Unable to submit document. It may have already been submitted.' }, { status: 400 });
    }

    // Check if all documents for this offer are now completed
    const allSubmissions = await getDocumentSubmissions(submission.offer_letter_id);
    const allCompleted = (allSubmissions as any[]).every(s => s.status === 'completed' || s.status === 'reviewed');

    if (allCompleted) {
      // Notify admin that all documents are done
      const adminEmail = process.env.HIRING_NOTIFICATION_EMAIL || process.env.ADMIN_EMAIL;
      if (adminEmail) {
        // Get offer details for the email
        const { getOfferLetterById } = await import('@/lib/db/hiring');
        const offer = await getOfferLetterById(submission.offer_letter_id);
        if (offer) {
          await sendDocumentsCompletedNotification(
            adminEmail,
            `${offer.first_name} ${offer.last_name}`,
            offer.position_title,
            offer.id
          );
        }
      }
    }

    return NextResponse.json({ success: true, allCompleted });
  } catch (error) {
    console.error('Document submission error:', error);
    return NextResponse.json({ error: 'Failed to submit document' }, { status: 500 });
  }
}
