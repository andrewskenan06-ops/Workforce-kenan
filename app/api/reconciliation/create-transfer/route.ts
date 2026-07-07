// /api/reconciliation/create-transfer — post a NetSuite Transfer
// record (money from one bank/CC account to another). This is the
// canonical record for credit-card payments (bank → CC) and inter-
// bank moves; it posts both legs atomically so nothing needs to clear
// on the "other" side separately.
//
// Body: {
//   from_account_id, to_account_id, amount, trandate, memo?,
//   bank_account, bank_fitid?, bank_row_hash?
// }
// On success: stamps bank_statement_transactions with created_ns_type
// + created_ns_id + created_ns_tranid so re-uploads + /match both
// see the row as handled.
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';
import { createTransfer } from '@/lib/po-verification/netsuite-client';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export async function POST(request: NextRequest) {
  const startTime = Date.now();
  try {
    const body = await request.json();
    const {
      from_account_id,
      to_account_id,
      amount,
      trandate,
      memo,
      bank_txn_ref,
      bank_account,
      bank_fitid,
      bank_row_hash,
    } = body as {
      from_account_id?: string;
      to_account_id?: string;
      amount?: number;
      trandate?: string;
      memo?: string;
      bank_txn_ref?: string;
      bank_account?: string;
      bank_fitid?: string;
      bank_row_hash?: string;
    };

    if (!from_account_id) return NextResponse.json({ success: false, error: 'from_account_id required' }, { status: 400 });
    if (!to_account_id)   return NextResponse.json({ success: false, error: 'to_account_id required' }, { status: 400 });
    if (from_account_id === to_account_id) {
      return NextResponse.json({ success: false, error: 'from and to accounts must differ' }, { status: 400 });
    }
    if (!amount || !Number.isFinite(amount)) return NextResponse.json({ success: false, error: 'amount required' }, { status: 400 });
    if (!trandate) return NextResponse.json({ success: false, error: 'trandate required' }, { status: 400 });

    const nsRes = await createTransfer({
      from_account_id,
      to_account_id,
      amount: Math.abs(amount),
      trandate,
      memo,
      bank_txn_ref,
    });

    if (!nsRes.success) {
      return NextResponse.json({
        success: false,
        error: nsRes.error || 'NetSuite transfer creation failed',
      }, { status: 500 });
    }

    // Stamp the originating bank row with the link to the Transfer so
    // the UI, re-uploads, and future match runs all see it as handled.
    if (bank_account && (bank_fitid || bank_row_hash)) {
      try {
        if (bank_fitid) {
          await pool.query(
            `UPDATE bank_statement_transactions SET
               created_ns_type = 'Transfer',
               created_ns_id = $3,
               created_ns_tranid = $4,
               status = CASE
                 WHEN status IN ('skip','manual_entered','matched_group') THEN status
                 ELSE 'matched'
               END,
               last_seen_at = NOW()
             WHERE bank_account = $1 AND fitid = $2`,
            [bank_account, bank_fitid, nsRes.transfer_id || null, nsRes.tranid || null]
          );
        } else if (bank_row_hash) {
          await pool.query(
            `UPDATE bank_statement_transactions SET
               created_ns_type = 'Transfer',
               created_ns_id = $3,
               created_ns_tranid = $4,
               status = CASE
                 WHEN status IN ('skip','manual_entered','matched_group') THEN status
                 ELSE 'matched'
               END,
               last_seen_at = NOW()
             WHERE bank_account = $1 AND row_hash = $2 AND fitid IS NULL`,
            [bank_account, bank_row_hash, nsRes.transfer_id || null, nsRes.tranid || null]
          );
        }
      } catch (e) {
        console.error('[create-transfer] bank row stamp failed (non-fatal):', e);
      }
    }

    return NextResponse.json({
      success: true,
      transfer_id: nsRes.transfer_id,
      tranid: nsRes.tranid,
      executionTimeMs: Date.now() - startTime,
    });
  } catch (err: unknown) {
    console.error('[create-transfer]', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
