// /api/reconciliation/create-credit-card-charge — post a NetSuite
// Credit Card Charge. Check records require a Bank-type account and
// NS rejects them outright for CC accounts with "Invalid Field Value
// <id> for the following field: account". A CC Charge uses the CC
// account directly and books an expense against it, so every card
// purchase can land in NS with proper general-ledger impact.
//
// Body: {
//   bank_account_id,          // NS CC internal id (the "from" side)
//   trandate,
//   payee_id?, payee_name?,
//   tranid?, memo?,
//   expense_lines: [{ account_id, amount, memo?, ... }],
//   bank_account?, bank_fitid?, bank_row_hash?   // ledger stamp
// }
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';
import { createCreditCardCharge } from '@/lib/po-verification/netsuite-client';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

interface ExpenseLine {
  account_id: string;
  amount: number;
  memo?: string;
  class_id?: string;
  department_id?: string;
  location_id?: string;
  cseg1_id?: string;
  cseg5_id?: string;
}

export async function POST(request: NextRequest) {
  const startTime = Date.now();
  try {
    const body = await request.json();
    const {
      bank_account_id,
      trandate,
      payee_id,
      payee_name,
      tranid,
      memo,
      expense_lines,
      bank_txn_ref,
      bank_account,
      bank_fitid,
      bank_row_hash,
    } = body as {
      bank_account_id?: string;
      trandate?: string;
      payee_id?: string;
      payee_name?: string;
      tranid?: string;
      memo?: string;
      expense_lines?: ExpenseLine[];
      bank_txn_ref?: string;
      bank_account?: string;
      bank_fitid?: string;
      bank_row_hash?: string;
    };

    if (!bank_account_id) return NextResponse.json({ success: false, error: 'bank_account_id required' }, { status: 400 });
    if (!trandate) return NextResponse.json({ success: false, error: 'trandate required' }, { status: 400 });
    if (!Array.isArray(expense_lines) || expense_lines.length === 0) {
      return NextResponse.json({ success: false, error: 'expense_lines required' }, { status: 400 });
    }

    const nsRes = await createCreditCardCharge({
      cc_account_id: bank_account_id,
      trandate,
      payee_id,
      payee_name,
      tranid,
      memo,
      expense_lines,
      bank_txn_ref,
    });

    if (!nsRes.success) {
      return NextResponse.json({
        success: false,
        error: nsRes.error || 'Credit Card Charge creation failed',
      }, { status: 500 });
    }

    // Stamp the originating bank row with the link to the CC Charge.
    if (bank_account && (bank_fitid || bank_row_hash)) {
      try {
        if (bank_fitid) {
          await pool.query(
            `UPDATE bank_statement_transactions SET
               created_ns_type = 'CreditCardCharge',
               created_ns_id = $3,
               created_ns_tranid = $4,
               status = CASE
                 WHEN status IN ('skip','manual_entered','matched_group') THEN status
                 ELSE 'matched'
               END,
               last_seen_at = NOW()
             WHERE bank_account = $1 AND fitid = $2`,
            [bank_account, bank_fitid, nsRes.charge_id || null, nsRes.tranid || null]
          );
        } else if (bank_row_hash) {
          await pool.query(
            `UPDATE bank_statement_transactions SET
               created_ns_type = 'CreditCardCharge',
               created_ns_id = $3,
               created_ns_tranid = $4,
               status = CASE
                 WHEN status IN ('skip','manual_entered','matched_group') THEN status
                 ELSE 'matched'
               END,
               last_seen_at = NOW()
             WHERE bank_account = $1 AND row_hash = $2 AND fitid IS NULL`,
            [bank_account, bank_row_hash, nsRes.charge_id || null, nsRes.tranid || null]
          );
        }
      } catch (e) {
        console.error('[create-credit-card-charge] bank row stamp failed (non-fatal):', e);
      }
    }

    return NextResponse.json({
      success: true,
      charge_id: nsRes.charge_id,
      tranid: nsRes.tranid,
      executionTimeMs: Date.now() - startTime,
    });
  } catch (err: unknown) {
    console.error('[create-credit-card-charge]', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
