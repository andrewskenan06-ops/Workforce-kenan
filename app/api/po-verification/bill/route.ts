import { NextResponse } from 'next/server';
import { createVendorBill } from '@/lib/po-verification/netsuite-client';
import type { CreateBillRequest } from '@/lib/po-verification/types';

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as CreateBillRequest;

    if (!body.po_id || !body.lines?.length) {
      return NextResponse.json(
        { success: false, error: 'po_id and lines[] are required' },
        { status: 400 }
      );
    }

    const result = await createVendorBill(body);
    return NextResponse.json(result);
  } catch (err) {
    console.error('Create bill error:', err);
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Failed to create bill' },
      { status: 500 }
    );
  }
}
