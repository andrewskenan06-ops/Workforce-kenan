import type {
  PODetail,
  POLine,
  ExtractedDocument,
  ExtractedLineItem,
  ComparisonLine,
  ComparisonResult,
  Discrepancy,
  SuggestedAction,
} from './types';

// ============================================
// Fuzzy string matching
// ============================================

function normalizeItemName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a: string, b: string): number {
  const matrix: number[][] = [];
  for (let i = 0; i <= b.length; i++) matrix[i] = [i];
  for (let j = 0; j <= a.length; j++) matrix[0][j] = j;

  for (let i = 1; i <= b.length; i++) {
    for (let j = 1; j <= a.length; j++) {
      const cost = b[i - 1] === a[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1,
        matrix[i][j - 1] + 1,
        matrix[i - 1][j - 1] + cost
      );
    }
  }
  return matrix[b.length][a.length];
}

function similarityScore(a: string, b: string): number {
  const normA = normalizeItemName(a);
  const normB = normalizeItemName(b);
  if (normA === normB) return 1;

  // Check if one contains the other
  if (normA.includes(normB) || normB.includes(normA)) return 0.85;

  // Check word overlap
  const wordsA = new Set(normA.split(' '));
  const wordsB = new Set(normB.split(' '));
  const intersection = [...wordsA].filter((w) => wordsB.has(w));
  const wordOverlap = intersection.length / Math.max(wordsA.size, wordsB.size);
  if (wordOverlap >= 0.6) return 0.5 + wordOverlap * 0.3;

  // Levenshtein distance
  const maxLen = Math.max(normA.length, normB.length);
  if (maxLen === 0) return 1;
  const dist = levenshtein(normA, normB);
  return 1 - dist / maxLen;
}

const MATCH_THRESHOLD = 0.45;
const QTY_TOLERANCE = 0.02; // 2% tolerance on quantity
const RATE_TOLERANCE = 0.01; // 1% tolerance on rate

// ============================================
// Core comparison
// ============================================

function findBestMatch(
  docLine: ExtractedLineItem,
  poLines: POLine[],
  usedIndices: Set<number>
): { index: number; score: number } | null {
  let bestIndex = -1;
  let bestScore = 0;

  for (let i = 0; i < poLines.length; i++) {
    if (usedIndices.has(i)) continue;

    // Try matching by item name/description
    const nameScore = similarityScore(docLine.description, poLines[i].item_name);

    // Boost score if item_code matches item_id
    let codeBoost = 0;
    if (docLine.item_code && docLine.item_code === poLines[i].item_id) {
      codeBoost = 0.3;
    }

    const totalScore = Math.min(nameScore + codeBoost, 1);
    if (totalScore > bestScore) {
      bestScore = totalScore;
      bestIndex = i;
    }
  }

  if (bestIndex >= 0 && bestScore >= MATCH_THRESHOLD) {
    return { index: bestIndex, score: bestScore };
  }
  return null;
}

function isWithinTolerance(expected: number, actual: number, tolerance: number): boolean {
  if (expected === 0 && actual === 0) return true;
  if (expected === 0) return false;
  return Math.abs(expected - actual) / Math.abs(expected) <= tolerance;
}

/**
 * Compare extracted document(s) against a PO and return line-by-line results.
 */
export function compareDocumentToPO(
  po: PODetail,
  documents: ExtractedDocument[]
): ComparisonResult {
  const comparisonLines: ComparisonLine[] = [];
  const discrepancies: Discrepancy[] = [];
  const usedPOIndices = new Set<number>();
  let totalFreight = 0;
  let hasInvoice = false;
  let hasTicket = false;

  for (const doc of documents) {
    if (doc.document_type === 'invoice') hasInvoice = true;
    if (doc.document_type === 'ticket') hasTicket = true;
    totalFreight += doc.freight || 0;

    for (const docLine of doc.line_items) {
      // Skip freight line items (already captured in doc.freight)
      if (docLine.description.toLowerCase().includes('freight')) continue;

      // Null-safe numeric fields — Claude may return null for rate/quantity
      const docQty = Number(docLine.quantity) || 0;
      const docRate = Number(docLine.rate) || 0;
      const docUnit = docLine.unit || '';

      const match = findBestMatch(docLine, po.lines, usedPOIndices);

      if (match) {
        usedPOIndices.add(match.index);
        const poLine = po.lines[match.index];

        // Calculate remaining quantity (not yet billed)
        const remainingQty = poLine.quantity - poLine.quantity_billed;

        const qtyDiff = docQty - remainingQty;
        const rateDiff = docRate - poLine.rate;

        const qtyMatch = isWithinTolerance(remainingQty, docQty, QTY_TOLERANCE);
        const rateMatch = isWithinTolerance(poLine.rate, docRate, RATE_TOLERANCE);

        const status = qtyMatch && rateMatch ? 'match' : 'discrepancy';

        comparisonLines.push({
          po_line: poLine,
          doc_line: docLine,
          status,
          qty_diff: qtyDiff,
          rate_diff: rateDiff,
          verified_qty: docQty,
          verified_rate: docRate,
        });

        if (!qtyMatch) {
          discrepancies.push({
            item_name: poLine.item_name,
            field: 'quantity',
            po_value: `${remainingQty} ${poLine.unit}`,
            doc_value: `${docQty} ${docUnit}`,
          });
        }

        if (!rateMatch) {
          discrepancies.push({
            item_name: poLine.item_name,
            field: 'rate',
            po_value: `$${(poLine.rate || 0).toFixed(2)}`,
            doc_value: `$${docRate.toFixed(2)}`,
          });
        }
      } else {
        // Doc line not matched to any PO line
        comparisonLines.push({
          po_line: null,
          doc_line: docLine,
          status: 'new',
          qty_diff: docQty,
          rate_diff: docRate,
          verified_qty: docQty,
          verified_rate: docRate,
        });

        discrepancies.push({
          item_name: docLine.description,
          field: 'item',
          po_value: 'Not on PO',
          doc_value: `${docQty} ${docUnit} @ $${docRate.toFixed(2)}`,
        });
      }
    }
  }

  // Mark unmatched PO lines
  for (let i = 0; i < po.lines.length; i++) {
    if (!usedPOIndices.has(i)) {
      const poLine = po.lines[i];
      const remainingQty = poLine.quantity - poLine.quantity_billed;
      if (remainingQty > 0) {
        comparisonLines.push({
          po_line: poLine,
          doc_line: null,
          status: 'missing_doc',
          qty_diff: -remainingQty,
          rate_diff: 0,
          verified_qty: 0,
          verified_rate: poLine.rate,
        });
      }
    }
  }

  // Check freight discrepancy
  if (po.shipping_rate > 0 && totalFreight > 0) {
    if (!isWithinTolerance(po.shipping_rate, totalFreight, RATE_TOLERANCE)) {
      discrepancies.push({
        item_name: 'Freight/Shipping',
        field: 'freight',
        po_value: `$${(po.shipping_rate || 0).toFixed(2)}`,
        doc_value: `$${(totalFreight || 0).toFixed(2)}`,
      });
    }
  }

  const matchCount = comparisonLines.filter((l) => l.status === 'match').length;
  const discrepancyCount = comparisonLines.filter((l) => l.status === 'discrepancy').length;
  const missingCount = comparisonLines.filter((l) => l.status === 'missing_doc').length;
  const newCount = comparisonLines.filter((l) => l.status === 'new').length;

  const verifiedTotal = comparisonLines.reduce(
    (sum, l) => sum + l.verified_qty * l.verified_rate,
    0
  ) + totalFreight;

  return {
    lines: comparisonLines,
    discrepancies,
    total_freight: totalFreight,
    verified_total: verifiedTotal,
    has_invoice: hasInvoice,
    has_ticket: hasTicket,
    match_count: matchCount,
    discrepancy_count: discrepancyCount,
    missing_count: missingCount,
    new_count: newCount,
  };
}

/**
 * Determine the suggested action based on comparison results.
 */
export function suggestAction(comparison: ComparisonResult): SuggestedAction {
  // If there are discrepancies or new items, flag for review
  if (comparison.discrepancy_count > 0 || comparison.new_count > 0) {
    // Minor discrepancies (only rate diffs < 5%) can still be flagged but not blocked
    const majorDiscrepancies = comparison.discrepancies.filter((d) => {
      if (d.field === 'rate') {
        const poVal = parseFloat(d.po_value.replace('$', ''));
        const docVal = parseFloat(d.doc_value.replace('$', ''));
        if (poVal > 0) return Math.abs(docVal - poVal) / poVal > 0.05;
      }
      return true;
    });

    if (majorDiscrepancies.length > 0) {
      return 'flag_discrepancy';
    }
  }

  // If we have an invoice, suggest creating a bill
  if (comparison.has_invoice && comparison.match_count > 0) {
    return 'create_bill';
  }

  // If we only have a ticket, suggest creating a receipt
  if (comparison.has_ticket && !comparison.has_invoice && comparison.match_count > 0) {
    return 'create_receipt';
  }

  return 'manual_review';
}
