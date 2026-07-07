'use client';

// Inventory Adjustment detail — read-only.

import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Loader2, Scale, FileText } from 'lucide-react';

interface AdjustmentHeader {
  id: number;
  adjustment_number: string;
  adjustment_date: string;
  location_id: number;
  location_name: string | null;
  location_code: string | null;
  reason: string;
  memo: string | null;
  line_count: number;
  total_cost_impact: number;
  inventory_account_name: string | null;
  variance_account_name: string | null;
  status: string;
  posted_at: string | null;
  created_by: string | null;
  journal_entry_id: number | null;
  journal_entry_number: string | null;
}

interface AdjustmentLine {
  id: number;
  line_number: number;
  item_id: number;
  item_number: string | null;
  item_name: string | null;
  item_number_snap: string | null;
  item_name_snap: string | null;
  qty_delta: number;
  unit_cost: number;
  extended_cost: number;
  memo: string | null;
}

const REASON_LABELS: Record<string, string> = {
  shrinkage: 'Shrinkage',
  found: 'Found',
  write_off: 'Write-off',
  count_variance: 'Count variance',
  damage: 'Damage',
  other: 'Other',
};

const formatMoney = (n: number | null) =>
  n == null ? '—' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n));

export default function InventoryAdjustmentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: idStr } = use(params);
  const id = parseInt(idStr, 10);

  const [header, setHeader] = useState<AdjustmentHeader | null>(null);
  const [lines, setLines] = useState<AdjustmentLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/erp/inventory/adjustments/${id}`);
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Failed to load');
        }
        const data = await res.json();
        if (cancelled) return;
        setHeader(data.adjustment);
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
        <span className="text-sm">Loading adjustment…</span>
      </div>
    );
  }
  if (!header) {
    return (
      <div className="max-w-3xl mx-auto p-8 text-center">
        <p className="text-red-600">{error || 'Adjustment not found.'}</p>
        <Link href="/admin/inventory/adjustments" className="text-sm text-amber-700 hover:underline mt-4 inline-block">
          ← Back to adjustments
        </Link>
      </div>
    );
  }

  const netImpact = Number(header.total_cost_impact);

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div>
        <Link href="/admin/inventory/adjustments" className="text-sm text-gray-500 hover:text-gray-700 inline-flex items-center gap-1 mb-2">
          <ArrowLeft className="w-3.5 h-3.5" /> Back to adjustments
        </Link>
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
          <Scale className="w-6 h-6 text-amber-600" />
          {header.adjustment_number}
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-700 border border-amber-200">
            {REASON_LABELS[header.reason] ?? header.reason}
          </span>
        </h1>
        <p className="text-sm text-gray-500 mt-1">
          {header.location_name ?? '—'}
          {' • '}{new Date(header.adjustment_date).toLocaleDateString()}
          {header.posted_at && <> • Posted {new Date(header.posted_at).toLocaleString()}</>}
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card label="Lines" value={String(header.line_count)} />
        <Card label="Net cost impact" value={formatMoney(netImpact)} highlight={netImpact < 0 ? 'red' : 'green'} />
        <Card label="Status" value={header.status} />
      </div>

      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-100">
          <h3 className="text-sm font-semibold text-gray-700">Line items</h3>
        </div>
        <table className="min-w-full text-sm">
          <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
            <tr>
              <th className="px-4 py-3 text-left font-semibold w-8">#</th>
              <th className="px-4 py-3 text-left font-semibold">Item</th>
              <th className="px-4 py-3 text-right font-semibold">Qty delta</th>
              <th className="px-4 py-3 text-right font-semibold">Unit cost</th>
              <th className="px-4 py-3 text-right font-semibold">Extended</th>
              <th className="px-4 py-3 text-left font-semibold">Memo</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {lines.map((l) => {
              const qty = Number(l.qty_delta);
              const ext = Number(l.extended_cost);
              return (
                <tr key={l.id}>
                  <td className="px-4 py-3 text-xs text-gray-400">{l.line_number}</td>
                  <td className="px-4 py-3">
                    {l.item_number_snap && <div className="font-mono text-xs text-gray-500">{l.item_number_snap}</div>}
                    <div className="text-sm text-gray-900">{l.item_name_snap ?? l.item_name ?? '—'}</div>
                  </td>
                  <td className={`px-4 py-3 text-right font-mono text-xs ${qty < 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                    {qty > 0 ? '+' : ''}{qty}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs">{formatMoney(l.unit_cost)}</td>
                  <td className={`px-4 py-3 text-right font-mono text-xs font-semibold ${ext < 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                    {formatMoney(ext)}
                  </td>
                  <td className="px-4 py-3 text-xs text-gray-500">{l.memo ?? '—'}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot className="bg-gray-50">
            <tr>
              <td colSpan={4} className="px-4 py-3 text-right text-xs font-semibold text-gray-600 uppercase">
                Total
              </td>
              <td className={`px-4 py-3 text-right font-mono font-bold ${netImpact < 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                {formatMoney(netImpact)}
              </td>
              <td></td>
            </tr>
          </tfoot>
        </table>
      </div>

      {header.journal_entry_id && (
        <Link
          href={`/admin/journal-entries/${header.journal_entry_id}`}
          className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm flex items-center gap-3 hover:bg-gray-50"
        >
          <FileText className="w-5 h-5 text-blue-600" />
          <div className="flex-1">
            <div className="text-sm font-semibold text-gray-900">Journal Entry {header.journal_entry_number}</div>
            <p className="text-xs text-gray-500">
              {header.inventory_account_name && <>Inventory: {header.inventory_account_name}</>}
              {header.variance_account_name && <> • Variance: {header.variance_account_name}</>}
            </p>
          </div>
        </Link>
      )}

      {header.memo && (
        <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
          <h3 className="text-xs uppercase tracking-wide text-gray-500 font-semibold mb-2">Memo</h3>
          <p className="text-sm text-gray-700 whitespace-pre-wrap">{header.memo}</p>
        </div>
      )}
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
