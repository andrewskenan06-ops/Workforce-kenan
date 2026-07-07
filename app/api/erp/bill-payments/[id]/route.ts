// Single Bill Payment — header + applications + JE link.
//
// GET /api/erp/bill-payments/:id

import { NextResponse } from 'next/server';
import { withTenant, validate } from '@/lib/api/erp';

export const runtime = 'nodejs';

interface PaymentHeader {
  id: number;
  payment_number: string;
  vendor_id: number;
  vendor_name: string | null;
  payment_date: string;
  payment_method: string;
  bank_account_id: number | null;
  bank_account_name: string | null;
  ap_account_id: number | null;
  ap_account_name: string | null;
  amount: number;
  reference_number: string | null;
  external_id: string | null;
  status: string;
  memo: string | null;
  created_by: string | null;
  posted_at: string | null;
  posted_by: string | null;
  journal_entry_id: number | null;
  journal_entry_number: string | null;
  created_at: string;
}

interface PaymentApplication {
  id: number;
  bill_id: number;
  internal_number: string | null;
  vendor_bill_number: string | null;
  bill_date: string | null;
  amount_applied: number;
  discount_taken: number;
}

function getIdParam(req: Request): number {
  const url = new URL(req.url);
  const segments = url.pathname.split('/').filter(Boolean);
  return parseInt(segments[segments.length - 1], 10);
}

export const GET = withTenant('ap', async (req, { ctx, tsql }) => {
  const id = getIdParam(req);
  validate(Number.isFinite(id), 'invalid id');

  const headers = await tsql<PaymentHeader>`
    SELECT bp.*,
           v.name           AS vendor_name,
           ba.name          AS bank_account_name,
           ap.name          AS ap_account_name,
           je.entry_number  AS journal_entry_number
    FROM bill_payments bp
    LEFT JOIN vendors v          ON v.id = bp.vendor_id          AND v.tenant_id = bp.tenant_id
    LEFT JOIN gl_accounts ba     ON ba.id = bp.bank_account_id   AND ba.tenant_id = bp.tenant_id
    LEFT JOIN gl_accounts ap     ON ap.id = bp.ap_account_id     AND ap.tenant_id = bp.tenant_id
    LEFT JOIN journal_entries je ON je.id = bp.journal_entry_id  AND je.tenant_id = bp.tenant_id
    WHERE bp.tenant_id = ${ctx.tenant.id} AND bp.id = ${id}
    LIMIT 1
  `;
  if (headers.length === 0) {
    return NextResponse.json({ error: 'Bill payment not found' }, { status: 404 });
  }

  const applications = await tsql<PaymentApplication>`
    SELECT bpa.id, bpa.bill_id,
           vb.internal_number, vb.vendor_bill_number, vb.bill_date,
           bpa.amount_applied, bpa.discount_taken
    FROM bill_payment_applications bpa
    LEFT JOIN vendor_bills vb ON vb.id = bpa.bill_id AND vb.tenant_id = bpa.tenant_id
    WHERE bpa.tenant_id = ${ctx.tenant.id} AND bpa.payment_id = ${id}
    ORDER BY bpa.id
  `;

  return NextResponse.json({
    bill_payment: headers[0],
    applications,
  });
});
