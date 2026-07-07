// AI Briefing Generation API
//
// POST → generate a briefing draft using Claude
//
// Request body:
//   { category, scheduled_date, admin_notes?, weather?, interaction_type?,
//     gates_clock_in?, gates_clock_out?, company_values?, recent_incidents? }
//
// Returns a draft briefing — admin must review and publish.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import { generateDailyBriefing, generateEquipmentChecklist } from '@/lib/workforce/ai-briefings';

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const ctx = await requireTenantContext();
  const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
  const body = await req.json();

  const {
    category = 'culture',
    scheduled_date,
    admin_notes,
    weather,
    interaction_type,
    gates_clock_in,
    gates_clock_out,
    company_values,
    recent_incidents,
    equipment_items,
  } = body;

  if (!scheduled_date) {
    return NextResponse.json({ error: 'scheduled_date is required' }, { status: 400 });
  }

  try {
    // Equipment checklists don't need AI — template-based
    if (category === 'equipment' && equipment_items?.length) {
      const result = await generateEquipmentChecklist(
        ctx.tenant.id,
        scheduled_date,
        equipment_items,
        employee?.id
      );
      return NextResponse.json(result, { status: 201 });
    }

    // AI-generated briefing
    const result = await generateDailyBriefing({
      tenantId: ctx.tenant.id,
      scheduledDate: scheduled_date,
      category,
      adminNotes: admin_notes,
      weather,
      recentIncidents: recent_incidents,
      companyValues: company_values,
      createdBy: employee?.id,
      interactionType: interaction_type,
      gatesClockIn: gates_clock_in,
      gatesClockOut: gates_clock_out,
    });

    return NextResponse.json(result, { status: 201 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
