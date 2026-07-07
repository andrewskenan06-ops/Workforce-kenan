import { NextResponse } from 'next/server';
import { createSubBill } from '@/lib/po-verification/netsuite-client';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export async function POST(request: Request) {
  try {
    const body = await request.json();

    const { vendor_id, vendor_name, transaction_ids, lines, bill_date, bill_number, memo, freight_item_id } = body;

    if (!vendor_id || !transaction_ids?.length || !lines?.length) {
      return NextResponse.json(
        { success: false, error: 'vendor_id, transaction_ids, and lines are required' },
        { status: 400 }
      );
    }

    const result = await createSubBill({
      vendor_id,
      transaction_ids,
      lines,
      bill_date,
      bill_number,
      memo: memo || `Sub trucking bill - ${vendor_name || 'Subcontractor'} - ${new Date().toLocaleDateString()}`,
      freight_item_id,
    });

    // If bill was created, immediately mark records as billed in the local database
    // so the UI reflects the change without waiting for a full NetSuite sync
    if (result.success && result.bill_number) {
      try {
        const ids = transaction_ids.map((t: { id: string }) => t.id);
        const client = await pool.connect();
        try {
          await client.query(
            `UPDATE sub_contract
             SET cls_bill_number = $1, has_sub_bill = 'T'
             WHERE netsuite_internal_id = ANY($2::text[])`,
            [result.bill_number, ids]
          );
          console.log(`[Sub Bill] Marked ${ids.length} records as billed in local DB: ${result.bill_number}`);
        } finally {
          client.release();
        }
      } catch (dbErr: any) {
        console.error('[Sub Bill] Failed to update local DB:', dbErr.message);
        // Don't fail the request — the bill was already created in NetSuite
      }
    }

    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
