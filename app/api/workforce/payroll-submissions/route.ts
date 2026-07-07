// Employee payroll-form submissions (W-4, direct deposit).
//
// GET  → employee: latest submission per form_type for the signed-in employee.
//        admin:    list of pending submissions across all employees.
// POST → employee submits a new W-4 or direct deposit form. Sensitive fields
//        are encrypted at rest; a redacted summary is stored for admin display.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getEmployeeByUserId } from '@/lib/workforce/employees';
import { encryptSecret } from '@/lib/tenant-secrets';
import { sql } from '@/lib/db';

type FormType = 'w4' | 'direct_deposit';

interface W4Input {
  legal_name: string;
  address: string;
  ssn: string;
  filing_status: 'single' | 'married_jointly' | 'head_of_household';
  multiple_jobs: boolean;
  dependents_amount: number;
  other_income: number;
  deductions: number;
  extra_withholding: number;
}

interface DirectDepositInput {
  account_type: 'checking' | 'savings';
  routing_number: string;
  account_number: string;
  bank_name?: string;
}

function digitsOnly(s: string): string {
  return String(s ?? '').replace(/\D+/g, '');
}

function validateW4(d: Partial<W4Input>): string | null {
  if (!d.legal_name?.trim()) return 'Legal name is required';
  if (!d.address?.trim()) return 'Address is required';
  const ssn = digitsOnly(d.ssn ?? '');
  if (ssn.length !== 9) return 'SSN must be 9 digits';
  if (!['single', 'married_jointly', 'head_of_household'].includes(d.filing_status as string)) {
    return 'Filing status is required';
  }
  return null;
}

function validateDD(d: Partial<DirectDepositInput>): string | null {
  const routing = digitsOnly(d.routing_number ?? '');
  if (routing.length !== 9) return 'Routing number must be 9 digits';
  const acct = digitsOnly(d.account_number ?? '');
  if (acct.length < 4 || acct.length > 17) return 'Account number must be 4–17 digits';
  if (!['checking', 'savings'].includes(d.account_type as string)) {
    return 'Account type is required';
  }
  return null;
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await requireTenantContext();

  if (session.role === 'employee') {
    const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
    if (!employee) return NextResponse.json({ error: 'No employee record' }, { status: 404 });

    // Most-recent submission per form_type for this employee. Decryption is
    // intentionally NOT performed here — employees only need status + summary.
    const rows = await sql`
      SELECT DISTINCT ON (form_type)
        id, form_type, status, data_summary, submitted_at, reviewed_at, reviewer_notes
      FROM workforce_payroll_submissions
      WHERE tenant_id = ${ctx.tenant.id}
        AND employee_id = ${employee.id}
      ORDER BY form_type, submitted_at DESC
    `;
    return NextResponse.json({ submissions: rows });
  }

  // Admin: pending submissions across all employees.
  const rows = await sql`
    SELECT s.id, s.form_type, s.status, s.data_summary, s.submitted_at,
           e.first_name, e.last_name, e.id AS employee_id
    FROM workforce_payroll_submissions s
    JOIN workforce_employees e ON e.id = s.employee_id AND e.tenant_id = s.tenant_id
    WHERE s.tenant_id = ${ctx.tenant.id}
      AND s.status = 'pending'
    ORDER BY s.submitted_at DESC
    LIMIT 200
  `;
  return NextResponse.json({ submissions: rows });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role !== 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ctx = await requireTenantContext();
  const employee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
  if (!employee) return NextResponse.json({ error: 'No employee record' }, { status: 404 });

  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });

  const formType: FormType = body.form_type;
  if (formType !== 'w4' && formType !== 'direct_deposit') {
    return NextResponse.json({ error: 'Invalid form_type' }, { status: 400 });
  }
  const signature: string = String(body.signature_name ?? '').trim();
  if (!signature) return NextResponse.json({ error: 'Signature is required' }, { status: 400 });

  let summary: Record<string, unknown> = {};
  let plaintext: Record<string, unknown> = {};

  if (formType === 'w4') {
    const d = body.data as Partial<W4Input>;
    const err = validateW4(d);
    if (err) return NextResponse.json({ error: err }, { status: 400 });
    const ssn = digitsOnly(d.ssn!);
    plaintext = {
      legal_name: d.legal_name!.trim(),
      address: d.address!.trim(),
      ssn,
      filing_status: d.filing_status,
      multiple_jobs: !!d.multiple_jobs,
      dependents_amount: Number(d.dependents_amount) || 0,
      other_income: Number(d.other_income) || 0,
      deductions: Number(d.deductions) || 0,
      extra_withholding: Number(d.extra_withholding) || 0,
    };
    summary = {
      filing_status: d.filing_status,
      multiple_jobs: !!d.multiple_jobs,
      dependents_amount: Number(d.dependents_amount) || 0,
      extra_withholding: Number(d.extra_withholding) || 0,
      ssn_last4: ssn.slice(-4),
    };
  } else {
    const d = body.data as Partial<DirectDepositInput>;
    const err = validateDD(d);
    if (err) return NextResponse.json({ error: err }, { status: 400 });
    const routing = digitsOnly(d.routing_number!);
    const acct = digitsOnly(d.account_number!);
    plaintext = {
      account_type: d.account_type,
      routing_number: routing,
      account_number: acct,
      bank_name: d.bank_name?.trim() || null,
    };
    summary = {
      account_type: d.account_type,
      bank_name: d.bank_name?.trim() || null,
      account_last4: acct.slice(-4),
      routing_last4: routing.slice(-4),
    };
  }

  const encrypted = encryptSecret(JSON.stringify(plaintext));
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null;

  const rows = await sql`
    INSERT INTO workforce_payroll_submissions (
      tenant_id, employee_id, form_type, data_encrypted, data_summary,
      signature_name, signature_ip
    ) VALUES (
      ${ctx.tenant.id}, ${employee.id}, ${formType}, ${encrypted},
      ${JSON.stringify(summary)}::jsonb, ${signature}, ${ip}
    )
    RETURNING id, form_type, status, data_summary, submitted_at
  `;
  return NextResponse.json({ submission: (rows as any[])[0] }, { status: 201 });
}
