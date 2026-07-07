// Diagnostic endpoint — shows the clock-in/clock-out gate state for an employee
// alongside the briefings the gate considers and any existing completion rows.
// Admin-only. Use this when the terminal/portal says "complete N briefings"
// but the briefing list looks empty.
//
// GET /api/workforce/debug/clock-gate?employee_id=123

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { sql } from '@/lib/db';
import { getTenantTimezone, todayInTimezone } from '@/lib/workforce/pin-auth';
import { getClockStatus } from '@/lib/workforce/clock';
import {
  hasCompletedGateBriefings,
  getTodaysBriefings,
  hasCompletedClockOutBriefings,
  getClockOutBriefings,
} from '@/lib/workforce/briefings';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Admin only' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const employeeId = parseInt(searchParams.get('employee_id') ?? '0');
  if (!employeeId) return NextResponse.json({ error: 'employee_id required' }, { status: 400 });

  const tenantRows = (await sql`SELECT id, name FROM tenants WHERE status = 'active' ORDER BY created_at LIMIT 1`) as Array<{ id: string; name: string }>;
  const tenantId = tenantRows[0].id;

  const tz = await getTenantTimezone(tenantId);
  const today = todayInTimezone(tz);

  const [clockStatus, clockInGate, clockOutGate, todaysBriefings, clockOutBriefings] = await Promise.all([
    getClockStatus(tenantId, employeeId),
    hasCompletedGateBriefings(tenantId, employeeId, today),
    hasCompletedClockOutBriefings(tenantId, employeeId, today),
    getTodaysBriefings(tenantId, employeeId, today),
    getClockOutBriefings(tenantId, employeeId, today),
  ]);

  // All raw briefings the system can see for this tenant + their completion rows
  const allBriefings = await sql`
    SELECT id, title, status, briefing_type, scheduled_date,
           gates_clock_in, gates_clock_out, target_audience, target_ids,
           briefing_category
    FROM workforce_briefings
    WHERE tenant_id = ${tenantId}
    ORDER BY id DESC
  `;

  const completions = await sql`
    SELECT id, briefing_id, gate_context, interaction_passed, completed_at, attempts, started_at
    FROM workforce_briefing_completions
    WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId}
    ORDER BY id DESC
  `;

  return NextResponse.json({
    tenant: tenantRows[0],
    employee_id: employeeId,
    timezone: tz,
    today,
    clock_status: clockStatus,
    clock_in_gate: clockInGate,
    clock_out_gate: clockOutGate,
    todays_briefings_count: todaysBriefings.length,
    todays_briefings: todaysBriefings.map((b) => ({
      id: b.id,
      title: b.title,
      gates_clock_in: b.gates_clock_in,
      gates_clock_out: b.gates_clock_out,
      briefing_type: b.briefing_type,
      scheduled_date: b.scheduled_date,
      status: b.status,
      completion: b.completion ? {
        interaction_passed: b.completion.interaction_passed,
        completed_at: b.completion.completed_at,
      } : null,
    })),
    clock_out_briefings_count: clockOutBriefings.length,
    clock_out_briefings: clockOutBriefings.map((b) => ({
      id: b.id,
      title: b.title,
      gates_clock_in: b.gates_clock_in,
      gates_clock_out: b.gates_clock_out,
      briefing_type: b.briefing_type,
      completion: b.completion ? {
        interaction_passed: b.completion.interaction_passed,
        completed_at: b.completion.completed_at,
      } : null,
    })),
    all_briefings_in_tenant: allBriefings,
    employee_completions: completions,
  });
}
