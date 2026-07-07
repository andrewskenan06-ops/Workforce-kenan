// Departments — admin only. Used by the schedule builder to let an admin
// pick "all Drivers", "all Yard", etc. in one click.

import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { sql } from '@/lib/db';

function adminGuard(role: string | undefined) {
  return role === 'owner' || role === 'admin';
}

interface DepartmentRow {
  id: number;
  name: string;
  employee_count: number;
}

export async function GET() {
  const session = await getSession();
  if (!session || !adminGuard(session.role)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext(session);

  const rows = (await sql`
    SELECT d.id, d.name,
      COUNT(e.id) FILTER (WHERE e.employment_status = 'active')::int AS employee_count
    FROM workforce_departments d
    LEFT JOIN workforce_employees e ON e.department_id = d.id AND e.tenant_id = d.tenant_id
    WHERE d.tenant_id = ${ctx.tenant.id}
    GROUP BY d.id, d.name
    ORDER BY d.name
  `) as DepartmentRow[];

  return NextResponse.json({ departments: rows });
}
