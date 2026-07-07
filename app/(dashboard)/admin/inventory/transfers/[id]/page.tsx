'use client';

// Inventory Transfer detail — read-only.

import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, Loader2, Warehouse } from 'lucide-react';

interface TransferHeader {
  id: number;
  transfer_number: string;
  transfer_date: string;
  from_location_id: number;
  from_location_name: string | null;
  from_location_code: string | null;
  to_location_id: number;
  to_location_name: string | null;
  to_location_code: string | null;
  memo: string | null;
  reference_number: string | null;
  line_count: number;
  total_cost: number;
  status: string;
  posted_at: string | null;
  created_by: string | null;
}

interface TransferLine {
  id: number;
  line_number: number;
  item_id: number;
  item_number: string | null;
  item_name: string | null;
  item_number_snap: string | null;
  item_name_snap: string | null;
  qty: number;
  unit_cost: number;
  extended_cost: number;
  memo: string | null;
}

const formatMoney = (n: number | null) =>
  n == null ? '—' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n));

export default function InventoryTransferDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: idStr } = use(params);
  const id = parseInt(idStr, 10);

  const [header, setHeader] = useState<TransferHeader | null>(null);
  const [lines, setLines] = useState<TransferLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/erp/inventory/transfers/${id}`);
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Failed to load');
        }
        const data = await res.json();
        if (cancelled) return;
        setHeader(data.transfer);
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
        <span className="text-sm">Loading transfer…</span>
      </div>
    );
  }
  if (!header) {
    return (
      <div className="max-w-3xl mx-auto p-8 text-center">
        <p className="text-red-600">{error || 'Transfer not found.'}</p>
        <Link href="/admin/inventory/transfers" className="text-sm text-indigo-700 hover:underline mt-4 inline-block">
          ← Back to transfers
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div>
        <Link href="/admin/inventory/transfers" className="text-sm text-gray-500 hover:text-gray-700 inline-flex items-center gap-1 mb-2">
          <ArrowLeft className="w-3.5 h-3.5" /> Back to transfers
        </Link>
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
          <Warehouse className="w-6 h-6 text-indigo-600" />
          {header.transfer_number}
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-100 text-indigo-700 border border-indigo-200">
            {header.status}
          </span>
        </h1>
        <p className="text-sm text-gray-500 mt-1">
          {new Date(header.transfer_date).toLocaleDateString()}
          {header.posted_at && <> • Posted {new Date(header.posted_at).toLocaleString()}</>}
          {header.reference_number && <> • Ref <span className="font-mono">{header.reference_number}</span></>}
        </p>
      </div>

      {/* Route card */}
      <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
        <div className="flex items-center justify-center gap-6">
          <div className="text-center">
            <div className="text-[10px] uppercase text-gray-400 tracking-wide font-semibold">From</div>
            <div className="text-lg font-bold text-gray-900 mt-1">{header.from_location_name ?? '—'}</div>
            {header.from_location_code && <div className="text-xs text-gray-500 mt-0.5">{header.from_location_code}</div>}
          </div>
          <ArrowRight className="w-6 h-6 text-gray-400" />
          <div className="text-center">
            <div className="text-[10px] uppercase text-gray-400 tracking-wide font-semibold">To</div>
            <div className="text-lg font-bold text-gray-900 mt-1">{header.to_location_name ?? '—'}</div>
            {header.to_location_code && <div className="text-xs text-gray-500 mt-0.5">{header.to_location_code}</div>}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Card label="Lines" value={String(header.line_count)} />
        <Card label="Total value moved" value={formatMoney(header.total_cost)} highlight />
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
              <th className="px-4 py-3 text-right font-semibold">Qty</th>
              <th className="px-4 py-3 text-right font-semibold">Unit cost</th>
              <th className="px-4 py-3 text-right font-semibold">Extended</th>
              <th className="px-4 py-3 text-left font-semibold">Memo</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {lines.map((l) => (
              <tr key={l.id}>
                <td className="px-4 py-3 text-xs text-gray-400">{l.line_number}</td>
                <td className="px-4 py-3">
                  {l.item_number_snap && <div className="font-mono text-xs text-gray-500">{l.item_number_snap}</div>}
                  <div className="text-sm text-gray-900">{l.item_name_snap ?? l.item_name ?? '—'}</div>
                </td>
                <td className="px-4 py-3 text-right font-mono text-xs">{Number(l.qty)}</td>
                <td className="px-4 py-3 text-right font-mono text-xs">{formatMoney(l.unit_cost)}</td>
                <td className="px-4 py-3 text-right font-mono text-xs font-semibold">{formatMoney(l.extended_cost)}</td>
                <td className="px-4 py-3 text-xs text-gray-500">{l.memo ?? '—'}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="bg-gray-50">
            <tr>
              <td colSpan={4} className="px-4 py-3 text-right text-xs font-semibold text-gray-600 uppercase">
                Total
              </td>
              <td className="px-4 py-3 text-right font-mono font-bold text-indigo-700">
                {formatMoney(header.total_cost)}
              </td>
              <td></td>
            </tr>
          </tfoot>
        </table>
      </div>

      {header.memo && (
        <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
          <h3 className="text-xs uppercase tracking-wide text-gray-500 font-semibold mb-2">Memo</h3>
          <p className="text-sm text-gray-700 whitespace-pre-wrap">{header.memo}</p>
        </div>
      )}
    </div>
  );
}

function Card({ label, value, highlight = false }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className={`bg-white border rounded-2xl p-4 ${highlight ? 'border-indigo-300 shadow-sm' : 'border-gray-200'}`}>
      <div className="text-xs text-gray-500 uppercase tracking-wide">{label}</div>
      <div className={`text-xl font-bold mt-1 ${highlight ? 'text-indigo-700' : 'text-gray-900'}`}>{value}</div>
    </div>
  );
}
