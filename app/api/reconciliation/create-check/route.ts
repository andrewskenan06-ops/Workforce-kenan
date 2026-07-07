// /api/reconciliation/create-check — Create a NetSuite Check for a bank-only debit.
// Used from bank reconciliation when the statement shows a payment (ACH draft,
// wire fee, online bill-pay) with no matching NS record.
import { NextRequest, NextResponse } from 'next/server';
import { createCheck, markReconciled } from '@/lib/po-verification/netsuite-client';
import { recordNsCreation } from '@/lib/reconciliation/bank-row-tracking';

export async function POST(request: NextRequest) {
  const startTime = Date.now();

  try {
    const body = await request.json();
    const {
      bank_account_id,
      payee_id,
      payee_name,
      payee_type,
      check_date,
      check_number,
      memo,
      expense_lines,
      bank_txn_ref,
      mark_matched_ids,
      bank_account,
      bank_fitid,
      bank_row_hash,
    } = body;

    if (!bank_account_id) {
      return NextResponse.json({ success: false, error: 'bank_account_id required' }, { status: 400 });
    }
    if (!check_date) {
      return NextResponse.json({ success: false, error: 'check_date required' }, { status: 400 });
    }
    if (!Array.isArray(expense_lines) || expense_lines.length === 0) {
      return NextResponse.json({ success: false, error: 'expense_lines[] required' }, { status: 400 });
    }
    for (const [i, l] of expense_lines.entries()) {
      if (!l.account_id) {
        return NextResponse.json({ success: false, error: `line ${i + 1}: account_id required` }, { status: 400 });
      }
      if (typeof l.amount !== 'number' || l.amount <= 0) {
        return NextResponse.json({ success: false, error: `line ${i + 1}: amount must be > 0` }, { status: 400 });
      }
    }

    const result = await createCheck({
      bank_account_id,
      payee_id,
      payee_name,
      payee_type,
      check_date,
      check_number,
      memo,
      expense_lines,
      bank_txn_ref,
    });

    // Mark the check + any selected NS rows as matched.
    // Fire-and-forget — cosmetic flag for downstream display, not
    // worth blocking the user's UI on the extra ~2s NS roundtrip.
    if (result.success && Array.isArray(mark_matched_ids) && mark_matched_ids.length > 0 && result.check_id) {
      void markReconciled({
        transaction_ids: [result.check_id, ...mark_matched_ids],
        mark_type: 'matched',
        batch_name: `recon-create-${Date.now()}`,
      }).catch(markErr => console.error('[create-check] mark_matched non-fatal:', markErr));
    }

    // Stamp the originating bank row so re-uploads show it as created.
    if (result.success && result.check_id) {
      await recordNsCreation(
        { bank_account, fitid: bank_fitid, row_hash: bank_row_hash },
        { ns_type: 'check', ns_id: result.check_id, ns_tranid: result.tranid }
      );
    }

    return NextResponse.json({
      ...result,
      executionTimeMs: Date.now() - startTime,
    });
  } catch (err: any) {
    console.error('[create-check error]', err);
    return NextResponse.json({
      success: false,
      error: err.message,
      executionTimeMs: Date.now() - startTime,
    }, { status: 500 });
  }
}
