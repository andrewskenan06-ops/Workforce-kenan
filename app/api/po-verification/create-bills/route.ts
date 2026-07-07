// /api/po-verification/create-bills — Create ONE consolidated vendor bill from multiple POs
import { NextRequest, NextResponse } from 'next/server';
import { createConsolidatedBill } from '@/lib/po-verification/netsuite-client';

export async function POST(request: NextRequest) {
  const startTime = Date.now();

  try {
    const body = await request.json();
    const { invoice_number, invoice_date, due_date, memo, po_ids } = body;

    if (!po_ids || po_ids.length === 0) {
      return NextResponse.json({ success: false, error: 'No PO IDs provided' }, { status: 400 });
    }

    console.log(`[Create Consolidated Bill] ${po_ids.length} POs for invoice ${invoice_number}`);

    const result = await createConsolidatedBill({
      po_ids,
      invoice_number,
      invoice_date,
      due_date,
      memo: memo || `Consolidated bill - Invoice ${invoice_number}`,
    });

    return NextResponse.json({
      ...result,
      executionTimeMs: Date.now() - startTime,
    });

  } catch (err: any) {
    console.error('[Create Consolidated Bill Error]', err);
    return NextResponse.json({
      success: false,
      error: err.message,
      executionTimeMs: Date.now() - startTime,
    }, { status: 500 });
  }
}
