// Employee's own performance reviews — scoped to the signed-in employee.
// Mirrors /api/workforce/reviews?employee_id=X but derives the employee
// from the session so an employee can't ask for anyone else's record.

import { NextResponse } from 'next/server';
import { getEmployeeSession, getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import { sql } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET() {
  const session = (await getEmployeeSession()) ?? (await getSession());
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const ctx = await requireTenantContext(session);
  const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
  if (!employee) return NextResponse.json({ reviews: [] });

  const reviews = await sql`
    SELECT * FROM workforce_performance_reviews
    WHERE tenant_id = ${ctx.tenant.id} AND employee_id = ${employee.id}
    ORDER BY scheduled_date DESC NULLS LAST, id DESC
  `;
  return NextResponse.json({ reviews });
}
