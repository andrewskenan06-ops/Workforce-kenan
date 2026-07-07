'use client';

// Inventory item drill-down — per-item movement history + running on-hand.
//
// Loads:
//   1. Item record (name, number, UOM, default cost)
//   2. On-hand summary across locations for this item
//   3. Full movement history (most recent first) with source links
//
// Used to answer "where did on-hand X come from?" by clicking through
// from /admin/inventory/on-hand.

import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft, Loader2, Package, ExternalLink, ArrowDownCircle, ArrowUpCircle, RotateCcw,
} from 'lucide-react';

interface ItemRow {
  id: number;
  item_number: string;
  name: string;
  category: string | null;
  sales_uom: string | null;
  default_cost: number | null;
  is_active: boolean;
}

interface OnHandSummary {
  location_id: number | null;
  location_code: string | null;
  location_name: string | null;
  on_hand_qty: number;
  on_hand_value: number;
  avg_unit_cost: number;
  movement_count: number;
  last_movement_at: string | null;
}

interface MovementRow {
  id: number;
  location_id: number | null;
  location_code: string | null;
  movement_date: string;
  movement_type: string;
  source_type: string | null;
  source_id: number | null;
  source_line_id: number | null;
  qty: number;
  unit_cost: number | null;
  extended_cost: number | null;
  memo: string | null;
  created_by: string | null;
  created_at: string;
}

const SOURCE_LINK: Record<string, string> = {
  item_receipt: '/admin/item-receipts',
  item_receipt_void: '/admin/item-receipts',
  vendor_bill: '/admin/vendor-bills',
  bill_payment: '/admin/bill-payments',
};

const MOVEMENT_STYLES: Record<string, { label: string; cls: string; Icon: React.ComponentType<{ className?: string }> }> = {
  receipt:          { label: 'Receipt',          cls: 'bg-emerald-100 text-emerald-700', Icon: ArrowDownCircle },
  fulfillment:      { label: 'Fulfillment',      cls: 'bg-orange-100 text-orange-700',   Icon: ArrowUpCircle },
  adjustment:       { label: 'Adjustment',       cls: 'bg-amber-100 text-amber-700',     Icon: RotateCcw },
  transfer_in:      { label: 'Transfer in',      cls: 'bg-blue-100 text-blue-700',       Icon: ArrowDownCircle },
  transfer_out:     { label: 'Transfer out',     cls: 'bg-indigo-100 text-indigo-700',   Icon: ArrowUpCircle },
  build:            { label: 'Build',            cls: 'bg-purple-100 text-purple-700',   Icon: ArrowDownCircle },
  unbuild:          { label: 'Unbuild',          cls: 'bg-slate-100 text-slate-700',     Icon: ArrowUpCircle },
};

const formatQty = (n: number | null) =>
  n == null ? '—' : new Intl.NumberFormat('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 4 }).format(Number(n));

const formatMoney = (n: number | null) =>
  n == null ? '—' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n));

const formatDate = (d: string | null) => {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

export default function InventoryItemDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: idStr } = use(params);
  const id = parseInt(idStr, 10);

  const [item, setItem] = useState<ItemRow | null>(null);
  const [onHand, setOnHand] = useState<OnHandSummary[]>([]);
  const [movements, setMovements] = useState<MovementRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [itemsRes, ohRes, movRes] = await Promise.all([
          fetch('/api/erp/items?limit=2000'),
          fetch(`/api/erp/inventory/on-hand?item_id=${id}&include_zero=1`),
          fetch(`/api/erp/inventory/movements?item_id=${id}&limit=500`),
        ]);
        if (cancelled) return;

        const itemsData = itemsRes.ok ? await itemsRes.json() : { items: [] };
        const found = (itemsData.items ?? []).find((i: ItemRow) => i.id === id);
        setItem(found ?? null);

        const ohData = ohRes.ok ? await ohRes.json() : { on_hand: [] };
        setOnHand(ohData.on_hand ?? []);

        const movData = movRes.ok ? await movRes.json() : { movements: [] };
        setMovements(movData.movements ?? []);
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
        <span className="text-sm">Loading item…</span>
      </div>
    );
  }

  if (!item) {
    return (
      <div className="max-w-3xl mx-auto p-8 text-center">
        <p className="text-red-600">{error || 'Item not found.'}</p>
        <Link href="/admin/inventory/on-hand" className="text-sm text-teal-700 hover:underline mt-4 inline-block">
          ← Back to on-hand
        </Link>
      </div>
    );
  }

  const totalQty = onHand.reduce((s, r) => s + Number(r.on_hand_qty), 0);
  const totalValue = onHand.reduce((s, r) => s + Number(r.on_hand_value), 0);
  const avgCost = totalQty > 0 ? totalValue / totalQty : 0;

  // Running total calculation — movements come newest first, so we
  // compute running forward from the oldest (bottom of the array).
  const reversed = [...movements].reverse();
  const runningByMovementId = new Map<number, number>();
  let running = 0;
  for (const m of reversed) {
    running += Number(m.qty);
    runningByMovementId.set(m.id, running);
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div>
        <Link href="/admin/inventory/on-hand" className="text-sm text-gray-500 hover:text-gray-700 inline-flex items-center gap-1 mb-2">
          <ArrowLeft className="w-3.5 h-3.5" /> Back to on-hand
        </Link>
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
          <Package className="w-6 h-6 text-emerald-600" />
          <span className="font-mono text-gray-500 text-base">{item.item_number}</span>
          <span>{item.name}</span>
        </h1>
        <p className="text-sm text-gray-500 mt-1">
          {item.category && <>Category: {item.category} • </>}
          Sales UOM: {item.sales_uom ?? '—'}
          {item.default_cost != null && <> • Default cost: {formatMoney(item.default_cost)}</>}
        </p>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <Card label="On-hand qty" value={formatQty(totalQty)} highlight />
        <Card label="On-hand value" value={formatMoney(totalValue)} highlight />
        <Card label="Avg unit cost" value={formatMoney(avgCost)} />
        <Card label="Movements" value={String(movements.length)} />
      </div>

      {/* Per-location summary */}
      {onHand.length > 0 && (
        <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-100">
            <h3 className="text-sm font-semibold text-gray-700">By location</h3>
          </div>
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
              <tr>
                <th className="px-4 py-2 text-left font-semibold">Location</th>
                <th className="px-4 py-2 text-right font-semibold">Qty</th>
                <th className="px-4 py-2 text-right font-semibold">Value</th>
                <th className="px-4 py-2 text-right font-semibold">Avg cost</th>
                <th className="px-4 py-2 text-right font-semibold">Moves</th>
                <th className="px-4 py-2 text-right font-semibold">Last</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {onHand.map((r, i) => (
                <tr key={`${r.location_id ?? 'none'}-${i}`}>
                  <td className="px-4 py-2 text-gray-900">
                    {r.location_code ? <span className="font-mono text-xs text-gray-500 mr-2">{r.location_code}</span> : null}
                    {r.location_name ?? <span className="text-gray-400">— no location —</span>}
                  </td>
                  <td className="px-4 py-2 text-right font-mono text-sm">{formatQty(r.on_hand_qty)}</td>
                  <td className="px-4 py-2 text-right font-mono text-sm">{formatMoney(r.on_hand_value)}</td>
                  <td className="px-4 py-2 text-right font-mono text-xs text-gray-500">{formatMoney(r.avg_unit_cost)}</td>
                  <td className="px-4 py-2 text-right text-xs text-gray-500">{r.movement_count}</td>
                  <td className="px-4 py-2 text-right text-xs text-gray-500">
                    {r.last_movement_at ? new Date(r.last_movement_at).toLocaleDateString() : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Movement history */}
      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-100">
          <h3 className="text-sm font-semibold text-gray-700">Movement history</h3>
        </div>
        {movements.length === 0 ? (
          <div className="p-12 text-center text-gray-400 text-sm">
            No movements yet for this item.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold">Date</th>
                  <th className="px-3 py-2 text-left font-semibold">Type</th>
                  <th className="px-3 py-2 text-left font-semibold">Source</th>
                  <th className="px-3 py-2 text-left font-semibold">Location</th>
                  <th className="px-3 py-2 text-right font-semibold">Qty</th>
                  <th className="px-3 py-2 text-right font-semibold">Unit cost</th>
                  <th className="px-3 py-2 text-right font-semibold">Ext cost</th>
                  <th className="px-3 py-2 text-right font-semibold">Running qty</th>
                  <th className="px-3 py-2 text-left font-semibold">Memo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {movements.map((m) => {
                  const style = MOVEMENT_STYLES[m.movement_type] ?? MOVEMENT_STYLES.adjustment;
                  const Icon = style.Icon;
                  const qty = Number(m.qty);
                  const srcPath = m.source_type ? SOURCE_LINK[m.source_type] : null;
                  return (
                    <tr key={m.id} className="hover:bg-gray-50/50">
                      <td className="px-3 py-2 text-xs text-gray-500 whitespace-nowrap">{formatDate(m.movement_date)}</td>
                      <td className="px-3 py-2">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${style.cls}`}>
                          <Icon className="w-3 h-3" />
                          {style.label}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        {srcPath && m.source_id ? (
                          <Link href={`${srcPath}/${m.source_id}`} className="text-xs text-teal-700 hover:underline inline-flex items-center gap-1">
                            {m.source_type} #{m.source_id}
                            <ExternalLink className="w-3 h-3" />
                          </Link>
                        ) : (
                          <span className="text-xs text-gray-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-xs text-gray-500">{m.location_code ?? '—'}</td>
                      <td className={`px-3 py-2 text-right font-mono text-xs ${qty > 0 ? 'text-emerald-700' : qty < 0 ? 'text-red-700' : 'text-gray-400'}`}>
                        {qty > 0 ? '+' : ''}{formatQty(qty)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-xs text-gray-500">{formatMoney(m.unit_cost)}</td>
                      <td className="px-3 py-2 text-right font-mono text-xs text-gray-700">{formatMoney(m.extended_cost)}</td>
                      <td className="px-3 py-2 text-right font-mono text-xs font-semibold text-gray-900">
                        {formatQty(runningByMovementId.get(m.id) ?? 0)}
                      </td>
                      <td className="px-3 py-2 text-xs text-gray-500 max-w-xs truncate">{m.memo ?? '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function Card({ label, value, highlight = false }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className={`bg-white border rounded-2xl p-4 ${highlight ? 'border-emerald-300 shadow-sm' : 'border-gray-200'}`}>
      <div className="text-xs text-gray-500 uppercase tracking-wide">{label}</div>
      <div className={`text-xl font-bold mt-1 ${highlight ? 'text-emerald-700' : 'text-gray-900'}`}>{value}</div>
    </div>
  );
}
