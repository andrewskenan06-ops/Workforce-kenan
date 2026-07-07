'use client';

// On-Hand Inventory — read-only rollup of inventory_movements.
//
// Groups movements by (item, location) and sums qty + extended_cost. Filters
// out zero-sum rows by default (include with checkbox). Fetches from
// /api/erp/inventory/on-hand which is backed by the inventory_movements
// ledger built by migration 010 and maintained by createItemReceipt +
// voidItemReceipt.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Layers, Search, RefreshCw, Loader2 } from 'lucide-react';

interface OnHandRow {
  item_id: number;
  item_number: string | null;
  item_name: string | null;
  location_id: number | null;
  location_code: string | null;
  location_name: string | null;
  on_hand_qty: number;
  on_hand_value: number;
  avg_unit_cost: number;
  movement_count: number;
  last_movement_at: string | null;
}

const formatQty = (n: number | null) =>
  n == null
    ? '—'
    : new Intl.NumberFormat('en-US', {
        minimumFractionDigits: 0,
        maximumFractionDigits: 4,
      }).format(Number(n));

const formatMoney = (n: number | null) =>
  n == null
    ? '—'
    : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(
        Number(n)
      );

export default function OnHandPage() {
  const [rows, setRows] = useState<OnHandRow[]>([]);
  const [totalValue, setTotalValue] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [includeZero, setIncludeZero] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('q', search.trim());
      if (includeZero) params.set('include_zero', '1');
      const res = await fetch(`/api/erp/inventory/on-hand?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? `HTTP ${res.status}`);
        return;
      }
      setRows(data.on_hand ?? []);
      setTotalValue(data.total_value ?? 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [search, includeZero]);

  useEffect(() => {
    void load();
  }, [load]);

  const visibleRows = useMemo(() => rows, [rows]);

  return (
    <div className="max-w-7xl mx-auto">
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-cls-blue rounded-lg flex items-center justify-center">
            <Layers className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-cls-navy">On-Hand Inventory</h1>
            <p className="text-xs text-gray-500">
              Rolled up from the inventory_movements ledger
            </p>
          </div>
        </div>
        <div className="text-right">
          <div className="text-xs text-gray-500 uppercase tracking-wider">Total value</div>
          <div className="text-2xl font-bold text-cls-navy">{formatMoney(totalValue)}</div>
        </div>
      </div>

      {/* Controls */}
      <div className="flex items-center gap-3 mb-4">
        <div className="flex-1 relative">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && load()}
            placeholder="Search by item number or name…"
            className="w-full pl-9 pr-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-cls-blue focus:border-transparent text-sm"
          />
        </div>
        <label className="flex items-center gap-2 text-sm text-gray-600 cursor-pointer">
          <input
            type="checkbox"
            checked={includeZero}
            onChange={(e) => setIncludeZero(e.target.checked)}
            className="rounded"
          />
          Include zero
        </label>
        <button
          onClick={() => load()}
          disabled={loading}
          className="flex items-center gap-2 px-4 py-2 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 text-sm disabled:opacity-50"
        >
          {loading ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <RefreshCw className="w-4 h-4" />
          )}
          Refresh
        </button>
      </div>

      {/* Error */}
      {error && (
        <div className="mb-4 px-4 py-3 bg-red-50 text-red-700 text-sm rounded-lg border border-red-200">
          {error}
        </div>
      )}

      {/* Table */}
      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-xs font-semibold text-gray-600 uppercase tracking-wider">
            <tr>
              <th className="text-left px-4 py-3">Item</th>
              <th className="text-left px-4 py-3">Location</th>
              <th className="text-right px-4 py-3">On Hand</th>
              <th className="text-right px-4 py-3">Avg Unit Cost</th>
              <th className="text-right px-4 py-3">On-Hand Value</th>
              <th className="text-right px-4 py-3">Movements</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {loading && visibleRows.length === 0 && (
              <tr>
                <td colSpan={6} className="text-center py-12 text-gray-400">
                  <Loader2 className="w-6 h-6 animate-spin mx-auto" />
                </td>
              </tr>
            )}
            {!loading && visibleRows.length === 0 && !error && (
              <tr>
                <td colSpan={6} className="text-center py-12 text-gray-400 text-sm">
                  No inventory movements yet. Post an item receipt to populate the ledger.
                </td>
              </tr>
            )}
            {visibleRows.map((r) => (
              <tr key={`${r.item_id}-${r.location_id ?? 'none'}`} className="hover:bg-gray-50">
                <td className="px-4 py-2">
                  <a href={`/admin/inventory/items/${r.item_id}`} className="block">
                    <div className="font-mono text-xs text-gray-500">{r.item_number ?? '—'}</div>
                    <div className="text-emerald-700 hover:underline">{r.item_name ?? '(unknown item)'}</div>
                  </a>
                </td>
                <td className="px-4 py-2">
                  {r.location_code ? (
                    <>
                      <div className="font-mono text-xs text-gray-500">{r.location_code}</div>
                      <div className="text-gray-600 text-xs">{r.location_name}</div>
                    </>
                  ) : (
                    <span className="text-gray-400 text-xs italic">no location</span>
                  )}
                </td>
                <td className="px-4 py-2 text-right font-mono">
                  <span className={Number(r.on_hand_qty) < 0 ? 'text-red-600' : 'text-gray-900'}>
                    {formatQty(r.on_hand_qty)}
                  </span>
                </td>
                <td className="px-4 py-2 text-right font-mono text-gray-600">
                  {formatMoney(r.avg_unit_cost)}
                </td>
                <td className="px-4 py-2 text-right font-mono font-semibold text-gray-900">
                  {formatMoney(r.on_hand_value)}
                </td>
                <td className="px-4 py-2 text-right text-xs text-gray-500">
                  {r.movement_count}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-3 text-xs text-gray-400">
        {visibleRows.length} rows · All movements tie back to posted item receipts (plus
        reversing movements from voided receipts). Future: fulfillments, adjustments, transfers.
      </div>
    </div>
  );
}
