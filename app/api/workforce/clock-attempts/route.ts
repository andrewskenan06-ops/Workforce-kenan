// Admin: read recent clock-attempt log entries. Useful for diagnosing
// "I clocked in but no record exists" reports — every attempt at the
// terminal/web API is logged here whether it succeeded or failed.
//
// GET ?employee_id=X&limit=N&only_failures=1

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { sql } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext();
  const { searchParams } = new URL(req.url);
  const employeeId = searchParams.get('employee_id');
  const limit = Math.min(parseInt(searchParams.get('limit') ?? '100'), 500);
  const onlyFailures = searchParams.get('only_failures') === '1';

  let rows;
  if (employeeId && onlyFailures) {
    rows = await sql`
      SELECT a.*, e.first_name, e.last_name
      FROM workforce_clock_attempts a
      LEFT JOIN workforce_employees e ON e.id = a.employee_id AND e.tenant_id = a.tenant_id
      WHERE a.tenant_id = ${ctx.tenant.id}
        AND a.employee_id = ${parseInt(employeeId)}
        AND a.success = false
      ORDER BY a.attempted_at DESC
      LIMIT ${limit}
    `;
  } else if (employeeId) {
    rows = await sql`
      SELECT a.*, e.first_name, e.last_name
      FROM workforce_clock_attempts a
      LEFT JOIN workforce_employees e ON e.id = a.employee_id AND e.tenant_id = a.tenant_id
      WHERE a.tenant_id = ${ctx.tenant.id}
        AND a.employee_id = ${parseInt(employeeId)}
      ORDER BY a.attempted_at DESC
      LIMIT ${limit}
    `;
  } else if (onlyFailures) {
    rows = await sql`
      SELECT a.*, e.first_name, e.last_name
      FROM workforce_clock_attempts a
      LEFT JOIN workforce_employees e ON e.id = a.employee_id AND e.tenant_id = a.tenant_id
      WHERE a.tenant_id = ${ctx.tenant.id}
        AND a.success = false
      ORDER BY a.attempted_at DESC
      LIMIT ${limit}
    `;
  } else {
    rows = await sql`
      SELECT a.*, e.first_name, e.last_name
      FROM workforce_clock_attempts a
      LEFT JOIN workforce_employees e ON e.id = a.employee_id AND e.tenant_id = a.tenant_id
      WHERE a.tenant_id = ${ctx.tenant.id}
      ORDER BY a.attempted_at DESC
      LIMIT ${limit}
    `;
  }

  return NextResponse.json({ data: rows });
}
