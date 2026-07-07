// PTO Anniversary Reset — daily cron.
//
// Policy: PTO does not stack year-over-year. On each hire-date anniversary
// the employee's PTO balance is reset to max_balance (the cap the admin
// set). This sweep handles the audit log proactively; the same logic also
// runs lazily inside getEmployeeAccruals so a missed cron day doesn't
// leave stale balances.
//
// Wire-up in vercel.json:
//   { "path": "/api/cron/pto-anniversary-reset", "schedule": "0 6 * * *" }  // 2am ET

import { NextResponse } from 'next/server';
import { sql } from '@/lib/db';
import { resetPtoIfAnniversaryDue } from '@/lib/workforce/time-off';

export async function GET(request: Request) {
  const authHeader = request.headers.get('authorization');
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const tenants = (await sql`
    SELECT id FROM tenants WHERE status = 'active'
  `) as Array<{ id: string }>;

  const results: Array<{ tenant: string; reset: number; checked: number }> = [];

  for (const tenant of tenants) {
    const employees = (await sql`
      SELECT id FROM workforce_employees
      WHERE tenant_id = ${tenant.id} AND employment_status = 'active'
    `) as Array<{ id: number }>;

    let reset = 0;
    for (const emp of employees) {
      const did = await resetPtoIfAnniversaryDue(tenant.id, emp.id);
      if (did) reset += 1;
    }
    results.push({ tenant: tenant.id, reset, checked: employees.length });
  }

  return NextResponse.json({ ok: true, results });
}
