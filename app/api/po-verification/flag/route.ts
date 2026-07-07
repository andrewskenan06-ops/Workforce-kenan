import { NextResponse } from 'next/server';
import { flagDiscrepancy } from '@/lib/po-verification/netsuite-client';
import type { FlagDiscrepancyRequest } from '@/lib/po-verification/types';

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as FlagDiscrepancyRequest;

    if (!body.po_id || !body.discrepancies?.length) {
      return NextResponse.json(
        { success: false, error: 'po_id and discrepancies[] are required' },
        { status: 400 }
      );
    }

    const result = await flagDiscrepancy(body);
    return NextResponse.json(result);
  } catch (err) {
    console.error('Flag discrepancy error:', err);
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Failed to flag discrepancy' },
      { status: 500 }
    );
  }
}
