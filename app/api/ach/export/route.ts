// /api/ach/export — Get approved vendor bills for ACH export + generate South State CSV
import { NextRequest, NextResponse } from 'next/server';
import { getBillsForACH, type ACHBill } from '@/lib/po-verification/netsuite-client';

// GET: Fetch bills ready for ACH payment
export async function GET(request: NextRequest) {
  const startTime = Date.now();

  try {
    const { searchParams } = new URL(request.url);
    const vendor_id = searchParams.get('vendor_id') || undefined;
    const date_from = searchParams.get('date_from') || undefined;
    const date_to = searchParams.get('date_to') || undefined;
    const include_open = searchParams.get('include_open') === 'true';

    const result = await getBillsForACH({ vendor_id, date_from, date_to, include_open });

    return NextResponse.json({
      ...result,
      executionTimeMs: Date.now() - startTime,
    });
  } catch (err: any) {
    console.error('[ACH Export Error]', err);
    return NextResponse.json({
      success: false,
      error: err.message,
      executionTimeMs: Date.now() - startTime,
    }, { status: 500 });
  }
}

// POST: Generate South State ACH CSV from selected bills
export async function POST(request: NextRequest) {
  const startTime = Date.now();

  try {
    const body = await request.json();
    const { bill_ids, bills } = body as { bill_ids?: string[]; bills?: ACHBill[] };

    if (!bills || bills.length === 0) {
      return NextResponse.json({ success: false, error: 'No bills provided' }, { status: 400 });
    }

    // Filter to only selected bills if bill_ids provided
    const selectedBills = bill_ids
      ? bills.filter(b => bill_ids.includes(b.bill_id))
      : bills;

    if (selectedBills.length === 0) {
      return NextResponse.json({ success: false, error: 'No matching bills found' }, { status: 400 });
    }

    // Generate South State ACH Batch CSV
    const csvRows: string[] = [];
    // Header row matching South State Import format
    csvRows.push('Payee ID,Amount,Addenda');

    for (const bill of selectedBills) {
      if (!bill.payee_id) continue;

      const addenda = `${bill.bill_number || ''}${bill.memo ? ' - ' + bill.memo : ''}`.replace(/,/g, ' ').replace(/"/g, "'");
      csvRows.push(`${bill.payee_id},${bill.amount.toFixed(2)},${addenda}`);
    }

    const csv = csvRows.join('\n');
    const totalAmount = selectedBills.reduce((sum, b) => sum + b.amount, 0);

    return NextResponse.json({
      success: true,
      csv,
      filename: `ach_batch_${new Date().toISOString().slice(0, 10)}.csv`,
      bill_count: selectedBills.length,
      total_amount: totalAmount,
      executionTimeMs: Date.now() - startTime,
    });
  } catch (err: any) {
    console.error('[ACH CSV Generate Error]', err);
    return NextResponse.json({
      success: false,
      error: err.message,
      executionTimeMs: Date.now() - startTime,
    }, { status: 500 });
  }
}
