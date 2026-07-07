// Documents API — employee + admin views
//
// GET  → employee: visible docs + acks, admin: all docs
// POST → admin: create/upload doc, employee: acknowledge doc

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import { sql } from '@/lib/db';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const ctx = await requireTenantContext();

  if (session.role === 'employee') {
    const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
    if (!employee) return NextResponse.json({ error: 'No employee record' }, { status: 404 });

    // Employee sees company-wide docs + their own personal docs
    const documents = await sql`
      SELECT d.*,
        EXISTS(SELECT 1 FROM workforce_document_acks a WHERE a.document_id = d.id AND a.employee_id = ${employee.id}) AS acknowledged
      FROM workforce_documents d
      WHERE d.tenant_id = ${ctx.tenant.id}
        AND (d.visible_to_employees = true OR d.employee_id = ${employee.id})
      ORDER BY d.created_at DESC
    `;
    return NextResponse.json({ documents });
  }

  // Admin: all documents
  const documents = await sql`
    SELECT d.*, e.first_name, e.last_name
    FROM workforce_documents d
    LEFT JOIN workforce_employees e ON e.id = d.employee_id AND e.tenant_id = d.tenant_id
    WHERE d.tenant_id = ${ctx.tenant.id}
    ORDER BY d.created_at DESC
    LIMIT 100
  `;
  return NextResponse.json({ documents });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const ctx = await requireTenantContext();
  const body = await req.json();
  const { action } = body;

  // Employee: acknowledge document
  if (action === 'acknowledge') {
    const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
    if (!employee) return NextResponse.json({ error: 'No employee record' }, { status: 404 });

    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null;
    await sql`
      INSERT INTO workforce_document_acks (tenant_id, document_id, employee_id, ip_address)
      VALUES (${ctx.tenant.id}, ${body.document_id}, ${employee.id}, ${ip})
      ON CONFLICT (tenant_id, document_id, employee_id) DO NOTHING
    `;
    return NextResponse.json({ acknowledged: true });
  }

  // Admin: create document
  if (session.role === 'employee') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const admin = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);

  if (!body.title || !body.file_url) {
    return NextResponse.json({ error: 'title and file_url required' }, { status: 400 });
  }

  const rows = await sql`
    INSERT INTO workforce_documents (
      tenant_id, employee_id, title, category, description, file_url, file_name,
      mime_type, visible_to_employees, requires_ack, uploaded_by
    ) VALUES (
      ${ctx.tenant.id}, ${body.employee_id ?? null}, ${body.title}, ${body.category ?? 'other'},
      ${body.description ?? null}, ${body.file_url}, ${body.file_name ?? null},
      ${body.mime_type ?? null}, ${body.visible_to_employees ?? true},
      ${body.requires_ack ?? false}, ${admin?.id ?? null}
    ) RETURNING *
  `;
  return NextResponse.json({ document: (rows as any[])[0] }, { status: 201 });
}
