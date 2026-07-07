'use client';

// Receive against PO — the heart of the receiving module.
//
// Flow:
//   1. User picks an approved (or partially_received) PO from a dropdown
//   2. PO lines load with qty_ordered / qty_received_to_date / remaining
//   3. User enters qty_received per line (defaults to remaining)
//   4. Optional: add landed cost rows (freight / fuel / duty / etc.)
//      with allocation method per row (default 'weight')
//   5. Submit → server creates receipt + posts JE + updates PO status
//
// Next.js 16 note: useSearchParams requires a Suspense boundary or it bails
// the static prerender. Default export wraps the inner component in Suspense.

import { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Plus, Trash2, Check, Loader2, AlertCircle, Truck } from 'lucide-react';

interface POOption {
  id: number;
  po_number: string;
  vendor_name: string | null;
  status: string;
}

interface POLineWithRemaining {
  id: number;
  line_number: number;
  item_id: number | null;
  item_number: string | null;
  item_name: string | null;
  description: string | null;
  qty_ordered: number;
  qty_received: number; // already received before this draft
  unit_cost: number;
}

interface VendorOption {
  id: number;
  name: string;
}

interface ReceiptLineDraft {
  po_line_id: number;
  item_id: number;
  item_number: string;
  item_name: string;
  qty_ordered: number;
  qty_received_prior: number;
  remaining: number;
  qty_received: string; // string for input handling
  unit_cost: string;
}

type AllocationMethod = 'weight' | 'qty' | 'value';

interface LandedCostDraft {
  cost_type: string;
  truck_type: string;
  vendor_id: number | null;
  amount: string;
  allocation_method: AllocationMethod;
  description: string;
}

const COST_TYPES = [
  { value: 'freight', label: 'Freight' },
  { value: 'fuel_surcharge', label: 'Fuel surcharge' },
  { value: 'duty', label: 'Duty / tariff' },
  { value: 'handling', label: 'Handling' },
  { value: 'broker', label: 'Broker fee' },
  { value: 'other', label: 'Other' },
];

const TRUCK_TYPES = [
  { value: '', label: '— none —' },
  { value: 'SA', label: 'SA — Single axle dump' },
  { value: 'TA', label: 'TA — Tandem axle dump' },
  { value: 'FB', label: 'FB — Flatbed' },
];

const ALLOCATION_METHODS: { value: AllocationMethod; label: string }[] = [
  { value: 'weight', label: 'By weight' },
  { value: 'qty',    label: 'By quantity' },
  { value: 'value',  label: 'By value' },
];

const today = () => new Date().toISOString().slice(0, 10);

const formatMoney = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n);

export default function NewItemReceiptPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-gray-500">Loading…</div>}>
      <NewItemReceiptInner />
    </Suspense>
  );
}

function NewItemReceiptInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialPoId = searchParams.get('po_id');

  const [pos, setPOs] = useState<POOption[]>([]);
  const [vendors, setVendors] = useState<VendorOption[]>([]);
  const [loadingPOs, setLoadingPOs] = useState(true);

  const [selectedPoId, setSelectedPoId] = useState<number | null>(
    initialPoId ? parseInt(initialPoId, 10) : null
  );
  const [poDetail, setPoDetail] = useState<{ vendor_name: string | null; status: string } | null>(null);
  const [loadingPoDetail, setLoadingPoDetail] = useState(false);

  const [lines, setLines] = useState<ReceiptLineDraft[]>([]);
  const [landedCosts, setLandedCosts] = useState<LandedCostDraft[]>([]);

  const [receiptDate, setReceiptDate] = useState(today());
  const [memo, setMemo] = useState('');

  const [error, setError] = useState('');
  const [warnings, setWarnings] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  // Load POs that are receivable + vendors (for landed cost vendor picker)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [poApproved, poPartial, vRes] = await Promise.all([
          fetch('/api/erp/purchase-orders?status=approved&limit=500'),
          fetch('/api/erp/purchase-orders?status=partially_received&limit=500'),
          fetch('/api/erp/vendors?limit=2000'),
        ]);
        if (cancelled) return;
        const a = poApproved.ok ? await poApproved.json() : { purchase_orders: [] };
        const p = poPartial.ok ? await poPartial.json() : { purchase_orders: [] };
        const v = vRes.ok ? await vRes.json() : { vendors: [] };
        const all: POOption[] = [...a.purchase_orders, ...p.purchase_orders];
        all.sort((x, y) => x.po_number.localeCompare(y.po_number));
        setPOs(all);
        setVendors(v.vendors ?? []);
      } catch {
        if (!cancelled) setError('Failed to load purchase orders');
      } finally {
        if (!cancelled) setLoadingPOs(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // When PO selected, load its lines and seed the receipt lines
  useEffect(() => {
    if (selectedPoId == null) {
      setLines([]);
      setPoDetail(null);
      return;
    }
    let cancelled = false;
    (async () => {
      setLoadingPoDetail(true);
      setError('');
      try {
        const res = await fetch(`/api/erp/purchase-orders/${selectedPoId}`);
        if (!res.ok) throw new Error('Failed to load PO');
        const data = await res.json();
        if (cancelled) return;
        const header = data.purchase_order;
        setPoDetail({ vendor_name: header.vendor_name, status: header.status });
        const poLines: POLineWithRemaining[] = data.lines ?? [];
        const seeded: ReceiptLineDraft[] = poLines
          .filter((l) => l.item_id != null) // skip non-item / description-only lines for now
          .map((l) => {
            const remaining = Math.max(0, Number(l.qty_ordered) - Number(l.qty_received));
            return {
              po_line_id: l.id,
              item_id: l.item_id!,
              item_number: l.item_number ?? '',
              item_name: l.item_name ?? l.description ?? '',
              qty_ordered: Number(l.qty_ordered),
              qty_received_prior: Number(l.qty_received),
              remaining,
              qty_received: remaining > 0 ? String(remaining) : '0',
              unit_cost: String(l.unit_cost),
            };
          });
        setLines(seeded);
      } catch (err: unknown) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load PO');
      } finally {
        if (!cancelled) setLoadingPoDetail(false);
      }
    })();
    return () => { cancelled = true; };
  }, [selectedPoId]);

  // Computed totals
  const totals = useMemo(() => {
    const totalItem = lines.reduce(
      (s, l) => s + (Number(l.qty_received) || 0) * (Number(l.unit_cost) || 0),
      0
    );
    const totalLanded = landedCosts.reduce((s, c) => s + (Number(c.amount) || 0), 0);
    return {
      totalItem,
      totalLanded,
      totalInventory: totalItem + totalLanded,
    };
  }, [lines, landedCosts]);

  function setLine(idx: number, patch: Partial<ReceiptLineDraft>) {
    setLines((ls) => ls.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  }

  function addLandedCost() {
    setLandedCosts((cs) => [
      ...cs,
      {
        cost_type: 'freight',
        truck_type: '',
        vendor_id: null,
        amount: '0',
        allocation_method: 'weight',
        description: '',
      },
    ]);
  }

  function setLandedCost(idx: number, patch: Partial<LandedCostDraft>) {
    setLandedCosts((cs) => cs.map((c, i) => (i === idx ? { ...c, ...patch } : c)));
  }

  function removeLandedCost(idx: number) {
    setLandedCosts((cs) => cs.filter((_, i) => i !== idx));
  }

  async function handleSubmit() {
    setError('');
    setWarnings([]);
    if (selectedPoId == null) {
      setError('Pick a purchase order first');
      return;
    }
    const validLines = lines.filter((l) => Number(l.qty_received) > 0);
    if (validLines.length === 0) {
      setError('At least one line must have qty_received > 0');
      return;
    }
    // Validate qty_received does not exceed remaining
    for (const line of validLines) {
      if (Number(line.qty_received) > line.remaining + 0.0001) {
        setError(`Line ${line.item_number}: qty_received ${line.qty_received} exceeds remaining ${line.remaining}`);
        return;
      }
    }

    setSaving(true);
    const payload = {
      po_id: selectedPoId,
      receipt_date: receiptDate,
      memo: memo || null,
      lines: validLines.map((l) => ({
        po_line_id: l.po_line_id,
        item_id: l.item_id,
        qty_received: Number(l.qty_received),
        unit_cost: Number(l.unit_cost),
      })),
      landed_costs: landedCosts
        .filter((c) => Number(c.amount) > 0)
        .map((c) => ({
          cost_type: c.cost_type,
          truck_type: c.truck_type || null,
          vendor_id: c.vendor_id,
          amount: Number(c.amount),
          allocation_method: c.allocation_method,
          description: c.description || null,
        })),
    };

    try {
      const res = await fetch('/api/erp/item-receipts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Receipt creation failed');
      if (data.warnings?.length) setWarnings(data.warnings);
      router.push(`/admin/item-receipts/${data.id}`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Receipt creation failed');
      setSaving(false);
    }
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div>
        <Link href="/admin/item-receipts" className="text-sm text-gray-500 hover:text-gray-700 inline-flex items-center gap-1 mb-2">
          <ArrowLeft className="w-3.5 h-3.5" /> Back to receipts
        </Link>
        <h1 className="text-2xl font-bold text-gray-900">Receive against PO</h1>
      </div>

      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {warnings.length > 0 && (
        <div className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">
          <div className="font-semibold mb-1">Warnings:</div>
          <ul className="list-disc ml-5 space-y-0.5">
            {warnings.map((w, i) => <li key={i}>{w}</li>)}
          </ul>
        </div>
      )}

      {/* PO picker + header */}
      <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
        <h2 className="text-lg font-semibold text-gray-900 mb-5">Receipt Header</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">
              Purchase order <span className="text-red-500">*</span>
            </label>
            <select
              value={selectedPoId ?? ''}
              onChange={(e) => setSelectedPoId(e.target.value ? parseInt(e.target.value, 10) : null)}
              disabled={loadingPOs}
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400"
            >
              <option value="">{loadingPOs ? 'Loading…' : '— select PO —'}</option>
              {pos.map((po) => (
                <option key={po.id} value={po.id}>
                  {po.po_number} — {po.vendor_name ?? 'unknown vendor'} ({po.status})
                </option>
              ))}
            </select>
            {poDetail && (
              <p className="text-xs text-gray-500 mt-1">
                Vendor: {poDetail.vendor_name ?? '—'} • Status: {poDetail.status}
              </p>
            )}
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">
              Receipt date
            </label>
            <input
              type="date" value={receiptDate}
              onChange={(e) => setReceiptDate(e.target.value)}
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400"
            />
          </div>
        </div>
      </div>

      {/* Lines */}
      {selectedPoId && (
        <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-100">
            <h3 className="text-sm font-semibold text-gray-700">Items received</h3>
          </div>
          {loadingPoDetail ? (
            <div className="p-12 text-center text-gray-400 flex flex-col items-center gap-2">
              <Loader2 className="w-6 h-6 animate-spin" />
              <span className="text-sm">Loading PO lines…</span>
            </div>
          ) : lines.length === 0 ? (
            <div className="p-12 text-center text-gray-400">
              No item lines on this PO (or all lines are description-only).
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
                  <tr>
                    <th className="px-3 py-2 text-left font-semibold">Item</th>
                    <th className="px-3 py-2 text-right font-semibold">Ordered</th>
                    <th className="px-3 py-2 text-right font-semibold">Already recv</th>
                    <th className="px-3 py-2 text-right font-semibold">Remaining</th>
                    <th className="px-3 py-2 text-right font-semibold w-28">Receive</th>
                    <th className="px-3 py-2 text-right font-semibold w-28">Unit cost</th>
                    <th className="px-3 py-2 text-right font-semibold w-28">Extended</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {lines.map((line, idx) => {
                    const ext = (Number(line.qty_received) || 0) * (Number(line.unit_cost) || 0);
                    const exceeds = Number(line.qty_received) > line.remaining + 0.0001;
                    return (
                      <tr key={line.po_line_id} className={exceeds ? 'bg-red-50/30' : ''}>
                        <td className="px-3 py-2">
                          <div className="font-mono text-xs text-gray-500">{line.item_number}</div>
                          <div className="text-xs text-gray-700">{line.item_name}</div>
                        </td>
                        <td className="px-3 py-2 text-right text-xs text-gray-500">{line.qty_ordered}</td>
                        <td className="px-3 py-2 text-right text-xs text-gray-500">{line.qty_received_prior}</td>
                        <td className="px-3 py-2 text-right text-xs text-gray-700 font-semibold">{line.remaining}</td>
                        <td className="px-3 py-2">
                          <input
                            type="number" step="0.0001" value={line.qty_received}
                            onChange={(e) => setLine(idx, { qty_received: e.target.value })}
                            className={`w-full px-2 py-1.5 border rounded-lg text-xs text-right ${
                              exceeds ? 'border-red-300 bg-red-50' : 'border-gray-200'
                            }`}
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="number" step="0.0001" value={line.unit_cost}
                            onChange={(e) => setLine(idx, { unit_cost: e.target.value })}
                            className="w-full px-2 py-1.5 border border-gray-200 rounded-lg text-xs text-right"
                          />
                        </td>
                        <td className="px-3 py-2 text-right text-xs font-mono text-gray-700">{formatMoney(ext)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Landed costs */}
      {selectedPoId && (
        <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Truck className="w-4 h-4 text-gray-400" />
              <h3 className="text-sm font-semibold text-gray-700">Landed costs (freight, fuel, duty…)</h3>
            </div>
            <button
              type="button" onClick={addLandedCost}
              className="px-3 py-1.5 text-xs text-teal-700 bg-teal-50 rounded-lg hover:bg-teal-100 flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" /> Add landed cost
            </button>
          </div>
          {landedCosts.length === 0 ? (
            <div className="p-8 text-center text-gray-400 text-sm">
              No landed costs. Item-only receipts post Inventory / GR-IR.
              <br />
              Add freight to capitalize it into inventory cost (Dr Inventory / Cr Landed Cost Accrual).
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
                  <tr>
                    <th className="px-3 py-2 text-left font-semibold">Type</th>
                    <th className="px-3 py-2 text-left font-semibold">Truck</th>
                    <th className="px-3 py-2 text-left font-semibold">Carrier vendor</th>
                    <th className="px-3 py-2 text-right font-semibold w-28">Amount</th>
                    <th className="px-3 py-2 text-left font-semibold">Allocate by</th>
                    <th className="px-3 py-2 text-left font-semibold">Note</th>
                    <th className="px-3 py-2 w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {landedCosts.map((cost, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-2">
                        <select
                          value={cost.cost_type}
                          onChange={(e) => setLandedCost(idx, { cost_type: e.target.value })}
                          className="w-full px-2 py-1.5 border border-gray-200 rounded-lg text-xs"
                        >
                          {COST_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                        </select>
                      </td>
                      <td className="px-3 py-2">
                        <select
                          value={cost.truck_type}
                          onChange={(e) => setLandedCost(idx, { truck_type: e.target.value })}
                          className="w-full px-2 py-1.5 border border-gray-200 rounded-lg text-xs"
                        >
                          {TRUCK_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                        </select>
                      </td>
                      <td className="px-3 py-2">
                        <select
                          value={cost.vendor_id ?? ''}
                          onChange={(e) => setLandedCost(idx, { vendor_id: e.target.value ? parseInt(e.target.value, 10) : null })}
                          className="w-full px-2 py-1.5 border border-gray-200 rounded-lg text-xs"
                        >
                          <option value="">— none —</option>
                          {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                        </select>
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="number" step="0.01" value={cost.amount}
                          onChange={(e) => setLandedCost(idx, { amount: e.target.value })}
                          className="w-full px-2 py-1.5 border border-gray-200 rounded-lg text-xs text-right"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <select
                          value={cost.allocation_method}
                          onChange={(e) => setLandedCost(idx, { allocation_method: e.target.value as AllocationMethod })}
                          className="w-full px-2 py-1.5 border border-gray-200 rounded-lg text-xs"
                        >
                          {ALLOCATION_METHODS.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
                        </select>
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="text" value={cost.description}
                          onChange={(e) => setLandedCost(idx, { description: e.target.value })}
                          placeholder="Optional"
                          className="w-full px-2 py-1.5 border border-gray-200 rounded-lg text-xs"
                        />
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button" onClick={() => removeLandedCost(idx)}
                          className="p-1 text-gray-300 hover:text-red-500 hover:bg-red-50 rounded"
                          title="Remove"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Totals + memo + save */}
      {selectedPoId && lines.length > 0 && (
        <>
          <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
            <div className="flex justify-end">
              <div className="w-full max-w-xs space-y-2 text-sm">
                <Row label="Item cost" value={formatMoney(totals.totalItem)} />
                <Row label="Landed cost" value={formatMoney(totals.totalLanded)} />
                <div className="border-t border-gray-200 pt-2">
                  <Row
                    label={<span className="font-semibold text-gray-900">Inventory cost (capitalized)</span>}
                    value={<span className="font-bold text-lg">{formatMoney(totals.totalInventory)}</span>}
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
            <label className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">Memo</label>
            <textarea
              value={memo} onChange={(e) => setMemo(e.target.value)} rows={2}
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400"
            />
          </div>

          <div className="flex gap-3">
            <button
              onClick={handleSubmit} disabled={saving}
              className="px-5 py-2.5 text-sm text-white bg-teal-600 rounded-xl hover:bg-teal-700 disabled:opacity-50 flex items-center gap-2 shadow-sm"
            >
              <Check className="w-4 h-4" /> {saving ? 'Posting…' : 'Post receipt'}
            </button>
            <button
              type="button"
              onClick={() => router.push('/admin/item-receipts')}
              className="px-5 py-2.5 text-sm text-gray-600 bg-gray-100 rounded-xl hover:bg-gray-200"
            >
              Cancel
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function Row({ label, value }: { label: React.ReactNode; value: React.ReactNode }) {
  return (
    <div className="flex justify-between items-center">
      <span className="text-gray-500">{label}</span>
      <span className="font-mono text-gray-900">{value}</span>
    </div>
  );
}
