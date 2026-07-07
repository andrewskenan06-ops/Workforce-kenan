'use client';

// Inventory Adjustments — list view.

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Scale, Plus, RefreshCw } from 'lucide-react';

interface AdjustmentRow {
  id: number;
  adjustment_number: string;
  adjustment_date: string;
  location_id: number;
  location_name: string | null;
  reason: string;
  line_count: number;
  total_cost_impact: number;
  status: string;
  journal_entry_number: string | null;
}

const REASON_STYLES: Record<string, { label: string; cls: string }> = {
  shrinkage:      { label: 'Shrinkage',     cls: 'bg-red-100 text-red-700' },
  found:          { label: 'Found',         cls: 'bg-emerald-100 text-emerald-700' },
  write_off:      { label: 'Write-off',     cls: 'bg-orange-100 text-orange-700' },
  count_variance: { label: 'Count variance', cls: 'bg-amber-100 text-amber-700' },
  damage:         { label: 'Damage',        cls: 'bg-rose-100 text-rose-700' },
  other:          { label: 'Other',         cls: 'bg-gray-100 text-gray-700' },
};

const formatMoney = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n));
const formatDate = (d: string | null) =>
  d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';

export default function InventoryAdjustmentsPage() {
  const [rows, setRows] = useState<AdjustmentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchRows = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/erp/inventory/adjustments?limit=500');
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to load');
      }
      const data = await res.json();
      setRows(data.adjustments ?? []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchRows();
  }, [fetchRows]);

  const totalImpact = rows.reduce((sum, r) => sum + Number(r.total_cost_impact || 0), 0);
  const writedownTotal = rows.filter((r) => r.total_cost_impact < 0).reduce((s, r) => s + Number(r.total_cost_impact), 0);
  const writeupTotal   = rows.filter((r) => r.total_cost_impact > 0).reduce((s, r) => s + Number(r.total_cost_impact), 0);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
            <Scale className="w-6 h-6 text-amber-600" />
            Inventory Adjustments
          </h1>
          <p className="text-sm text-gray-500 mt-1">Shrinkage, found inventory, damage, and cycle count variances.</p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={fetchRows}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-gray-600 hover:bg-gray-100"
          >
            <RefreshCw className="w-4 h-4" /> Refresh
          </button>
          <Link
            href="/admin/inventory/adjustments/new"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-600 text-white text-sm font-semibold shadow-sm hover:bg-amber-700"
          >
            <Plus className="w-4 h-4" /> New Adjustment
          </Link>
        </div>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <Card label="Adjustments" value={String(rows.length)} />
        <Card label="Net impact" value={formatMoney(totalImpact)} highlight={totalImpact < 0 ? 'red' : 'green'} />
        <Card label="Write-ups (found)" value={formatMoney(writeupTotal)} highlight="green" />
        <Card label="Write-downs" value={formatMoney(writedownTotal)} highlight="red" />
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-700">{error}</div>
      )}

      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-12 text-center text-gray-400 text-sm">Loading…</div>
        ) : rows.length === 0 ? (
          <div className="p-12 text-center text-gray-400 text-sm">No adjustments yet.</div>
        ) : (
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">#</th>
                <th className="px-4 py-3 text-left font-semibold">Date</th>
                <th className="px-4 py-3 text-left font-semibold">Location</th>
                <th className="px-4 py-3 text-left font-semibold">Reason</th>
                <th className="px-4 py-3 text-right font-semibold">Lines</th>
                <th className="px-4 py-3 text-right font-semibold">Cost impact</th>
                <th className="px-4 py-3 text-left font-semibold">JE</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rows.map((r) => {
                const reason = REASON_STYLES[r.reason] ?? REASON_STYLES.other;
                const negImpact = Number(r.total_cost_impact) < 0;
                return (
                  <tr key={r.id} className="hover:bg-amber-50">
                    <td className="px-4 py-3">
                      <Link href={`/admin/inventory/adjustments/${r.id}`} className="font-mono text-xs text-amber-700 hover:underline">
                        {r.adjustment_number}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-xs text-gray-500">{formatDate(r.adjustment_date)}</td>
                    <td className="px-4 py-3 text-sm text-gray-900">{r.location_name ?? '—'}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold ${reason.cls}`}>
                        {reason.label}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right text-xs text-gray-500">{r.line_count}</td>
                    <td className={`px-4 py-3 text-right font-mono font-semibold ${negImpact ? 'text-red-700' : 'text-emerald-700'}`}>
                      {formatMoney(Number(r.total_cost_impact))}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {r.journal_entry_number ? (
                        <span className="font-mono text-blue-600">{r.journal_entry_number}</span>
                      ) : (
                        <span className="text-gray-400">—</span>
                      )}
                    </td>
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

function Card({ label, value, highlight }: { label: string; value: string; highlight?: 'red' | 'green' }) {
  const colorCls =
    highlight === 'red' ? 'text-red-700' :
    highlight === 'green' ? 'text-emerald-700' :
    'text-gray-900';
  return (
    <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm">
      <div className="text-xs text-gray-500 uppercase tracking-wide">{label}</div>
      <div className={`text-xl font-bold mt-1 ${colorCls}`}>{value}</div>
    </div>
  );
}
