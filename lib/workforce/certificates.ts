// Briefing certificates.
//
// When an employee completes a briefing marked `issues_certificate`, a
// certificate row is created (with optional expiry). If the briefing also has
// `certificate_credential_type` set, we create a matching workforce_credentials
// row so the employee's credential wall includes it automatically.
//
// PDF rendering is lazy — generated on first view / request. We use pdf-lib
// which is already in the ERP for pay stubs and invoices.

import { sql } from '@/lib/db';
import crypto from 'crypto';

export interface BriefingCertificate {
  id: number;
  tenant_id: string;
  briefing_id: number;
  completion_id: number;
  employee_id: number;
  certificate_number: string;
  issued_at: string;
  expires_at: string | null;
  pdf_url: string | null;
  pdf_generated_at: string | null;
  credential_id: number | null;
  verification_token: string;
  revoked_at: string | null;
  revoked_reason: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

function generateCertificateNumber(briefingId: number, employeeId: number): string {
  const y = new Date().getFullYear();
  const seq = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `CERT-${y}-B${briefingId}-E${employeeId}-${seq}`;
}

function generateToken(): string {
  return crypto.randomBytes(24).toString('base64url');
}

/** Issue a certificate for a completed briefing. Idempotent per completion. */
export async function issueCertificate(
  tenantId: string,
  completionId: number
): Promise<BriefingCertificate | null> {
  // Does the briefing even issue certificates?
  const rows = (await sql`
    SELECT bc.id AS completion_id, bc.briefing_id, bc.employee_id, bc.interaction_passed,
      b.issues_certificate, b.certificate_validity_days, b.certificate_credential_type,
      b.title AS briefing_title
    FROM workforce_briefing_completions bc
    JOIN workforce_briefings b ON b.id = bc.briefing_id AND b.tenant_id = bc.tenant_id
    WHERE bc.tenant_id = ${tenantId} AND bc.id = ${completionId}
    LIMIT 1
  `) as unknown as Array<{
    completion_id: number;
    briefing_id: number;
    employee_id: number;
    interaction_passed: boolean | null;
    issues_certificate: boolean;
    certificate_validity_days: number | null;
    certificate_credential_type: string | null;
    briefing_title: string;
  }>;
  if (!rows[0] || !rows[0].issues_certificate || !rows[0].interaction_passed) return null;

  // Idempotent
  const existing = (await sql`
    SELECT * FROM workforce_briefing_certificates
    WHERE tenant_id = ${tenantId} AND completion_id = ${completionId}
    LIMIT 1
  `) as unknown as BriefingCertificate[];
  if (existing[0]) return existing[0];

  const row = rows[0];
  const certNumber = generateCertificateNumber(row.briefing_id, row.employee_id);
  const token = generateToken();
  const expiresAt = row.certificate_validity_days
    ? new Date(Date.now() + row.certificate_validity_days * 86_400_000).toISOString()
    : null;

  const inserted = (await sql`
    INSERT INTO workforce_briefing_certificates (
      tenant_id, briefing_id, completion_id, employee_id,
      certificate_number, expires_at, verification_token,
      metadata
    ) VALUES (
      ${tenantId}, ${row.briefing_id}, ${row.completion_id}, ${row.employee_id},
      ${certNumber}, ${expiresAt}, ${token},
      ${JSON.stringify({ briefing_title: row.briefing_title })}
    )
    RETURNING *
  `) as unknown as BriefingCertificate[];

  // Optionally create a credential record
  if (row.certificate_credential_type) {
    const credRows = (await sql`
      INSERT INTO workforce_credentials (
        tenant_id, employee_id, credential_type, credential_name,
        issuing_authority, credential_number, issued_date, expiry_date,
        status, is_verified, verified_at
      ) VALUES (
        ${tenantId}, ${row.employee_id}, ${row.certificate_credential_type}, ${row.briefing_title},
        'Workforce Module', ${certNumber}, CURRENT_DATE, ${expiresAt ? expiresAt.slice(0, 10) : null},
        'active', true, NOW()
      )
      RETURNING id
    `) as unknown as Array<{ id: number }>;
    if (credRows[0]) {
      await sql`
        UPDATE workforce_briefing_certificates SET credential_id = ${credRows[0].id}
        WHERE id = ${inserted[0].id}
      `;
      inserted[0].credential_id = credRows[0].id;
    }
  }

  return inserted[0];
}

/** Render a certificate PDF with pdf-lib and return (url, buffer). Stored on Blob. */
export async function renderCertificatePdf(
  tenantId: string,
  certificateId: number
): Promise<{ url: string; buffer: Buffer }> {
  const rows = (await sql`
    SELECT c.*, b.title AS briefing_title, e.first_name, e.last_name, e.employee_number,
      t.name AS tenant_name
    FROM workforce_briefing_certificates c
    JOIN workforce_briefings b ON b.id = c.briefing_id
    JOIN workforce_employees e ON e.id = c.employee_id
    JOIN tenants t ON t.id = c.tenant_id
    WHERE c.tenant_id = ${tenantId} AND c.id = ${certificateId}
    LIMIT 1
  `) as unknown as Array<BriefingCertificate & {
    briefing_title: string;
    first_name: string;
    last_name: string;
    employee_number: string;
    tenant_name: string;
  }>;
  if (!rows[0]) throw new Error(`Certificate ${certificateId} not found`);
  const cert = rows[0];

  const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');

  const pdf = await PDFDocument.create();
  const page = pdf.addPage([792, 612]); // 11x8.5 landscape letter
  const titleFont = await pdf.embedFont(StandardFonts.HelveticaBold);
  const bodyFont = await pdf.embedFont(StandardFonts.Helvetica);
  const italicFont = await pdf.embedFont(StandardFonts.HelveticaOblique);

  // Border
  page.drawRectangle({
    x: 36, y: 36, width: 720, height: 540,
    borderColor: rgb(0.15, 0.25, 0.45),
    borderWidth: 3,
  });
  page.drawRectangle({
    x: 48, y: 48, width: 696, height: 516,
    borderColor: rgb(0.4, 0.6, 0.85),
    borderWidth: 1,
  });

  // Header
  page.drawText('Certificate of Completion', {
    x: 120, y: 490, size: 42, font: titleFont, color: rgb(0.1, 0.2, 0.45),
  });

  page.drawText(`Issued by ${cert.tenant_name}`, {
    x: 120, y: 450, size: 14, font: italicFont, color: rgb(0.3, 0.3, 0.3),
  });

  // Awardee
  page.drawText('This certifies that', {
    x: 120, y: 380, size: 14, font: bodyFont, color: rgb(0.2, 0.2, 0.2),
  });
  page.drawText(`${cert.first_name} ${cert.last_name}`, {
    x: 120, y: 340, size: 32, font: titleFont, color: rgb(0.1, 0.1, 0.2),
  });
  page.drawText(`Employee #${cert.employee_number}`, {
    x: 120, y: 315, size: 11, font: bodyFont, color: rgb(0.4, 0.4, 0.4),
  });

  // Achievement
  page.drawText('has successfully completed', {
    x: 120, y: 275, size: 13, font: bodyFont, color: rgb(0.2, 0.2, 0.2),
  });
  page.drawText(cert.briefing_title, {
    x: 120, y: 240, size: 20, font: titleFont, color: rgb(0.15, 0.3, 0.5),
  });

  // Metadata
  const issued = new Date(cert.issued_at).toLocaleDateString('en-US', {
    year: 'numeric', month: 'long', day: 'numeric',
  });
  page.drawText(`Issued: ${issued}`, {
    x: 120, y: 180, size: 11, font: bodyFont, color: rgb(0.3, 0.3, 0.3),
  });
  if (cert.expires_at) {
    const exp = new Date(cert.expires_at).toLocaleDateString('en-US', {
      year: 'numeric', month: 'long', day: 'numeric',
    });
    page.drawText(`Expires: ${exp}`, {
      x: 120, y: 160, size: 11, font: bodyFont, color: rgb(0.3, 0.3, 0.3),
    });
  }

  // Certificate number + verification
  page.drawText(`Certificate No. ${cert.certificate_number}`, {
    x: 120, y: 110, size: 10, font: bodyFont, color: rgb(0.45, 0.45, 0.45),
  });
  page.drawText(`Verify: ${cert.verification_token.slice(0, 16)}...`, {
    x: 120, y: 94, size: 9, font: italicFont, color: rgb(0.55, 0.55, 0.55),
  });

  const pdfBytes = await pdf.save();
  const buffer = Buffer.from(pdfBytes);

  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) throw new Error('BLOB_READ_WRITE_TOKEN not set');
  const { put } = await import('@vercel/blob');
  const filename = `certificates/${tenantId}/${cert.certificate_number}.pdf`;
  const result = await put(filename, buffer, { access: 'public', token, contentType: 'application/pdf' });

  await sql`
    UPDATE workforce_briefing_certificates
    SET pdf_url = ${result.url}, pdf_generated_at = NOW()
    WHERE id = ${certificateId}
  `;

  return { url: result.url, buffer };
}

export async function listEmployeeCertificates(
  tenantId: string,
  employeeId: number
): Promise<Array<BriefingCertificate & { briefing_title: string }>> {
  return (await sql`
    SELECT c.*, b.title AS briefing_title
    FROM workforce_briefing_certificates c
    JOIN workforce_briefings b ON b.id = c.briefing_id
    WHERE c.tenant_id = ${tenantId} AND c.employee_id = ${employeeId}
      AND c.revoked_at IS NULL
    ORDER BY c.issued_at DESC
  `) as unknown as Array<BriefingCertificate & { briefing_title: string }>;
}

export async function verifyCertificate(
  tenantId: string,
  token: string
): Promise<BriefingCertificate | null> {
  const rows = (await sql`
    SELECT * FROM workforce_briefing_certificates
    WHERE tenant_id = ${tenantId} AND verification_token = ${token} AND revoked_at IS NULL
    LIMIT 1
  `) as unknown as BriefingCertificate[];
  return rows[0] ?? null;
}
