// /api/reconciliation/create-bill-and-pay — for bank-only payments to a
// vendor where there isn't an open Bill in NS yet. Creates a Vendor Bill
// THEN pays it in one atomic round-trip:
//   1. Create standalone Vendor Bill (book the expense as A/P)
//   2. Transform that Bill into a Vendor Payment hitting the bank account
//   3. Stamp the originating bank row so re-uploads show "Created"
import { NextRequest, NextResponse } from 'next/server';
import { createStandaloneBill, createBillPayment, markReconciled } from '@/lib/po-verification/netsuite-client';
import { recordNsCreation } from '@/lib/reconciliation/bank-row-tracking';

export async function POST(request: NextRequest) {
  const startTime = Date.now();
  try {
    const body = await request.json();
    const {
      vendor_id,
      bank_account_id,
      trandate, // used for both bill date + payment date
      invoice_number,
      memo,
      expense_lines, // [{ account_id, amount, memo? }]
      bank_account,
      bank_fitid,
      bank_row_hash,
      bank_txn_ref,
    } = body;

    if (!vendor_id) {
      return NextResponse.json({ success: false, error: 'vendor_id required' }, { status: 400 });
    }
    if (!bank_account_id) {
      return NextResponse.json({ success: false, error: 'bank_account_id required' }, { status: 400 });
    }
    if (!trandate) {
      return NextResponse.json({ success: false, error: 'trandate required' }, { status: 400 });
    }
    if (!Array.isArray(expense_lines) || expense_lines.length === 0) {
      return NextResponse.json({ success: false, error: 'expense_lines[] required' }, { status: 400 });
    }

    // Step 1: Create the Bill
    const billRes = await createStandaloneBill({
      vendor_id,
      invoice_number,
      invoice_date: trandate,
      memo: memo || (bank_txn_ref ? `Bank ref ${bank_txn_ref}` : undefined),
      expense_lines,
    });

    if (!billRes.success || !billRes.bill_id) {
      return NextResponse.json({
        success: false,
        error: `Bill creation failed: ${billRes.error || 'unknown'}`,
      }, { status: 500 });
    }

    // Step 2: Pay the Bill from the bank account
    const totalAmount = expense_lines.reduce(
      (sum: number, l: { amount: number }) => sum + Number(l.amount || 0),
      0
    );
    const payRes = await createBillPayment({
      vendor_id,
      bank_account_id,
      payment_date: trandate,
      memo: memo,
      applications: [{ bill_id: billRes.bill_id, amount_applied: totalAmount }],
      bank_txn_ref,
    });

    if (!payRes.success || !payRes.payment_id) {
      // Bill was created but payment failed — surface that clearly so
      // the user can finish the payment in NS UI.
      return NextResponse.json({
        success: false,
        error: `Bill ${billRes.bill_number} created, but payment failed: ${payRes.error || 'unknown'}`,
        bill_id: billRes.bill_id,
        bill_number: billRes.bill_number,
      }, { status: 500 });
    }

    // Step 3: Stamp the bank row so the recon UI shows "Created"
    await recordNsCreation(
      { bank_account, fitid: bank_fitid, row_hash: bank_row_hash },
      { ns_type: 'bill_payment', ns_id: payRes.payment_id, ns_tranid: payRes.tranid }
    );

    // Mark both records as matched for cleaner downstream display.
    // Fire-and-forget — the bill and payment already exist in NS, the
    // matched flag is just cosmetic for the next match run. Awaiting
    // here added ~2-3s to every Bill+Pay round-trip for no functional
    // benefit. Errors are logged but don't surface to the user.
    void markReconciled({
      transaction_ids: [billRes.bill_id, payRes.payment_id],
      mark_type: 'matched',
      batch_name: `recon-bill-and-pay-${Date.now()}`,
    }).catch(e => console.error('[create-bill-and-pay] mark_matched non-fatal:', e));

    return NextResponse.json({
      success: true,
      bill_id: billRes.bill_id,
      bill_number: billRes.bill_number,
      payment_id: payRes.payment_id,
      payment_tranid: payRes.tranid,
      total_amount: totalAmount,
      executionTimeMs: Date.now() - startTime,
    });
  } catch (err: unknown) {
    console.error('[create-bill-and-pay error]', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
