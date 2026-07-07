// /api/reconciliation/create-deposit — Create a NetSuite Deposit for a
// bank-only credit (interest, refund, misc income, transfer in).
import { NextRequest, NextResponse } from 'next/server';
import { createDeposit, markReconciled } from '@/lib/po-verification/netsuite-client';
import { recordNsCreation } from '@/lib/reconciliation/bank-row-tracking';

export async function POST(request: NextRequest) {
  const startTime = Date.now();

  try {
    const body = await request.json();
    const {
      bank_account_id,
      deposit_date,
      memo,
      other_lines,
      bank_txn_ref,
      mark_matched_ids,
      bank_account,
      bank_fitid,
      bank_row_hash,
    } = body;

    if (!bank_account_id) {
      return NextResponse.json({ success: false, error: 'bank_account_id required' }, { status: 400 });
    }
    if (!deposit_date) {
      return NextResponse.json({ success: false, error: 'deposit_date required' }, { status: 400 });
    }
    if (!Array.isArray(other_lines) || other_lines.length === 0) {
      return NextResponse.json({ success: false, error: 'other_lines[] required' }, { status: 400 });
    }
    for (const [i, l] of other_lines.entries()) {
      if (!l.account_id) {
        return NextResponse.json({ success: false, error: `line ${i + 1}: account_id required` }, { status: 400 });
      }
      if (typeof l.amount !== 'number' || l.amount <= 0) {
        return NextResponse.json({ success: false, error: `line ${i + 1}: amount must be > 0` }, { status: 400 });
      }
    }

    const result = await createDeposit({
      bank_account_id,
      deposit_date,
      memo,
      other_lines,
      bank_txn_ref,
    });

    // Fire-and-forget — cosmetic flag, saves ~2s on the user's response.
    if (result.success && Array.isArray(mark_matched_ids) && mark_matched_ids.length > 0 && result.deposit_id) {
      void markReconciled({
        transaction_ids: [result.deposit_id, ...mark_matched_ids],
        mark_type: 'matched',
        batch_name: `recon-create-${Date.now()}`,
      }).catch(markErr => console.error('[create-deposit] mark_matched non-fatal:', markErr));
    }

    if (result.success && result.deposit_id) {
      await recordNsCreation(
        { bank_account, fitid: bank_fitid, row_hash: bank_row_hash },
        { ns_type: 'deposit', ns_id: result.deposit_id, ns_tranid: result.tranid }
      );
    }

    return NextResponse.json({
      ...result,
      executionTimeMs: Date.now() - startTime,
    });
  } catch (err: any) {
    console.error('[create-deposit error]', err);
    return NextResponse.json({
      success: false,
      error: err.message,
      executionTimeMs: Date.now() - startTime,
    }, { status: 500 });
  }
}
