import type {
  ProcessDocumentOptions,
  ProcessDocumentResult,
  SuggestedAction,
} from './types';
import { scanDocument } from './ocr-scanner';
import { searchPOs, getPODetail, createVendorBill, createItemReceipt, flagDiscrepancy } from './netsuite-client';
import { compareDocumentToPO, suggestAction } from './comparison-engine';

/**
 * Full pipeline: scan document → find PO → compare → take action.
 *
 * If autoCreate is true and comparison is clean, the bill/receipt is created automatically.
 * Otherwise, the result includes the suggested action for the UI to confirm.
 */
export async function processVendorDocument(
  options: ProcessDocumentOptions
): Promise<ProcessDocumentResult> {
  const { fileBuffer, mediaType, fileName, vendorName, autoCreate = false } = options;

  // Step 1: Scan document with Claude Vision
  const extracted = await scanDocument(fileBuffer, mediaType, fileName, vendorName);

  // Step 2: Search for matching PO
  let matchedPO = null;
  let comparison = null;
  let suggested: SuggestedAction = 'manual_review';

  if (extracted.po_reference) {
    const searchResult = await searchPOs({ po_number: extracted.po_reference });

    if (searchResult.success && searchResult.purchase_orders.length > 0) {
      // Load full PO detail
      matchedPO = await getPODetail(searchResult.purchase_orders[0].id);

      // Step 3: Compare document to PO
      comparison = compareDocumentToPO(matchedPO, [extracted]);
      suggested = suggestAction(comparison);
    }
  }

  const result: ProcessDocumentResult = {
    extracted,
    matchedPO,
    comparison,
    suggestedAction: suggested,
    discrepancies: comparison?.discrepancies || [],
  };

  // Step 4: Auto-create if enabled and comparison is clean
  if (autoCreate && matchedPO && comparison) {
    if (suggested === 'create_bill') {
      const billResult = await createVendorBill({
        po_id: matchedPO.id,
        invoice_number: extracted.document_number,
        invoice_date: extracted.document_date,
        lines: comparison.lines
          .filter((l) => l.po_line && l.status !== 'missing_doc')
          .map((l) => ({
            item_id: l.po_line!.item_id,
            quantity: l.verified_qty,
            rate: l.verified_rate,
          })),
        freight: comparison.total_freight || undefined,
        ticket_numbers: extracted.weight_ticket_number ? [extracted.weight_ticket_number] : [],
        memo: `Auto-created from ${extracted.document_type} #${extracted.document_number}`,
      });
      result.actionResult = billResult;
    } else if (suggested === 'create_receipt') {
      const receiptResult = await createItemReceipt({
        po_id: matchedPO.id,
        receipt_date: extracted.document_date,
        ticket_number: extracted.weight_ticket_number || undefined,
        lines: comparison.lines
          .filter((l) => l.po_line && l.status !== 'missing_doc')
          .map((l) => ({
            item_id: l.po_line!.item_id,
            quantity: l.verified_qty,
          })),
        memo: `From ${extracted.document_type} #${extracted.document_number}`,
      });
      result.actionResult = receiptResult;
    } else if (suggested === 'flag_discrepancy') {
      const flagResult = await flagDiscrepancy({
        po_id: matchedPO.id,
        document_number: extracted.document_number,
        vendor_name: extracted.vendor_name,
        discrepancies: comparison.discrepancies,
        notes: `Auto-flagged: ${comparison.discrepancy_count} discrepancies found`,
      });
      result.actionResult = flagResult;
    }
  }

  return result;
}
