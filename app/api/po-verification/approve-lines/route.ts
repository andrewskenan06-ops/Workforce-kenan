// /api/po-verification/approve-lines — Accept invoice values for mismatched PO lines
// Updates the PO line rate/quantity in NetSuite to match the vendor invoice
// Also updates the item receipt quantity if one exists (keeps PO at "Pending Bill")
import { NextRequest, NextResponse } from 'next/server';
import { updatePOLine, updateItemReceiptQty } from '@/lib/po-verification/netsuite-client';

interface ApprovalItem {
  po_id: string;
  line_index?: number;
  rate?: number;
  quantity?: number;
  receipt_id?: string;  // if a receipt exists, update its qty too
}

export async function POST(request: NextRequest) {
  const startTime = Date.now();

  try {
    const body = await request.json();
    const { approvals } = body as { approvals: ApprovalItem[] };

    if (!approvals || approvals.length === 0) {
      return NextResponse.json({ success: true, message: 'Nothing to approve', updated: 0, results: [] });
    }

    console.log(`[Approve Lines] Processing ${approvals.length} PO line update(s)`);

    const results = [];
    const errors = [];

    for (const approval of approvals) {
      try {
        // Step 1: Update the PO line (rate and/or quantity)
        const poResult = await updatePOLine({
          po_id: approval.po_id,
          line_index: approval.line_index ?? 0,
          rate: approval.rate,
          quantity: approval.quantity,
        });

        if (!poResult.success) {
          errors.push({ po_id: approval.po_id, error: poResult.error });
          continue;
        }

        let receiptUpdated = false;

        // Step 2: If quantity changed AND a receipt exists, update receipt qty too
        // This keeps the received qty in sync so the PO stays at "Pending Bill"
        if (approval.quantity !== undefined && approval.receipt_id) {
          try {
            console.log(`[Approve Lines] Updating receipt ${approval.receipt_id} qty to ${approval.quantity}`);
            const receiptResult = await updateItemReceiptQty({
              receipt_id: approval.receipt_id,
              line_index: approval.line_index ?? 0,
              quantity: approval.quantity,
            });
            receiptUpdated = receiptResult.success;
            if (!receiptResult.success) {
              console.error(`[Approve Lines] Receipt update failed: ${receiptResult.error}`);
              // Don't fail the whole approval — PO was updated successfully
            }
          } catch (receiptErr: any) {
            console.error(`[Approve Lines] Receipt update error: ${receiptErr.message}`);
          }
        }

        results.push({
          po_id: approval.po_id,
          success: true,
          old_rate: poResult.old_rate,
          new_rate: poResult.new_rate,
          old_quantity: poResult.old_quantity,
          new_quantity: poResult.new_quantity,
          receipt_updated: receiptUpdated,
        });
      } catch (err: any) {
        errors.push({ po_id: approval.po_id, error: err.message });
      }
    }

    return NextResponse.json({
      success: errors.length === 0,
      message: `${results.length} PO(s) updated${errors.length > 0 ? `, ${errors.length} failed` : ''}`,
      updated: results.length,
      results,
      errors: errors.length > 0 ? errors : undefined,
      executionTimeMs: Date.now() - startTime,
    });

  } catch (err: any) {
    console.error('[Approve Lines Error]', err);
    return NextResponse.json({ success: false, error: err.message, executionTimeMs: Date.now() - startTime }, { status: 500 });
  }
}
