// Certificate issuance + PDF generation for a briefing completion.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { issueCertificate, renderCertificatePdf } from '@/lib/workforce/certificates';
import { sql } from '@/lib/db';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  const { id } = await params;
  const certs = await sql`
    SELECT c.*, (e.first_name || ' ' || e.last_name) AS employee_name
    FROM workforce_briefing_certificates c
    JOIN workforce_employees e ON e.id = c.employee_id
    WHERE c.tenant_id = ${ctx.tenant.id} AND c.briefing_id = ${Number(id)}
    ORDER BY c.issued_at DESC
  `;
  return NextResponse.json({ certificates: certs });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();
  const body = await req.json().catch(() => ({}));
  const { id } = await params;

  if (body.action === 'issue' && body.completion_id) {
    const cert = await issueCertificate(ctx.tenant.id, Number(body.completion_id));
    if (!cert) return NextResponse.json({ error: 'Briefing does not issue certificates or not passed' }, { status: 400 });
    return NextResponse.json({ certificate: cert });
  }

  if (body.action === 'render_pdf' && body.certificate_id) {
    const result = await renderCertificatePdf(ctx.tenant.id, Number(body.certificate_id));
    return NextResponse.json({ url: result.url });
  }

  // Default — treat briefing id as implied: issue if completion_id provided
  if (body.completion_id) {
    const cert = await issueCertificate(ctx.tenant.id, Number(body.completion_id));
    if (!cert) return NextResponse.json({ error: 'Briefing does not issue certificates' }, { status: 400 });
    return NextResponse.json({ certificate: cert, briefing_id: Number(id) });
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
}
