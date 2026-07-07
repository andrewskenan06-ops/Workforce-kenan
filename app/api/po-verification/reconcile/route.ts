// /api/po-verification/reconcile — Multi-PO invoice reconciliation
// Parses a consolidated vendor invoice (like Luck Stone) and matches each line to NetSuite POs
import { NextRequest, NextResponse } from 'next/server';
import { searchPOs, getPODetail } from '@/lib/po-verification/netsuite-client';

const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY!;

// Extract all line items from a multi-PO invoice using Claude
async function extractInvoiceLines(pdfBase64: string, fileName: string): Promise<{
  invoice_number: string;
  vendor_name: string;
  invoice_date: string;
  due_date: string;
  total: number;
  terms: string;
  lines: Array<{
    date: string;
    ticket_number: string;
    po_number: string;
    product_code: string;
    product_description: string;
    quantity: number;
    price: number;
    ext_price: number;
    freight_rate: number;
    freight_ext: number;
    tax: number;
    total: number;
  }>;
}> {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 8000,
      messages: [{
        role: 'user',
        content: [
          {
            type: 'document',
            source: { type: 'base64', media_type: 'application/pdf', data: pdfBase64 },
          },
          {
            type: 'text',
            text: `Extract ALL line items from this vendor invoice. This is a consolidated invoice with multiple PO numbers.

Return a JSON object with this exact structure:
{
  "invoice_number": "...",
  "vendor_name": "...",
  "invoice_date": "MM/DD/YYYY",
  "due_date": "MM/DD/YYYY",
  "total": 0.00,
  "terms": "...",
  "lines": [
    {
      "date": "MM/DD/YYYY",
      "ticket_number": "...",
      "po_number": "...",
      "product_code": "...",
      "product_description": "...",
      "quantity": 0.00,
      "price": 0.00,
      "ext_price": 0.00,
      "freight_rate": 0.00,
      "freight_ext": 0.00,
      "tax": 0.00,
      "total": 0.00
    }
  ]
}

IMPORTANT:
- Extract EVERY line item, not just the first page
- The PO number is critical — extract it exactly as shown
- Quantities and prices must be numeric (not strings)
- Do NOT include PO SUBTOTALS rows as separate lines
- Do NOT include INVOICE TOTALS as a line
- Return ONLY the JSON, no markdown or explanation`
          }
        ]
      }],
    }),
  });

  const data = await res.json();
  const text = data.content?.[0]?.text || '';

  // Parse JSON from response (handle markdown wrapping)
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) throw new Error('Failed to extract invoice data from PDF');

  return JSON.parse(jsonMatch[0]);
}

// Reconcile invoice lines against NetSuite POs
async function reconcileLines(lines: Array<{
  po_number: string;
  quantity: number;
  price: number;
  total: number;
  product_description: string;
  ticket_number: string;
  date: string;
}>) {
  const results = [];

  for (const line of lines) {
    const poNum = line.po_number.replace(/[^0-9]/g, '');

    let poMatch = null;
    let poDetail = null;
    let discrepancies: Array<{ field: string; invoice: string; po: string }> = [];
    let status: 'match' | 'mismatch' | 'not_found' | 'already_billed' = 'not_found';

    try {
      // Search for PO
      const searchResult = await searchPOs({ po_number: poNum });

      if (searchResult.success && searchResult.purchase_orders.length > 0) {
        poMatch = searchResult.purchase_orders[0];

        // Check if already billed — allow any open/billable PO status
        const openStatuses = ['Pending Bill', 'Pending Receipt', 'Partially Received', 'Pending Bill/Partially Received'];
        if (!openStatuses.some(s => poMatch!.status.includes(s))) {
          status = 'already_billed';
        } else {
          // Get detail for line-level comparison
          poDetail = await getPODetail(poMatch.id);

          if (poDetail && poDetail.lines && poDetail.lines.length > 0) {
            const poLine = poDetail.lines[0]; // Single-line POs

            // Compare rate
            if (Math.abs(poLine.rate - line.price) > 0.01) {
              discrepancies.push({
                field: 'Rate',
                invoice: `$${line.price.toFixed(2)}`,
                po: `$${poLine.rate.toFixed(2)}`,
              });
            }

            // Compare quantity (allow 0.5 ton tolerance for weight variance)
            if (Math.abs(poLine.quantity - line.quantity) > 0.5) {
              discrepancies.push({
                field: 'Quantity',
                invoice: `${line.quantity.toFixed(2)}`,
                po: `${poLine.quantity.toFixed(2)}`,
              });
            }

            // Compare total (allow $5 tolerance)
            const poTotal = poLine.amount || poMatch.total;
            if (Math.abs(poTotal - line.total) > 5) {
              discrepancies.push({
                field: 'Total',
                invoice: `$${line.total.toFixed(2)}`,
                po: `$${poTotal.toFixed(2)}`,
              });
            }

            status = discrepancies.length > 0 ? 'mismatch' : 'match';
          } else {
            status = 'match'; // PO found, no detail to compare
          }
        }
      }
    } catch (err) {
      console.error(`Error reconciling PO ${poNum}:`, err);
    }

    // Receipt & landed cost info
    const hasReceipt = (poDetail?.item_receipts?.length || 0) > 0;
    const receipt = hasReceipt ? poDetail!.item_receipts[0] : null;
    const receiptTicket = poMatch?.ticket_number || null;
    const ticketMatch = receiptTicket && line.ticket_number
      ? receiptTicket.includes(line.ticket_number) || line.ticket_number.includes(receiptTicket)
      : null;

    // Check landed cost from PO detail (shipping_rate field)
    const shippingRate = poDetail?.shipping_rate || 0;
    const hasLandedCost = shippingRate > 0;

    results.push({
      ...line,
      po_number_clean: poNum,
      po_internal_id: poMatch?.id || null,
      po_status: poMatch?.status || null,
      po_total: poMatch?.total || null,
      po_detail: poDetail?.lines?.[0] || null,
      // Receipt info
      has_receipt: hasReceipt,
      receipt_id: receipt?.id || null,
      receipt_tranid: receipt?.tranid || null,
      receipt_date: receipt?.trandate || null,
      ticket_match: ticketMatch,
      po_ticket: receiptTicket,
      // Landed cost info
      has_landed_cost: hasLandedCost,
      shipping_rate: shippingRate,
      status,
      discrepancies,
    });
  }

  return results;
}

export async function POST(request: NextRequest) {
  const startTime = Date.now();

  try {
    const formData = await request.formData();
    const file = formData.get('file') as File;

    if (!file) {
      return NextResponse.json({ success: false, error: 'No file uploaded' }, { status: 400 });
    }

    // Convert to base64
    const buffer = await file.arrayBuffer();
    const base64 = Buffer.from(buffer).toString('base64');

    console.log(`[Reconcile] Processing ${file.name} (${(file.size / 1024).toFixed(0)}KB)`);

    // Step 1: Extract all lines from invoice PDF
    const extracted = await extractInvoiceLines(base64, file.name);
    console.log(`[Reconcile] Extracted ${extracted.lines.length} lines from ${extracted.vendor_name} invoice ${extracted.invoice_number}`);

    // Step 2: Reconcile each line against NetSuite POs
    const reconciled = await reconcileLines(extracted.lines);

    // Step 3: Summary stats
    const summary = {
      total_lines: reconciled.length,
      matched: reconciled.filter(r => r.status === 'match').length,
      mismatched: reconciled.filter(r => r.status === 'mismatch').length,
      not_found: reconciled.filter(r => r.status === 'not_found').length,
      already_billed: reconciled.filter(r => r.status === 'already_billed').length,
      invoice_total: extracted.total,
      matched_total: reconciled.filter(r => r.status === 'match').reduce((s, r) => s + r.total, 0),
      with_receipt: reconciled.filter(r => r.has_receipt).length,
      without_receipt: reconciled.filter(r => !r.has_receipt && r.status !== 'not_found').length,
      with_landed_cost: reconciled.filter(r => r.has_landed_cost).length,
      without_landed_cost: reconciled.filter(r => !r.has_landed_cost && r.status !== 'not_found').length,
    };

    return NextResponse.json({
      success: true,
      invoice: {
        number: extracted.invoice_number,
        vendor: extracted.vendor_name,
        date: extracted.invoice_date,
        due_date: extracted.due_date,
        total: extracted.total,
        terms: extracted.terms,
      },
      summary,
      lines: reconciled,
      executionTimeMs: Date.now() - startTime,
    });

  } catch (err: any) {
    console.error('[Reconcile Error]', err);
    return NextResponse.json({
      success: false,
      error: err.message,
      executionTimeMs: Date.now() - startTime,
    }, { status: 500 });
  }
}
