// /api/agent/email-bills — Email → PO Verification → Bill/Receipt Pipeline
// Monitors email for invoices/tickets with attachments, scans them,
// matches to POs, and creates bills or flags for review.

import { NextRequest, NextResponse } from 'next/server';
import { neon } from '@neondatabase/serverless';
import { scanDocument, extractFromEmailBody } from '@/lib/po-verification/ocr-scanner';
import { searchPOs, getPODetail, createVendorBill, createItemReceipt, createPurchaseOrder, flagDiscrepancy, updatePOLine, updateItemReceiptQty } from '@/lib/po-verification/netsuite-client';
import { compareDocumentToPO, suggestAction } from '@/lib/po-verification/comparison-engine';
import type { ExtractedDocument, ComparisonResult } from '@/lib/po-verification/types';

const sql = neon(process.env.DATABASE_URL!);

// ─── Config ──────────────────────────────────────────────────
const BASE_URL = process.env.VERCEL_PROJECT_PRODUCTION_URL
  ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  : process.env.VERCEL_URL
  ? `https://${process.env.VERCEL_URL}`
  : 'http://localhost:3000';

const EMAIL_API = `${BASE_URL}/api/sync/email`;

// Azure credentials (for direct attachment download)
const TENANT_ID = process.env.AZURE_TENANT_ID!;
const CLIENT_ID = process.env.AZURE_CLIENT_ID!;
const CLIENT_SECRET = process.env.AZURE_CLIENT_SECRET!;
const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';

const MONITORED_MAILBOXES = ['info@cumminls.com', 'agibbs@cumminls.com', 'donyal@cumminls.com'];

// Attachment types we can process
const PROCESSABLE_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
];

// ─── Auth ────────────────────────────────────────────────────
let cachedToken: { token: string; expiresAt: number } | null = null;

async function getAccessToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 300000) {
    return cachedToken.token;
  }

  const tokenUrl = `https://login.microsoftonline.com/${TENANT_ID}/oauth2/v2.0/token`;
  const body = new URLSearchParams({
    client_id: CLIENT_ID,
    client_secret: CLIENT_SECRET,
    scope: 'https://graph.microsoft.com/.default',
    grant_type: 'client_credentials',
  });

  const response = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(`Auth failed: ${error.error_description || error.error}`);
  }

  const data = await response.json();
  cachedToken = {
    token: data.access_token,
    expiresAt: Date.now() + data.expires_in * 1000,
  };
  return cachedToken.token;
}

async function graphRequest(endpoint: string) {
  const token = await getAccessToken();
  const response = await fetch(`${GRAPH_BASE}${endpoint}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    throw new Error(`Graph API error (${response.status}): ${await response.text()}`);
  }
  return response.json();
}

// ─── DB table for bill processing results ────────────────────
async function ensureProcessingTable() {
  await sql`
    CREATE TABLE IF NOT EXISTS email_bill_processing (
      id SERIAL PRIMARY KEY,
      mailbox TEXT NOT NULL,
      message_id TEXT NOT NULL,
      subject TEXT,
      sender_email TEXT,
      attachment_name TEXT NOT NULL,
      attachment_type TEXT NOT NULL,
      document_type TEXT,
      vendor_name TEXT,
      document_number TEXT,
      po_reference TEXT,
      po_id TEXT,
      po_tranid TEXT,
      extracted_total NUMERIC(12,2),
      verified_total NUMERIC(12,2),
      match_count INT DEFAULT 0,
      discrepancy_count INT DEFAULT 0,
      suggested_action TEXT,
      action_taken TEXT,
      action_result JSONB,
      status TEXT NOT NULL DEFAULT 'pending',
      error TEXT,
      processed_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(mailbox, message_id, attachment_name)
    )
  `;
  // Add reviewed column if missing (idempotent)
  await sql`
    ALTER TABLE email_bill_processing
    ADD COLUMN IF NOT EXISTS reviewed BOOLEAN DEFAULT false
  `;
  await sql`
    ALTER TABLE email_bill_processing
    ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ
  `;
}

// ─── Download attachment content ─────────────────────────────
async function downloadAttachment(
  mailbox: string,
  messageId: string,
  attachmentId: string
): Promise<{ buffer: Buffer; contentType: string; name: string }> {
  const data = await graphRequest(
    `/users/${mailbox}/messages/${messageId}/attachments/${attachmentId}`
  );

  if (!data.contentBytes) {
    throw new Error('Attachment has no content');
  }

  return {
    buffer: Buffer.from(data.contentBytes, 'base64'),
    contentType: data.contentType || 'application/octet-stream',
    name: data.name || 'attachment',
  };
}

// ─── Process a single attachment through PO pipeline ─────────
// Business process: PO → Item Receipt (from ticket) → Vendor Bill (from invoice)
// 3-way match required: PO must exist, receipt should exist before bill
async function processAttachment(
  mailbox: string,
  messageId: string,
  subject: string,
  senderEmail: string,
  attachment: { buffer: Buffer; contentType: string; name: string },
  emailCategory?: string
): Promise<{
  success: boolean;
  extracted?: ExtractedDocument;
  comparison?: ComparisonResult;
  suggestedAction?: string;
  actionTaken?: string;
  actionResult?: Record<string, unknown>;
  error?: string;
}> {
  try {
  // Step 1: OCR scan the document
  const extracted = await scanDocument(
    attachment.buffer,
    attachment.contentType,
    attachment.name,
    senderEmail // vendor hint from sender
  );

  // ── Handle confirmations: log only, no NetSuite action ──
  if (
    emailCategory === 'po_confirmation' ||
    emailCategory === 'order_confirmation' ||
    emailCategory === 'pickup_confirmation'
  ) {
    return {
      success: true,
      extracted,
      suggestedAction: 'log_only',
      actionTaken: `Logged ${emailCategory?.replace('_', ' ')} from ${extracted.vendor_name || senderEmail}` +
        (extracted.po_reference ? ` — PO ref: ${extracted.po_reference}` : ''),
    };
  }

  // Step 2: Search for matching PO
  if (!extracted.po_reference) {
    // No PO reference — queue for approval with extracted data
    return {
      success: true,
      extracted,
      suggestedAction: 'pending_approval',
      actionTaken: `No PO reference on document from ${extracted.vendor_name || senderEmail}. ` +
        `Invoice #${extracted.document_number || 'unknown'} for $${(extracted.total || 0).toFixed(2)} — ` +
        `${extracted.line_items?.length || 0} line items. Queued for approval (create PO or standalone bill).`,
    };
  }

  // Clean PO reference: extract just the numeric PO number
  // Handles formats like "PO 24160 - 85 BRN", "PO#24160", "Purchase Order 24160"
  const poRefRaw = extracted.po_reference;
  const poMatch = poRefRaw.match(/\b(\d{4,6})\b/);
  const cleanPoNumber = poMatch ? poMatch[1] : poRefRaw.replace(/[^0-9]/g, '');
  console.log('[PO Ref Cleanup]', { raw: poRefRaw, clean: cleanPoNumber });

  let searchResult;
  try {
    searchResult = await searchPOs({ po_number: cleanPoNumber });
    console.log('[PO Search]', JSON.stringify({ po_number: cleanPoNumber, raw: poRefRaw, success: searchResult.success, count: searchResult.count, results: searchResult.purchase_orders?.map((p: { id: string; tranid: string }) => ({ id: p.id, tranid: p.tranid })) }));
  } catch (searchErr) {
    console.error('[PO Search Error]', searchErr);
    return {
      success: true,
      extracted,
      suggestedAction: 'search_error',
      actionTaken: `PO search failed for "${extracted.po_reference}": ${searchErr instanceof Error ? searchErr.message : 'Unknown error'}`,
    };
  }

  if (!searchResult.success || searchResult.purchase_orders.length === 0) {
    // PO referenced but not found — queue for approval
    return {
      success: true,
      extracted,
      suggestedAction: 'pending_approval',
      actionTaken: `PO ${cleanPoNumber} not found as open in NetSuite (may be closed/billed). ` +
        `Invoice #${extracted.document_number || 'unknown'} from ${extracted.vendor_name || senderEmail} ` +
        `for $${(extracted.total || 0).toFixed(2)}. Queued for approval — create new PO or standalone bill.`,
    };
  }

  // Step 3: Load PO detail (includes existing receipts and bills)
  const po = await getPODetail(searchResult.purchase_orders[0].id);
  const comparison = compareDocumentToPO(po, [extracted]);

  // Step 4: Determine action based on document type and 3-way match rules
  let actionTaken = '';
  let actionResult: Record<string, unknown> = {};
  let suggestedAction = '';

  // ── TICKET → Create Item Receipt ──
  if (extracted.document_type === 'ticket') {
    suggestedAction = 'create_receipt';

    // Check rate matches PO
    const rateDiscrepancies = comparison.discrepancies.filter((d) => d.field === 'rate');
    if (rateDiscrepancies.length > 0) {
      suggestedAction = 'flag_rate_mismatch';
      const flagResult = await flagDiscrepancy({
        po_id: po.id,
        document_number: extracted.document_number,
        vendor_name: extracted.vendor_name,
        discrepancies: rateDiscrepancies,
        notes: `RATE MISMATCH on ticket from email: ${subject}\nPO rate must be correct before receiving.`,
      });
      actionTaken = `Rate mismatch — flagged on PO #${po.tranid}. PO rate must match before item receipt can be created.`;
      actionResult = flagResult as unknown as Record<string, unknown>;
    } else {
      // Rates match — create item receipt
      const receiptResult = await createItemReceipt({
        po_id: po.id,
        receipt_date: extracted.document_date,
        ticket_number: extracted.weight_ticket_number || extracted.document_number,
        lines: comparison.lines
          .filter((l) => l.po_line && l.status !== 'missing_doc')
          .map((l) => ({
            item_id: l.po_line!.item_id,
            quantity: l.verified_qty,
          })),
        memo: `Ticket #${extracted.weight_ticket_number || extracted.document_number} — from email`,
      });
      actionTaken = receiptResult.success
        ? `Created Item Receipt #${receiptResult.receipt_number} from ticket on PO #${po.tranid}`
        : `Receipt creation failed: ${receiptResult.error}`;
      actionResult = receiptResult as unknown as Record<string, unknown>;
    }

  // ── INVOICE → Create Vendor Bill (only if receipt exists) ──
  } else if (extracted.document_type === 'invoice') {
    suggestedAction = 'create_bill';

    // Check if PO has been received (item receipts must exist first)
    if (po.item_receipts.length === 0) {
      suggestedAction = 'waiting_for_receipt';
      actionTaken = `Invoice received but PO #${po.tranid} has NO item receipts yet. ` +
        `Cannot create bill until material is received. Queued for follow-up.`;
    } else {
      // Receipt exists — check for discrepancies
      if (comparison.discrepancy_count > 0) {
        // Route to pending approval so user can review rate differences and approve
        suggestedAction = 'pending_approval';
        const rateDiscreps = comparison.discrepancies.filter(d => d.field === 'rate');
        const qtyDiscreps = comparison.discrepancies.filter(d => d.field !== 'rate');
        const rateDetails = rateDiscreps.map(d =>
          `${d.item_name}: PO ${d.po_value} → Invoice ${d.doc_value}`
        ).join('; ');
        actionTaken = `${comparison.discrepancy_count} discrepancy(ies) on PO #${po.tranid}` +
          (rateDiscreps.length > 0 ? ` — RATE DIFF: ${rateDetails}` : '') +
          (qtyDiscreps.length > 0 ? ` — ${qtyDiscreps.length} qty/other diff(s)` : '') +
          `. Awaiting approval to create bill with invoice rates.`;
        actionResult = {
          po_id: po.id,
          po_tranid: po.tranid,
          discrepancies: comparison.discrepancies,
          invoice_lines: comparison.lines.map(l => ({
            item_id: l.po_line?.item_id,
            item_name: l.po_line?.item_name,
            po_rate: l.po_line?.rate,
            invoice_rate: l.verified_rate,
            po_qty: l.po_line?.quantity,
            invoice_qty: l.verified_qty,
            rate_diff: l.rate_diff,
          })),
        };
      } else {
        // 3-way match clean: PO exists, receipt exists, invoice matches
        // Verify landed cost is on the PO
        const hasLandedCost = po.shipping_rate > 0 || comparison.total_freight > 0;
        const landedCostNote = hasLandedCost
          ? ` Freight: $${(comparison.total_freight || po.shipping_rate).toFixed(2)}`
          : ' NOTE: No landed cost/freight on this PO — verify if applicable.';

        const billResult = await createVendorBill({
          po_id: po.id,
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
          memo: `3-way match: PO #${po.tranid} → Receipt → Invoice #${extracted.document_number}.${landedCostNote}`,
          attachment: {
            name: attachment.name,
            contentType: attachment.contentType,
            bytes_base64: attachment.buffer.toString('base64'),
          },
        });
        actionTaken = billResult.success
          ? `3-WAY MATCH ✓ Created Vendor Bill #${billResult.bill_number} from invoice on PO #${po.tranid}.${landedCostNote}`
          : `Bill creation failed: ${billResult.error}`;
        actionResult = billResult as unknown as Record<string, unknown>;
      }
    }

  // ── Unknown document type ──
  } else {
    suggestedAction = 'manual_review';
    actionTaken = `Unknown document type "${extracted.document_type}" — queued for manual review`;
  }

  return {
    success: true,
    extracted,
    comparison,
    suggestedAction,
    actionTaken,
    actionResult,
  };

  } catch (err) {
    console.error('[processAttachment error]', err);
    return {
      success: true, // keep success=true so the result is saved & shown properly
      extracted: undefined,
      suggestedAction: 'pending_approval',
      actionTaken: `Processing failed: ${err instanceof Error ? err.message : 'Unknown error'}. ` +
        `Queued for approval — you can create a standalone bill or retry.`,
      error: err instanceof Error ? err.message : 'Unknown error',
    };
  }
}

// ─── Process an email body (no attachment) through the pipeline ──
async function processEmailBody(
  mailbox: string,
  messageId: string,
  subject: string,
  senderEmail: string,
  emailBody: string,
): Promise<{
  success: boolean;
  extracted?: ExtractedDocument;
  comparison?: ComparisonResult;
  suggestedAction?: string;
  actionTaken?: string;
  actionResult?: Record<string, unknown>;
  error?: string;
}> {
  // Extract invoice data from email body text
  const extracted = await extractFromEmailBody(emailBody, subject, senderEmail);

  if (!extracted) {
    return {
      success: true,
      suggestedAction: 'no_invoice_in_body',
      actionTaken: 'Email body does not contain extractable invoice/bill data',
    };
  }

  // Same PO matching logic as attachment processing
  if (!extracted.po_reference) {
    return {
      success: true,
      extracted,
      suggestedAction: 'pending_approval',
      actionTaken: `Invoice in email body from ${extracted.vendor_name || senderEmail}. ` +
        `Invoice #${extracted.document_number || 'unknown'} for $${(extracted.total || 0).toFixed(2)} — ` +
        `${extracted.line_items?.length || 0} line items. No PO reference — queued for approval.`,
    };
  }

  const poRefRaw = extracted.po_reference;
  const poMatch = poRefRaw.match(/\b(\d{4,6})\b/);
  const cleanPoNumber = poMatch ? poMatch[1] : poRefRaw.replace(/[^0-9]/g, '');

  let searchResult;
  try {
    searchResult = await searchPOs({ po_number: cleanPoNumber });
  } catch (searchErr) {
    return {
      success: true,
      extracted,
      suggestedAction: 'search_error',
      actionTaken: `PO search failed for "${extracted.po_reference}": ${searchErr instanceof Error ? searchErr.message : 'Unknown error'}`,
    };
  }

  if (!searchResult.success || searchResult.purchase_orders.length === 0) {
    return {
      success: true,
      extracted,
      suggestedAction: 'pending_approval',
      actionTaken: `PO ${cleanPoNumber} not found. Invoice in email body from ${extracted.vendor_name || senderEmail} ` +
        `for $${(extracted.total || 0).toFixed(2)}. Queued for approval.`,
    };
  }

  // PO found — compare and create bill (same logic as attachment flow)
  const po = await getPODetail(searchResult.purchase_orders[0].id);
  const comparison = compareDocumentToPO(po, [extracted]);

  if (extracted.document_type === 'invoice') {
    if (po.item_receipts.length === 0) {
      return {
        success: true,
        extracted,
        comparison,
        suggestedAction: 'waiting_for_receipt',
        actionTaken: `Invoice in email body matched PO #${po.tranid} but no item receipts yet. Cannot bill until received.`,
      };
    }

    if (comparison.discrepancy_count > 0) {
      const flagResult = await flagDiscrepancy({
        po_id: po.id,
        document_number: extracted.document_number,
        vendor_name: extracted.vendor_name,
        discrepancies: comparison.discrepancies,
        notes: `Invoice in email body #${extracted.document_number} has ${comparison.discrepancy_count} discrepancies vs PO.\nSubject: ${subject}`,
      });
      return {
        success: true,
        extracted,
        comparison,
        suggestedAction: 'flag_discrepancy',
        actionTaken: `Flagged ${comparison.discrepancy_count} discrepancies on PO #${po.tranid} from email body invoice.`,
        actionResult: flagResult as unknown as Record<string, unknown>,
      };
    }

    // Clean 3-way match
    const billResult = await createVendorBill({
      po_id: po.id,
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
      memo: `3-way match from email body: PO #${po.tranid} → Receipt → Invoice #${extracted.document_number}`,
    });

    return {
      success: true,
      extracted,
      comparison,
      suggestedAction: 'create_bill',
      actionTaken: billResult.success
        ? `3-WAY MATCH ✓ Created Vendor Bill #${billResult.bill_number} from email body invoice on PO #${po.tranid}`
        : `Bill creation failed: ${billResult.error}`,
      actionResult: billResult as unknown as Record<string, unknown>,
    };
  }

  return {
    success: true,
    extracted,
    comparison,
    suggestedAction: 'manual_review',
    actionTaken: `Document type "${extracted.document_type}" extracted from email body — matched PO #${po.tranid}`,
  };
}

// ─── Save processing result to DB ────────────────────────────
async function saveProcessingResult(
  mailbox: string,
  messageId: string,
  subject: string,
  senderEmail: string,
  attachmentName: string,
  attachmentType: string,
  result: Awaited<ReturnType<typeof processAttachment>>
): Promise<number | null> {
  const ext = result.extracted;
  const comp = result.comparison;

  await sql`
    INSERT INTO email_bill_processing (
      mailbox, message_id, subject, sender_email,
      attachment_name, attachment_type,
      document_type, vendor_name, document_number, po_reference,
      po_id, po_tranid,
      extracted_total, verified_total,
      match_count, discrepancy_count,
      suggested_action, action_taken, action_result,
      status, error
    ) VALUES (
      ${mailbox}, ${messageId}, ${subject}, ${senderEmail},
      ${attachmentName}, ${attachmentType},
      ${ext?.document_type || null}, ${ext?.vendor_name || null},
      ${ext?.document_number || null}, ${ext?.po_reference || null},
      ${(result.actionResult as any)?.po_id ?? null}, ${(result.actionResult as any)?.po_tranid ?? null},
      ${ext?.total || null}, ${comp?.verified_total || null},
      ${comp?.match_count || 0}, ${comp?.discrepancy_count || 0},
      ${result.suggestedAction || null}, ${result.actionTaken || null},
      ${result.actionResult ? JSON.stringify(result.actionResult) : null},
      ${result.success ? 'processed' : 'error'},
      ${result.error || null}
    )
    ON CONFLICT (mailbox, message_id, attachment_name) DO UPDATE SET
      document_type = EXCLUDED.document_type,
      vendor_name = EXCLUDED.vendor_name,
      document_number = EXCLUDED.document_number,
      po_reference = EXCLUDED.po_reference,
      extracted_total = EXCLUDED.extracted_total,
      verified_total = EXCLUDED.verified_total,
      match_count = EXCLUDED.match_count,
      discrepancy_count = EXCLUDED.discrepancy_count,
      suggested_action = EXCLUDED.suggested_action,
      action_taken = EXCLUDED.action_taken,
      action_result = EXCLUDED.action_result,
      status = EXCLUDED.status,
      error = EXCLUDED.error,
      processed_at = NOW()
  `;

  // Look up the id (INSERT ... ON CONFLICT with UPDATE doesn't reliably RETURN id across all drivers).
  const rows = await sql`
    SELECT id FROM email_bill_processing
    WHERE mailbox = ${mailbox} AND message_id = ${messageId} AND attachment_name = ${attachmentName}
    LIMIT 1
  `;
  return rows[0]?.id ? Number(rows[0].id) : null;
}

// ═══════════════════════════════════════════════════════════════
// GET — Process invoice/bill emails or get processing history
// ═══════════════════════════════════════════════════════════════
export async function GET(request: NextRequest) {
  const startTime = Date.now();
  const { searchParams } = new URL(request.url);
  const action = searchParams.get('action') || 'process';

  try {
    await ensureProcessingTable();

    switch (action) {
      // ── PROCESS: Scan emails for invoice/bill attachments ──
      case 'process': {
        const maxEmails = parseInt(searchParams.get('max') || '10');
        const results: {
          mailbox: string;
          processed: number;
          attachments: {
            subject: string;
            from: string;
            attachment: string;
            action: string;
            status: string;
          }[];
        }[] = [];

        for (const mailbox of MONITORED_MAILBOXES) {
          // Get unread emails from email agent log that are invoices/bills with attachments
          const invoiceEmails = await sql`
            SELECT message_id, subject, sender_email, category
            FROM email_agent_log
            WHERE mailbox = ${mailbox}
              AND category IN ('invoice', 'bill', 'purchase_order', 'weight_ticket', 'po_confirmation', 'order_confirmation', 'pickup_confirmation')
              AND has_attachments = true
              AND message_id NOT IN (
                SELECT message_id FROM email_bill_processing WHERE mailbox = ${mailbox}
              )
            ORDER BY processed_at DESC
            LIMIT ${maxEmails}
          `;

          const attachmentResults: {
            subject: string;
            from: string;
            attachment: string;
            action: string;
            status: string;
          }[] = [];

          for (const email of invoiceEmails) {
            try {
              // Get attachments from Microsoft Graph
              const attachmentsData = await graphRequest(
                `/users/${mailbox}/messages/${email.message_id}/attachments`
              );

              const processableAttachments = (attachmentsData.value || []).filter(
                (a: { contentType: string; contentBytes?: string; name?: string; size?: number }) => {
                  const isPdf = a.contentType === 'application/pdf' || a.name?.toLowerCase().endsWith('.pdf');
                  const isImage = a.contentType?.startsWith('image/');
                  if (!a.contentBytes || (!isPdf && !isImage)) return false;
                  if (isImage && !isPdf) {
                    const byteLen = a.contentBytes ? a.contentBytes.length * 0.75 : 0;
                    if (byteLen < 50000) return false;
                    if (a.name?.startsWith('Outlook-') || a.name?.startsWith('image00')) return false;
                  }
                  return true;
                }
              );

              for (const att of processableAttachments) {
                // Download attachment
                const attachment = {
                  buffer: Buffer.from(att.contentBytes, 'base64'),
                  contentType: att.contentType as string,
                  name: att.name as string,
                };

                // Process through PO pipeline
                const result = await processAttachment(
                  mailbox,
                  email.message_id,
                  email.subject,
                  email.sender_email,
                  attachment,
                  email.category
                );

                // Save to DB
                await saveProcessingResult(
                  mailbox,
                  email.message_id,
                  email.subject,
                  email.sender_email,
                  att.name,
                  att.contentType,
                  result
                );

                attachmentResults.push({
                  subject: email.subject,
                  from: email.sender_email,
                  attachment: att.name,
                  action: result.actionTaken || 'No action',
                  status: result.success ? 'processed' : 'error',
                });
              }
            } catch (err) {
              attachmentResults.push({
                subject: email.subject,
                from: email.sender_email,
                attachment: '(error downloading)',
                action: err instanceof Error ? err.message : 'Failed',
                status: 'error',
              });
            }
          }

          // ── Also process invoice/bill emails WITHOUT attachments (body invoices) ──
          const bodyOnlyEmails = await sql`
            SELECT message_id, subject, sender_email, category
            FROM email_agent_log
            WHERE mailbox = ${mailbox}
              AND category IN ('invoice', 'bill')
              AND (has_attachments = false OR has_attachments IS NULL)
              AND message_id NOT IN (
                SELECT message_id FROM email_bill_processing WHERE mailbox = ${mailbox}
              )
            ORDER BY processed_at DESC
            LIMIT ${maxEmails}
          `;

          for (const email of bodyOnlyEmails) {
            try {
              // Fetch full email body from Graph
              const emailDetail = await graphRequest(
                `/users/${mailbox}/messages/${email.message_id}?$select=body`
              );
              const bodyContent = emailDetail.body?.content || '';

              if (!bodyContent || bodyContent.length < 50) continue;

              const result = await processEmailBody(
                mailbox,
                email.message_id,
                email.subject,
                email.sender_email,
                bodyContent,
              );

              // Skip if no invoice data found in body
              if (result.suggestedAction === 'no_invoice_in_body') continue;

              // Save to DB with attachment_name = '(email body)'
              await saveProcessingResult(
                mailbox,
                email.message_id,
                email.subject,
                email.sender_email,
                '(email body)',
                'text/html',
                result
              );

              attachmentResults.push({
                subject: email.subject,
                from: email.sender_email,
                attachment: '(email body)',
                action: result.actionTaken || 'No action',
                status: result.success ? 'processed' : 'error',
              });
            } catch (err) {
              attachmentResults.push({
                subject: email.subject,
                from: email.sender_email,
                attachment: '(email body error)',
                action: err instanceof Error ? err.message : 'Failed',
                status: 'error',
              });
            }
          }

          results.push({
            mailbox,
            processed: attachmentResults.length,
            attachments: attachmentResults,
          });
        }

        return NextResponse.json({
          success: true,
          action: 'process',
          timestamp: new Date().toISOString(),
          duration: `${Date.now() - startTime}ms`,
          results,
        });
      }

      // ── HISTORY: Get processing history ──
      case 'history': {
        const limit = parseInt(searchParams.get('limit') || '50');
        const statusFilter = searchParams.get('status');

        let rows;
        if (statusFilter) {
          rows = await sql`
            SELECT * FROM email_bill_processing
            WHERE status = ${statusFilter}
            ORDER BY processed_at DESC
            LIMIT ${limit}
          `;
        } else {
          rows = await sql`
            SELECT * FROM email_bill_processing
            ORDER BY processed_at DESC
            LIMIT ${limit}
          `;
        }

        const summary = {
          total: rows.length,
          processed: rows.filter((r) => r.status === 'processed').length,
          errors: rows.filter((r) => r.status === 'error').length,
          bills_created: rows.filter((r) => r.action_taken?.includes('Created Vendor Bill')).length,
          receipts_created: rows.filter((r) => r.action_taken?.includes('Created Item Receipt')).length,
          flagged: rows.filter((r) => r.action_taken?.includes('Flagged')).length,
          manual_review: rows.filter((r) => r.action_taken?.includes('manual review')).length,
        };

        return NextResponse.json({
          success: true,
          action: 'history',
          timestamp: new Date().toISOString(),
          summary,
          records: rows,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ── ALL-BILLS: Full bill list with reviewed status, deduped ──
      case 'all-bills': {
        const limit = parseInt(searchParams.get('limit') || '100');
        const rows = await sql`
          SELECT DISTINCT ON (COALESCE(NULLIF(document_number,''), message_id || attachment_name))
            id, mailbox, message_id, subject, sender_email, attachment_name,
            document_type, vendor_name, document_number, po_reference, po_tranid,
            extracted_total, verified_total, suggested_action, action_taken, status,
            reviewed, reviewed_at, processed_at, error
          FROM email_bill_processing
          ORDER BY COALESCE(NULLIF(document_number,''), message_id || attachment_name), processed_at DESC
        `;

        // Sort by processed_at desc after dedup
        rows.sort((a: any, b: any) =>
          new Date(b.processed_at).getTime() - new Date(a.processed_at).getTime()
        );

        const limited = rows.slice(0, limit);
        const reviewedCount = limited.filter((r: any) => r.reviewed).length;
        const unreviewedCount = limited.length - reviewedCount;

        return NextResponse.json({
          success: true,
          action: 'all-bills',
          total: limited.length,
          reviewed: reviewedCount,
          unreviewed: unreviewedCount,
          records: limited,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ── STATS: Quick stats for dashboard ──
      case 'stats': {
        const stats = await sql`
          SELECT
            COUNT(*) as total,
            COUNT(*) FILTER (WHERE status = 'processed') as processed,
            COUNT(*) FILTER (WHERE status = 'error') as errors,
            COUNT(*) FILTER (WHERE action_taken LIKE '%Created Vendor Bill%') as bills_created,
            COUNT(*) FILTER (WHERE action_taken LIKE '%Created Item Receipt%') as receipts_created,
            COUNT(*) FILTER (WHERE action_taken LIKE '%Flagged%') as flagged,
            COUNT(*) FILTER (WHERE action_taken LIKE '%manual review%') as manual_review,
            COALESCE(SUM(extracted_total) FILTER (WHERE action_taken LIKE '%Created Vendor Bill%'), 0) as total_billed,
            MAX(processed_at) as last_processed
          FROM email_bill_processing
        `;

        return NextResponse.json({
          success: true,
          action: 'stats',
          timestamp: new Date().toISOString(),
          stats: stats[0],
          duration: `${Date.now() - startTime}ms`,
        });
      }

      default:
        return NextResponse.json(
          { error: `Unknown action: ${action}. Valid: process, history, all-bills, stats` },
          { status: 400 }
        );
    }
  } catch (error) {
    console.error('Email bill processing error:', error);
    return NextResponse.json(
      {
        error: 'Email bill processing failed',
        message: error instanceof Error ? error.message : 'Unknown error',
        duration: `${Date.now() - startTime}ms`,
      },
      { status: 500 }
    );
  }
}

// ═══════════════════════════════════════════════════════════════
// POST — Manually process a specific email or reprocess
// ═══════════════════════════════════════════════════════════════
export async function POST(request: NextRequest) {
  const startTime = Date.now();

  try {
    await ensureProcessingTable();
    const body = await request.json();
    const { action, mailbox, messageId } = body;

    switch (action) {
      // ── Process a specific email's attachments ──
      case 'process-email': {
        if (!mailbox || !messageId) {
          return NextResponse.json(
            { error: 'mailbox and messageId required' },
            { status: 400 }
          );
        }

        // Get email detail
        const detailRes = await fetch(
          `${EMAIL_API}?action=read&mailbox=${encodeURIComponent(mailbox)}&messageId=${encodeURIComponent(messageId)}`
        );
        const detailData = await detailRes.json();

        if (!detailData.success) {
          return NextResponse.json({ error: 'Could not read email' }, { status: 404 });
        }

        const email = detailData.email;

        if (!email.hasAttachments) {
          return NextResponse.json({ error: 'Email has no attachments' }, { status: 400 });
        }

        // Get attachments directly from Graph
        const attachmentsData = await graphRequest(
          `/users/${mailbox}/messages/${messageId}/attachments`
        );

        // Log all attachments for debugging
        console.log('[Attachments]', (attachmentsData.value || []).map((a: any) => ({
          name: a.name, contentType: a.contentType, size: a.size, hasBytes: !!a.contentBytes
        })));

        const processableAttachments = (attachmentsData.value || []).filter(
          (a: { contentType: string; contentBytes?: string; name?: string; size?: number }) => {
            // Must be a processable type with content
            const isPdf = a.contentType === 'application/pdf' || a.name?.toLowerCase().endsWith('.pdf');
            const isImage = a.contentType?.startsWith('image/');
            if (!a.contentBytes || (!isPdf && !isImage)) return false;
            // Skip small images (< 50KB) — likely email signatures
            if (isImage && !isPdf) {
              const byteLen = a.contentBytes ? a.contentBytes.length * 0.75 : 0; // base64 to bytes
              if (byteLen < 50000) return false;
              if (a.name?.startsWith('Outlook-') || a.name?.startsWith('image00')) return false;
            }
            return true;
          }
        );

        if (processableAttachments.length === 0) {
          return NextResponse.json(
            { error: 'No processable attachments (need PDF or image)' },
            { status: 400 }
          );
        }

        const results = [];
        for (const att of processableAttachments) {
          const attachment = {
            buffer: Buffer.from(att.contentBytes, 'base64'),
            contentType: att.contentType as string,
            name: att.name as string,
          };

          const result = await processAttachment(
            mailbox,
            messageId,
            email.subject,
            email.from?.address || '',
            attachment
          );

          const recordId = await saveProcessingResult(
            mailbox,
            messageId,
            email.subject,
            email.from?.address || '',
            att.name,
            att.contentType,
            result
          );

          results.push({
            attachment: att.name,
            recordId,
            ...result,
          });
        }

        return NextResponse.json({
          success: true,
          action: 'process-email',
          email: { subject: email.subject, from: email.from },
          results,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ── Reprocess a failed record ──
      case 'reprocess': {
        const { recordId } = body;
        if (!recordId) {
          return NextResponse.json({ error: 'recordId required' }, { status: 400 });
        }

        const records = await sql`
          SELECT * FROM email_bill_processing WHERE id = ${recordId}
        `;

        if (records.length === 0) {
          return NextResponse.json({ error: 'Record not found' }, { status: 404 });
        }

        const record = records[0];

        // Re-download and reprocess
        const attachmentsData = await graphRequest(
          `/users/${record.mailbox}/messages/${record.message_id}/attachments`
        );

        const att = (attachmentsData.value || []).find(
          (a: { name: string }) => a.name === record.attachment_name
        );

        if (!att || !att.contentBytes) {
          return NextResponse.json({ error: 'Could not re-download attachment' }, { status: 404 });
        }

        const attachment = {
          buffer: Buffer.from(att.contentBytes, 'base64'),
          contentType: att.contentType as string,
          name: att.name as string,
        };

        const result = await processAttachment(
          record.mailbox,
          record.message_id,
          record.subject,
          record.sender_email,
          attachment
        );

        await saveProcessingResult(
          record.mailbox,
          record.message_id,
          record.subject,
          record.sender_email,
          att.name,
          att.contentType,
          result
        );

        return NextResponse.json({
          ...result,
          action: 'reprocess',
          recordId,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ── Approve a pending record — create PO → receive → bill ──
      case 'approve': {
        const { recordId, approvalType, adjustedLines } = body;
        // approvalType: 'create_po_and_bill' or 'standalone_bill'
        if (!recordId) {
          return NextResponse.json({ error: 'recordId required' }, { status: 400 });
        }

        const records = await sql`
          SELECT * FROM email_bill_processing WHERE id = ${recordId}
        `;
        if (records.length === 0) {
          return NextResponse.json({ error: 'Record not found' }, { status: 404 });
        }

        const record = records[0];
        let extracted: ExtractedDocument | null = null;

        // Try to reconstruct extracted data from the record
        if (record.vendor_name || record.document_number) {
          extracted = {
            document_type: (record.document_type as 'invoice' | 'ticket') || 'invoice',
            vendor_name: record.vendor_name || '',
            document_number: record.document_number || '',
            document_date: record.processed_at?.split('T')[0] || new Date().toISOString().split('T')[0],
            po_reference: record.po_reference || null,
            weight_ticket_number: null,
            pickup_number: null,
            terms: null,
            line_items: [],
            freight: 0,
            tax: 0,
            total: Number(record.extracted_total) || 0,
            scale_data: null,
          };
        }

        // If we have the original attachment, re-scan it for full line items
        if (record.attachment_name !== '(email body)' && record.attachment_name) {
          try {
            const attachmentsData = await graphRequest(
              `/users/${record.mailbox}/messages/${record.message_id}/attachments`
            );
            const att = (attachmentsData.value || []).find(
              (a: { name: string }) => a.name === record.attachment_name
            );
            if (att?.contentBytes) {
              extracted = await scanDocument(
                Buffer.from(att.contentBytes, 'base64'),
                att.contentType,
                att.name,
                record.sender_email
              );
            }
          } catch { /* use what we have */ }
        } else if (record.attachment_name === '(email body)') {
          // Re-extract from email body
          try {
            const emailDetail = await graphRequest(
              `/users/${record.mailbox}/messages/${record.message_id}?$select=body`
            );
            if (emailDetail.body?.content) {
              extracted = await extractFromEmailBody(
                emailDetail.body.content,
                record.subject,
                record.sender_email
              );
            }
          } catch { /* use what we have */ }
        }

        if (!extracted || extracted.line_items.length === 0) {
          return NextResponse.json({
            error: 'Cannot approve — no line item data available. Re-scan the document first.',
          }, { status: 400 });
        }

        let resultAction = '';
        let resultData: Record<string, unknown> = {};

        if (approvalType === 'approve_with_invoice_rate') {
          // User approved rate discrepancy — create bill using invoice rates on existing PO
          const storedResult = typeof record.action_result === 'string'
            ? JSON.parse(record.action_result)
            : record.action_result;
          const poId = storedResult?.po_id || record.po_id;
          const poTranid = storedResult?.po_tranid || record.po_tranid;
          // Use user-adjusted lines if provided, otherwise fall back to stored
          const invoiceLines = adjustedLines?.length > 0 ? adjustedLines : storedResult?.invoice_lines;

          if (!poId) {
            return NextResponse.json({ error: 'No PO linked — cannot approve with invoice rate. Use standalone bill instead.' }, { status: 400 });
          }

          // If we have stored invoice lines from comparison, use those
          let billLines: { item_id: string; quantity: number; rate: number }[];
          if (invoiceLines?.length > 0) {
            billLines = invoiceLines
              .filter((l: any) => l.item_id)
              .map((l: any) => ({
                item_id: l.item_id,
                quantity: l.invoice_qty ?? l.po_qty ?? 1,
                rate: l.invoice_rate ?? l.po_rate ?? 0,
              }));
          } else if (extracted && extracted.line_items.length > 0) {
            // Fall back to re-scanned data
            billLines = extracted.line_items.map(li => ({
              item_id: li.item_code || li.description,
              quantity: li.quantity,
              rate: li.rate,
            }));
          } else {
            return NextResponse.json({
              error: 'No line item data available to create bill. Try re-processing the attachment first.',
            }, { status: 400 });
          }

          // Before creating the bill, sync the PO line rates/qtys (and any open item
          // receipt) so the PO stays "Pending Bill" with values that match the invoice.
          try {
            const po = await getPODetail(poId);
            const poUpdateLog: string[] = [];
            for (let lineIdx = 0; lineIdx < po.lines.length; lineIdx++) {
              const poLine = po.lines[lineIdx];
              // Match by item_id against the invoice lines.
              const match = (invoiceLines || []).find((l: any) => l.item_id === poLine.item_id);
              if (!match) continue;
              const newRate = Number(match.invoice_rate ?? poLine.rate);
              const newQty = Number(match.invoice_qty ?? poLine.quantity);
              const rateChanged = Math.abs(newRate - poLine.rate) > 0.0001;
              const qtyChanged = Math.abs(newQty - poLine.quantity) > 0.0001;
              if (!rateChanged && !qtyChanged) continue;

              const poUpdRes = await updatePOLine({
                po_id: poId,
                line_index: lineIdx,
                rate: rateChanged ? newRate : undefined,
                quantity: qtyChanged ? newQty : undefined,
              });
              if (!poUpdRes.success) {
                poUpdateLog.push(`Line ${lineIdx + 1}: PO update failed — ${poUpdRes.error}`);
                continue;
              }
              poUpdateLog.push(`Line ${lineIdx + 1}: ${rateChanged ? `rate ${poUpdRes.old_rate}→${poUpdRes.new_rate}` : ''}${rateChanged && qtyChanged ? ', ' : ''}${qtyChanged ? `qty ${poUpdRes.old_quantity}→${poUpdRes.new_quantity}` : ''}`);

              // If qty changed and there is an open item receipt containing this item, sync it.
              if (qtyChanged) {
                const matchingReceipt = (po.item_receipts || []).find((r) =>
                  r.lines?.some((rl) => rl.item_id === poLine.item_id)
                );
                if (matchingReceipt) {
                  try {
                    const receiptLineIdx = matchingReceipt.lines.findIndex((rl) => rl.item_id === poLine.item_id);
                    const rcRes = await updateItemReceiptQty({
                      receipt_id: matchingReceipt.id,
                      line_index: receiptLineIdx >= 0 ? receiptLineIdx : 0,
                      quantity: newQty,
                    });
                    if (!rcRes.success) {
                      poUpdateLog.push(`Receipt ${matchingReceipt.tranid} qty update failed: ${rcRes.error}`);
                    } else {
                      poUpdateLog.push(`Receipt ${matchingReceipt.tranid} qty ${rcRes.old_quantity}→${rcRes.new_quantity}`);
                    }
                  } catch (rcErr: unknown) {
                    poUpdateLog.push(`Receipt update error: ${rcErr instanceof Error ? rcErr.message : String(rcErr)}`);
                  }
                }
              }
            }
            if (poUpdateLog.length > 0) {
              console.log(`[approve_with_invoice_rate] PO ${poTranid} sync:`, poUpdateLog.join(' | '));
            }
          } catch (syncErr: unknown) {
            console.error('[approve_with_invoice_rate] PO/receipt sync error', syncErr);
            // Don't abort — still try to create the bill.
          }

          const billResult = await createVendorBill({
            po_id: poId,
            invoice_number: extracted?.document_number || record.document_number,
            invoice_date: extracted?.document_date || record.processed_at?.split('T')[0],
            lines: billLines,
            freight: extracted?.freight || undefined,
            memo: `Approved with invoice rates (rate differs from PO). PO #${poTranid}. Invoice #${extracted?.document_number || record.document_number}.`,
          });

          if (billResult.success) {
            resultAction = `APPROVED (INVOICE RATE): Created Vendor Bill #${billResult.bill_number} on PO #${poTranid} ` +
              `using invoice rates from ${record.vendor_name} for $${Number(record.extracted_total || 0).toFixed(2)}.`;
            resultData = billResult as unknown as Record<string, unknown>;
          } else {
            resultAction = `Bill creation failed: ${billResult.error}`;
            resultData = billResult as unknown as Record<string, unknown>;
          }
        } else if (approvalType === 'create_po_and_bill') {
          // Step 1: Create PO (pending approval in NetSuite)
          const poResult = await createPurchaseOrder({
            vendor_name: extracted.vendor_name,
            invoice_number: extracted.document_number,
            invoice_date: extracted.document_date,
            lines: extracted.line_items.map(li => ({
              item_name: li.description,
              quantity: li.quantity,
              rate: li.rate,
              unit: li.unit,
            })),
            freight: extracted.freight || undefined,
            memo: `Auto-created from email invoice #${extracted.document_number}. Approved by user.`,
          });

          if (poResult.success) {
            resultAction = `APPROVED: Created PO #${poResult.po_number} from invoice #${extracted.document_number} ` +
              `($${extracted.total.toFixed(2)}) from ${extracted.vendor_name}. ` +
              `PO is in Pending Approval status in NetSuite — approve it, then receive, then bill.`;
            resultData = poResult as unknown as Record<string, unknown>;
          } else {
            resultAction = `PO creation failed: ${poResult.error}`;
            resultData = poResult as unknown as Record<string, unknown>;
          }
        } else {
          // Standalone bill (no PO)
          const billResult = await createVendorBill({
            po_id: '', // Empty = standalone bill
            invoice_number: extracted.document_number,
            invoice_date: extracted.document_date,
            lines: extracted.line_items.map(li => ({
              item_id: li.item_code || li.description,
              quantity: li.quantity,
              rate: li.rate,
            })),
            freight: extracted.freight || undefined,
            memo: `Standalone bill — no PO. Approved by user from email. Invoice #${extracted.document_number}.`,
          });

          if (billResult.success) {
            resultAction = `APPROVED: Created standalone Vendor Bill #${billResult.bill_number} ` +
              `from ${extracted.vendor_name} for $${extracted.total.toFixed(2)}. No PO — direct bill.`;
            resultData = billResult as unknown as Record<string, unknown>;
          } else {
            resultAction = `Bill creation failed: ${billResult.error}`;
            resultData = billResult as unknown as Record<string, unknown>;
          }
        }

        // Update the record
        await sql`
          UPDATE email_bill_processing
          SET status = 'approved',
              action_taken = ${resultAction},
              action_result = ${JSON.stringify(resultData)},
              processed_at = NOW()
          WHERE id = ${recordId}
        `;

        return NextResponse.json({
          success: true,
          action: 'approve',
          recordId,
          approvalType,
          actionTaken: resultAction,
          result: resultData,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ── Reject a pending record ──
      case 'reject': {
        const { recordId: rejectId, reason } = body;
        if (!rejectId) {
          return NextResponse.json({ error: 'recordId required' }, { status: 400 });
        }

        await sql`
          UPDATE email_bill_processing
          SET status = 'rejected',
              action_taken = ${'REJECTED: ' + (reason || 'Rejected by user')},
              processed_at = NOW()
          WHERE id = ${rejectId}
        `;

        return NextResponse.json({
          success: true,
          action: 'reject',
          recordId: rejectId,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ── Get pending approvals ──
      case 'mark-reviewed': {
        const { recordId: reviewId, reviewed: isReviewed } = body;
        if (!reviewId) {
          return NextResponse.json({ error: 'recordId required' }, { status: 400 });
        }
        await sql`
          UPDATE email_bill_processing
          SET reviewed = ${isReviewed !== false},
              reviewed_at = ${isReviewed !== false ? new Date().toISOString() : null}
          WHERE id = ${reviewId}
        `;
        return NextResponse.json({
          success: true,
          action: 'mark-reviewed',
          recordId: reviewId,
          reviewed: isReviewed !== false,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      case 'bulk-review': {
        const { recordIds, reviewed: bulkReviewed } = body;
        if (!recordIds?.length) {
          return NextResponse.json({ error: 'recordIds array required' }, { status: 400 });
        }
        await sql`
          UPDATE email_bill_processing
          SET reviewed = ${bulkReviewed !== false},
              reviewed_at = ${bulkReviewed !== false ? new Date().toISOString() : null}
          WHERE id = ANY(${recordIds})
        `;
        return NextResponse.json({
          success: true,
          action: 'bulk-review',
          count: recordIds.length,
          reviewed: bulkReviewed !== false,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      case 'pending': {
        const pending = await sql`
          SELECT * FROM email_bill_processing
          WHERE suggested_action = 'pending_approval'
            AND status NOT IN ('approved', 'rejected')
          ORDER BY processed_at DESC
          LIMIT 50
        `;

        return NextResponse.json({
          success: true,
          action: 'pending',
          count: pending.length,
          records: pending,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      default:
        return NextResponse.json(
          { error: `Unknown action: ${action}. Valid: process-email, reprocess, approve, reject, pending, mark-reviewed, bulk-review` },
          { status: 400 }
        );
    }
  } catch (error) {
    console.error('Email bill POST error:', error);
    return NextResponse.json(
      {
        error: 'Failed',
        message: error instanceof Error ? error.message : 'Unknown error',
        duration: `${Date.now() - startTime}ms`,
      },
      { status: 500 }
    );
  }
}
