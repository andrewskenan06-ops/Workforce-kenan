'use client';

// Purchase Orders — list view.

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { ClipboardList, Plus, RefreshCw, X, Search } from 'lucide-react';

interface PORow {
  id: number;
  po_number: string;
  vendor_id: number;
  vendor_name: string | null;
  ship_to_location_name: string | null;
  order_date: string;
  expected_date: string | null;
  status: string;
  subtotal: number;
  freight_estimate: number;
  total: number;
  qty_received_total: number;
  qty_billed_total: number;
  created_at: string;
}

const STATUS_STYLES: Record<string, { label: string; cls: string }> = {
  draft:              { label: 'Draft',              cls: 'bg-gray-100 text-gray-700' },
  pending_approval:   { label: 'Pending approval',   cls: 'bg-amber-100 text-amber-700' },
  approved:           { label: 'Approved',           cls: 'bg-blue-100 text-blue-700' },
  partially_received: { label: 'Partially received', cls: 'bg-indigo-100 text-indigo-700' },
  received:           { label: 'Received',           cls: 'bg-emerald-100 text-emerald-700' },
  closed:             { label: 'Closed',             cls: 'bg-slate-100 text-slate-700' },
  cancelled:          { label: 'Cancelled',          cls: 'bg-red-100 text-red-700' },
};

const STATUS_FILTERS = ['all', 'draft', 'pending_approval', 'approved', 'partially_received', 'received', 'cancelled'];

const formatMoney = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n));

const formatDate = (d: string | null) => {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

export default function PurchaseOrdersPage() {
  const [pos, setPOs] = useState<PORow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const fetchPOs = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('q', search.trim());
      if (statusFilter !== 'all') params.set('status', statusFilter);
      const url = `/api/erp/purchase-orders${params.toString() ? '?' + params.toString() : ''}`;
      const res = await fetch(url);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) setError('You need to sign in.');
        else if (res.status === 403) setError('AP module is not enabled for your tenant.');
        else setError(data.error || 'Failed to load purchase orders');
        setPOs([]);
      } else {
        const data = await res.json();
        setPOs(data.purchase_orders ?? []);
      }
    } catch {
      setError('Network error loading purchase orders');
    }
    setLoading(false);
  }, [search, statusFilter]);

  useEffect(() => {
    fetchPOs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter]);

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    fetchPOs();
  }

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
            <div className="w-10 h-10 bg-cyan-100 rounded-xl flex items-center justify-center">
              <ClipboardList className="w-5 h-5 text-cyan-600" />
            </div>
            Purchase Orders
          </h1>
          <p className="text-sm text-gray-500 mt-1">All POs for the active tenant.</p>
        </div>
        <Link
          href="/admin/purchase-orders/new"
          className="px-4 py-2.5 text-sm text-white bg-cyan-600 rounded-xl hover:bg-cyan-700 flex items-center gap-2 shadow-sm transition-colors"
        >
          <Plus className="w-4 h-4" /> New PO
        </Link>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <form onSubmit={handleSearchSubmit} className="flex gap-2">
          <div className="relative">
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text" value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search PO# or vendor…"
              className="w-72 pl-9 pr-3 py-2 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-cyan-500/20 focus:border-cyan-400"
            />
          </div>
          <button type="submit" className="px-4 py-2 text-sm text-gray-600 bg-gray-100 rounded-xl hover:bg-gray-200">
            Search
          </button>
        </form>
        <div className="flex gap-1.5">
          {STATUS_FILTERS.map(s => (
            <button
              key={s}
              onClick={() => setStatusFilter(s)}
              className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                statusFilter === s
                  ? 'bg-cyan-600 text-white border-cyan-600'
                  : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
              }`}
            >
              {s === 'all' ? 'All' : STATUS_STYLES[s]?.label ?? s}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center justify-between">
          {error}
          <button onClick={() => setError('')}><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* List */}
      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-16 text-center text-gray-400 flex flex-col items-center gap-3">
            <RefreshCw className="w-6 h-6 animate-spin" />
            <span className="text-sm">Loading purchase orders…</span>
          </div>
        ) : pos.length === 0 ? (
          <div className="p-16 text-center text-gray-400">
            <ClipboardList className="w-10 h-10 mx-auto mb-3 opacity-40" />
            <p className="font-medium">No purchase orders</p>
            <p className="text-sm mt-1">Click "New PO" to create the first one.</p>
          </div>
        ) : (
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">PO #</th>
                <th className="px-4 py-3 text-left font-semibold">Vendor</th>
                <th className="px-4 py-3 text-left font-semibold">Order date</th>
                <th className="px-4 py-3 text-left font-semibold">Expected</th>
                <th className="px-4 py-3 text-left font-semibold">Ship to</th>
                <th className="px-4 py-3 text-left font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {pos.map((po) => {
                const status = STATUS_STYLES[po.status] ?? { label: po.status, cls: 'bg-gray-100 text-gray-700' };
                return (
                  <tr key={po.id} className="hover:bg-gray-50/50">
                    <td className="px-4 py-3">
                      <Link href={`/admin/purchase-orders/${po.id}`} className="font-mono text-xs text-cyan-700 hover:underline">
                        {po.po_number}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-gray-900">{po.vendor_name ?? '—'}</td>
                    <td className="px-4 py-3 text-gray-500">{formatDate(po.order_date)}</td>
                    <td className="px-4 py-3 text-gray-500">{formatDate(po.expected_date)}</td>
                    <td className="px-4 py-3 text-gray-500">{po.ship_to_location_name ?? '—'}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold ${status.cls}`}>
                        {status.label}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-gray-900">{formatMoney(po.total)}</td>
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
