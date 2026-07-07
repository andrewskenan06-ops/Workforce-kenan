import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/hiring-auth';
import { getDocumentSubmissions, reviewDocumentSubmission, getDocumentTemplates } from '@/lib/db/hiring';

export async function GET(request: NextRequest) {
  const authResult = await requireAdmin();
  if (authResult instanceof NextResponse) return authResult;

  const offerId = request.nextUrl.searchParams.get('offer');
  if (!offerId) {
    // Return all templates
    const templates = await getDocumentTemplates(true);
    return NextResponse.json({ templates });
  }

  const submissions = await getDocumentSubmissions(parseInt(offerId));
  return NextResponse.json(submissions);
}

export async function PATCH(request: NextRequest) {
  const authResult = await requireAdmin();
  if (authResult instanceof NextResponse) return authResult;

  const { id, notes } = await request.json();
  if (!id) {
    return NextResponse.json({ error: 'ID is required' }, { status: 400 });
  }

  const submission = await reviewDocumentSubmission(id, parseInt(authResult.user.id), notes);
  return NextResponse.json(submission);
}
