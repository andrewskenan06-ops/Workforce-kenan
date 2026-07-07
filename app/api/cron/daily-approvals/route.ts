// Daily Time Approval — SMS reminder cron
//
// Runs morning + late-morning. For each active tenant, finds employees whose
// yesterday entry is still un-approved (and not in active dispute) and sends
// an SMS nudge. Each entry is reminded at most once per 12h to avoid spam.
//
// Wire-up in vercel.json:
//   { "path": "/api/cron/daily-approvals", "schedule": "0 13 * * *" }  // 9am ET
//   { "path": "/api/cron/daily-approvals", "schedule": "0 17 * * *" }  // 1pm ET

import { NextResponse } from 'next/server';
import { sql } from '@/lib/db';
import { getReminderTargets, markReminderSent } from '@/lib/workforce/daily-approvals';
import { sendNotification } from '@/lib/workforce/notifications';

export async function GET(request: Request) {
  const authHeader = request.headers.get('authorization');
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const tenants = (await sql`
    SELECT id, name FROM tenants WHERE status = 'active'
  `) as Array<{ id: string; name: string }>;

  const results: Array<{ tenant: string; sent: number; skipped: number; errors: number }> = [];

  for (const tenant of tenants) {
    const targets = await getReminderTargets(tenant.id);
    let sent = 0;
    let skipped = 0;
    let errors = 0;

    for (const t of targets) {
      if (!t.phone) { skipped++; continue; }
      try {
        await sendNotification({
          tenantId: tenant.id,
          employeeId: t.employee_id,
          category: 'clock',
          title: "Approve yesterday's time",
          message: `Hi ${t.first_name}, please open the app and approve yesterday's hours (${t.total_hours}h). You can't clock in today until you do.`,
          channel: 'sms',
          referenceType: 'timesheet_entry',
          referenceId: t.entry_id,
          aiTriggered: true,
          aiTriggerReason: 'daily_approval_pending',
        });
        await markReminderSent(tenant.id, t.entry_id);
        sent++;
      } catch (err) {
        console.error(`[daily-approvals cron] tenant=${tenant.id} entry=${t.entry_id}`, err);
        errors++;
      }
    }

    results.push({ tenant: tenant.name, sent, skipped, errors });
  }

  return NextResponse.json({ ok: true, results, ranAt: new Date().toISOString() });
}
