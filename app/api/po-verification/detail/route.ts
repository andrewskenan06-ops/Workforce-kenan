import { NextResponse } from 'next/server';
import { getPODetail } from '@/lib/po-verification/netsuite-client';

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const poId = searchParams.get('po_id');

    if (!poId) {
      return NextResponse.json({ success: false, error: 'po_id is required' }, { status: 400 });
    }

    const detail = await getPODetail(poId);
    return NextResponse.json({ success: true, ...detail });
  } catch (err) {
    console.error('PO detail error:', err);
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Failed to load PO' },
      { status: 500 }
    );
  }
}
