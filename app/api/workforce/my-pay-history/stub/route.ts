// Per-paycheck PDF + email actions for the signed-in employee.
//
//   POST ?action=pdf    body { check_date, batch? } → application/pdf download
//   POST ?action=email  body { check_date, batch? } → emails the PDF to the
//                                                     employee's on-file address
//
// Strictly scoped to the signed-in employee's netsuite_id, same as the parent
// /my-pay-history endpoint — you cannot request anyone else's stub.

import { NextRequest, NextResponse } from 'next/server';
import { getEmployeeSession, getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import { sql } from '@/lib/db';
import { buildPayStubPdf } from '@/lib/workforce/paystub-pdf';
import { Resend } from 'resend';

const FROM_EMAIL = process.env.FROM_EMAIL || 'orders@mail.cumminls.com';

export async function POST(req: NextRequest) {
  const session = (await getEmployeeSession()) ?? (await getSession());
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const ctx = await requireTenantContext(session);
  const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
  if (!employee) return NextResponse.json({ error: 'No employee record' }, { status: 404 });

  const nsId = (employee as { netsuite_id?: string | null }).netsuite_id ?? null;
  if (!nsId) return NextResponse.json({ error: 'Not linked to NetSuite' }, { status: 400 });

  const { searchParams } = new URL(req.url);
  const action = (searchParams.get('action') ?? 'pdf').toLowerCase();

  let body: { check_date?: string; batch?: string | null } = {};
  try { body = await req.json(); } catch { /* allow empty body */ }
  // Postgres date columns serialize as full ISO timestamps in some responses
  // (e.g. "2026-05-29T00:00:00.000Z"); take just the date portion.
  const checkDate = body.check_date ? String(body.check_date).slice(0, 10) : '';
  const batch = body.batch ?? null;
  if (!checkDate || !/^\d{4}-\d{2}-\d{2}$/.test(checkDate)) {
    return NextResponse.json({ error: 'check_date required' }, { status: 400 });
  }

  const lines = batch
    ? await sql`
        SELECT payroll_item, payroll_item_type, hours, amount, account,
               employee, employee_internal_id,
               period_start_date, period_ending_date, batch_number, check_date
        FROM paycheck
        WHERE employee_internal_id = ${nsId}
          AND batch_number = ${batch}
          AND check_date = ${checkDate}
        ORDER BY payroll_item_type, payroll_item
      `
    : await sql`
        SELECT payroll_item, payroll_item_type, hours, amount, account,
               employee, employee_internal_id,
               period_start_date, period_ending_date, batch_number, check_date
        FROM paycheck
        WHERE employee_internal_id = ${nsId}
          AND batch_number IS NULL
          AND check_date = ${checkDate}
        ORDER BY payroll_item_type, payroll_item
      `;

  if (lines.length === 0) {
    return NextResponse.json({ error: 'Paycheck not found' }, { status: 404 });
  }

  const first = lines[0] as Record<string, unknown>;
  const employeeName = (lines.find((l) => (l as { employee?: string }).employee)?.['employee'] as string)
    ?? `${employee.first_name} ${employee.last_name}`;

  // Net pay comes from the explicit "Net Pay" payroll line (NetSuite stores
  // it as a negative amount). Subtotalling earnings/taxes/deductions can drift
  // because employer-side accruals appear with type=tax but aren't withholdings.
  const netPay = lines
    .filter((l) => String((l as { payroll_item?: string }).payroll_item ?? '').toLowerCase() === 'net pay')
    .reduce((s, l) => s + -Number((l as { amount?: string | number | null }).amount ?? 0), 0);

  const pdfBytes = await buildPayStubPdf(
    {
      batch_number: (first.batch_number as string | null) ?? batch,
      check_date: checkDate,
      period_start: (first.period_start_date as string | null) ?? null,
      period_end: (first.period_ending_date as string | null) ?? null,
      employee_name: employeeName,
      employee_id: nsId,
      net_pay: netPay || undefined,
    },
    lines as Parameters<typeof buildPayStubPdf>[1],
  );

  const safeName = `${employee.first_name}_${employee.last_name}`.replace(/[^A-Za-z0-9_]+/g, '_');
  const filename = `PayStub_${safeName}_${checkDate}.pdf`;

  if (action === 'pdf') {
    return new NextResponse(new Uint8Array(pdfBytes), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'private, no-store',
      },
    });
  }

  if (action === 'email') {
    const to = (employee as { email?: string | null; personal_email?: string | null }).email
      ?? (employee as { personal_email?: string | null }).personal_email
      ?? null;
    if (!to) return NextResponse.json({ error: 'No email on file' }, { status: 400 });

    if (!process.env.RESEND_API_KEY) {
      console.log(`[Pay stub email] Would send ${filename} to ${to} (Resend not configured)`);
      return NextResponse.json({ sent: true, to, simulated: true });
    }

    try {
      const resend = new Resend(process.env.RESEND_API_KEY);
      const { error } = await resend.emails.send({
        from: `Cummin Landscape Supply <${FROM_EMAIL}>`,
        to,
        subject: `Your pay stub — ${checkDate}`,
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; color: #1f2937;">
            <h2 style="color: #023F62; margin: 0 0 12px;">Your pay stub</h2>
            <p>Hi ${employee.first_name},</p>
            <p>Attached is your pay stub for the paycheck dated <strong>${checkDate}</strong>. Keep it for your records.</p>
            <p style="font-size: 12px; color: #6b7280; margin-top: 24px;">Cummin Landscape Supply · 404-221-9285</p>
          </div>
        `,
        attachments: [{ filename, content: Buffer.from(pdfBytes) }],
      });
      if (error) {
        console.error('Failed to send pay stub email:', error);
        return NextResponse.json({ error: 'Failed to send email' }, { status: 500 });
      }
      return NextResponse.json({ sent: true, to });
    } catch (err) {
      console.error('Pay stub email error:', err);
      return NextResponse.json({ error: 'Failed to send email' }, { status: 500 });
    }
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
}
