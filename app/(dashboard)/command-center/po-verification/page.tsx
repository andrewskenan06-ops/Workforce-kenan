'use client';

import { useState, useCallback } from 'react';
import {
  FileText,
  Upload,
  Search,
  CheckCircle,
  AlertTriangle,
  XCircle,
  Loader2,
  ChevronDown,
  ChevronUp,
  ArrowRight,
} from 'lucide-react';

// ============================================
// Types (mirror server types for client use)
// ============================================
interface ExtractedLineItem {
  description: string;
  item_code: string | null;
  quantity: number;
  unit: string;
  rate: number;
  amount: number;
}

interface ExtractedDocument {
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
  scale_data: {
    gross_weight: number;
    tare_weight: number;
    net_weight: number;
    net_tons: number;
  } | null;
}

interface POSearchResult {
  id: string;
  tranid: string;
  vendor_name: string;
  vendor_id: string;
  trandate: string;
  status: string;
  total: number;
}

interface ComparisonLine {
  po_line: { item_name: string; quantity: number; rate: number; unit: string; item_id: string } | null;
  doc_line: ExtractedLineItem | null;
  status: 'match' | 'discrepancy' | 'missing_doc' | 'new';
  qty_diff: number;
  rate_diff: number;
  verified_qty: number;
  verified_rate: number;
}

interface Discrepancy {
  item_name: string;
  field: string;
  po_value: string;
  doc_value: string;
}

interface ComparisonResult {
  lines: ComparisonLine[];
  discrepancies: Discrepancy[];
  total_freight: number;
  verified_total: number;
  match_count: number;
  discrepancy_count: number;
  missing_count: number;
  new_count: number;
}

interface POItemReceipt {
  id: string;
  tranid: string;
  trandate: string;
  status: string;
  lines: { item_id: string; item_name: string; quantity: number }[];
}

type SuggestedAction = 'create_bill' | 'create_receipt' | 'flag_discrepancy' | 'manual_review';

type Step = 'upload' | 'review' | 'match' | 'compare' | 'action';

// ============================================
// Helpers
// ============================================
const fmt$ = (n: number) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const statusConfig = {
  match: { color: 'text-green-700 bg-green-50 border-green-200', icon: CheckCircle, label: 'Match' },
  discrepancy: { color: 'text-amber-700 bg-amber-50 border-amber-200', icon: AlertTriangle, label: 'Discrepancy' },
  missing_doc: { color: 'text-gray-500 bg-gray-50 border-gray-200', icon: XCircle, label: 'Not on Doc' },
  new: { color: 'text-blue-700 bg-blue-50 border-blue-200', icon: FileText, label: 'New Item' },
};

const actionLabels: Record<SuggestedAction, { label: string; color: string; description: string }> = {
  create_bill: { label: 'Create Vendor Bill', color: 'bg-green-600 hover:bg-green-700', description: 'All lines match — ready to create bill in NetSuite' },
  create_receipt: { label: 'Create Item Receipt', color: 'bg-blue-600 hover:bg-blue-700', description: 'Delivery ticket verified — ready to create receipt' },
  flag_discrepancy: { label: 'Flag for AP Review', color: 'bg-amber-600 hover:bg-amber-700', description: 'Discrepancies found — will flag on PO for AP review' },
  manual_review: { label: 'Manual Review Needed', color: 'bg-gray-600 hover:bg-gray-700', description: 'Could not auto-match — needs manual review' },
};

// ============================================
// Component
// ============================================
export default function POVerificationPage() {
  const [step, setStep] = useState<Step>('upload');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Upload state
  const [file, setFile] = useState<File | null>(null);
  const [vendorName, setVendorName] = useState('');
  const [dragOver, setDragOver] = useState(false);

  // Extraction state
  const [extracted, setExtracted] = useState<ExtractedDocument | null>(null);

  // PO search state
  const [poSearchQuery, setPoSearchQuery] = useState('');
  const [poResults, setPoResults] = useState<POSearchResult[]>([]);
  const [selectedPO, setSelectedPO] = useState<string | null>(null);

  // Comparison state
  const [comparison, setComparison] = useState<ComparisonResult | null>(null);
  const [suggestedAction, setSuggestedAction] = useState<SuggestedAction | null>(null);
  const [expandedLines, setExpandedLines] = useState<Set<number>>(new Set());
  const [openReceipts, setOpenReceipts] = useState<POItemReceipt[]>([]);

  // Action state
  const [actionResult, setActionResult] = useState<{ success: boolean; error?: string; bill_id?: string; bill_number?: string; receipt_id?: string; receipt_number?: string } | null>(null);

  // ---- Step 1: Upload & Scan ----
  const handleFileDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const droppedFile = e.dataTransfer.files[0];
    if (droppedFile) setFile(droppedFile);
  }, []);

  const handleScan = useCallback(async () => {
    if (!file) return;
    setLoading(true);
    setError(null);

    try {
      const formData = new FormData();
      formData.append('file', file);
      if (vendorName) formData.append('vendorName', vendorName);

      const res = await fetch('/api/po-verification/scan', { method: 'POST', body: formData });
      const data = await res.json();

      if (!data.success) throw new Error(data.error);

      setExtracted(data.extracted);

      // Auto-populate PO search if we found a PO reference
      if (data.extracted.po_reference) {
        setPoSearchQuery(data.extracted.po_reference);
      }

      setStep('review');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Scan failed');
    } finally {
      setLoading(false);
    }
  }, [file, vendorName]);

  // ---- Step 2: Search POs ----
  const handlePOSearch = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const params = new URLSearchParams();
      if (poSearchQuery) params.set('po_number', poSearchQuery);

      const res = await fetch(`/api/po-verification/search?${params}`);
      const data = await res.json();

      if (!data.success) throw new Error(data.error);
      setPoResults(data.purchase_orders || []);
      setStep('match');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Search failed');
    } finally {
      setLoading(false);
    }
  }, [poSearchQuery]);

  // ---- Step 3: Compare ----
  const handleCompare = useCallback(async () => {
    if (!selectedPO || !extracted) return;
    setLoading(true);
    setError(null);

    try {
      const res = await fetch('/api/po-verification/compare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ po_id: selectedPO, documents: [extracted] }),
      });
      const data = await res.json();

      if (!data.success) throw new Error(data.error);
      setComparison(data.comparison);
      setSuggestedAction(data.suggestedAction);
      setOpenReceipts(data.po?.item_receipts || []);
      setStep('compare');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Comparison failed');
    } finally {
      setLoading(false);
    }
  }, [selectedPO, extracted]);

  // ---- Step 4: Execute Action ----
  const handleAction = useCallback(async (action: SuggestedAction) => {
    if (!selectedPO || !comparison || !extracted) return;
    setLoading(true);
    setError(null);

    try {
      let res: Response;

      if (action === 'create_bill') {
        res = await fetch('/api/po-verification/bill', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            po_id: selectedPO,
            invoice_number: extracted.document_number,
            invoice_date: extracted.document_date,
            lines: comparison.lines
              .filter((l) => l.po_line && l.status !== 'missing_doc')
              .map((l) => ({ item_id: l.po_line!.item_id, quantity: l.verified_qty, rate: l.verified_rate })),
            freight: comparison.total_freight || undefined,
            memo: `From ${extracted.document_type} #${extracted.document_number}`,
          }),
        });
      } else if (action === 'create_receipt') {
        res = await fetch('/api/po-verification/receipt', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            po_id: selectedPO,
            receipt_date: extracted.document_date,
            ticket_number: extracted.weight_ticket_number || undefined,
            lines: comparison.lines
              .filter((l) => l.po_line && l.status !== 'missing_doc')
              .map((l) => ({ item_id: l.po_line!.item_id, quantity: l.verified_qty })),
            memo: `From ${extracted.document_type} #${extracted.document_number}`,
          }),
        });
      } else {
        res = await fetch('/api/po-verification/flag', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            po_id: selectedPO,
            document_number: extracted.document_number,
            vendor_name: extracted.vendor_name,
            discrepancies: comparison.discrepancies,
            notes: `Flagged from PO Verification: ${comparison.discrepancy_count} discrepancies`,
          }),
        });
      }

      const data = await res.json();
      setActionResult(data);
      setStep('action');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setLoading(false);
    }
  }, [selectedPO, comparison, extracted]);

  const handleReset = () => {
    setStep('upload');
    setFile(null);
    setVendorName('');
    setExtracted(null);
    setPoSearchQuery('');
    setPoResults([]);
    setSelectedPO(null);
    setComparison(null);
    setSuggestedAction(null);
    setActionResult(null);
    setError(null);
    setExpandedLines(new Set());
    setOpenReceipts([]);
  };

  // Update verified qty/rate on a comparison line.
  const updateVerifiedLine = (idx: number, field: 'verified_qty' | 'verified_rate', value: number) => {
    setComparison((prev) => {
      if (!prev) return prev;
      const nextLines = prev.lines.map((l, i) => (i === idx ? { ...l, [field]: value } : l));
      const verifiedTotal = nextLines.reduce((sum, l) => sum + l.verified_qty * l.verified_rate, 0) + prev.total_freight;
      return { ...prev, lines: nextLines, verified_total: verifiedTotal };
    });
  };

  // Detect lines whose verified values differ from the PO and produce the approval payload.
  const buildLineAdjustments = (): { po_id: string; line_index: number; rate?: number; quantity?: number; receipt_id?: string }[] => {
    if (!selectedPO || !comparison) return [];
    const adjustments: { po_id: string; line_index: number; rate?: number; quantity?: number; receipt_id?: string }[] = [];
    comparison.lines.forEach((line, idx) => {
      if (!line.po_line) return; // Can't adjust PO lines that don't exist
      const rateChanged = Math.abs(line.verified_rate - line.po_line.rate) > 0.0001;
      const qtyChanged = Math.abs(line.verified_qty - line.po_line.quantity) > 0.0001;
      if (!rateChanged && !qtyChanged) return;
      // Find the newest open/posted receipt that contains this item — used for qty sync.
      let receiptId: string | undefined;
      if (qtyChanged) {
        for (const r of openReceipts) {
          if (r.lines.some((rl) => rl.item_id === line.po_line!.item_id)) {
            receiptId = r.id;
            break;
          }
        }
      }
      adjustments.push({
        po_id: selectedPO,
        line_index: idx,
        rate: rateChanged ? line.verified_rate : undefined,
        quantity: qtyChanged ? line.verified_qty : undefined,
        receipt_id: receiptId,
      });
    });
    return adjustments;
  };

  const hasAdjustments = (() => {
    if (!comparison) return false;
    return comparison.lines.some((line) => {
      if (!line.po_line) return false;
      return (
        Math.abs(line.verified_rate - line.po_line.rate) > 0.0001 ||
        Math.abs(line.verified_qty - line.po_line.quantity) > 0.0001
      );
    });
  })();

  // Approve any line-level adjustments, update the receipt(s), then create the bill.
  const handleApproveAndBill = useCallback(async () => {
    if (!selectedPO || !comparison || !extracted) return;
    setLoading(true);
    setError(null);
    try {
      const adjustments = buildLineAdjustments();
      if (adjustments.length > 0) {
        const approveRes = await fetch('/api/po-verification/approve-lines', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ approvals: adjustments }),
        });
        const approveData = await approveRes.json();
        if (!approveData.success && approveData.errors?.length) {
          throw new Error(`PO update failed: ${approveData.errors.map((e: { error: string }) => e.error).join('; ')}`);
        }
      }

      const billRes = await fetch('/api/po-verification/bill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          po_id: selectedPO,
          invoice_number: extracted.document_number,
          invoice_date: extracted.document_date,
          lines: comparison.lines
            .filter((l) => l.po_line && l.status !== 'missing_doc')
            .map((l) => ({ item_id: l.po_line!.item_id, quantity: l.verified_qty, rate: l.verified_rate })),
          freight: comparison.total_freight || undefined,
          memo: `${adjustments.length > 0 ? `Approved ${adjustments.length} line adjustment(s). ` : ''}From ${extracted.document_type} #${extracted.document_number}`,
        }),
      });
      const data = await billRes.json();
      setActionResult(data);
      setStep('action');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Approve & bill failed');
    } finally {
      setLoading(false);
    }
  }, [selectedPO, comparison, extracted, openReceipts]);

  const toggleLine = (idx: number) => {
    setExpandedLines((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  // ============================================
  // Stepper
  // ============================================
  const steps: { key: Step; label: string }[] = [
    { key: 'upload', label: '1. Upload' },
    { key: 'review', label: '2. Review' },
    { key: 'match', label: '3. Match PO' },
    { key: 'compare', label: '4. Compare' },
    { key: 'action', label: '5. Action' },
  ];

  const stepIndex = steps.findIndex((s) => s.key === step);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">PO Verification & Billing</h1>
          <p className="text-sm text-gray-500 mt-1">
            Scan vendor invoices & tickets, match to POs, create bills or receipts
          </p>
        </div>
        <button onClick={handleReset} className="px-4 py-2 text-sm bg-gray-100 hover:bg-gray-200 rounded-lg text-gray-700">
          Start Over
        </button>
      </div>

      {/* Progress Stepper */}
      <div className="flex items-center gap-2">
        {steps.map((s, i) => (
          <div key={s.key} className="flex items-center gap-2">
            <div className={`px-3 py-1 rounded-full text-xs font-medium ${
              i < stepIndex ? 'bg-green-100 text-green-700' :
              i === stepIndex ? 'bg-blue-600 text-white' :
              'bg-gray-100 text-gray-400'
            }`}>
              {s.label}
            </div>
            {i < steps.length - 1 && <ArrowRight className="w-3 h-3 text-gray-300" />}
          </div>
        ))}
      </div>

      {/* Error Banner */}
      {error && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-4 flex items-start gap-3">
          <XCircle className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-medium text-red-800">Error</p>
            <p className="text-sm text-red-700">{error}</p>
          </div>
        </div>
      )}

      {/* ============ STEP 1: Upload ============ */}
      {step === 'upload' && (
        <div className="bg-white border border-gray-200 rounded-xl p-6 space-y-6">
          <h2 className="text-lg font-semibold text-gray-900">Upload Invoice or Ticket</h2>

          {/* Drop zone */}
          <div
            className={`border-2 border-dashed rounded-xl p-12 text-center transition-colors ${
              dragOver ? 'border-blue-400 bg-blue-50' : 'border-gray-300 hover:border-gray-400'
            }`}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleFileDrop}
          >
            <Upload className="w-10 h-10 mx-auto text-gray-400 mb-4" />
            <p className="text-sm text-gray-600 mb-2">
              Drag & drop a PDF or image, or{' '}
              <label className="text-blue-600 hover:text-blue-700 cursor-pointer underline">
                browse
                <input
                  type="file"
                  className="hidden"
                  accept=".pdf,.jpg,.jpeg,.png,.gif,.webp"
                  onChange={(e) => e.target.files?.[0] && setFile(e.target.files[0])}
                />
              </label>
            </p>
            <p className="text-xs text-gray-400">PDF, JPEG, PNG, GIF, WebP</p>
          </div>

          {file && (
            <div className="flex items-center gap-3 bg-gray-50 rounded-lg p-3">
              <FileText className="w-5 h-5 text-blue-600" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-gray-900 truncate">{file.name}</p>
                <p className="text-xs text-gray-500">{(file.size / 1024).toFixed(0)} KB</p>
              </div>
            </div>
          )}

          {/* Vendor hint */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Vendor Name (optional)</label>
            <input
              type="text"
              value={vendorName}
              onChange={(e) => setVendorName(e.target.value)}
              placeholder="e.g. CSH Inc, Atlanta Aggregates"
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
            />
            <p className="text-xs text-gray-400 mt-1">Helps improve extraction accuracy for known vendors</p>
          </div>

          <button
            onClick={handleScan}
            disabled={!file || loading}
            className="w-full py-3 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-300 text-white font-medium rounded-lg flex items-center justify-center gap-2"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            {loading ? 'Scanning with AI...' : 'Scan Document'}
          </button>
        </div>
      )}

      {/* ============ STEP 2: Review Extraction ============ */}
      {step === 'review' && extracted && (
        <div className="space-y-4">
          <div className="bg-white border border-gray-200 rounded-xl p-6 space-y-4">
            <h2 className="text-lg font-semibold text-gray-900">Extracted Data</h2>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div>
                <p className="text-xs text-gray-500 uppercase">Type</p>
                <p className="text-sm font-medium capitalize">{extracted.document_type}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500 uppercase">Vendor</p>
                <p className="text-sm font-medium">{extracted.vendor_name}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500 uppercase">Doc #</p>
                <p className="text-sm font-medium">{extracted.document_number}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500 uppercase">Date</p>
                <p className="text-sm font-medium">{extracted.document_date}</p>
              </div>
              {extracted.po_reference && (
                <div>
                  <p className="text-xs text-gray-500 uppercase">PO Reference</p>
                  <p className="text-sm font-medium text-blue-600">{extracted.po_reference}</p>
                </div>
              )}
              {extracted.weight_ticket_number && (
                <div>
                  <p className="text-xs text-gray-500 uppercase">Weight Ticket #</p>
                  <p className="text-sm font-medium">{extracted.weight_ticket_number}</p>
                </div>
              )}
              <div>
                <p className="text-xs text-gray-500 uppercase">Total</p>
                <p className="text-sm font-bold">{fmt$(extracted.total)}</p>
              </div>
              {extracted.freight > 0 && (
                <div>
                  <p className="text-xs text-gray-500 uppercase">Freight</p>
                  <p className="text-sm font-medium">{fmt$(extracted.freight)}</p>
                </div>
              )}
            </div>

            {/* Scale data */}
            {extracted.scale_data && (
              <div className="bg-gray-50 rounded-lg p-4">
                <p className="text-xs text-gray-500 uppercase mb-2">Scale Data</p>
                <div className="grid grid-cols-4 gap-4 text-sm">
                  <div><span className="text-gray-500">Gross:</span> {extracted.scale_data.gross_weight.toLocaleString()} lbs</div>
                  <div><span className="text-gray-500">Tare:</span> {extracted.scale_data.tare_weight.toLocaleString()} lbs</div>
                  <div><span className="text-gray-500">Net:</span> {extracted.scale_data.net_weight.toLocaleString()} lbs</div>
                  <div><span className="text-gray-500">Tons:</span> {extracted.scale_data.net_tons.toFixed(2)}</div>
                </div>
              </div>
            )}

            {/* Line items */}
            <div>
              <p className="text-xs text-gray-500 uppercase mb-2">Line Items ({extracted.line_items.length})</p>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className="text-left px-3 py-2 text-xs font-medium text-gray-500">Description</th>
                      <th className="text-right px-3 py-2 text-xs font-medium text-gray-500">Qty</th>
                      <th className="text-center px-3 py-2 text-xs font-medium text-gray-500">Unit</th>
                      <th className="text-right px-3 py-2 text-xs font-medium text-gray-500">Rate</th>
                      <th className="text-right px-3 py-2 text-xs font-medium text-gray-500">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {extracted.line_items.map((li, i) => (
                      <tr key={i}>
                        <td className="px-3 py-2">{li.description}</td>
                        <td className="px-3 py-2 text-right">{li.quantity}</td>
                        <td className="px-3 py-2 text-center">{li.unit}</td>
                        <td className="px-3 py-2 text-right">{fmt$(li.rate)}</td>
                        <td className="px-3 py-2 text-right font-medium">{fmt$(li.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* PO Search */}
          <div className="bg-white border border-gray-200 rounded-xl p-6 space-y-4">
            <h2 className="text-lg font-semibold text-gray-900">Find Matching PO</h2>
            <div className="flex gap-3">
              <input
                type="text"
                value={poSearchQuery}
                onChange={(e) => setPoSearchQuery(e.target.value)}
                placeholder="PO Number"
                className="flex-1 px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                onKeyDown={(e) => e.key === 'Enter' && handlePOSearch()}
              />
              <button
                onClick={handlePOSearch}
                disabled={loading}
                className="px-6 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-300 text-white font-medium rounded-lg flex items-center gap-2"
              >
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                Search
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============ STEP 3: Match PO ============ */}
      {step === 'match' && (
        <div className="bg-white border border-gray-200 rounded-xl p-6 space-y-4">
          <h2 className="text-lg font-semibold text-gray-900">Select Purchase Order</h2>

          {poResults.length === 0 ? (
            <div className="text-center py-8 text-gray-500">
              <Search className="w-8 h-8 mx-auto mb-2 text-gray-300" />
              <p className="text-sm">No open POs found. Try a different search.</p>
              <button
                onClick={() => setStep('review')}
                className="mt-4 text-sm text-blue-600 hover:text-blue-700 underline"
              >
                Back to search
              </button>
            </div>
          ) : (
            <>
              <p className="text-sm text-gray-500">{poResults.length} PO(s) found</p>
              <div className="space-y-2">
                {poResults.map((po) => (
                  <div
                    key={po.id}
                    className={`border rounded-lg p-4 cursor-pointer transition-colors ${
                      selectedPO === po.id
                        ? 'border-blue-500 bg-blue-50'
                        : 'border-gray-200 hover:border-gray-300'
                    }`}
                    onClick={() => setSelectedPO(po.id)}
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <span className="text-sm font-bold text-gray-900">PO #{po.tranid}</span>
                        <span className="text-sm text-gray-500 ml-3">{po.vendor_name}</span>
                      </div>
                      <div className="text-right">
                        <p className="text-sm font-medium">{fmt$(po.total)}</p>
                        <p className="text-xs text-gray-400">{po.trandate} &middot; {po.status}</p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <button
                onClick={handleCompare}
                disabled={!selectedPO || loading}
                className="w-full py-3 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-300 text-white font-medium rounded-lg flex items-center justify-center gap-2"
              >
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRight className="w-4 h-4" />}
                {loading ? 'Comparing...' : 'Compare to PO'}
              </button>
            </>
          )}
        </div>
      )}

      {/* ============ STEP 4: Compare Results ============ */}
      {step === 'compare' && comparison && suggestedAction && (
        <div className="space-y-4">
          {/* Summary Cards */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <div className="bg-white border border-gray-200 rounded-xl p-4 text-center">
              <p className="text-2xl font-bold text-gray-900">{comparison.lines.length}</p>
              <p className="text-xs text-gray-500">Total Lines</p>
            </div>
            <div className="bg-green-50 border border-green-200 rounded-xl p-4 text-center">
              <p className="text-2xl font-bold text-green-700">{comparison.match_count}</p>
              <p className="text-xs text-green-600">Matched</p>
            </div>
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-center">
              <p className="text-2xl font-bold text-amber-700">{comparison.discrepancy_count}</p>
              <p className="text-xs text-amber-600">Discrepancies</p>
            </div>
            <div className="bg-gray-50 border border-gray-200 rounded-xl p-4 text-center">
              <p className="text-2xl font-bold text-gray-500">{comparison.missing_count}</p>
              <p className="text-xs text-gray-500">Missing</p>
            </div>
            <div className="bg-white border border-gray-200 rounded-xl p-4 text-center">
              <p className="text-2xl font-bold text-gray-900">{fmt$(comparison.verified_total)}</p>
              <p className="text-xs text-gray-500">Verified Total</p>
            </div>
          </div>

          {/* Line-by-line comparison */}
          <div className="bg-white border border-gray-200 rounded-xl p-6 space-y-3">
            <h2 className="text-lg font-semibold text-gray-900">Line Comparison</h2>

            {comparison.lines.map((line, idx) => {
              const cfg = statusConfig[line.status];
              const StatusIcon = cfg.icon;
              const expanded = expandedLines.has(idx);

              return (
                <div key={idx} className={`border rounded-lg ${cfg.color}`}>
                  <div
                    className="flex items-center justify-between px-4 py-3 cursor-pointer"
                    onClick={() => toggleLine(idx)}
                  >
                    <div className="flex items-center gap-3">
                      <StatusIcon className="w-4 h-4" />
                      <span className="text-sm font-medium">
                        {line.po_line?.item_name || line.doc_line?.description || 'Unknown'}
                      </span>
                      <span className="text-xs px-2 py-0.5 rounded-full bg-white/50">{cfg.label}</span>
                    </div>
                    <div className="flex items-center gap-4">
                      <span className="text-sm font-medium">
                        {line.verified_qty} @ {fmt$(line.verified_rate)}
                      </span>
                      {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </div>
                  </div>

                  {expanded && (
                    <div className="px-4 pb-3 space-y-3 text-xs border-t border-current/10 pt-3">
                      <div className="grid grid-cols-2 gap-4">
                        <div>
                          <p className="font-semibold mb-1">PO Line</p>
                          {line.po_line ? (
                            <>
                              <p>Item: {line.po_line.item_name}</p>
                              <p>Qty: {line.po_line.quantity} {line.po_line.unit}</p>
                              <p>Rate: {fmt$(line.po_line.rate)}</p>
                            </>
                          ) : (
                            <p className="text-gray-400">Not on PO</p>
                          )}
                        </div>
                        <div>
                          <p className="font-semibold mb-1">Document Line</p>
                          {line.doc_line ? (
                            <>
                              <p>Desc: {line.doc_line.description}</p>
                              <p>Qty: {line.doc_line.quantity} {line.doc_line.unit}</p>
                              <p>Rate: {fmt$(line.doc_line.rate)}</p>
                            </>
                          ) : (
                            <p className="text-gray-400">Not on document</p>
                          )}
                        </div>
                      </div>
                      {line.po_line && (
                        <div className="bg-white/70 rounded-md p-2 border border-current/10">
                          <p className="font-semibold mb-1.5">Approved values (editable)</p>
                          <div className="grid grid-cols-2 gap-3">
                            <label className="flex items-center gap-2">
                              <span className="text-gray-600 w-10">Qty</span>
                              <input
                                type="number"
                                step="any"
                                value={line.verified_qty}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => updateVerifiedLine(idx, 'verified_qty', parseFloat(e.target.value) || 0)}
                                className="flex-1 px-2 py-1 border border-gray-300 rounded text-sm"
                              />
                            </label>
                            <label className="flex items-center gap-2">
                              <span className="text-gray-600 w-10">Rate</span>
                              <input
                                type="number"
                                step="any"
                                value={line.verified_rate}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => updateVerifiedLine(idx, 'verified_rate', parseFloat(e.target.value) || 0)}
                                className="flex-1 px-2 py-1 border border-gray-300 rounded text-sm"
                              />
                            </label>
                          </div>
                          {(Math.abs(line.verified_qty - line.po_line.quantity) > 0.0001 || Math.abs(line.verified_rate - line.po_line.rate) > 0.0001) && (
                            <p className="mt-1.5 text-amber-700">
                              ⚠ Differs from PO — approving will update PO line{openReceipts.some((r) => r.lines.some((rl) => rl.item_id === line.po_line!.item_id)) && Math.abs(line.verified_qty - line.po_line.quantity) > 0.0001 ? ' and item receipt qty' : ''}.
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Discrepancies */}
          {comparison.discrepancies.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-6 space-y-3">
              <h2 className="text-lg font-semibold text-amber-900">Discrepancies ({comparison.discrepancies.length})</h2>
              <div className="space-y-2">
                {comparison.discrepancies.map((d, i) => (
                  <div key={i} className="flex items-center justify-between bg-white rounded-lg p-3 border border-amber-200">
                    <div>
                      <p className="text-sm font-medium text-gray-900">{d.item_name}</p>
                      <p className="text-xs text-gray-500 capitalize">{d.field}</p>
                    </div>
                    <div className="text-right text-sm">
                      <p><span className="text-gray-500">PO:</span> {d.po_value}</p>
                      <p><span className="text-gray-500">Doc:</span> {d.doc_value}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Action Button */}
          <div className="bg-white border border-gray-200 rounded-xl p-6 space-y-4">
            <h2 className="text-lg font-semibold text-gray-900">{hasAdjustments ? 'Approve Adjustments' : 'Recommended Action'}</h2>
            <p className="text-sm text-gray-600">
              {hasAdjustments
                ? 'You adjusted one or more line values. Approving will update the PO line(s), update the item receipt qty where applicable, then create the Vendor Bill.'
                : actionLabels[suggestedAction].description}
            </p>

            {hasAdjustments ? (
              <button
                onClick={handleApproveAndBill}
                disabled={loading}
                className="w-full py-3 text-white font-medium rounded-lg flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:bg-gray-300"
              >
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle className="w-4 h-4" />}
                {loading ? 'Updating PO → Receipt → Bill...' : 'Approve Adjustments & Create Bill'}
              </button>
            ) : (
              <button
                onClick={() => handleAction(suggestedAction)}
                disabled={loading}
                className={`w-full py-3 text-white font-medium rounded-lg flex items-center justify-center gap-2 ${actionLabels[suggestedAction].color} disabled:bg-gray-300`}
              >
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle className="w-4 h-4" />}
                {loading ? 'Processing...' : actionLabels[suggestedAction].label}
              </button>
            )}

            {/* Manual override buttons */}
            {suggestedAction !== 'manual_review' && (
              <div className="flex gap-2 pt-2">
                {suggestedAction !== 'create_bill' && (
                  <button
                    onClick={() => handleAction('create_bill')}
                    disabled={loading}
                    className="flex-1 py-2 text-sm bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg"
                  >
                    Create Bill Instead
                  </button>
                )}
                {suggestedAction !== 'create_receipt' && (
                  <button
                    onClick={() => handleAction('create_receipt')}
                    disabled={loading}
                    className="flex-1 py-2 text-sm bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg"
                  >
                    Create Receipt Instead
                  </button>
                )}
                {suggestedAction !== 'flag_discrepancy' && (
                  <button
                    onClick={() => handleAction('flag_discrepancy')}
                    disabled={loading}
                    className="flex-1 py-2 text-sm bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg"
                  >
                    Flag for Review
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============ STEP 5: Action Result ============ */}
      {step === 'action' && actionResult && (
        <div className="bg-white border border-gray-200 rounded-xl p-8 text-center space-y-4">
          {actionResult.success ? (
            <>
              <CheckCircle className="w-16 h-16 text-green-500 mx-auto" />
              <h2 className="text-xl font-bold text-gray-900">Success!</h2>
              {actionResult.bill_number && (
                <p className="text-sm text-gray-600">Vendor Bill <span className="font-bold">#{actionResult.bill_number}</span> created in NetSuite</p>
              )}
              {actionResult.receipt_number && (
                <p className="text-sm text-gray-600">Item Receipt <span className="font-bold">#{actionResult.receipt_number}</span> created in NetSuite</p>
              )}
              {!actionResult.bill_number && !actionResult.receipt_number && (
                <p className="text-sm text-gray-600">Discrepancies flagged on PO for AP review</p>
              )}
            </>
          ) : (
            <>
              <XCircle className="w-16 h-16 text-red-500 mx-auto" />
              <h2 className="text-xl font-bold text-gray-900">Action Failed</h2>
              <p className="text-sm text-red-600">{actionResult.error}</p>
            </>
          )}

          <button
            onClick={handleReset}
            className="px-8 py-3 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-lg"
          >
            Process Another Document
          </button>
        </div>
      )}
    </div>
  );
}
