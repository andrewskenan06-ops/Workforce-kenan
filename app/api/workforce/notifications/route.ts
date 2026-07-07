// Notification API
//
// GET  → employee's notification history
// POST → admin: send notification, dispatch schedules, trigger reminders

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import { sql } from '@/lib/db';
import {
  sendNotification,
  notifyAllEmployees,
  notifyEmployees,
  notifySchedulePublished,
  notifyBriefingAvailable,
} from '@/lib/workforce/notifications';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const ctx = await requireTenantContext();
  const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
  if (!employee) return NextResponse.json({ error: 'No employee record' }, { status: 404 });

  const { searchParams } = new URL(req.url);
  const limit = parseInt(searchParams.get('limit') ?? '30');

  const notifications = await sql`
    SELECT id, channel, category, title, message, status, sent_at, read_at, ai_triggered, created_at
    FROM workforce_notifications
    WHERE tenant_id = ${ctx.tenant.id} AND employee_id = ${employee.id}
    ORDER BY created_at DESC
    LIMIT ${limit}
  `;

  // Mark unread as read
  await sql`
    UPDATE workforce_notifications SET read_at = NOW()
    WHERE tenant_id = ${ctx.tenant.id} AND employee_id = ${employee.id} AND read_at IS NULL
  `;

  return NextResponse.json({ notifications });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const ctx = await requireTenantContext();
  const body = await req.json();
  const { action } = body;

  // Dispatch schedule notifications to affected employees
  if (action === 'dispatch_schedules') {
    const { week_start, week_end } = body;
    if (!week_start || !week_end) return NextResponse.json({ error: 'week_start and week_end required' }, { status: 400 });

    const schedules = (await sql`
      SELECT DISTINCT s.employee_id, s.schedule_date, s.start_time, s.end_time
      FROM workforce_schedules s
      WHERE s.tenant_id = ${ctx.tenant.id}
        AND s.schedule_date >= ${week_start}
        AND s.schedule_date <= ${week_end}
        AND s.status = 'published'
        AND s.dispatched_at IS NULL
    `) as Array<{ employee_id: number; schedule_date: string; start_time: string; end_time: string }>;

    let sent = 0;
    for (const s of schedules) {
      await notifySchedulePublished(ctx.tenant.id, s.employee_id, s.schedule_date, s.start_time, s.end_time);
      sent++;
    }

    // Mark as dispatched
    await sql`
      UPDATE workforce_schedules SET dispatched_at = NOW(), dispatch_method = 'sms'
      WHERE tenant_id = ${ctx.tenant.id}
        AND schedule_date >= ${week_start}
        AND schedule_date <= ${week_end}
        AND status = 'published'
        AND dispatched_at IS NULL
    `;

    return NextResponse.json({ dispatched: sent });
  }

  // Notify about a new briefing
  if (action === 'notify_briefing') {
    const { briefing_id, briefing_title, employee_ids } = body;
    if (!briefing_title) return NextResponse.json({ error: 'briefing_title required' }, { status: 400 });

    if (employee_ids?.length) {
      for (const empId of employee_ids) {
        await notifyBriefingAvailable(ctx.tenant.id, empId, briefing_title);
      }
      return NextResponse.json({ notified: employee_ids.length });
    }

    // Notify all active employees
    const count = await notifyAllEmployees(
      ctx.tenant.id,
      'briefing',
      'New Briefing',
      `"${briefing_title}" is ready. Complete it before clocking in.`,
      { referenceType: 'briefing', referenceId: briefing_id }
    );
    return NextResponse.json({ notified: count });
  }

  // Send custom notification
  if (action === 'send') {
    const { employee_id, employee_ids, category, title, message, channel } = body;
    if (!title || !message) return NextResponse.json({ error: 'title and message required' }, { status: 400 });

    if (employee_ids?.length) {
      const count = await notifyEmployees(ctx.tenant.id, employee_ids, category ?? 'bulletin', title, message, { channel });
      return NextResponse.json({ sent: count });
    }

    if (employee_id) {
      const result = await sendNotification({ tenantId: ctx.tenant.id, employeeId: employee_id, category: category ?? 'bulletin', title, message, channel });
      return NextResponse.json(result);
    }

    // Broadcast to all
    const count = await notifyAllEmployees(ctx.tenant.id, category ?? 'bulletin', title, message, { channel });
    return NextResponse.json({ sent: count });
  }

  return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
}
