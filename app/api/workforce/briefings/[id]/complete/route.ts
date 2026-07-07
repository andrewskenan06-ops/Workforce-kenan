// Briefing completion API — employee submits their interaction response
//
// POST { response: {...}, passed: boolean }

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import { getBriefing, startBriefing, completeBriefingInteraction } from '@/lib/workforce/briefings';

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const ctx = await requireTenantContext();
  const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
  if (!employee) return NextResponse.json({ error: 'No employee record' }, { status: 404 });

  const { id } = await params;
  const briefingId = parseInt(id, 10);
  if (isNaN(briefingId)) return NextResponse.json({ error: 'Invalid briefing ID' }, { status: 400 });

  const briefing = await getBriefing(ctx.tenant.id, briefingId);
  if (!briefing || briefing.status !== 'published') {
    return NextResponse.json({ error: 'Briefing not found' }, { status: 404 });
  }

  const body = await req.json();
  const { action } = body;

  // Start watching — creates/resets the completion record
  if (action === 'start') {
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null;
    const userAgent = req.headers.get('user-agent') ?? null;
    const deviceType = /mobile|android|iphone|ipad/i.test(userAgent ?? '') ? 'mobile' : 'desktop';
    const gateContext = body.context === 'clock_out' ? 'clock_out' : 'clock_in';

    const completion = await startBriefing(ctx.tenant.id, briefingId, employee.id, {
      device_type: deviceType,
      ip_address: ip ?? undefined,
      user_agent: userAgent ?? undefined,
      gate_context: gateContext,
    });
    return NextResponse.json({ completion });
  }

  // Submit interaction response
  if (action === 'submit') {
    const { response, passed } = body;
    if (response === undefined || passed === undefined) {
      return NextResponse.json({ error: 'response and passed are required' }, { status: 400 });
    }

    // Validate based on interaction type
    let isValid = passed;
    if (briefing.interaction_type === 'quiz' && briefing.interaction_config) {
      const config = briefing.interaction_config as { correct_answer?: string };
      if (config.correct_answer) {
        isValid = response?.answer === config.correct_answer;
      }
    }

    const completion = await completeBriefingInteraction(
      ctx.tenant.id,
      briefingId,
      employee.id,
      response,
      isValid
    );

    return NextResponse.json({ completion, passed: isValid });
  }

  return NextResponse.json({ error: 'Invalid action. Use: start, submit' }, { status: 400 });
}
