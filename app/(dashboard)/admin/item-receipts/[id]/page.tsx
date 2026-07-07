'use client';

// Item Receipt detail — read-only view of a posted receipt with full
// landed-cost allocation breakdown and the linked GL journal entry.

import { useEffect, useState, use } from 'react';
import Link from 'next/link';
import { ArrowLeft, Loader2, FileText, Receipt as ReceiptIcon } from 'lucide-react';

interface ReceiptHeader {
  id: number;
  receipt_number: string;
  po_id: number | null;
  po_number: string | null;
  vendor_name: string | null;
  location_name: string | null;
  receipt_date: string;
  status: string;
  total_item_cost: number;
  total_landed_cost: number;
  total_inventory_cost: number;
  total_weight: number;
  posted_at: string | null;
  posted_by: string | null;
  journal_entry_id: number | null;
  journal_entry_number: string | null;
  memo: string | null;
}

interface ReceiptLine {
  id: number;
  line_number: number;
  po_line_id: number | null;
  item_id: number;
  item_number: string | null;
  item_name: string | null;
  qty_received: number;
  unit_cost: number;
  extended_cost: number;
  weight_per_unit: number | null;
  extended_weight: number;
  allocated_landed_cost: number;
  total_inventory_cost: number;
  inventory_account_name: string | null;
}

interface LandedCost {
  id: number;
  cost_type: string;
  truck_type: string | null;
  vendor_name: string | null;
  amount: number;
  allocation_method: string;
  accrual_account_name: string | null;
  description: string | null;
}

interface Allocation {
  id: number;
  receipt_landed_cost_id: number;
  receipt_line_id: number;
  amount: number;
  basis: number | null;
}

const formatMoney = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n));

export default function ItemReceiptDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: idStr } = use(params);
  const id = parseInt(idStr, 10);

  const [header, setHeader] = useState<ReceiptHeader | null>(null);
  const [lines, setLines] = useState<ReceiptLine[]>([]);
  const [landedCosts, setLandedCosts] = useState<LandedCost[]>([]);
  const [allocations, setAllocations] = useState<Allocation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/erp/item-receipts/${id}`);
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Failed to load receipt');
        }
        const data = await res.json();
        if (cancelled) return;
        setHeader(data.item_receipt);
        setLines(data.lines ?? []);
        setLandedCosts(data.landed_costs ?? []);
        setAllocations(data.allocations ?? []);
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
        <span className="text-sm">Loading receipt…</span>
      </div>
    );
  }

  if (!header) {
    return (
      <div className="max-w-3xl mx-auto p-8 text-center">
        <p className="text-red-600">{error || 'Receipt not found.'}</p>
        <Link href="/admin/item-receipts" className="text-sm text-teal-700 hover:underline mt-4 inline-block">
          ← Back to receipts
        </Link>
      </div>
    );
  }

  // Build a quick allocation lookup: receipt_line_id -> { landed_cost_id -> amount }
  const allocByLine = new Map<number, Map<number, number>>();
  for (const a of allocations) {
    if (!allocByLine.has(a.receipt_line_id)) allocByLine.set(a.receipt_line_id, new Map());
    allocByLine.get(a.receipt_line_id)!.set(a.receipt_landed_cost_id, Number(a.amount));
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div>
        <Link href="/admin/item-receipts" className="text-sm text-gray-500 hover:text-gray-700 inline-flex items-center gap-1 mb-2">
          <ArrowLeft className="w-3.5 h-3.5" /> Back to receipts
        </Link>
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
          <ReceiptIcon className="w-6 h-6 text-teal-600" />
          {header.receipt_number}
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-700 border border-emerald-200">
            {header.status}
          </span>
        </h1>
        <p className="text-sm text-gray-500 mt-1">
          {header.vendor_name ?? '—'}
          {header.po_id && (
            <>
              {' • PO '}
              <Link href={`/admin/purchase-orders/${header.po_id}`} className="text-cyan-700 hover:underline font-mono">
                {header.po_number}
              </Link>
            </>
          )}
          {' • '}
          {new Date(header.receipt_date).toLocaleDateString()}
        </p>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <SummaryCard label="Item cost" value={formatMoney(header.total_item_cost)} />
        <SummaryCard label="Landed cost" value={formatMoney(header.total_landed_cost)} />
        <SummaryCard label="Inventory cost" value={formatMoney(header.total_inventory_cost)} highlight />
        <SummaryCard label="Total weight" value={`${Number(header.total_weight).toFixed(2)}`} />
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
                <th className="px-3 py-2 text-left font-semibold">Item</th>
                <th className="px-3 py-2 text-right font-semibold">Qty</th>
                <th className="px-3 py-2 text-right font-semibold">Unit cost</th>
                <th className="px-3 py-2 text-right font-semibold">Extended</th>
                <th className="px-3 py-2 text-right font-semibold">Weight</th>
                <th className="px-3 py-2 text-right font-semibold">Allocated landed</th>
                <th className="px-3 py-2 text-right font-semibold">Inventory cost</th>
                <th className="px-3 py-2 text-left font-semibold">Inv account</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {lines.map((line) => (
                <tr key={line.id}>
                  <td className="px-3 py-2 text-xs text-gray-400">{line.line_number}</td>
                  <td className="px-3 py-2">
                    <div className="font-mono text-xs text-gray-500">{line.item_number}</div>
                    <div className="text-xs text-gray-700">{line.item_name}</div>
                  </td>
                  <td className="px-3 py-2 text-right text-xs">{line.qty_received}</td>
                  <td className="px-3 py-2 text-right text-xs font-mono">{formatMoney(line.unit_cost)}</td>
                  <td className="px-3 py-2 text-right text-xs font-mono">{formatMoney(line.extended_cost)}</td>
                  <td className="px-3 py-2 text-right text-xs">{Number(line.extended_weight).toFixed(2)}</td>
                  <td className="px-3 py-2 text-right text-xs font-mono text-amber-700">{formatMoney(line.allocated_landed_cost)}</td>
                  <td className="px-3 py-2 text-right text-xs font-mono font-semibold text-gray-900">{formatMoney(line.total_inventory_cost)}</td>
                  <td className="px-3 py-2 text-xs text-gray-500">{line.inventory_account_name ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Landed costs */}
      {landedCosts.length > 0 && (
        <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-100">
            <h3 className="text-sm font-semibold text-gray-700">Landed cost rows</h3>
          </div>
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
              <tr>
                <th className="px-3 py-2 text-left font-semibold">Type</th>
                <th className="px-3 py-2 text-left font-semibold">Truck</th>
                <th className="px-3 py-2 text-left font-semibold">Carrier</th>
                <th className="px-3 py-2 text-right font-semibold">Amount</th>
                <th className="px-3 py-2 text-left font-semibold">Method</th>
                <th className="px-3 py-2 text-left font-semibold">Accrual account</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {landedCosts.map((c) => (
                <tr key={c.id}>
                  <td className="px-3 py-2 text-xs text-gray-700">{c.cost_type}</td>
                  <td className="px-3 py-2 text-xs text-gray-500">{c.truck_type ?? '—'}</td>
                  <td className="px-3 py-2 text-xs text-gray-500">{c.vendor_name ?? '—'}</td>
                  <td className="px-3 py-2 text-right text-xs font-mono font-semibold">{formatMoney(c.amount)}</td>
                  <td className="px-3 py-2 text-xs text-gray-500">{c.allocation_method}</td>
                  <td className="px-3 py-2 text-xs text-gray-500">{c.accrual_account_name ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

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
    <div className={`bg-white border rounded-2xl p-4 ${highlight ? 'border-teal-300 shadow-sm' : 'border-gray-200'}`}>
      <div className="text-xs text-gray-500 uppercase tracking-wide">{label}</div>
      <div className={`text-xl font-bold mt-1 ${highlight ? 'text-teal-700' : 'text-gray-900'}`}>{value}</div>
    </div>
  );
}
