'use client';

// Vendor Bill detail — read-only view of a posted bill with line breakdown
// and the linked GL journal entry.

import { useEffect, useState, use } from 'react';
import Link from 'next/link';
import { ArrowLeft, Loader2, FileText, Receipt as ReceiptIcon, Truck } from 'lucide-react';

interface BillHeader {
  id: number;
  internal_number: string;
  vendor_bill_number: string | null;
  vendor_id: number;
  vendor_name: string | null;
  bill_date: string;
  due_date: string | null;
  status: string;
  bill_type: string;
  payment_terms: string | null;
  subtotal: number;
  tax_total: number;
  freight_total: number;
  total: number;
  paid_amount: number;
  balance: number;
  ap_account_name: string | null;
  memo: string | null;
  posted_at: string | null;
  journal_entry_id: number | null;
  journal_entry_number: string | null;
}

interface BillLine {
  id: number;
  line_number: number;
  line_type: string;
  item_id: number | null;
  item_number: string | null;
  item_name: string | null;
  po_id: number | null;
  po_number: string | null;
  receipt_line_id: number | null;
  receipt_id: number | null;
  receipt_number: string | null;
  receipt_landed_cost_id: number | null;
  description: string | null;
  qty: number | null;
  unit_cost: number | null;
  extended: number;
  variance_amount: number;
  gl_account_name: string | null;
}

const STATUS_STYLES: Record<string, { label: string; cls: string }> = {
  draft:            { label: 'Draft',   cls: 'bg-gray-100 text-gray-700 border-gray-200' },
  pending_approval: { label: 'Pending', cls: 'bg-amber-100 text-amber-700 border-amber-200' },
  open:             { label: 'Open',    cls: 'bg-blue-100 text-blue-700 border-blue-200' },
  partial:          { label: 'Partial', cls: 'bg-indigo-100 text-indigo-700 border-indigo-200' },
  paid:             { label: 'Paid',    cls: 'bg-emerald-100 text-emerald-700 border-emerald-200' },
  voided:           { label: 'Voided',  cls: 'bg-red-100 text-red-700 border-red-200' },
};

const formatMoney = (n: number | null) =>
  n == null ? '—' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n));

export default function VendorBillDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: idStr } = use(params);
  const id = parseInt(idStr, 10);

  const [header, setHeader] = useState<BillHeader | null>(null);
  const [lines, setLines] = useState<BillLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/erp/vendor-bills/${id}`);
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Failed to load bill');
        }
        const data = await res.json();
        if (cancelled) return;
        setHeader(data.vendor_bill);
        setLines(data.lines ?? []);
      } catch (err: unknown) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load');
      }
      if (!cancelled) setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [id]);

  if (loading) {
    return (
      <div className="p-16 text-center text-gray-400 flex flex-col items-center gap-3">
        <Loader2 className="w-6 h-6 animate-spin" />
        <span className="text-sm">Loading bill…</span>
      </div>
    );
  }
  if (!header) {
    return (
      <div className="max-w-3xl mx-auto p-8 text-center">
        <p className="text-red-600">{error || 'Bill not found.'}</p>
        <Link href="/admin/vendor-bills" className="text-sm text-rose-700 hover:underline mt-4 inline-block">
          ← Back to vendor bills
        </Link>
      </div>
    );
  }

  const status = STATUS_STYLES[header.status] ?? { label: header.status, cls: 'bg-gray-100 text-gray-700 border-gray-200' };
  const totalVariance = lines.reduce((s, l) => s + Number(l.variance_amount || 0), 0);

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div>
        <Link href="/admin/vendor-bills" className="text-sm text-gray-500 hover:text-gray-700 inline-flex items-center gap-1 mb-2">
          <ArrowLeft className="w-3.5 h-3.5" /> Back to bills
        </Link>
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
          <FileText className="w-6 h-6 text-rose-600" />
          {header.internal_number}
          <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${status.cls}`}>
            {status.label}
          </span>
        </h1>
        <p className="text-sm text-gray-500 mt-1">
          {header.vendor_name ?? '—'}
          {header.vendor_bill_number && <> • Vendor invoice <span className="font-mono">{header.vendor_bill_number}</span></>}
          {' • '}{new Date(header.bill_date).toLocaleDateString()}
          {header.due_date && <> • Due {new Date(header.due_date).toLocaleDateString()}</>}
        </p>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <SummaryCard label="Subtotal" value={formatMoney(header.subtotal)} />
        <SummaryCard label="Tax" value={formatMoney(header.tax_total)} />
        <SummaryCard label="Total" value={formatMoney(header.total)} highlight />
        <SummaryCard label="Balance" value={formatMoney(header.balance)} />
      </div>

      {/* Lines */}
      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-100">
          <h3 className="text-sm font-semibold text-gray-700">Lines</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
              <tr>
                <th className="px-3 py-2 text-left font-semibold">#</th>
                <th className="px-3 py-2 text-left font-semibold">Type</th>
                <th className="px-3 py-2 text-left font-semibold">Description / Item</th>
                <th className="px-3 py-2 text-left font-semibold">Linked</th>
                <th className="px-3 py-2 text-right font-semibold">Qty</th>
                <th className="px-3 py-2 text-right font-semibold">Unit cost</th>
                <th className="px-3 py-2 text-right font-semibold">Extended</th>
                <th className="px-3 py-2 text-right font-semibold">Variance</th>
                <th className="px-3 py-2 text-left font-semibold">GL account</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {lines.map((l) => (
                <tr key={l.id}>
                  <td className="px-3 py-2 text-xs text-gray-400">{l.line_number}</td>
                  <td className="px-3 py-2 text-xs">
                    {l.line_type === 'item' && <span className="inline-flex items-center gap-1 text-blue-600"><ReceiptIcon className="w-3 h-3" /> Item</span>}
                    {l.line_type === 'landed_cost' && <span className="inline-flex items-center gap-1 text-amber-600"><Truck className="w-3 h-3" /> Landed</span>}
                    {l.line_type === 'expense' && <span className="text-gray-600">Expense</span>}
                  </td>
                  <td className="px-3 py-2">
                    {l.item_name && <div className="text-xs text-gray-700">{l.item_name}</div>}
                    {l.item_number && <div className="text-[10px] font-mono text-gray-400">{l.item_number}</div>}
                    {l.description && <div className="text-xs text-gray-500">{l.description}</div>}
                  </td>
                  <td className="px-3 py-2 text-xs">
                    {l.receipt_id && (
                      <Link href={`/admin/item-receipts/${l.receipt_id}`} className="font-mono text-teal-700 hover:underline">
                        {l.receipt_number}
                      </Link>
                    )}
                    {l.po_id && (
                      <span className="ml-2">
                        / <Link href={`/admin/purchase-orders/${l.po_id}`} className="font-mono text-cyan-700 hover:underline">{l.po_number}</Link>
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right text-xs">{l.qty != null ? Number(l.qty) : '—'}</td>
                  <td className="px-3 py-2 text-right text-xs font-mono">{formatMoney(l.unit_cost)}</td>
                  <td className="px-3 py-2 text-right text-xs font-mono font-semibold">{formatMoney(l.extended)}</td>
                  <td className={`px-3 py-2 text-right text-xs font-mono ${
                    Math.abs(Number(l.variance_amount)) < 0.01 ? 'text-gray-300' :
                    Number(l.variance_amount) > 0 ? 'text-red-600' : 'text-emerald-600'
                  }`}>
                    {Math.abs(Number(l.variance_amount)) < 0.01 ? '—' : formatMoney(l.variance_amount)}
                  </td>
                  <td className="px-3 py-2 text-xs text-gray-500">{l.gl_account_name ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {Math.abs(totalVariance) > 0.01 && (
          <div className="px-6 py-3 border-t border-gray-100 bg-gray-50/50 text-xs text-gray-600 text-right">
            Total price variance: <span className={`font-semibold ${totalVariance > 0 ? 'text-red-600' : 'text-emerald-600'}`}>{formatMoney(totalVariance)}</span>
            <span className="text-gray-400 ml-1">— booked to PPV</span>
          </div>
        )}
      </div>

      {/* Journal entry link */}
      {header.journal_entry_id && (
        <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm flex items-center gap-3">
          <FileText className="w-5 h-5 text-blue-600" />
          <div className="flex-1">
            <div className="text-sm font-semibold text-gray-900">
              Journal Entry {header.journal_entry_number}
            </div>
            <p className="text-xs text-gray-500">
              Posted {header.posted_at ? new Date(header.posted_at).toLocaleString() : ''}
              {header.ap_account_name && <> • AP account: {header.ap_account_name}</>}
            </p>
          </div>
        </div>
      )}

      {header.memo && (
        <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
          <h3 className="text-xs font-semibold text-gray-600 uppercase tracking-wide mb-2">Memo</h3>
          <p className="text-sm text-gray-700 whitespace-pre-wrap">{header.memo}</p>
        </div>
      )}
    </div>
  );
}

function SummaryCard({ label, value, highlight = false }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className={`bg-white border rounded-2xl p-4 ${highlight ? 'border-rose-300 shadow-sm' : 'border-gray-200'}`}>
      <div className="text-xs text-gray-500 uppercase tracking-wide">{label}</div>
      <div className={`text-xl font-bold mt-1 ${highlight ? 'text-rose-700' : 'text-gray-900'}`}>{value}</div>
    </div>
  );
}
