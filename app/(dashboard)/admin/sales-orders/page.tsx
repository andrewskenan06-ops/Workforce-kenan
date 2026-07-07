'use client';

// Sales Orders — list view with source + status filters.

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ShoppingCart, RefreshCw, X, Search, Globe, Phone, Store, Monitor, Bot, User } from 'lucide-react';

interface SoRow {
  id: number;
  so_number: string;
  source: string;
  source_display: string | null;
  ecommerce_order_id: number | null;
  ecommerce_order_number: string | null;
  netsuite_order_number: string | null;
  customer_name_snap: string | null;
  ship_to_city: string | null;
  ship_to_state: string | null;
  order_date: string;
  status: string;
  payment_status: string | null;
  fulfillment_status: string | null;
  subtotal: number;
  shipping_total: number;
  total: number;
  truck_type: string | null;
}

const STATUS_STYLES: Record<string, { label: string; cls: string }> = {
  draft:      { label: 'Draft',      cls: 'bg-gray-100 text-gray-700' },
  approved:   { label: 'Approved',   cls: 'bg-blue-100 text-blue-700' },
  released:   { label: 'Released',   cls: 'bg-indigo-100 text-indigo-700' },
  partial:    { label: 'Partial',    cls: 'bg-amber-100 text-amber-700' },
  fulfilled:  { label: 'Fulfilled',  cls: 'bg-emerald-100 text-emerald-700' },
  invoiced:   { label: 'Invoiced',   cls: 'bg-teal-100 text-teal-700' },
  closed:     { label: 'Closed',     cls: 'bg-slate-100 text-slate-700' },
  cancelled:  { label: 'Cancelled',  cls: 'bg-red-100 text-red-700' },
};

const SOURCE_META: Record<string, { label: string; Icon: React.ComponentType<{ className?: string }>; cls: string }> = {
  manual:        { label: 'Manual',      Icon: User,    cls: 'text-gray-600' },
  website:       { label: 'Web',         Icon: Globe,   cls: 'text-blue-600' },
  phone:         { label: 'Phone',       Icon: Phone,   cls: 'text-purple-600' },
  in_store:      { label: 'In-store',    Icon: Store,   cls: 'text-amber-600' },
  self_checkout: { label: 'Self',        Icon: Monitor, cls: 'text-teal-600' },
  agent:         { label: 'Agent',       Icon: Bot,     cls: 'text-pink-600' },
  ecommerce_bridge: { label: 'Ecom',     Icon: Globe,   cls: 'text-blue-600' },
};

const SOURCE_FILTERS = ['all', 'website', 'phone', 'in_store', 'manual', 'agent'];
const STATUS_FILTERS = ['all', 'approved', 'partial', 'fulfilled', 'invoiced', 'cancelled'];

const formatMoney = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n));

const formatDate = (d: string | null) =>
  d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';

export default function SalesOrdersPage() {
  const [sos, setSOs] = useState<SoRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sourceFilter, setSourceFilter] = useState('all');

  const fetchSOs = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('q', search.trim());
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (sourceFilter !== 'all') params.set('source', sourceFilter);
      const url = `/api/erp/sales-orders${params.toString() ? '?' + params.toString() : ''}`;
      const res = await fetch(url);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) setError('You need to sign in.');
        else if (res.status === 403) setError('AR module is not enabled for your tenant.');
        else setError(data.error || 'Failed to load sales orders');
        setSOs([]);
      } else {
        const data = await res.json();
        setSOs(data.sales_orders ?? []);
      }
    } catch {
      setError('Network error');
    }
    setLoading(false);
  }, [search, statusFilter, sourceFilter]);

  useEffect(() => {
    fetchSOs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter, sourceFilter]);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
            <div className="w-10 h-10 bg-violet-100 rounded-xl flex items-center justify-center">
              <ShoppingCart className="w-5 h-5 text-violet-600" />
            </div>
            Sales Orders
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            Orders from every source — ecommerce, phone, in-store, agent, manual.
          </p>
        </div>
        <Link
          href="/admin/bridge/ecommerce"
          className="px-3 py-2 text-sm text-violet-700 bg-violet-50 rounded-xl hover:bg-violet-100 flex items-center gap-2"
        >
          <Globe className="w-4 h-4" /> Ecommerce bridge
        </Link>
      </div>

      <form onSubmit={(e) => { e.preventDefault(); fetchSOs(); }} className="flex gap-2">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text" value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search SO# / customer / ecommerce # / NetSuite #"
            className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-violet-500/20 focus:border-violet-400"
          />
        </div>
        <button type="submit" className="px-4 py-2 text-sm text-gray-600 bg-gray-100 rounded-xl hover:bg-gray-200">
          Search
        </button>
      </form>

      <div className="flex flex-wrap gap-2">
        <div className="flex gap-1.5">
          <span className="text-[11px] uppercase tracking-wide text-gray-400 self-center mr-1">Source:</span>
          {SOURCE_FILTERS.map(s => (
            <button
              key={s} onClick={() => setSourceFilter(s)}
              className={`px-3 py-1 rounded-full text-xs font-medium border ${
                sourceFilter === s ? 'bg-violet-600 text-white border-violet-600' : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
              }`}
            >
              {s === 'all' ? 'All' : SOURCE_META[s]?.label ?? s}
            </button>
          ))}
        </div>
        <div className="flex gap-1.5">
          <span className="text-[11px] uppercase tracking-wide text-gray-400 self-center mr-1">Status:</span>
          {STATUS_FILTERS.map(s => (
            <button
              key={s} onClick={() => setStatusFilter(s)}
              className={`px-3 py-1 rounded-full text-xs font-medium border ${
                statusFilter === s ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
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

      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-16 text-center text-gray-400 flex flex-col items-center gap-3">
            <RefreshCw className="w-6 h-6 animate-spin" />
            <span className="text-sm">Loading sales orders…</span>
          </div>
        ) : sos.length === 0 ? (
          <div className="p-16 text-center text-gray-400">
            <ShoppingCart className="w-10 h-10 mx-auto mb-3 opacity-40" />
            <p className="font-medium">No sales orders yet</p>
            <p className="text-sm mt-1">Run the ecommerce bridge to pull orders from the web site.</p>
          </div>
        ) : (
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">SO #</th>
                <th className="px-4 py-3 text-left font-semibold">Source</th>
                <th className="px-4 py-3 text-left font-semibold">Ecom #</th>
                <th className="px-4 py-3 text-left font-semibold">NetSuite #</th>
                <th className="px-4 py-3 text-left font-semibold">Customer</th>
                <th className="px-4 py-3 text-left font-semibold">Ship to</th>
                <th className="px-4 py-3 text-left font-semibold">Date</th>
                <th className="px-4 py-3 text-left font-semibold">Status</th>
                <th className="px-4 py-3 text-left font-semibold">Truck</th>
                <th className="px-4 py-3 text-right font-semibold">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {sos.map((so) => {
                const status = STATUS_STYLES[so.status] ?? { label: so.status, cls: 'bg-gray-100 text-gray-700' };
                const sourceMeta = SOURCE_META[so.source] ?? SOURCE_META.manual;
                const SourceIcon = sourceMeta.Icon;
                return (
                  <tr key={so.id} className="hover:bg-gray-50/50">
                    <td className="px-4 py-3">
                      <Link href={`/admin/sales-orders/${so.id}`} className="font-mono text-xs text-violet-700 hover:underline">
                        {so.so_number}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center gap-1 text-xs ${sourceMeta.cls}`}>
                        <SourceIcon className="w-3.5 h-3.5" />
                        {sourceMeta.label}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-gray-500">{so.ecommerce_order_number ?? '—'}</td>
                    <td className="px-4 py-3 font-mono text-xs text-gray-500">{so.netsuite_order_number ?? '—'}</td>
                    <td className="px-4 py-3 text-gray-900 truncate max-w-[180px]">{so.customer_name_snap ?? '—'}</td>
                    <td className="px-4 py-3 text-xs text-gray-500">
                      {so.ship_to_city ?? '—'}{so.ship_to_state ? `, ${so.ship_to_state}` : ''}
                    </td>
                    <td className="px-4 py-3 text-gray-500">{formatDate(so.order_date)}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold ${status.cls}`}>
                        {status.label}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-gray-500">{so.truck_type ?? '—'}</td>
                    <td className="px-4 py-3 text-right font-semibold text-gray-900">{formatMoney(so.total)}</td>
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
