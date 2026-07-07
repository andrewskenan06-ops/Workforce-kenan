import { NextResponse } from 'next/server';
import { getPODetail } from '@/lib/po-verification/netsuite-client';
import { compareDocumentToPO, suggestAction } from '@/lib/po-verification/comparison-engine';
import type { ExtractedDocument } from '@/lib/po-verification/types';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { po_id, documents } = body as {
      po_id: string;
      documents: ExtractedDocument[];
    };

    if (!po_id || !documents?.length) {
      return NextResponse.json(
        { success: false, error: 'po_id and documents[] are required' },
        { status: 400 }
      );
    }

    const po = await getPODetail(po_id);
    const comparison = compareDocumentToPO(po, documents);
    const suggested = suggestAction(comparison);

    return NextResponse.json({
      success: true,
      comparison,
      suggestedAction: suggested,
      po: {
        id: po.id,
        tranid: po.tranid,
        vendor_name: po.vendor_name,
        item_receipts: po.item_receipts || [],
      },
    });
  } catch (err) {
    console.error('PO compare error:', err);
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Comparison failed' },
      { status: 500 }
    );
  }
}
