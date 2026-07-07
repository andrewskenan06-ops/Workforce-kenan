import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/hiring-auth';
import {
  getOnboardingChecklist, createOnboardingChecklist,
  toggleChecklistItem, updateChecklistItemNotes,
  getApplicationById, getOfferLetterById
} from '@/lib/db/hiring';

export async function GET(request: NextRequest) {
  const authResult = await requireAdmin();
  if (authResult instanceof NextResponse) return authResult;

  const offerId = request.nextUrl.searchParams.get('offer');
  if (!offerId) {
    return NextResponse.json({ error: 'offer parameter required' }, { status: 400 });
  }

  const items = await getOnboardingChecklist(parseInt(offerId));
  return NextResponse.json(items);
}

// POST: Create checklist for a new hire (or toggle/update items)
export async function POST(request: NextRequest) {
  const authResult = await requireAdmin();
  if (authResult instanceof NextResponse) return authResult;

  const body = await request.json();

  // Create checklist for an offer
  if (body.action === 'create') {
    const offer = await getOfferLetterById(body.offer_id);
    if (!offer) return NextResponse.json({ error: 'Offer not found' }, { status: 404 });

    const app = await getApplicationById(offer.application_id);
    const isDriver = app?.is_driver_position || false;

    const items = await createOnboardingChecklist(body.offer_id, isDriver);
    return NextResponse.json({ success: true, count: items.length });
  }

  // Toggle a checklist item
  if (body.action === 'toggle') {
    const item = await toggleChecklistItem(
      body.id,
      body.completed,
      parseInt(authResult.user.id),
      body.notes
    );
    return NextResponse.json(item);
  }

  // Update notes on a checklist item
  if (body.action === 'notes') {
    const item = await updateChecklistItemNotes(body.id, body.notes);
    return NextResponse.json(item);
  }

  return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
}
