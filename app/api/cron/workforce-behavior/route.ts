// Daily behavior loop — runs at 3am ET to evaluate yesterday for every
// active employee. Detects no-shows, left-early, perfect days; on Sundays
// rolls up weekly perfect-week kudos; on the 1st of the month rolls up
// clean-month kudos.

import { NextResponse } from 'next/server';
import { sql } from '@/lib/db';
import { evaluateEmployeeDay, evaluateWeeklyBehavior, evaluateMonthlyBehavior } from '@/lib/workforce/behavior';

export const dynamic = 'force-dynamic';

const TZ = 'America/New_York';

function todayInTz(d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

function addDays(iso: string, days: number): string {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function dayOfWeekInTz(): number {
  const today = todayInTz();
  return new Date(today + 'T12:00:00Z').getUTCDay(); // 0 = Sunday
}

export async function GET(request: Request) {
  const auth = request.headers.get('authorization');
  if (auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const today = todayInTz();
  const yesterday = addDays(today, -1);
  const dow = dayOfWeekInTz();
  const isSunday = dow === 0;
  const isFirstOfMonth = today.endsWith('-01');

  const tenants = (await sql`SELECT id, name FROM tenants WHERE status = 'active'`) as Array<{ id: string; name: string }>;

  const summary: Array<{ tenant: string; daily: number; weekly: number; monthly: number; errors: number }> = [];

  for (const tenant of tenants) {
    const employees = (await sql`
      SELECT id FROM workforce_employees
      WHERE tenant_id = ${tenant.id} AND employment_status = 'active'
    `) as Array<{ id: number }>;

    let dailyCount = 0;
    let weeklyCount = 0;
    let monthlyCount = 0;
    let errorCount = 0;

    for (const emp of employees) {
      try {
        const r = await evaluateEmployeeDay(tenant.id, emp.id, yesterday);
        dailyCount += r.cases_created.length + r.kudos_created.length;
      } catch (err) {
        console.error(`[behavior cron] daily tenant=${tenant.id} emp=${emp.id}`, err);
        errorCount++;
      }

      if (isSunday) {
        try {
          const r = await evaluateWeeklyBehavior(tenant.id, emp.id, yesterday);
          if (r.kudos_id) weeklyCount++;
        } catch (err) {
          console.error(`[behavior cron] weekly tenant=${tenant.id} emp=${emp.id}`, err);
          errorCount++;
        }
      }

      if (isFirstOfMonth) {
        try {
          const r = await evaluateMonthlyBehavior(tenant.id, emp.id);
          if (r.kudos_id) monthlyCount++;
        } catch (err) {
          console.error(`[behavior cron] monthly tenant=${tenant.id} emp=${emp.id}`, err);
          errorCount++;
        }
      }
    }

    summary.push({ tenant: tenant.name, daily: dailyCount, weekly: weeklyCount, monthly: monthlyCount, errors: errorCount });
  }

  return NextResponse.json({ ok: true, ranAt: new Date().toISOString(), evaluated_for: yesterday, summary });
}
