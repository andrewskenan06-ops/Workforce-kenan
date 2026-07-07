'use client';

import { useState, useRef, useCallback } from 'react';
import {
  Upload, FileText, CheckCircle, AlertTriangle, XCircle,
  Loader2, DollarSign, ChevronDown, ChevronUp, ArrowLeft,
  Check, CheckCheck, Pencil, Wrench,
} from 'lucide-react';
import Link from 'next/link';

interface InvoiceLine {
  date: string;
  ticket_number: string;
  po_number: string;
  po_number_clean: string;
  product_code: string;
  product_description: string;
  quantity: number;
  price: number;
  ext_price: number;
  freight_rate: number;
  freight_ext: number;
  tax: number;
  total: number;
  po_internal_id: string | null;
  po_status: string | null;
  po_total: number | null;
  po_detail: { quantity: number; rate: number; amount: number; item_name: string } | null;
  has_receipt: boolean;
  receipt_id: string | null;
  receipt_tranid: string | null;
  receipt_date: string | null;
  ticket_match: boolean | null;
  po_ticket: string | null;
  has_landed_cost: boolean;
  shipping_rate: number;
  status: 'match' | 'mismatch' | 'not_found' | 'already_billed';
  discrepancies: Array<{ field: string; invoice: string; po: string }>;
}

interface ReconcileResult {
  success: boolean;
  invoice: {
    number: string;
    vendor: string;
    date: string;
    due_date: string;
    total: number;
    terms: string;
  };
  summary: {
    total_lines: number;
    matched: number;
    mismatched: number;
    not_found: number;
    already_billed: number;
    invoice_total: number;
    matched_total: number;
    with_receipt: number;
    without_receipt: number;
    with_landed_cost: number;
    without_landed_cost: number;
  };
  lines: InvoiceLine[];
  executionTimeMs: number;
}

const STATUS_COLORS = {
  match: { bg: 'bg-green-50', border: 'border-green-200', text: 'text-green-700', dot: 'bg-green-500', label: 'Match' },
  mismatch: { bg: 'bg-amber-50', border: 'border-amber-200', text: 'text-amber-700', dot: 'bg-amber-500', label: 'Mismatch' },
  not_found: { bg: 'bg-red-50', border: 'border-red-200', text: 'text-red-700', dot: 'bg-red-500', label: 'Not Found' },
  already_billed: { bg: 'bg-gray-50', border: 'border-gray-300', text: 'text-gray-500', dot: 'bg-gray-400', label: 'Already Billed' },
};

// Check if a discrepancy is a product/item mismatch (must be fixed manually)
function isProductDiscrepancy(field: string) {
  return field.toLowerCase().includes('product') || field.toLowerCase().includes('item');
}

// Check if a line has ONLY auto-approvable discrepancies (rate/qty/total — not product)
function hasOnlyApprovableDiscrepancies(line: InvoiceLine) {
  return line.discrepancies.length > 0 && line.discrepancies.every(d => !isProductDiscrepancy(d.field));
}

export default function ReconciliationPage() {
  const [result, setResult] = useState<ReconcileResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedLine, setExpandedLine] = useState<number | null>(null);
  const [filter, setFilter] = useState<string>('all');
  const [billResult, setBillResult] = useState<{ success: boolean; message: string } | null>(null);
  const [billingInProgress, setBillingInProgress] = useState(false);
  const [approvedLines, setApprovedLines] = useState<Set<number>>(new Set());
  const [approvingLines, setApprovingLines] = useState<Set<number>>(new Set());
  const [linkingLines, setLinkingLines] = useState<Set<number>>(new Set());
  const [linkInputs, setLinkInputs] = useState<Record<number, string>>({});
  const [creatingPO, setCreatingPO] = useState<Set<number>>(new Set());
  const fileRef = useRef<HTMLInputElement>(null);

  const handleUpload = async (file: File) => {
    setLoading(true);
    setError(null);
    setResult(null);
    setApprovedLines(new Set());
    setApprovingLines(new Set());

    try {
      const formData = new FormData();
      formData.append('file', file);

      const res = await fetch('/api/po-verification/reconcile', {
        method: 'POST',
        body: formData,
      });

      const json = await res.json();

      if (json.success) {
        setResult(json);
      } else {
        setError(json.error || 'Reconciliation failed');
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  // Call the API to update the PO line in NetSuite, then mark approved
  const approveLine = useCallback(async (lineIndex: number) => {
    if (!result) return;
    const line = result.lines[lineIndex];
    if (!line.po_internal_id) return;

    setApprovingLines(prev => new Set(prev).add(lineIndex));

    try {
      // Build approval payload — send rate/qty if they differ
      // Include receipt_id so the API can update receipt qty too (keeps PO at Pending Bill)
      const approval: { po_id: string; line_index: number; rate?: number; quantity?: number; receipt_id?: string } = {
        po_id: line.po_internal_id,
        line_index: 0, // single-line POs
      };
      const rateDiff = line.discrepancies.find(d => d.field.toLowerCase() === 'rate');
      const qtyDiff = line.discrepancies.find(d => d.field.toLowerCase() === 'quantity');
      if (rateDiff) approval.rate = line.price;
      if (qtyDiff) {
        approval.quantity = line.quantity;
        // If receipt exists, pass its ID so the receipt qty gets updated too
        if (line.receipt_id) approval.receipt_id = line.receipt_id;
      }

      const res = await fetch('/api/po-verification/approve-lines', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ approvals: [approval] }),
      });
      const json = await res.json();

      if (json.success && json.updated > 0) {
        setApprovedLines(prev => new Set(prev).add(lineIndex));
      } else {
        setError(`Failed to update PO ${line.po_number_clean}: ${json.errors?.[0]?.error || json.error || 'Unknown error'}`);
      }
    } catch (err: any) {
      setError(`Failed to update PO ${line.po_number_clean}: ${err.message}`);
    } finally {
      setApprovingLines(prev => {
        const next = new Set(prev);
        next.delete(lineIndex);
        return next;
      });
    }
  }, [result]);

  const unapproveLine = useCallback((lineIndex: number) => {
    // Client-side only — the PO has already been updated in NetSuite.
    // Unapprove just removes it from the billable set locally.
    setApprovedLines(prev => {
      const next = new Set(prev);
      next.delete(lineIndex);
      return next;
    });
  }, []);

  // Approve all approvable mismatches sequentially
  const approveAllMismatches = useCallback(async () => {
    if (!result) return;
    const toApprove = result.lines
      .map((line, i) => ({ line, i }))
      .filter(({ line, i }) => line.status === 'mismatch' && !approvedLines.has(i) && hasOnlyApprovableDiscrepancies(line));

    for (const { i } of toApprove) {
      await approveLine(i);
    }
  }, [result, approvedLines, approveLine]);

  // Link a Not Found line to a different PO number
  const linkPO = useCallback(async (lineIndex: number) => {
    if (!result) return;
    const poNumber = linkInputs[lineIndex]?.trim();
    if (!poNumber) return;

    const line = result.lines[lineIndex];
    setLinkingLines(prev => new Set(prev).add(lineIndex));

    try {
      const res = await fetch('/api/po-verification/link-po', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          po_number: poNumber,
          invoice_quantity: line.quantity,
          invoice_rate: line.price,
          invoice_total: line.total,
          invoice_product: line.product_description,
        }),
      });
      const json = await res.json();

      if (json.success) {
        // Update the line in result with the linked PO data
        setResult(prev => {
          if (!prev) return prev;
          const updatedLines = [...prev.lines];
          updatedLines[lineIndex] = {
            ...updatedLines[lineIndex],
            po_number_clean: json.po_number_clean,
            po_internal_id: json.po_internal_id,
            po_status: json.po_status,
            po_total: json.po_total,
            po_detail: json.po_detail,
            has_receipt: json.has_receipt,
            receipt_id: json.receipt_id,
            receipt_tranid: json.receipt_tranid,
            receipt_date: json.receipt_date,
            ticket_match: json.ticket_match,
            po_ticket: json.po_ticket,
            has_landed_cost: json.has_landed_cost,
            shipping_rate: json.shipping_rate,
            status: json.status,
            discrepancies: json.discrepancies,
          };
          // Recalculate summary
          const summary = {
            ...prev.summary,
            total_lines: updatedLines.length,
            matched: updatedLines.filter(r => r.status === 'match').length,
            mismatched: updatedLines.filter(r => r.status === 'mismatch').length,
            not_found: updatedLines.filter(r => r.status === 'not_found').length,
            already_billed: updatedLines.filter(r => r.status === 'already_billed').length,
            matched_total: updatedLines.filter(r => r.status === 'match').reduce((s, r) => s + r.total, 0),
            with_receipt: updatedLines.filter(r => r.has_receipt).length,
            without_receipt: updatedLines.filter(r => !r.has_receipt && r.status !== 'not_found').length,
            with_landed_cost: updatedLines.filter(r => r.has_landed_cost).length,
            without_landed_cost: updatedLines.filter(r => !r.has_landed_cost && r.status !== 'not_found').length,
          };
          return { ...prev, lines: updatedLines, summary };
        });
        // Clear the link input
        setLinkInputs(prev => { const next = { ...prev }; delete next[lineIndex]; return next; });
      } else {
        setError(`Link PO ${poNumber}: ${json.error}`);
      }
    } catch (err: any) {
      setError(`Link PO ${poNumber}: ${err.message}`);
    } finally {
      setLinkingLines(prev => {
        const next = new Set(prev);
        next.delete(lineIndex);
        return next;
      });
    }
  }, [result, linkInputs]);

  // Create a new PO from invoice line data
  const createPOFromLine = useCallback(async (lineIndex: number) => {
    if (!result) return;
    const line = result.lines[lineIndex];

    if (!confirm(`Create a new PO (Pending Approval) from this invoice line?\n\nVendor: ${result.invoice.vendor}\nProduct: ${line.product_description}\nQty: ${line.quantity} @ $${line.price.toFixed(2)}\nTotal: $${line.total.toFixed(2)}`)) return;

    setCreatingPO(prev => new Set(prev).add(lineIndex));

    try {
      const res = await fetch('/api/po-verification/link-po', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create',
          vendor_name: result.invoice.vendor,
          invoice_number: result.invoice.number,
          invoice_date: result.invoice.date,
          product_description: line.product_description,
          product_code: line.product_code,
          quantity: line.quantity,
          rate: line.price,
        }),
      });
      // For now, this uses the same endpoint — we'd need a separate create-po endpoint
      // This is a placeholder that shows the intent
      setError('Create PO: Not yet wired to NetSuite. Use Link PO to match to an existing PO number.');
    } catch (err: any) {
      setError(`Create PO failed: ${err.message}`);
    } finally {
      setCreatingPO(prev => {
        const next = new Set(prev);
        next.delete(lineIndex);
        return next;
      });
    }
  }, [result]);

  const getEffectiveStatus = useCallback((line: InvoiceLine, index: number) => {
    if (line.status === 'mismatch' && approvedLines.has(index)) return 'match';
    return line.status;
  }, [approvedLines]);

  // Billable = matches + approved mismatches
  const billableLines = result?.lines.filter((line, i) => {
    const effective = getEffectiveStatus(line, i);
    return effective === 'match' && line.po_internal_id;
  }) || [];

  const billableTotal = billableLines.reduce((s, l) => s + l.total, 0);

  const approvedCount = result?.lines.filter((l, i) => l.status === 'mismatch' && approvedLines.has(i)).length || 0;
  const approvableMismatches = result?.lines.filter((l, i) => l.status === 'mismatch' && !approvedLines.has(i) && hasOnlyApprovableDiscrepancies(l)).length || 0;
  const manualMismatches = result?.lines.filter(l => l.status === 'mismatch' && !hasOnlyApprovableDiscrepancies(l)).length || 0;
  const unapprovedMismatches = result?.lines.filter((l, i) => l.status === 'mismatch' && !approvedLines.has(i)).length || 0;

  const filteredLines = result?.lines.filter(l => {
    if (filter === 'all') return true;
    return l.status === filter;
  }) || [];

  // Helper: does a discrepancy exist for a given field
  const getDiscrepancy = (line: InvoiceLine, field: string) =>
    line.discrepancies.find(d => d.field.toLowerCase() === field.toLowerCase());

  return (
    <div className="space-y-6 max-w-7xl">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <Link href="/command-center" className="text-sm text-blue-600 hover:text-blue-800 flex items-center gap-1 mb-2">
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Command Center
          </Link>
          <h1 className="text-2xl font-bold text-cls-navy flex items-center gap-2">
            <FileText className="w-6 h-6 text-blue-500" />
            Invoice Reconciliation
          </h1>
          <p className="text-sm text-gray-500 mt-0.5">
            Upload a consolidated vendor invoice to match against open POs
          </p>
        </div>
      </div>

      {/* Upload Area */}
      {!result && !loading && (
        <div
          className="border-2 border-dashed border-gray-300 rounded-xl p-12 text-center hover:border-blue-400 hover:bg-blue-50/30 transition-colors cursor-pointer"
          onClick={() => fileRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); e.currentTarget.classList.add('border-blue-400', 'bg-blue-50/30'); }}
          onDragLeave={(e) => { e.currentTarget.classList.remove('border-blue-400', 'bg-blue-50/30'); }}
          onDrop={(e) => {
            e.preventDefault();
            e.currentTarget.classList.remove('border-blue-400', 'bg-blue-50/30');
            const file = e.dataTransfer.files[0];
            if (file && file.type === 'application/pdf') handleUpload(file);
          }}
        >
          <Upload className="w-12 h-12 text-gray-300 mx-auto mb-4" />
          <p className="text-lg font-medium text-gray-600">Drop a vendor invoice PDF here</p>
          <p className="text-sm text-gray-400 mt-1">or click to browse — supports multi-PO invoices (e.g. Luck Stone)</p>
          <input
            ref={fileRef}
            type="file"
            accept=".pdf"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleUpload(file);
            }}
          />
        </div>
      )}

      {/* Loading */}
      {loading && (
        <div className="border border-gray-200 rounded-xl p-12 text-center">
          <Loader2 className="w-10 h-10 text-blue-500 animate-spin mx-auto mb-4" />
          <p className="text-lg font-medium text-gray-600">Scanning invoice & matching POs...</p>
          <p className="text-sm text-gray-400 mt-1">Extracting line items and checking each PO in NetSuite</p>
        </div>
      )}

      {/* Error */}
      {error && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-4 text-sm text-red-700">
          <XCircle className="w-4 h-4 inline mr-2" />
          {error}
          <button onClick={() => { setError(null); }} className="ml-4 text-red-500 underline">Try again</button>
        </div>
      )}

      {/* Results */}
      {result && (
        <>
          {/* Invoice Header */}
          <div className="bg-white border border-gray-200 rounded-xl p-5">
            <div className="flex items-start justify-between">
              <div>
                <h2 className="text-lg font-bold text-cls-navy">{result.invoice.vendor}</h2>
                <p className="text-sm text-gray-500">Invoice #{result.invoice.number}</p>
              </div>
              <div className="text-right">
                <p className="text-2xl font-bold text-cls-navy">${result.invoice.total.toLocaleString('en-US', { minimumFractionDigits: 2 })}</p>
                <p className="text-xs text-gray-400">Due {result.invoice.due_date} | {result.invoice.terms}</p>
              </div>
            </div>

            {/* Summary Stats */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mt-4">
              <div className="bg-gray-50 rounded-lg p-3 text-center">
                <p className="text-2xl font-bold text-cls-navy">{result.summary.total_lines}</p>
                <p className="text-xs text-gray-500">Total Lines</p>
              </div>
              <div className="bg-green-50 rounded-lg p-3 text-center cursor-pointer" onClick={() => setFilter(filter === 'match' ? 'all' : 'match')}>
                <p className="text-2xl font-bold text-green-700">{result.summary.matched + approvedCount}</p>
                <p className="text-xs text-green-600">
                  Ready to Bill
                  {approvedCount > 0 && <span className="text-green-500 ml-1">({approvedCount} approved)</span>}
                </p>
              </div>
              <div className="bg-amber-50 rounded-lg p-3 text-center cursor-pointer" onClick={() => setFilter(filter === 'mismatch' ? 'all' : 'mismatch')}>
                <p className="text-2xl font-bold text-amber-700">{unapprovedMismatches}</p>
                <p className="text-xs text-amber-600">
                  Needs Review
                  {manualMismatches > 0 && <span className="text-amber-500 ml-1">({manualMismatches} manual)</span>}
                </p>
              </div>
              <div className="bg-red-50 rounded-lg p-3 text-center cursor-pointer" onClick={() => setFilter(filter === 'not_found' ? 'all' : 'not_found')}>
                <p className="text-2xl font-bold text-red-700">{result.summary.not_found}</p>
                <p className="text-xs text-red-600">Not Found</p>
              </div>
              <div className="bg-gray-50 rounded-lg p-3 text-center cursor-pointer" onClick={() => setFilter(filter === 'already_billed' ? 'all' : 'already_billed')}>
                <p className="text-2xl font-bold text-gray-500">{result.summary.already_billed}</p>
                <p className="text-xs text-gray-500">Already Billed</p>
              </div>
            </div>

            {/* Receipt & Landed Cost Status */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-3">
              <div className="bg-green-50 rounded-lg p-2.5 text-center">
                <p className="text-lg font-bold text-green-700">{result.summary.with_receipt}</p>
                <p className="text-xs text-green-600">With Receipt</p>
              </div>
              <div className={`rounded-lg p-2.5 text-center ${result.summary.without_receipt > 0 ? 'bg-red-50' : 'bg-gray-50'}`}>
                <p className={`text-lg font-bold ${result.summary.without_receipt > 0 ? 'text-red-700' : 'text-gray-400'}`}>{result.summary.without_receipt}</p>
                <p className={`text-xs ${result.summary.without_receipt > 0 ? 'text-red-600' : 'text-gray-400'}`}>No Receipt</p>
              </div>
              <div className="bg-green-50 rounded-lg p-2.5 text-center">
                <p className="text-lg font-bold text-green-700">{result.summary.with_landed_cost}</p>
                <p className="text-xs text-green-600">Landed Cost Set</p>
              </div>
              <div className={`rounded-lg p-2.5 text-center ${result.summary.without_landed_cost > 0 ? 'bg-amber-50' : 'bg-gray-50'}`}>
                <p className={`text-lg font-bold ${result.summary.without_landed_cost > 0 ? 'text-amber-700' : 'text-gray-400'}`}>{result.summary.without_landed_cost}</p>
                <p className={`text-xs ${result.summary.without_landed_cost > 0 ? 'text-amber-600' : 'text-gray-400'}`}>No Landed Cost</p>
              </div>
            </div>
          </div>

          {/* Filter + Actions Bar */}
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              {['all', 'match', 'mismatch', 'not_found', 'already_billed'].map(f => (
                <button
                  key={f}
                  onClick={() => setFilter(f)}
                  className={`text-xs px-3 py-1.5 rounded-full border transition-colors ${
                    filter === f ? 'bg-cls-navy text-white border-cls-navy' : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'
                  }`}
                >
                  {f === 'all' ? 'All' : f === 'not_found' ? 'Not Found' : f === 'already_billed' ? 'Already Billed' : f.charAt(0).toUpperCase() + f.slice(1)}
                  {' '}({f === 'all' ? result.summary.total_lines : f === 'mismatch' ? unapprovedMismatches : result.summary[f as keyof typeof result.summary] || 0})
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {approvableMismatches > 0 && (
                <button
                  onClick={approveAllMismatches}
                  disabled={approvingLines.size > 0}
                  className="text-xs px-3 py-1.5 bg-amber-50 border border-amber-300 text-amber-700 rounded-lg hover:bg-amber-100 disabled:opacity-50 flex items-center gap-1"
                >
                  {approvingLines.size > 0 ? (
                    <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Updating POs...</>
                  ) : (
                    <><CheckCheck className="w-3.5 h-3.5" /> Approve All ({approvableMismatches})</>
                  )}
                </button>
              )}
              <button
                onClick={() => { setResult(null); setFilter('all'); setApprovedLines(new Set()); }}
                className="text-xs px-3 py-1.5 bg-white border border-gray-300 rounded-lg hover:bg-gray-50"
              >
                New Invoice
              </button>
              {billableLines.length > 0 && (
                <>
                  <button
                    className="text-xs px-4 py-1.5 bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:bg-gray-300 flex items-center gap-1"
                    disabled={billingInProgress}
                    onClick={async () => {
                      const approvedNote = approvedCount > 0 ? `\n\n${approvedCount} mismatch(es) approved at invoice values.` : '';
                      if (!confirm(`Create ONE consolidated vendor bill from ${billableLines.length} POs?\n\nInvoice: ${result.invoice.number}\nTotal: $${billableTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })}${approvedNote}`)) return;
                      setBillingInProgress(true);
                      setBillResult(null);
                      try {
                        const poIds = billableLines.map(l => l.po_internal_id!);
                        const res = await fetch('/api/po-verification/create-bills', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            po_ids: poIds,
                            invoice_number: result.invoice.number,
                            invoice_date: result.invoice.date,
                            due_date: result.invoice.due_date,
                          }),
                        });
                        const json = await res.json();
                        if (json.success) {
                          setBillResult({ success: true, message: `Bill #${json.bill_number} created from ${json.po_count} POs` });
                        } else {
                          setBillResult({ success: false, message: json.error || 'Bill creation failed' });
                        }
                      } catch (err: any) {
                        setBillResult({ success: false, message: err.message });
                      } finally {
                        setBillingInProgress(false);
                      }
                    }}
                  >
                    {billingInProgress ? (
                      <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Creating Bill...</>
                    ) : (
                      <><DollarSign className="w-3.5 h-3.5" /> Create Bill ({billableLines.length} POs — ${billableTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })})</>
                    )}
                  </button>
                  <button
                    className="text-xs px-3 py-1.5 bg-white border border-gray-300 text-gray-600 rounded-lg hover:bg-gray-50 flex items-center gap-1"
                    onClick={() => {
                      const poNumbers = billableLines.map(l => l.po_number_clean).join(', ');
                      navigator.clipboard.writeText(poNumbers);
                      setBillResult({ success: true, message: `Copied ${billableLines.length} PO numbers` });
                      setTimeout(() => setBillResult(null), 3000);
                    }}
                  >
                    Copy POs
                  </button>
                </>
              )}
              {billResult && (
                <span className={`text-xs px-3 py-1.5 rounded-lg ${billResult.success ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                  {billResult.message}
                </span>
              )}
            </div>
          </div>

          {/* Line Items Table — proper <td> alignment */}
          <div className="border border-gray-200 rounded-xl overflow-hidden">
            <table className="w-full text-sm table-fixed">
              <colgroup>
                <col className="w-[82px]" />  {/* Status */}
                <col className="w-[88px]" />  {/* Date */}
                <col className="w-[76px]" />  {/* Ticket */}
                <col className="w-[60px]" />  {/* PO */}
                <col />                        {/* Product — flex */}
                <col className="w-[68px]" />  {/* Qty */}
                <col className="w-[68px]" />  {/* Rate */}
                <col className="w-[82px]" />  {/* Total */}
                <col className="w-[100px]" /> {/* Checks */}
                <col className="w-[32px]" />  {/* Expand */}
              </colgroup>
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  <th className="text-left px-3 py-2.5 text-xs font-medium text-gray-500">Status</th>
                  <th className="text-left px-3 py-2.5 text-xs font-medium text-gray-500">Date</th>
                  <th className="text-left px-3 py-2.5 text-xs font-medium text-gray-500">Ticket #</th>
                  <th className="text-left px-3 py-2.5 text-xs font-medium text-gray-500">PO #</th>
                  <th className="text-left px-3 py-2.5 text-xs font-medium text-gray-500">Product</th>
                  <th className="text-right px-3 py-2.5 text-xs font-medium text-gray-500">Qty</th>
                  <th className="text-right px-3 py-2.5 text-xs font-medium text-gray-500">Rate</th>
                  <th className="text-right px-3 py-2.5 text-xs font-medium text-gray-500">Total</th>
                  <th className="text-center px-2 py-2.5 text-xs font-medium text-gray-500">Checks</th>
                  <th className="px-1 py-2.5"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredLines.map((line) => {
                  const realIndex = result.lines.indexOf(line);
                  const isApproved = approvedLines.has(realIndex);
                  const isApproving = approvingLines.has(realIndex);
                  const sc = isApproving
                    ? { bg: 'bg-blue-50', border: 'border-blue-200', text: 'text-blue-700', dot: 'bg-blue-500', label: 'Updating...' }
                    : isApproved
                      ? { bg: 'bg-green-50', border: 'border-green-200', text: 'text-green-700', dot: 'bg-green-500', label: 'Approved' }
                      : STATUS_COLORS[line.status];
                  const isExpanded = expandedLine === realIndex;
                  const hasPODetail = !!line.po_detail;
                  const isMismatch = line.status === 'mismatch';
                  const hasProductMismatch = line.discrepancies.some(d => isProductDiscrepancy(d.field));
                  const canApprove = isMismatch && hasOnlyApprovableDiscrepancies(line);

                  // Field-level diff checks
                  const qtyDiff = getDiscrepancy(line, 'Quantity');
                  const rateDiff = getDiscrepancy(line, 'Rate');
                  const totalDiff = getDiscrepancy(line, 'Total');

                  return (
                    <>
                      {/* Main data row */}
                      <tr
                        key={`row-${realIndex}`}
                        className={`${sc.bg} cursor-pointer hover:brightness-[0.98] transition-all ${isExpanded ? 'border-l-4 ' + sc.border : ''}`}
                        onClick={() => setExpandedLine(isExpanded ? null : realIndex)}
                      >
                        <td className="px-3 py-2.5">
                          <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${sc.text}`}>
                            <span className={`w-2 h-2 rounded-full ${sc.dot}`} />
                            {sc.label}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-xs text-gray-600">{line.date}</td>
                        <td className="px-3 py-2.5 text-xs text-gray-600 font-mono">{line.ticket_number}</td>
                        <td className="px-3 py-2.5 text-xs font-medium text-blue-600">{line.po_number_clean}</td>
                        <td className="px-3 py-2.5 text-xs text-gray-700 truncate">{line.product_description}</td>
                        <td className={`px-3 py-2.5 text-xs text-right ${qtyDiff && !isApproved ? 'text-amber-700 font-bold' : 'text-gray-600'}`}>
                          {line.quantity.toFixed(2)}
                        </td>
                        <td className={`px-3 py-2.5 text-xs text-right ${rateDiff && !isApproved ? 'text-amber-700 font-bold' : 'text-gray-600'}`}>
                          ${line.price.toFixed(2)}
                        </td>
                        <td className={`px-3 py-2.5 text-xs text-right font-medium ${totalDiff && !isApproved ? 'text-amber-700 font-bold' : 'text-gray-800'}`}>
                          ${line.total.toFixed(2)}
                        </td>
                        <td className="px-2 py-2.5">
                          <div className="flex items-center gap-1 justify-center flex-wrap">
                            {line.has_receipt ? (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-green-100 text-green-700">Rcpt</span>
                            ) : line.status !== 'not_found' ? (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-100 text-red-700 font-medium">No Rcpt</span>
                            ) : null}
                            {line.has_landed_cost ? (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-green-100 text-green-700">LC</span>
                            ) : line.status !== 'not_found' ? (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 font-medium">No LC</span>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-1 py-2.5 text-center">
                          {isExpanded ? <ChevronUp className="w-3.5 h-3.5 text-gray-400 inline" /> : <ChevronDown className="w-3.5 h-3.5 text-gray-400 inline" />}
                        </td>
                      </tr>

                      {/* Comparison panel — always visible for mismatches, full detail on expand */}
                      {isMismatch && line.discrepancies.length > 0 && (
                        <tr key={`cmp-${realIndex}`} className={isExpanded ? '' : ''}>
                          <td colSpan={10} className="p-0">
                            <div className={`${isApproved ? 'bg-green-50/80 border-green-200' : 'bg-amber-50/60 border-amber-200'} border-t px-4 py-2.5`}>
                              {/* Side-by-side comparison table */}
                              <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
                                <table className="w-full text-xs">
                                  <thead>
                                    <tr className="bg-gray-50">
                                      <th className="text-left px-3 py-1.5 text-[10px] font-semibold text-gray-500 uppercase tracking-wider w-[70px]">Source</th>
                                      <th className="text-left px-3 py-1.5 text-[10px] font-semibold text-gray-500 uppercase tracking-wider">Product</th>
                                      <th className="text-right px-3 py-1.5 text-[10px] font-semibold text-gray-500 uppercase tracking-wider w-[80px]">Qty</th>
                                      <th className="text-right px-3 py-1.5 text-[10px] font-semibold text-gray-500 uppercase tracking-wider w-[80px]">Rate</th>
                                      <th className="text-right px-3 py-1.5 text-[10px] font-semibold text-gray-500 uppercase tracking-wider w-[90px]">Total</th>
                                      <th className="px-3 py-1.5 w-[140px]"></th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {/* Invoice row */}
                                    <tr className="border-b border-gray-100">
                                      <td className="px-3 py-2 font-semibold text-amber-700">Invoice</td>
                                      <td className={`px-3 py-2 ${hasProductMismatch ? 'bg-amber-50 font-medium text-amber-800' : 'text-gray-700'}`}>
                                        {line.product_description}
                                      </td>
                                      <td className={`px-3 py-2 text-right font-mono ${qtyDiff ? 'bg-amber-50 font-bold text-amber-800' : 'text-gray-700'}`}>
                                        {line.quantity.toFixed(2)}
                                      </td>
                                      <td className={`px-3 py-2 text-right font-mono ${rateDiff ? 'bg-amber-50 font-bold text-amber-800' : 'text-gray-700'}`}>
                                        ${line.price.toFixed(2)}
                                      </td>
                                      <td className={`px-3 py-2 text-right font-mono ${totalDiff ? 'bg-amber-50 font-bold text-amber-800' : 'text-gray-700'}`}>
                                        ${line.total.toFixed(2)}
                                      </td>
                                      <td className="px-3 py-2" rowSpan={2}>
                                        <div className="flex flex-col gap-1.5 items-end">
                                          {canApprove && !isApproved && !isApproving && (
                                            <button
                                              onClick={(e) => { e.stopPropagation(); approveLine(realIndex); }}
                                              className="text-xs px-3 py-1.5 bg-green-600 text-white rounded-md hover:bg-green-700 flex items-center gap-1.5 transition-colors w-full justify-center"
                                            >
                                              <Check className="w-3.5 h-3.5" /> Approve
                                            </button>
                                          )}
                                          {isApproving && (
                                            <span className="text-xs px-3 py-1.5 bg-blue-100 border border-blue-300 text-blue-700 rounded-md flex items-center gap-1.5 w-full justify-center">
                                              <Loader2 className="w-3.5 h-3.5 animate-spin" /> Updating PO...
                                            </span>
                                          )}
                                          {isApproved && (
                                            <span className="text-xs px-3 py-1.5 bg-green-100 border border-green-300 text-green-700 rounded-md flex items-center gap-1.5 w-full justify-center">
                                              <CheckCircle className="w-3.5 h-3.5" /> PO Updated
                                            </span>
                                          )}
                                          {hasProductMismatch && (
                                            <span className="text-[10px] px-2.5 py-1 bg-red-50 border border-red-200 text-red-600 rounded-md flex items-center gap-1 w-full justify-center font-medium">
                                              <Wrench className="w-3 h-3" /> Manual Fix
                                            </span>
                                          )}
                                        </div>
                                      </td>
                                    </tr>
                                    {/* PO row */}
                                    <tr>
                                      <td className="px-3 py-2 font-semibold text-blue-700">PO</td>
                                      <td className={`px-3 py-2 ${hasProductMismatch ? 'bg-blue-50 font-medium text-blue-800' : 'text-gray-700'}`}>
                                        {hasPODetail ? line.po_detail!.item_name : '—'}
                                      </td>
                                      <td className={`px-3 py-2 text-right font-mono ${qtyDiff ? 'bg-blue-50 font-medium text-blue-800' : 'text-gray-700'}`}>
                                        {hasPODetail ? line.po_detail!.quantity.toFixed(2) : '—'}
                                      </td>
                                      <td className={`px-3 py-2 text-right font-mono ${rateDiff ? 'bg-blue-50 font-medium text-blue-800' : 'text-gray-700'}`}>
                                        {hasPODetail ? `$${line.po_detail!.rate.toFixed(2)}` : '—'}
                                      </td>
                                      <td className={`px-3 py-2 text-right font-mono ${totalDiff ? 'bg-blue-50 font-medium text-blue-800' : 'text-gray-700'}`}>
                                        {hasPODetail ? `$${line.po_detail!.amount.toFixed(2)}` : '—'}
                                      </td>
                                    </tr>
                                  </tbody>
                                </table>
                              </div>

                              {/* Diff summary chips */}
                              <div className="flex items-center gap-2 mt-2 flex-wrap">
                                {line.discrepancies.map((d, di) => {
                                  const isManual = isProductDiscrepancy(d.field);
                                  return (
                                    <span
                                      key={di}
                                      className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full font-medium ${
                                        isApproved && !isManual
                                          ? 'bg-green-100 text-green-700 line-through'
                                          : isManual
                                            ? 'bg-red-100 text-red-700'
                                            : 'bg-amber-100 text-amber-700'
                                      }`}
                                    >
                                      {isManual ? <Wrench className="w-3 h-3" /> : isApproved ? <CheckCircle className="w-3 h-3" /> : <AlertTriangle className="w-3 h-3" />}
                                      {d.field}: {d.invoice} vs {d.po}
                                    </span>
                                  );
                                })}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}

                      {/* Link PO panel — visible for Not Found lines */}
                      {line.status === 'not_found' && (
                        <tr key={`link-${realIndex}`}>
                          <td colSpan={10} className="p-0">
                            <div className="bg-red-50/60 border-t border-red-200 px-4 py-3">
                              <div className="flex items-center gap-3 flex-wrap">
                                <span className="text-xs font-medium text-red-700">
                                  PO {line.po_number_clean} not found —
                                </span>
                                <div className="flex items-center gap-2">
                                  <span className="text-xs text-gray-600">Link to PO #:</span>
                                  <input
                                    type="text"
                                    placeholder="e.g. 24248"
                                    value={linkInputs[realIndex] || ''}
                                    onChange={(e) => setLinkInputs(prev => ({ ...prev, [realIndex]: e.target.value }))}
                                    onClick={(e) => e.stopPropagation()}
                                    onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); linkPO(realIndex); } }}
                                    className="text-xs px-2 py-1.5 border border-gray-300 rounded-md w-24 focus:outline-none focus:ring-2 focus:ring-blue-400 focus:border-blue-400"
                                  />
                                  <button
                                    onClick={(e) => { e.stopPropagation(); linkPO(realIndex); }}
                                    disabled={!linkInputs[realIndex]?.trim() || linkingLines.has(realIndex)}
                                    className="text-xs px-3 py-1.5 bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:bg-gray-300 flex items-center gap-1.5 transition-colors"
                                  >
                                    {linkingLines.has(realIndex) ? (
                                      <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Searching...</>
                                    ) : (
                                      <><FileText className="w-3.5 h-3.5" /> Link PO</>
                                    )}
                                  </button>
                                </div>
                                <span className="text-xs text-gray-400">or</span>
                                <button
                                  onClick={(e) => { e.stopPropagation(); createPOFromLine(realIndex); }}
                                  disabled={creatingPO.has(realIndex)}
                                  className="text-xs px-3 py-1.5 bg-white border border-gray-300 text-gray-600 rounded-md hover:bg-gray-50 disabled:bg-gray-100 flex items-center gap-1.5 transition-colors"
                                >
                                  {creatingPO.has(realIndex) ? (
                                    <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Creating...</>
                                  ) : (
                                    <><DollarSign className="w-3.5 h-3.5" /> Create PO</>
                                  )}
                                </button>
                              </div>
                              <p className="text-[10px] text-gray-400 mt-1.5">
                                Invoice says PO #{line.po_number_clean} — type the correct PO number if it exists under a different number
                              </p>
                            </div>
                          </td>
                        </tr>
                      )}

                      {/* Expanded detail row — receipt, landed cost, PO metadata */}
                      {isExpanded && (
                        <tr key={`exp-${realIndex}`}>
                          <td colSpan={10} className={`px-4 py-3 ${sc.bg} border-t ${sc.border} border-l-4`}>
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                              <div>
                                <span className="text-gray-500">PO Internal ID:</span>{' '}
                                <span className="font-medium">{line.po_internal_id || 'N/A'}</span>
                              </div>
                              <div>
                                <span className="text-gray-500">PO Status:</span>{' '}
                                <span className="font-medium">{line.po_status || 'N/A'}</span>
                              </div>
                              <div>
                                <span className="text-gray-500">Product Code:</span>{' '}
                                <span className="font-medium">{line.product_code}</span>
                              </div>
                              <div>
                                <span className="text-gray-500">Freight:</span>{' '}
                                <span className="font-medium">${line.freight_ext.toFixed(2)}</span>
                              </div>
                              <div>
                                <span className="text-gray-500">Receipt:</span>{' '}
                                {line.has_receipt ? (
                                  <span className="font-medium text-green-600">{line.receipt_tranid} ({line.receipt_date})</span>
                                ) : (
                                  <span className="font-medium text-red-600">No receipt</span>
                                )}
                              </div>
                              <div>
                                <span className="text-gray-500">Landed Cost:</span>{' '}
                                {line.has_landed_cost ? (
                                  <span className="font-medium text-green-600">${line.shipping_rate.toFixed(2)}</span>
                                ) : (
                                  <span className="font-medium text-amber-600">Not set</span>
                                )}
                              </div>
                              <div>
                                <span className="text-gray-500">Ticket:</span>{' '}
                                <span className="font-medium">{line.po_ticket || 'N/A'}</span>
                                {line.ticket_match === false && <span className="text-red-500 ml-1">(mismatch)</span>}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Footer totals */}
          <div className="flex items-center justify-between bg-gray-50 rounded-lg px-4 py-3 text-sm">
            <span className="text-gray-500">
              Showing {filteredLines.length} of {result.summary.total_lines} lines | Reconciled in {(result.executionTimeMs / 1000).toFixed(1)}s
              {approvedCount > 0 && (
                <span className="ml-2 text-green-600 font-medium">| {approvedCount} approved</span>
              )}
            </span>
            <span className="font-bold text-cls-navy">
              Invoice Total: ${result.invoice.total.toLocaleString('en-US', { minimumFractionDigits: 2 })}
              {billableTotal !== result.invoice.total && (
                <span className="text-sm font-normal text-gray-500 ml-2">
                  (Billable: ${billableTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })})
                </span>
              )}
            </span>
          </div>
        </>
      )}
    </div>
  );
}
