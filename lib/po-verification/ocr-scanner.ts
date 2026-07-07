import Anthropic from '@anthropic-ai/sdk';
import type { ExtractedDocument } from './types';

// ============================================
// Claude Vision OCR Scanner
// ============================================

const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY_GENERAL_WS,
});

// Vendor-specific hints improve extraction accuracy
const VENDOR_CONFIG: Record<string, { matchPatterns: string[]; promptHints: string }> = {
  CSH: {
    matchPatterns: ['csh inc', 'custom stone handlers', 'csh'],
    promptHints:
      'This is a CSH Inc invoice. PO# is in "Customer PO" field. Weight ticket# is in "Weight Ticket #" field. Quantities are in Tons. Freight is a separate line item.',
  },
  'Atlanta Aggregates': {
    matchPatterns: ['atlanta aggregates', 'luck stone', 'luckstone'],
    promptHints:
      'This is an Atlanta Aggregates weight ticket. Net Tons = (Gross - Tare) / 2000. PO# is in "P.O. #" field. Rate is $/Ton.',
  },
  // Add more vendors as you onboard them:
  // 'Vendor Name': {
  //   matchPatterns: ['vendor name', 'alternate name'],
  //   promptHints: 'Extraction hints for this vendor...',
  // },
};

const EXTRACTION_PROMPT = `You are a document data extraction system for a landscape supply company. Extract ALL data from this vendor invoice or delivery ticket.

Return ONLY valid JSON (no markdown, no code fences) with this exact structure:
{
  "document_type": "invoice" or "ticket",
  "vendor_name": "full vendor name as shown",
  "document_number": "invoice or ticket number",
  "document_date": "YYYY-MM-DD",
  "po_reference": "PO number if shown, or null",
  "weight_ticket_number": "weight ticket number if shown, or null",
  "pickup_number": "pickup/pick-up number if shown, or null",
  "terms": "payment terms if shown, or null",
  "line_items": [
    {
      "description": "item description",
      "item_code": "item code/SKU if shown, or null",
      "quantity": 0.00,
      "unit": "T, Tons, lbs, Each, Pallets, etc.",
      "rate": 0.00,
      "amount": 0.00
    }
  ],
  "freight": 0.00,
  "tax": 0.00,
  "total": 0.00,
  "scale_data": {
    "gross_weight": 0,
    "tare_weight": 0,
    "net_weight": 0,
    "net_tons": 0.00
  }
}

Rules:
- For weight tickets: document_type = "ticket", extract scale weights into scale_data
- For invoices: document_type = "invoice", set scale_data to null
- Quantities and rates must be numbers, not strings
- If freight/shipping is a separate line, put the amount in "freight" AND include as a line_item
- Parse dates to YYYY-MM-DD format
- Extract ALL line items, not just the first one
- If scale_data is not applicable, set it to null`;

/**
 * Detect vendor from a string (filename or vendor name) and return prompt hints.
 */
function getVendorHint(text: string): string {
  const lower = text.toLowerCase();
  for (const config of Object.values(VENDOR_CONFIG)) {
    if (config.matchPatterns.some((p) => lower.includes(p))) {
      return `\n\nVendor hint: ${config.promptHints}`;
    }
  }
  return '';
}

/**
 * Detect vendor name from extracted data.
 */
export function detectVendor(vendorName: string): string | null {
  const lower = vendorName.toLowerCase();
  for (const [key, config] of Object.entries(VENDOR_CONFIG)) {
    if (config.matchPatterns.some((p) => lower.includes(p))) {
      return key;
    }
  }
  return null;
}

/**
 * Scan a document (PDF or image) with Claude Vision and extract structured data.
 */
export async function scanDocument(
  fileBuffer: Buffer,
  mediaType: string,
  fileName: string = '',
  vendorName: string = ''
): Promise<ExtractedDocument> {
  const base64Data = fileBuffer.toString('base64');

  const vendorHint = getVendorHint(vendorName || fileName);

  const contentBlocks: Anthropic.MessageCreateParams['messages'][0]['content'] = [];

  if (mediaType === 'application/pdf') {
    contentBlocks.push({
      type: 'document' as unknown as 'image',
      source: {
        type: 'base64',
        media_type: 'application/pdf' as unknown as 'image/jpeg',
        data: base64Data,
      },
    } as unknown as Anthropic.ImageBlockParam);
  } else {
    contentBlocks.push({
      type: 'image',
      source: {
        type: 'base64',
        media_type: mediaType as 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp',
        data: base64Data,
      },
    });
  }

  contentBlocks.push({
    type: 'text',
    text: EXTRACTION_PROMPT + vendorHint,
  });

  const response = await anthropic.messages.create({
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 4096,
    messages: [{ role: 'user', content: contentBlocks }],
  });

  const responseText = response.content[0].type === 'text' ? response.content[0].text : '';

  let extracted: ExtractedDocument;
  try {
    extracted = JSON.parse(responseText);
  } catch {
    const jsonMatch = responseText.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (jsonMatch) {
      extracted = JSON.parse(jsonMatch[1].trim());
    } else {
      const braceMatch = responseText.match(/\{[\s\S]*\}/);
      if (braceMatch) {
        extracted = JSON.parse(braceMatch[0]);
      } else {
        throw new Error('Could not parse Claude Vision extraction result');
      }
    }
  }

  return extracted;
}

/**
 * Extract invoice/bill data from email body text (no attachment needed).
 * Uses Claude text analysis instead of Vision.
 */
export async function extractFromEmailBody(
  emailBody: string,
  subject: string = '',
  senderEmail: string = ''
): Promise<ExtractedDocument | null> {
  // Strip HTML tags for cleaner text
  const plainText = emailBody
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();

  // Skip if body is too short to contain invoice data
  if (plainText.length < 50) return null;

  const vendorHint = getVendorHint(senderEmail || subject);

  const bodyPrompt = `You are a document data extraction system for a landscape supply company.
The following is an email that may contain an invoice, bill, or delivery ticket IN THE EMAIL BODY (not as an attachment).

Extract the invoice/bill data if present. If the email body does NOT contain actual invoice line items, amounts, or billing details, return null.

Email Subject: ${subject}
From: ${senderEmail}

Email Body:
${plainText.substring(0, 8000)}

${EXTRACTION_PROMPT}${vendorHint}

IMPORTANT: If this email does NOT contain an actual invoice or bill with line items and amounts (e.g., it's just a notification, confirmation, or marketing email), respond with exactly: null`;

  const response = await anthropic.messages.create({
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 4096,
    messages: [{ role: 'user', content: bodyPrompt }],
  });

  const responseText = response.content[0].type === 'text' ? response.content[0].text : '';

  // Check if Claude returned null (no invoice in body)
  if (responseText.trim() === 'null' || responseText.trim() === '{}') {
    return null;
  }

  try {
    const cleaned = responseText.replace(/```json\s*\n?/g, '').replace(/```\s*$/g, '').trim();
    const extracted = JSON.parse(cleaned);
    // Validate it has minimum required fields
    if (!extracted.vendor_name && !extracted.document_number && (!extracted.line_items || extracted.line_items.length === 0)) {
      return null;
    }
    return extracted;
  } catch {
    const braceMatch = responseText.match(/\{[\s\S]*\}/);
    if (braceMatch) {
      try {
        const extracted = JSON.parse(braceMatch[0]);
        if (!extracted.vendor_name && !extracted.document_number) return null;
        return extracted;
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * Scan multiple documents in sequence.
 */
export async function scanMultipleDocuments(
  documents: { buffer: Buffer; mediaType: string; fileName: string; vendorName?: string }[]
): Promise<{ fileName: string; extracted: ExtractedDocument | null; error: string | null }[]> {
  const results: { fileName: string; extracted: ExtractedDocument | null; error: string | null }[] = [];

  for (const doc of documents) {
    try {
      const extracted = await scanDocument(doc.buffer, doc.mediaType, doc.fileName, doc.vendorName);
      results.push({ fileName: doc.fileName, extracted, error: null });
    } catch (err) {
      results.push({
        fileName: doc.fileName,
        extracted: null,
        error: err instanceof Error ? err.message : 'Scan failed',
      });
    }
  }

  return results;
}
