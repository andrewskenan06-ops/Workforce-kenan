import { NextResponse } from 'next/server';
import { searchPOs } from '@/lib/po-verification/netsuite-client';

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const po_number = searchParams.get('po_number') || undefined;
    const vendor_id = searchParams.get('vendor_id') || undefined;
    const vendor_name = searchParams.get('vendor_name') || undefined;
    const date_from = searchParams.get('date_from') || undefined;
    const date_to = searchParams.get('date_to') || undefined;

    const result = await searchPOs({ po_number, vendor_id, vendor_name, date_from, date_to });
    return NextResponse.json(result);
  } catch (err) {
    console.error('PO search error:', err);
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Search failed' },
      { status: 500 }
    );
  }
}
