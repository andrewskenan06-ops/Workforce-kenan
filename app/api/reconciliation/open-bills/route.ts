// /api/reconciliation/open-bills — List open NetSuite vendor bills for a vendor.
// Backs the BillPayment modal on the bank reconciliation page.
import { NextRequest, NextResponse } from 'next/server';
import { getOpenBills } from '@/lib/po-verification/netsuite-client';

export async function GET(request: NextRequest) {
  const startTime = Date.now();
  const { searchParams } = new URL(request.url);
  const vendorId = searchParams.get('vendor_id') || '';

  if (!vendorId) {
    return NextResponse.json({ success: false, error: 'vendor_id required' }, { status: 400 });
  }

  try {
    const result = await getOpenBills({ vendor_id: vendorId });
    return NextResponse.json({
      ...result,
      executionTimeMs: Date.now() - startTime,
    });
  } catch (err: any) {
    console.error('[open-bills error]', err);
    return NextResponse.json({
      success: false,
      error: err.message,
      executionTimeMs: Date.now() - startTime,
    }, { status: 500 });
  }
}
