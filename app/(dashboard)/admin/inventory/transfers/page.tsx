'use client';

// Inventory Transfers — list view.

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Plus, RefreshCw, Warehouse } from 'lucide-react';

interface TransferRow {
  id: number;
  transfer_number: string;
  transfer_date: string;
  from_location_id: number;
  from_location_name: string | null;
  to_location_id: number;
  to_location_name: string | null;
  line_count: number;
  total_cost: number;
  status: string;
  reference_number: string | null;
}

const formatMoney = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n));
const formatDate = (d: string | null) =>
  d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';

export default function InventoryTransfersPage() {
  const [rows, setRows] = useState<TransferRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchRows = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/erp/inventory/transfers?limit=500');
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to load');
      }
      const data = await res.json();
      setRows(data.transfers ?? []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchRows();
  }, [fetchRows]);

  const totalValue = rows.reduce((sum, r) => sum + Number(r.total_cost || 0), 0);
  const totalLines = rows.reduce((sum, r) => sum + r.line_count, 0);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
            <Warehouse className="w-6 h-6 text-indigo-600" />
            Inventory Transfers
          </h1>
          <p className="text-sm text-gray-500 mt-1">Move stock between locations at weighted-average cost.</p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={fetchRows}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-gray-600 hover:bg-gray-100"
          >
            <RefreshCw className="w-4 h-4" /> Refresh
          </button>
          <Link
            href="/admin/inventory/transfers/new"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-semibold shadow-sm hover:bg-indigo-700"
          >
            <Plus className="w-4 h-4" /> New Transfer
          </Link>
        </div>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card label="Transfers" value={String(rows.length)} />
        <Card label="Lines moved" value={String(totalLines)} />
        <Card label="Total value" value={formatMoney(totalValue)} />
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-700">{error}</div>
      )}

      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-12 text-center text-gray-400 text-sm">Loading…</div>
        ) : rows.length === 0 ? (
          <div className="p-12 text-center text-gray-400 text-sm">No transfers yet.</div>
        ) : (
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">#</th>
                <th className="px-4 py-3 text-left font-semibold">Date</th>
                <th className="px-4 py-3 text-left font-semibold">From → To</th>
                <th className="px-4 py-3 text-right font-semibold">Lines</th>
                <th className="px-4 py-3 text-right font-semibold">Value</th>
                <th className="px-4 py-3 text-left font-semibold">Ref</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rows.map((r) => (
                <tr key={r.id} className="hover:bg-indigo-50">
                  <td className="px-4 py-3">
                    <Link href={`/admin/inventory/transfers/${r.id}`} className="font-mono text-xs text-indigo-700 hover:underline">
                      {r.transfer_number}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-xs text-gray-500">{formatDate(r.transfer_date)}</td>
                  <td className="px-4 py-3 text-sm text-gray-900">
                    <div className="flex items-center gap-2">
                      <span>{r.from_location_name ?? '—'}</span>
                      <ArrowRight className="w-3.5 h-3.5 text-gray-400" />
                      <span className="font-semibold">{r.to_location_name ?? '—'}</span>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-right text-xs text-gray-500">{r.line_count}</td>
                  <td className="px-4 py-3 text-right font-mono font-semibold">{formatMoney(Number(r.total_cost))}</td>
                  <td className="px-4 py-3 text-xs text-gray-500">{r.reference_number ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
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
