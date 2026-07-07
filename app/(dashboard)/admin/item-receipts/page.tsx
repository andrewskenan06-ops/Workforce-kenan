'use client';

// Item Receipts — list view.

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { PackageCheck, Plus, RefreshCw, X } from 'lucide-react';

interface ReceiptRow {
  id: number;
  receipt_number: string;
  po_id: number | null;
  po_number: string | null;
  vendor_id: number | null;
  vendor_name: string | null;
  location_name: string | null;
  receipt_date: string;
  status: string;
  total_item_cost: number;
  total_landed_cost: number;
  total_inventory_cost: number;
  posted_at: string | null;
}

const STATUS_STYLES: Record<string, { label: string; cls: string }> = {
  draft:  { label: 'Draft',  cls: 'bg-gray-100 text-gray-700' },
  posted: { label: 'Posted', cls: 'bg-emerald-100 text-emerald-700' },
  voided: { label: 'Voided', cls: 'bg-red-100 text-red-700' },
};

const formatMoney = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n));

const formatDate = (d: string | null) => {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

export default function ItemReceiptsPage() {
  const [receipts, setReceipts] = useState<ReceiptRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchReceipts = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/erp/item-receipts');
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) setError('You need to sign in.');
        else if (res.status === 403) setError('Receiving module is not enabled for your tenant.');
        else setError(data.error || 'Failed to load receipts');
        setReceipts([]);
      } else {
        const data = await res.json();
        setReceipts(data.item_receipts ?? []);
      }
    } catch {
      setError('Network error loading receipts');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchReceipts();
  }, [fetchReceipts]);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
            <div className="w-10 h-10 bg-teal-100 rounded-xl flex items-center justify-center">
              <PackageCheck className="w-5 h-5 text-teal-600" />
            </div>
            Item Receipts
          </h1>
          <p className="text-sm text-gray-500 mt-1">Receive against purchase orders. Posts inventory + landed cost to GL automatically.</p>
        </div>
        <Link
          href="/admin/item-receipts/new"
          className="px-4 py-2.5 text-sm text-white bg-teal-600 rounded-xl hover:bg-teal-700 flex items-center gap-2 shadow-sm transition-colors"
        >
          <Plus className="w-4 h-4" /> Receive against PO
        </Link>
      </div>

      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center justify-between">
          {error}
          <button onClick={() => setError('')}><X className="w-4 h-4" /></button>
        </div>
      )}

      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-16 text-center text-gray-400 flex flex-col items-center gap-3">
            <RefreshCw className="w-6 h-6 animate-spin" />
            <span className="text-sm">Loading receipts…</span>
          </div>
        ) : receipts.length === 0 ? (
          <div className="p-16 text-center text-gray-400">
            <PackageCheck className="w-10 h-10 mx-auto mb-3 opacity-40" />
            <p className="font-medium">No item receipts</p>
            <p className="text-sm mt-1">Click "Receive against PO" to record the first one.</p>
          </div>
        ) : (
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Receipt #</th>
                <th className="px-4 py-3 text-left font-semibold">PO #</th>
                <th className="px-4 py-3 text-left font-semibold">Vendor</th>
                <th className="px-4 py-3 text-left font-semibold">Date</th>
                <th className="px-4 py-3 text-left font-semibold">Location</th>
                <th className="px-4 py-3 text-left font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Items</th>
                <th className="px-4 py-3 text-right font-semibold">Landed</th>
                <th className="px-4 py-3 text-right font-semibold">Inventory</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {receipts.map((r) => {
                const status = STATUS_STYLES[r.status] ?? { label: r.status, cls: 'bg-gray-100 text-gray-700' };
                return (
                  <tr key={r.id} className="hover:bg-gray-50/50">
                    <td className="px-4 py-3">
                      <Link href={`/admin/item-receipts/${r.id}`} className="font-mono text-xs text-teal-700 hover:underline">
                        {r.receipt_number}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      {r.po_id ? (
                        <Link href={`/admin/purchase-orders/${r.po_id}`} className="font-mono text-xs text-cyan-700 hover:underline">
                          {r.po_number}
                        </Link>
                      ) : (
                        <span className="text-gray-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-gray-900">{r.vendor_name ?? '—'}</td>
                    <td className="px-4 py-3 text-gray-500">{formatDate(r.receipt_date)}</td>
                    <td className="px-4 py-3 text-gray-500">{r.location_name ?? '—'}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold ${status.cls}`}>
                        {status.label}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right text-gray-700">{formatMoney(r.total_item_cost)}</td>
                    <td className="px-4 py-3 text-right text-gray-700">{formatMoney(r.total_landed_cost)}</td>
                    <td className="px-4 py-3 text-right font-semibold text-gray-900">{formatMoney(r.total_inventory_cost)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
