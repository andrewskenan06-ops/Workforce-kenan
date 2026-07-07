// Reviews — individual performance reviews.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { generateAiDraftReview } from '@/lib/workforce/reviews';
import { sql } from '@/lib/db';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  const { searchParams } = new URL(req.url);
  const employee_id = searchParams.get('employee_id');
  const cycle_id = searchParams.get('cycle_id');

  if (employee_id) {
    const reviews = await sql`
      SELECT * FROM workforce_performance_reviews
      WHERE tenant_id = ${ctx.tenant.id} AND employee_id = ${Number(employee_id)}
      ORDER BY scheduled_date DESC
    `;
    return NextResponse.json({ reviews });
  }

  if (cycle_id) {
    const { listReviewsForCycle } = await import('@/lib/workforce/reviews');
    const reviews = await listReviewsForCycle(ctx.tenant.id, Number(cycle_id));
    return NextResponse.json({ reviews });
  }

  const reviews = await sql`
    SELECT pr.*, (e.first_name || ' ' || e.last_name) AS employee_name
    FROM workforce_performance_reviews pr
    JOIN workforce_employees e ON e.id = pr.employee_id
    WHERE pr.tenant_id = ${ctx.tenant.id}
    ORDER BY pr.scheduled_date DESC NULLS LAST
    LIMIT 50
  `;
  return NextResponse.json({ reviews });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext();
  const body = await req.json();

  if (body.action === 'draft' && body.review_id) {
    const result = await generateAiDraftReview(ctx.tenant.id, Number(body.review_id));
    return NextResponse.json(result);
  }

  if (body.action === 'update' && body.review_id) {
    const rows = await sql`
      UPDATE workforce_performance_reviews SET
        self_answers = COALESCE(${body.self_answers ? JSON.stringify(body.self_answers) : null}::jsonb, self_answers),
        manager_answers = COALESCE(${body.manager_answers ? JSON.stringify(body.manager_answers) : null}::jsonb, manager_answers),
        employee_self_review = COALESCE(${body.employee_self_review ?? null}, employee_self_review),
        reviewer_comments = COALESCE(${body.reviewer_comments ?? null}, reviewer_comments),
        goals_next_period = COALESCE(${body.goals_next_period ?? null}, goals_next_period),
        overall_score = COALESCE(${body.overall_score ?? null}, overall_score),
        status = COALESCE(${body.status ?? null}, status),
        completed_at = CASE WHEN ${body.status} = 'completed' THEN NOW() ELSE completed_at END,
        updated_at = NOW()
      WHERE tenant_id = ${ctx.tenant.id} AND id = ${Number(body.review_id)}
      RETURNING *
    `;
    return NextResponse.json({ review: (rows as any)[0] });
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
}
