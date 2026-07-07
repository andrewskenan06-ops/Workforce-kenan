import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/hiring-auth';
import { getOfferLetterById } from '@/lib/db/hiring';
import { sendCredentialsEmail } from '@/lib/email/hiring-emails';

export async function POST(request: NextRequest) {
  const authResult = await requireAdmin();
  if (authResult instanceof NextResponse) return authResult;

  const { offer_id, credentials } = await request.json();

  if (!offer_id || !credentials) {
    return NextResponse.json({ error: 'offer_id and credentials are required' }, { status: 400 });
  }

  const offer = await getOfferLetterById(offer_id);
  if (!offer) {
    return NextResponse.json({ error: 'Offer not found' }, { status: 404 });
  }

  const email = offer.email;
  const firstName = offer.first_name;

  if (!email) {
    return NextResponse.json({ error: 'No email found for this candidate' }, { status: 400 });
  }

  await sendCredentialsEmail(email, firstName, credentials);

  return NextResponse.json({ success: true, sent_to: email });
}
