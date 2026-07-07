// AI-graded free-form response submission.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import { gradeResponse, overrideGrade } from '@/lib/workforce/grading';
import { applyCompletionToMastery } from '@/lib/workforce/knowledge';
import { issueCertificate } from '@/lib/workforce/certificates';
import { sql } from '@/lib/db';

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  const { id } = await params;
  const briefingId = Number(id);
  const body = await req.json();

  // Admin override
  if (body.action === 'override' && body.grade_id) {
    if (session.role === 'employee') return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    const actor = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
    if (!actor) return NextResponse.json({ error: 'No employee record' }, { status: 400 });
    const g = await overrideGrade(ctx.tenant.id, Number(body.grade_id), actor.id, !!body.passed, body.notes);
    return NextResponse.json({ grade: g });
  }

  // Employee submits a response — grade it
  if (!body.response_text) {
    return NextResponse.json({ error: 'response_text required' }, { status: 400 });
  }

  // Need a completion_id — resolve or create
  let completionId: number | undefined = body.completion_id;
  if (!completionId) {
    const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
    if (!employee) return NextResponse.json({ error: 'No employee record' }, { status: 400 });
    const rows = (await sql`
      SELECT id FROM workforce_briefing_completions
      WHERE tenant_id = ${ctx.tenant.id} AND briefing_id = ${briefingId} AND employee_id = ${employee.id}
      LIMIT 1
    `) as unknown as Array<{ id: number }>;
    if (!rows[0]) return NextResponse.json({ error: 'Must start briefing first' }, { status: 400 });
    completionId = rows[0].id;
  }

  const grade = await gradeResponse(ctx.tenant.id, completionId!, body.response_text);

  // Apply to knowledge graph + maybe issue certificate
  await applyCompletionToMastery(ctx.tenant.id, briefingId, grade.employee_id, grade.passed);
  if (grade.passed) {
    try {
      await issueCertificate(ctx.tenant.id, completionId!);
    } catch {
      // ignore
    }
  }

  return NextResponse.json({ grade });
}
