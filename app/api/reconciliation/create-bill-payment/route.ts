// /api/reconciliation/create-bill-payment — Create a NetSuite VendorPayment for
// bank-only payments that already have open Bills in NS. Supports applying
// one payment across multiple bills.
import { NextRequest, NextResponse } from 'next/server';
import { createBillPayment, markReconciled } from '@/lib/po-verification/netsuite-client';
import { recordNsCreation } from '@/lib/reconciliation/bank-row-tracking';

export async function POST(request: NextRequest) {
  const startTime = Date.now();

  try {
    const body = await request.json();
    const {
      vendor_id,
      bank_account_id,
      payment_date,
      check_number,
      memo,
      applications,
      bank_txn_ref,
      mark_matched_ids,
      bank_account,
      bank_fitid,
      bank_row_hash,
    } = body;

    if (!vendor_id) {
      return NextResponse.json({ success: false, error: 'vendor_id required' }, { status: 400 });
    }
    if (!bank_account_id) {
      return NextResponse.json({ success: false, error: 'bank_account_id required' }, { status: 400 });
    }
    if (!payment_date) {
      return NextResponse.json({ success: false, error: 'payment_date required' }, { status: 400 });
    }
    if (!Array.isArray(applications) || applications.length === 0) {
      return NextResponse.json({ success: false, error: 'applications[] required' }, { status: 400 });
    }
    for (const [i, a] of applications.entries()) {
      if (!a.bill_id) {
        return NextResponse.json({ success: false, error: `application ${i + 1}: bill_id required` }, { status: 400 });
      }
      if (typeof a.amount_applied !== 'number' || a.amount_applied <= 0) {
        return NextResponse.json({ success: false, error: `application ${i + 1}: amount_applied must be > 0` }, { status: 400 });
      }
    }

    const result = await createBillPayment({
      vendor_id,
      bank_account_id,
      payment_date,
      check_number,
      memo,
      applications,
      bank_txn_ref,
    });

    // Fire-and-forget — cosmetic flag, saves ~2s on the user's response.
    if (result.success && Array.isArray(mark_matched_ids) && mark_matched_ids.length > 0 && result.payment_id) {
      void markReconciled({
        transaction_ids: [result.payment_id, ...mark_matched_ids],
        mark_type: 'matched',
        batch_name: `recon-create-${Date.now()}`,
      }).catch(markErr => console.error('[create-bill-payment] mark_matched non-fatal:', markErr));
    }

    if (result.success && result.payment_id) {
      await recordNsCreation(
        { bank_account, fitid: bank_fitid, row_hash: bank_row_hash },
        { ns_type: 'bill_payment', ns_id: result.payment_id, ns_tranid: result.tranid }
      );
    }

    return NextResponse.json({
      ...result,
      executionTimeMs: Date.now() - startTime,
    });
  } catch (err: any) {
    console.error('[create-bill-payment error]', err);
    return NextResponse.json({
      success: false,
      error: err.message,
      executionTimeMs: Date.now() - startTime,
    }, { status: 500 });
  }
}
