// Credentials API — employee + admin views
//
// GET  → employee: own credentials, admin: all or filtered
// POST → admin: create credential for an employee

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import { sql } from '@/lib/db';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const ctx = await requireTenantContext();
  const { searchParams } = new URL(req.url);

  if (session.role === 'employee') {
    const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
    if (!employee) return NextResponse.json({ error: 'No employee record' }, { status: 404 });

    const credentials = await sql`
      SELECT * FROM workforce_credentials
      WHERE tenant_id = ${ctx.tenant.id} AND employee_id = ${employee.id}
      ORDER BY expiry_date ASC NULLS LAST
    `;
    return NextResponse.json({ credentials });
  }

  // Admin: all credentials or filtered by employee
  const employeeId = searchParams.get('employee_id');
  const status = searchParams.get('status');
  const expiringSoon = searchParams.get('expiring_soon') === 'true';

  if (expiringSoon) {
    const credentials = await sql`
      SELECT c.*, e.first_name, e.last_name, e.employee_number
      FROM workforce_credentials c
      JOIN workforce_employees e ON e.id = c.employee_id AND e.tenant_id = c.tenant_id
      WHERE c.tenant_id = ${ctx.tenant.id}
        AND c.expiry_date IS NOT NULL
        AND c.expiry_date <= (CURRENT_DATE + interval '30 days')
        AND c.status != 'revoked'
      ORDER BY c.expiry_date ASC
    `;
    return NextResponse.json({ credentials });
  }

  if (employeeId) {
    const credentials = await sql`
      SELECT * FROM workforce_credentials
      WHERE tenant_id = ${ctx.tenant.id} AND employee_id = ${parseInt(employeeId)}
      ORDER BY expiry_date ASC NULLS LAST
    `;
    return NextResponse.json({ credentials });
  }

  const credentials = await sql`
    SELECT c.*, e.first_name, e.last_name, e.employee_number
    FROM workforce_credentials c
    JOIN workforce_employees e ON e.id = c.employee_id AND e.tenant_id = c.tenant_id
    WHERE c.tenant_id = ${ctx.tenant.id}
    ORDER BY c.expiry_date ASC NULLS LAST
    LIMIT 100
  `;
  return NextResponse.json({ credentials });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const ctx = await requireTenantContext();
  const body = await req.json();
  const { action } = body;

  // Create credential
  if (!action || action === 'create') {
    if (!body.employee_id || !body.credential_type || !body.credential_name) {
      return NextResponse.json({ error: 'employee_id, credential_type, credential_name required' }, { status: 400 });
    }

    const rows = await sql`
      INSERT INTO workforce_credentials (
        tenant_id, employee_id, credential_type, credential_name,
        issuing_authority, credential_number, issued_date, expiry_date,
        document_url, notes, ai_renewal_reminder_days
      ) VALUES (
        ${ctx.tenant.id}, ${body.employee_id}, ${body.credential_type}, ${body.credential_name},
        ${body.issuing_authority ?? null}, ${body.credential_number ?? null},
        ${body.issued_date ?? null}, ${body.expiry_date ?? null},
        ${body.document_url ?? null}, ${body.notes ?? null}, ${body.reminder_days ?? 30}
      ) RETURNING *
    `;
    return NextResponse.json({ credential: (rows as any[])[0] }, { status: 201 });
  }

  // Verify credential
  if (action === 'verify') {
    const admin = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
    const rows = await sql`
      UPDATE workforce_credentials SET
        is_verified = true, verified_by = ${admin?.id ?? null}, verified_at = NOW(), updated_at = NOW()
      WHERE tenant_id = ${ctx.tenant.id} AND id = ${body.id}
      RETURNING *
    `;
    return NextResponse.json({ credential: (rows as any[])[0] });
  }

  return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
}
