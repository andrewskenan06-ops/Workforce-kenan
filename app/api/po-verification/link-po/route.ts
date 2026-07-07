// /api/po-verification/link-po — Manually link a "Not Found" invoice line to a PO number
// Searches for the PO, fetches detail, and returns reconciliation data for that line
import { NextRequest, NextResponse } from 'next/server';
import { searchPOs, getPODetail } from '@/lib/po-verification/netsuite-client';

export async function POST(request: NextRequest) {
  const startTime = Date.now();

  try {
    const body = await request.json();
    const { po_number, invoice_quantity, invoice_rate, invoice_total, invoice_product } = body;

    if (!po_number) {
      return NextResponse.json({ success: false, error: 'po_number is required' }, { status: 400 });
    }

    const poNum = po_number.replace(/[^0-9]/g, '');
    console.log(`[Link PO] Searching for PO ${poNum}`);

    // Search for the PO
    const searchResult = await searchPOs({ po_number: poNum });

    if (!searchResult.success || searchResult.purchase_orders.length === 0) {
      return NextResponse.json({
        success: false,
        error: `PO ${poNum} not found in NetSuite`,
        executionTimeMs: Date.now() - startTime,
      });
    }

    const poMatch = searchResult.purchase_orders[0];

    // Check if already billed — allow any open/billable PO status
    const openStatuses = ['Pending Bill', 'Pending Receipt', 'Partially Received', 'Pending Bill/Partially Received'];
    if (!openStatuses.some(s => poMatch.status.includes(s))) {
      return NextResponse.json({
        success: false,
        error: `PO ${poNum} is ${poMatch.status} — cannot link`,
        po: poMatch,
        executionTimeMs: Date.now() - startTime,
      });
    }

    // Get full PO detail
    const poDetail = await getPODetail(poMatch.id);
    const poLine = poDetail?.lines?.[0] || null;

    // Run comparison
    const discrepancies: Array<{ field: string; invoice: string; po: string }> = [];

    if (poLine) {
      if (invoice_rate !== undefined && Math.abs(poLine.rate - invoice_rate) > 0.01) {
        discrepancies.push({
          field: 'Rate',
          invoice: `$${invoice_rate.toFixed(2)}`,
          po: `$${poLine.rate.toFixed(2)}`,
        });
      }

      if (invoice_quantity !== undefined && Math.abs(poLine.quantity - invoice_quantity) > 0.5) {
        discrepancies.push({
          field: 'Quantity',
          invoice: `${invoice_quantity.toFixed(2)}`,
          po: `${poLine.quantity.toFixed(2)}`,
        });
      }

      const poTotal = poLine.amount || poMatch.total;
      if (invoice_total !== undefined && Math.abs(poTotal - invoice_total) > 5) {
        discrepancies.push({
          field: 'Total',
          invoice: `$${invoice_total.toFixed(2)}`,
          po: `$${poTotal.toFixed(2)}`,
        });
      }
    }

    // Receipt & landed cost info
    const hasReceipt = (poDetail?.item_receipts?.length || 0) > 0;
    const receipt = hasReceipt ? poDetail!.item_receipts[0] : null;
    const shippingRate = poDetail?.shipping_rate || 0;

    const status = discrepancies.length > 0 ? 'mismatch' : 'match';

    return NextResponse.json({
      success: true,
      po_number_clean: poNum,
      po_internal_id: poMatch.id,
      po_status: poMatch.status,
      po_total: poMatch.total,
      po_detail: poLine,
      has_receipt: hasReceipt,
      receipt_id: receipt?.id || null,
      receipt_tranid: receipt?.tranid || null,
      receipt_date: receipt?.trandate || null,
      ticket_match: null,
      po_ticket: poMatch.ticket_number,
      has_landed_cost: shippingRate > 0,
      shipping_rate: shippingRate,
      status,
      discrepancies,
      executionTimeMs: Date.now() - startTime,
    });

  } catch (err: any) {
    console.error('[Link PO Error]', err);
    return NextResponse.json({
      success: false,
      error: err.message,
      executionTimeMs: Date.now() - startTime,
    }, { status: 500 });
  }
}
