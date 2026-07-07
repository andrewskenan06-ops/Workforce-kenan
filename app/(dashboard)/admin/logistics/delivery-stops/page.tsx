'use client';

// Delivery Stops — list view with date + status filters.

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Package, RefreshCw, Truck } from 'lucide-react';

interface StopRow {
  id: number;
  stop_number: string;
  sales_order_id: number | null;
  so_number: string | null;
  route_number: string | null;
  truck_number: string | null;
  truck_name: string | null;
  truck_type_code: string | null;
  sequence: number | null;
  customer_name_snap: string | null;
  ship_city: string | null;
  ship_state: string | null;
  ship_zip: string | null;
  delivery_date: string;
  time_window: string | null;
  total_tsv: number | null;
  pallet_count: number | null;
  status: string;
  invoice_id: number | null;
  source: string;
}

const STATUS_STYLES: Record<string, { label: string; cls: string }> = {
  unscheduled: { label: 'Unscheduled', cls: 'bg-gray-100 text-gray-700' },
  scheduled:   { label: 'Scheduled',   cls: 'bg-blue-100 text-blue-700' },
  released:    { label: 'Released',    cls: 'bg-cyan-100 text-cyan-700' },
  loading:     { label: 'Loading',     cls: 'bg-amber-100 text-amber-700' },
  loaded:      { label: 'Loaded',      cls: 'bg-indigo-100 text-indigo-700' },
  in_transit:  { label: 'In transit',  cls: 'bg-violet-100 text-violet-700' },
  arrived:     { label: 'Arrived',     cls: 'bg-purple-100 text-purple-700' },
  delivered:   { label: 'Delivered',   cls: 'bg-emerald-100 text-emerald-700' },
  skipped:     { label: 'Skipped',     cls: 'bg-orange-100 text-orange-700' },
  cancelled:   { label: 'Cancelled',   cls: 'bg-red-100 text-red-700' },
};

const formatMoney = (n: number | null) =>
  n == null ? '—' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n));

const today = () => new Date().toISOString().slice(0, 10);

export default function DeliveryStopsPage() {
  const [rows, setRows] = useState<StopRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [date, setDate] = useState(today());
  const [statusFilter, setStatusFilter] = useState<string>('');

  const fetchRows = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (date) params.set('date', date);
      if (statusFilter) params.set('status', statusFilter);
      params.set('limit', '1000');
      const res = await fetch(`/api/erp/logistics/delivery-stops?${params}`);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to load');
      }
      const data = await res.json();
      setRows(data.delivery_stops ?? []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load');
    }
    setLoading(false);
  }, [date, statusFilter]);

  useEffect(() => { fetchRows(); }, [fetchRows]);

  // Group by truck for schedule view
  const byTruck = useMemo(() => {
    const map = new Map<string, StopRow[]>();
    for (const r of rows) {
      const key = r.truck_number ?? 'Unassigned';
      const list = map.get(key) ?? [];
      list.push(r);
      map.set(key, list);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [rows]);

  const totals = useMemo(() => {
    const count = rows.length;
    const tsv = rows.reduce((s, r) => s + Number(r.total_tsv || 0), 0);
    const pallets = rows.reduce((s, r) => s + Number(r.pallet_count || 0), 0);
    const delivered = rows.filter((r) => r.status === 'delivered').length;
    return { count, tsv, pallets, delivered };
  }, [rows]);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
            <Package className="w-6 h-6 text-cyan-600" />
            Delivery Stops
          </h1>
          <p className="text-sm text-gray-500 mt-1">All deliveries for the selected date, grouped by truck.</p>
        </div>
        <button
          onClick={fetchRows}
          className="inline-flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-gray-600 hover:bg-gray-100"
        >
          <RefreshCw className="w-4 h-4" /> Refresh
        </button>
      </div>

      {/* Filters */}
      <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm flex flex-wrap gap-4 items-end">
        <div>
          <label className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">Delivery date</label>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)}
            className="px-3 py-2 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-cyan-500/20 focus:border-cyan-400" />
        </div>
        <div>
          <label className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">Status</label>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-cyan-500/20 focus:border-cyan-400">
            <option value="">All</option>
            {Object.entries(STATUS_STYLES).map(([k, v]) => (
              <option key={k} value={k}>{v.label}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <Card label="Stops" value={String(totals.count)} />
        <Card label="Delivered" value={`${totals.delivered} / ${totals.count}`} />
        <Card label="Total TSV" value={formatMoney(totals.tsv)} />
        <Card label="Total pallets" value={totals.pallets.toFixed(1)} />
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-700">{error}</div>
      )}

      {loading ? (
        <div className="p-12 text-center text-gray-400 text-sm">Loading…</div>
      ) : rows.length === 0 ? (
        <div className="bg-white border border-gray-200 rounded-2xl p-12 text-center text-gray-400 text-sm">
          No delivery stops for this filter.
        </div>
      ) : (
        <div className="space-y-4">
          {byTruck.map(([truckName, stops]) => {
            const truckTsv = stops.reduce((s, r) => s + Number(r.total_tsv || 0), 0);
            const truckPallets = stops.reduce((s, r) => s + Number(r.pallet_count || 0), 0);
            return (
              <div key={truckName} className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
                <div className="px-6 py-3 border-b border-gray-100 bg-gray-50 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Truck className="w-4 h-4 text-cyan-600" />
                    <span className="text-sm font-semibold text-gray-900">{truckName}</span>
                    <span className="text-xs text-gray-500">
                      {stops[0]?.truck_type_code ? `• ${stops[0].truck_type_code}` : ''}
                    </span>
                  </div>
                  <div className="text-xs text-gray-500 font-mono">
                    {stops.length} stops • {formatMoney(truckTsv)} • {truckPallets.toFixed(1)} pallets
                  </div>
                </div>
                <table className="min-w-full text-sm">
                  <thead className="bg-white text-xs uppercase text-gray-500 tracking-wide">
                    <tr>
                      <th className="px-4 py-2 text-left font-semibold w-10">#</th>
                      <th className="px-4 py-2 text-left font-semibold">Customer</th>
                      <th className="px-4 py-2 text-left font-semibold">SO</th>
                      <th className="px-4 py-2 text-left font-semibold">Ship to</th>
                      <th className="px-4 py-2 text-left font-semibold">Window</th>
                      <th className="px-4 py-2 text-right font-semibold">TSV</th>
                      <th className="px-4 py-2 text-right font-semibold">Pallets</th>
                      <th className="px-4 py-2 text-left font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {stops.map((r) => {
                      const s = STATUS_STYLES[r.status] ?? { label: r.status, cls: 'bg-gray-100 text-gray-700' };
                      return (
                        <tr key={r.id} className="hover:bg-cyan-50">
                          <td className="px-4 py-2 text-xs text-gray-400">{r.sequence ?? '—'}</td>
                          <td className="px-4 py-2">
                            <Link href={`/admin/logistics/delivery-stops/${r.id}`} className="text-sm text-gray-900 hover:text-cyan-700">
                              {r.customer_name_snap ?? '—'}
                            </Link>
                          </td>
                          <td className="px-4 py-2">
                            {r.sales_order_id ? (
                              <Link href={`/admin/sales-orders/${r.sales_order_id}`} className="font-mono text-xs text-violet-700 hover:underline">
                                {r.so_number ?? `#${r.sales_order_id}`}
                              </Link>
                            ) : (
                              <span className="text-xs text-gray-400">—</span>
                            )}
                          </td>
                          <td className="px-4 py-2 text-xs text-gray-500">
                            {r.ship_city}{r.ship_state ? `, ${r.ship_state}` : ''} {r.ship_zip ?? ''}
                          </td>
                          <td className="px-4 py-2 text-xs text-gray-500">{r.time_window ?? '—'}</td>
                          <td className="px-4 py-2 text-right font-mono text-xs">{formatMoney(r.total_tsv)}</td>
                          <td className="px-4 py-2 text-right font-mono text-xs">{r.pallet_count != null ? Number(r.pallet_count).toFixed(1) : '—'}</td>
                          <td className="px-4 py-2">
                            <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold ${s.cls}`}>
                              {s.label}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Card({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm">
      <div className="text-xs text-gray-500 uppercase tracking-wide">{label}</div>
      <div className="text-xl font-bold mt-1 text-gray-900">{value}</div>
    </div>
  );
}
