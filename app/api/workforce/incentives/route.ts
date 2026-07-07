// Incentives — employee + admin GET (overview), employee POST (redeem),
// admin POST (award / sweep).
//
// GET responses depend on caller:
//   - employee: their own balance, recent ledger, available catalog
//   - admin/owner: optional employee_id query param shows that employee;
//                  otherwise returns leaderboard + pending redemptions.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import {
  awardPoints,
  getBalance,
  getLedger,
  getLeaderboard,
  listRewards,
  listRedemptions,
  requestRedemption,
  sweepWeeklyNoIncident,
  type IncentiveTrigger,
} from '@/lib/workforce/incentives';

function isAdmin(role: string | undefined): boolean {
  return role === 'owner' || role === 'admin';
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  const { searchParams } = new URL(req.url);
  const tid = ctx.tenant.id;

  if (isAdmin(session.role)) {
    const empParam = searchParams.get('employee_id');
    if (empParam) {
      const employeeId = parseInt(empParam, 10);
      const [balance, ledger] = await Promise.all([
        getBalance(tid, employeeId),
        getLedger(tid, employeeId, 100),
      ]);
      return NextResponse.json({ balance, ledger });
    }
    const periodDays = parseInt(searchParams.get('period_days') ?? '30', 10);
    const [leaderboard, rewards, pending] = await Promise.all([
      getLeaderboard(tid, { period_days: periodDays, limit: 20 }),
      listRewards(tid),
      listRedemptions(tid, { status: 'pending', limit: 50 }),
    ]);
    return NextResponse.json({ leaderboard, rewards, pending_redemptions: pending });
  }

  // Employee view
  const me = await getEmployeeByUserId(tid, ctx.userId);
  if (!me) return NextResponse.json({ error: 'No employee record' }, { status: 404 });

  const [balance, ledger, rewards, myRedemptions] = await Promise.all([
    getBalance(tid, me.id),
    getLedger(tid, me.id, 25),
    listRewards(tid, { active_only: true }),
    listRedemptions(tid, { employee_id: me.id, limit: 25 }),
  ]);
  return NextResponse.json({ balance, ledger, rewards, redemptions: myRedemptions });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  const body = await req.json();
  const tid = ctx.tenant.id;
  const action = body.action as string;

  if (action === 'redeem') {
    const me = await getEmployeeByUserId(tid, ctx.userId);
    if (!me) return NextResponse.json({ error: 'No employee record' }, { status: 404 });
    const result = await requestRedemption(tid, me.id, body.reward_id, body.notes);
    return NextResponse.json(result, { status: result.ok ? 201 : 400 });
  }

  if (!isAdmin(session.role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  if (action === 'award') {
    const actor = await getEmployeeByUserId(tid, ctx.userId);
    const result = await awardPoints(tid, {
      employee_id: body.employee_id,
      trigger: (body.trigger as IncentiveTrigger) ?? 'manager_award',
      points: body.points,
      reason: body.reason,
      awarded_by: actor?.id,
      awarded_by_kind: 'manager',
    });
    return NextResponse.json(result, { status: result.awarded ? 201 : 400 });
  }

  if (action === 'sweep_no_incident') {
    const result = await sweepWeeklyNoIncident(tid);
    return NextResponse.json(result);
  }

  return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
}
