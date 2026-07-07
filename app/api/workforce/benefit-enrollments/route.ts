// Benefit enrollments API.
//   GET  → employee: own active+pending; admin: pending queue
//   POST → action: 'submit' (employee), 'approve' | 'deny' | 'terminate' (admin)

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import {
  submitEnrollment,
  approveEnrollment,
  denyEnrollment,
  terminateEnrollment,
  getActiveEnrollments,
  listPendingEnrollments,
} from '@/lib/workforce/benefits';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  const { searchParams } = new URL(req.url);

  if (session.role === 'employee') {
    const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
    if (!employee) return NextResponse.json({ error: 'No employee record' }, { status: 404 });
    const enrollments = await getActiveEnrollments(ctx.tenant.id, employee.id);
    return NextResponse.json({ enrollments });
  }

  // Admin
  if (searchParams.get('view') === 'pending') {
    const pending = await listPendingEnrollments(ctx.tenant.id);
    return NextResponse.json({ pending });
  }

  // Admin viewing a specific employee's enrollments
  const empId = searchParams.get('employee_id');
  if (empId) {
    const enrollments = await getActiveEnrollments(ctx.tenant.id, parseInt(empId));
    return NextResponse.json({ enrollments });
  }

  // Default for admin: pending queue
  const pending = await listPendingEnrollments(ctx.tenant.id);
  return NextResponse.json({ pending });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  const body = await req.json();
  const { action } = body;

  // Employee submit
  if (action === 'submit') {
    const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
    if (!employee) return NextResponse.json({ error: 'No employee record' }, { status: 404 });
    if (!body.plan_id || !body.tier_id || !body.signature_text) {
      return NextResponse.json({ error: 'plan_id, tier_id, and signature_text required' }, { status: 400 });
    }
    try {
      const enrollment = await submitEnrollment(ctx.tenant.id, employee.id, {
        plan_id: body.plan_id,
        tier_id: body.tier_id,
        enrollment_period_id: body.enrollment_period_id,
        effective_date: body.effective_date,
        dependent_ids: body.dependent_ids ?? [],
        signature_text: String(body.signature_text).trim(),
      });
      return NextResponse.json({ enrollment }, { status: 201 });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Submission failed';
      return NextResponse.json({ error: msg }, { status: 400 });
    }
  }

  // Admin actions
  if (session.role === 'employee') {
    return NextResponse.json({ error: 'Admin only' }, { status: 401 });
  }
  const reviewer = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
  const reviewerId = reviewer?.id ?? ctx.userId;

  if (action === 'approve' && body.id) {
    const enr = await approveEnrollment(ctx.tenant.id, body.id, reviewerId, body.notes);
    if (!enr) return NextResponse.json({ error: 'Not found or not pending' }, { status: 404 });
    return NextResponse.json({ enrollment: enr });
  }

  if (action === 'deny' && body.id) {
    if (!body.reason) return NextResponse.json({ error: 'reason required' }, { status: 400 });
    const enr = await denyEnrollment(ctx.tenant.id, body.id, reviewerId, body.reason);
    if (!enr) return NextResponse.json({ error: 'Not found or not pending' }, { status: 404 });
    return NextResponse.json({ enrollment: enr });
  }

  if (action === 'terminate' && body.id) {
    const enr = await terminateEnrollment(ctx.tenant.id, body.id, body.end_date);
    if (!enr) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json({ enrollment: enr });
  }

  return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
}
