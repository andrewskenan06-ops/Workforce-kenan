// ============================================
// NetSuite PO Types
// ============================================

export interface POSearchResult {
  id: string;
  tranid: string;
  vendor_name: string;
  vendor_id: string;
  trandate: string;
  status: string;
  total: number;
  ticket_number: string | null;
}

export interface POLine {
  line: number;
  item_id: string;
  item_name: string;
  quantity: number;
  quantity_received: number;
  quantity_billed: number;
  unit: string;
  rate: number;
  amount: number;
}

export interface ReceiptLine {
  item_id: string;
  item_name: string;
  quantity: number;
}

export interface ItemReceipt {
  id: string;
  tranid: string;
  trandate: string;
  status: string;
  lines: ReceiptLine[];
}

export interface BillLine {
  item_id: string;
  item_name: string;
  quantity: number;
  rate: number;
  amount: number;
}

export interface VendorBill {
  id: string;
  tranid: string;
  trandate: string;
  status: string;
  total: number;
  lines: BillLine[];
}

export interface PODetail {
  id: string;
  tranid: string;
  vendor_name: string;
  vendor_id: string;
  trandate: string;
  status: string;
  total: number;
  memo: string;
  shipping_rate: number;
  ticket_number: string | null;
  lines: POLine[];
  item_receipts: ItemReceipt[];
  vendor_bills: VendorBill[];
}

// ============================================
// OCR Extraction Types
// ============================================

export interface ExtractedLineItem {
  description: string;
  item_code: string | null;
  quantity: number;
  unit: string;
  rate: number;
  amount: number;
}

export interface ScaleData {
  gross_weight: number;
  tare_weight: number;
  net_weight: number;
  net_tons: number;
}

export interface ExtractedDocument {
  document_type: 'invoice' | 'ticket';
  vendor_name: string;
  document_number: string;
  document_date: string;
  po_reference: string | null;
  weight_ticket_number: string | null;
  pickup_number: string | null;
  terms: string | null;
  line_items: ExtractedLineItem[];
  freight: number;
  tax: number;
  total: number;
  scale_data: ScaleData | null;
}

// ============================================
// Comparison Types
// ============================================

export type ComparisonStatus = 'match' | 'discrepancy' | 'missing_doc' | 'new';

export interface ComparisonLine {
  po_line: POLine | null;
  doc_line: ExtractedLineItem | null;
  status: ComparisonStatus;
  qty_diff: number;
  rate_diff: number;
  verified_qty: number;
  verified_rate: number;
}

export interface Discrepancy {
  item_name: string;
  field: string;
  po_value: string;
  doc_value: string;
}

export interface ComparisonResult {
  lines: ComparisonLine[];
  discrepancies: Discrepancy[];
  total_freight: number;
  verified_total: number;
  has_invoice: boolean;
  has_ticket: boolean;
  match_count: number;
  discrepancy_count: number;
  missing_count: number;
  new_count: number;
}

// ============================================
// Action Types (NetSuite write operations)
// ============================================

export interface CreateBillRequest {
  po_id: string;
  invoice_number?: string;
  invoice_date?: string;
  due_date?: string;
  lines: { item_id: string; quantity: number; rate: number }[];
  freight?: number;
  ticket_numbers?: string[];
  memo?: string;
  // Optional source invoice PDF (base64). Uploaded to File Cabinet > Invoices
  // and set on custbody126 of the created Vendor Bill.
  attachment?: { name: string; contentType: string; bytes_base64: string };
}

export interface CreateBillResponse {
  success: boolean;
  bill_id?: string;
  bill_number?: string;
  error?: string;
}

export interface CreateReceiptRequest {
  po_id: string;
  receipt_date?: string;
  ticket_number?: string;
  lines: { item_id: string; quantity: number }[];
  memo?: string;
}

export interface CreateReceiptResponse {
  success: boolean;
  receipt_id?: string;
  receipt_number?: string;
  error?: string;
}

export interface FlagDiscrepancyRequest {
  po_id: string;
  document_number?: string;
  vendor_name?: string;
  flagged_by?: string;
  discrepancies: Discrepancy[];
  notes?: string;
}

export interface FlagDiscrepancyResponse {
  success: boolean;
  discrepancy_count?: number;
  error?: string;
}

// ============================================
// Agent Workflow Types
// ============================================

export type SuggestedAction = 'create_bill' | 'create_receipt' | 'flag_discrepancy' | 'manual_review';

export interface ProcessDocumentOptions {
  fileBuffer: Buffer;
  mediaType: string;
  fileName: string;
  vendorName?: string;
  autoCreate?: boolean;
}

export interface ProcessDocumentResult {
  extracted: ExtractedDocument;
  matchedPO: PODetail | null;
  comparison: ComparisonResult | null;
  suggestedAction: SuggestedAction;
  discrepancies: Discrepancy[];
  actionResult?: CreateBillResponse | CreateReceiptResponse | FlagDiscrepancyResponse;
}
