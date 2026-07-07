import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/hiring-auth';
import { getJobPostings, createJobPosting, updateJobPosting, deleteJobPosting, getJobPostingById } from '@/lib/db/hiring';

export async function GET(request: NextRequest) {
  const authResult = await requireAdmin();
  if (authResult instanceof NextResponse) return authResult;

  const status = request.nextUrl.searchParams.get('status') || undefined;
  const postings = await getJobPostings(status);
  return NextResponse.json(postings);
}

export async function POST(request: NextRequest) {
  const authResult = await requireAdmin();
  if (authResult instanceof NextResponse) return authResult;

  const body = await request.json();

  if (!body.title) {
    return NextResponse.json({ error: 'Title is required' }, { status: 400 });
  }

  // Auto-generate slug from title
  if (!body.slug) {
    body.slug = body.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
  }

  const posting = await createJobPosting(body);
  return NextResponse.json(posting);
}

export async function PATCH(request: NextRequest) {
  const authResult = await requireAdmin();
  if (authResult instanceof NextResponse) return authResult;

  const body = await request.json();
  const { id, ...data } = body;

  if (!id) {
    return NextResponse.json({ error: 'ID is required' }, { status: 400 });
  }

  const posting = await updateJobPosting(id, data);
  return NextResponse.json(posting);
}

export async function DELETE(request: NextRequest) {
  const authResult = await requireAdmin();
  if (authResult instanceof NextResponse) return authResult;

  const id = request.nextUrl.searchParams.get('id');
  if (!id) {
    return NextResponse.json({ error: 'ID is required' }, { status: 400 });
  }

  await deleteJobPosting(parseInt(id));
  return NextResponse.json({ success: true });
}
