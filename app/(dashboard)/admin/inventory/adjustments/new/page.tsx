'use client';

// New Inventory Adjustment — pick location, add line items, post.

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Check, AlertCircle, Plus, Trash2, Scale } from 'lucide-react';

interface ItemOption {
  id: number;
  item_number: string;
  name: string;
  default_cost: number | null;
}

interface LocationOption {
  id: number;
  code: string;
  name: string;
}

interface LineDraft {
  id: string;
  item_id: string;
  qty_delta: string;
  unit_cost: string;
  memo: string;
}

const REASONS = [
  { value: 'count_variance', label: 'Count variance' },
  { value: 'shrinkage',      label: 'Shrinkage' },
  { value: 'found',          label: 'Found (discovered inventory)' },
  { value: 'write_off',      label: 'Write-off' },
  { value: 'damage',         label: 'Damage' },
  { value: 'other',          label: 'Other' },
];

const today = () => new Date().toISOString().slice(0, 10);
const randId = () => Math.random().toString(36).slice(2, 10);
const formatMoney = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n);

export default function NewInventoryAdjustmentPage() {
  const router = useRouter();

  const [items, setItems] = useState<ItemOption[]>([]);
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [loadingMasters, setLoadingMasters] = useState(true);

  const [adjustmentDate, setAdjustmentDate] = useState(today());
  const [locationId, setLocationId] = useState<string>('');
  const [reason, setReason] = useState('count_variance');
  const [memo, setMemo] = useState('');

  const [lines, setLines] = useState<LineDraft[]>([
    { id: randId(), item_id: '', qty_delta: '', unit_cost: '', memo: '' },
  ]);

  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [iRes, lRes] = await Promise.all([
          fetch('/api/erp/items?limit=5000'),
          fetch('/api/erp/locations?limit=500'),
        ]);
        if (cancelled) return;
        const iData = iRes.ok ? await iRes.json() : { items: [] };
        const lData = lRes.ok ? await lRes.json() : { locations: [] };
        const activeItems = (iData.items ?? [])
          .filter((i: { item_type?: string; is_active?: boolean }) => i.is_active !== false)
          .sort((a: ItemOption, b: ItemOption) => a.item_number.localeCompare(b.item_number));
        setItems(activeItems);
        const activeLocs = (lData.locations ?? []).filter((l: { is_active?: boolean }) => l.is_active !== false);
        setLocations(activeLocs);
        if (activeLocs.length === 1) setLocationId(String(activeLocs[0].id));
      } catch {
        if (!cancelled) setError('Failed to load items / locations');
      } finally {
        if (!cancelled) setLoadingMasters(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  function setLine(id: string, patch: Partial<LineDraft>) {
    setLines((ls) => ls.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  }
  function addLine() {
    setLines((ls) => [...ls, { id: randId(), item_id: '', qty_delta: '', unit_cost: '', memo: '' }]);
  }
  function removeLine(id: string) {
    setLines((ls) => (ls.length > 1 ? ls.filter((l) => l.id !== id) : ls));
  }

  const validLines = useMemo(
    () =>
      lines.filter((l) => {
        const qty = Number(l.qty_delta);
        return l.item_id && !Number.isNaN(qty) && qty !== 0;
      }),
    [lines]
  );

  const totalImpact = useMemo(() => {
    return validLines.reduce((sum, l) => {
      const qty = Number(l.qty_delta);
      const cost = Number(l.unit_cost) || 0;
      return sum + qty * cost;
    }, 0);
  }, [validLines]);

  async function handleSubmit() {
    setError('');
    if (!locationId) {
      setError('Pick a location');
      return;
    }
    if (validLines.length === 0) {
      setError('Add at least one line with a non-zero qty delta');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        adjustment_date: adjustmentDate,
        location_id: parseInt(locationId, 10),
        reason,
        memo: memo || null,
        lines: validLines.map((l) => ({
          item_id: parseInt(l.item_id, 10),
          qty_delta: Number(l.qty_delta),
          unit_cost: l.unit_cost ? Number(l.unit_cost) : undefined,
          memo: l.memo || null,
        })),
      };
      const res = await fetch('/api/erp/inventory/adjustments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Adjustment failed');
      router.push(`/admin/inventory/adjustments/${data.id}`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Adjustment failed');
      setSaving(false);
    }
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div>
        <Link href="/admin/inventory/adjustments" className="text-sm text-gray-500 hover:text-gray-700 inline-flex items-center gap-1 mb-2">
          <ArrowLeft className="w-3.5 h-3.5" /> Back to adjustments
        </Link>
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
          <Scale className="w-6 h-6 text-amber-600" /> New Inventory Adjustment
        </h1>
        <p className="text-sm text-gray-500 mt-1">Negative qty for shrinkage/damage, positive qty for found inventory. Posts immediately.</p>
      </div>

      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" /><span>{error}</span>
        </div>
      )}

      <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
        <h2 className="text-lg font-semibold text-gray-900 mb-5">Header</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Field label="Date" required>
            <input type="date" value={adjustmentDate} onChange={(e) => setAdjustmentDate(e.target.value)}
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-amber-500/20 focus:border-amber-400" />
          </Field>
          <Field label="Location" required>
            <select value={locationId} onChange={(e) => setLocationId(e.target.value)}
              disabled={loadingMasters}
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-amber-500/20 focus:border-amber-400">
              <option value="">{loadingMasters ? 'Loading…' : '— select —'}</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.code} — {l.name}</option>)}
            </select>
          </Field>
          <Field label="Reason" required>
            <select value={reason} onChange={(e) => setReason(e.target.value)}
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-amber-500/20 focus:border-amber-400">
              {REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </Field>
        </div>
      </div>

      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-gray-700">Lines</h3>
          <button onClick={addLine} className="inline-flex items-center gap-1 px-3 py-1.5 text-xs text-amber-700 bg-amber-50 rounded-lg hover:bg-amber-100">
            <Plus className="w-3.5 h-3.5" /> Add line
          </button>
        </div>
        <table className="min-w-full text-sm">
          <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
            <tr>
              <th className="px-3 py-2 text-left font-semibold w-1/3">Item</th>
              <th className="px-3 py-2 text-right font-semibold w-28">Qty delta</th>
              <th className="px-3 py-2 text-right font-semibold w-32">Unit cost</th>
              <th className="px-3 py-2 text-right font-semibold w-32">Extended</th>
              <th className="px-3 py-2 text-left font-semibold">Memo</th>
              <th className="px-3 py-2 w-10"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {lines.map((line) => {
              const item = items.find((i) => String(i.id) === line.item_id);
              const qty = Number(line.qty_delta) || 0;
              const cost = Number(line.unit_cost) || 0;
              const extended = qty * cost;
              const needsUnitCost = qty > 0;
              return (
                <tr key={line.id}>
                  <td className="px-3 py-2">
                    <select
                      value={line.item_id}
                      onChange={(e) => {
                        const newItem = items.find((i) => String(i.id) === e.target.value);
                        setLine(line.id, {
                          item_id: e.target.value,
                          // Pre-fill unit cost from default_cost if user hasn't entered one yet
                          unit_cost: line.unit_cost || (newItem?.default_cost ? String(newItem.default_cost) : ''),
                        });
                      }}
                      disabled={loadingMasters}
                      className="w-full px-2 py-1.5 border border-gray-200 rounded-lg text-xs"
                    >
                      <option value="">{loadingMasters ? 'Loading…' : '— select —'}</option>
                      {items.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.item_number} — {i.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-3 py-2">
                    <input
                      type="number" step="0.0001" value={line.qty_delta}
                      placeholder="-5 or 10"
                      onChange={(e) => setLine(line.id, { qty_delta: e.target.value })}
                      className="w-full px-2 py-1.5 border border-gray-200 rounded-lg text-xs text-right font-mono"
                    />
                  </td>
                  <td className="px-3 py-2">
                    <input
                      type="number" step="0.0001" value={line.unit_cost}
                      placeholder={qty < 0 ? 'wavg' : (item?.default_cost ? String(item.default_cost) : 'required')}
                      onChange={(e) => setLine(line.id, { unit_cost: e.target.value })}
                      className={`w-full px-2 py-1.5 border rounded-lg text-xs text-right font-mono ${needsUnitCost && !line.unit_cost ? 'border-amber-300 bg-amber-50' : 'border-gray-200'}`}
                    />
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-xs font-semibold">
                    {extended !== 0 ? (
                      <span className={extended < 0 ? 'text-red-700' : 'text-emerald-700'}>
                        {formatMoney(extended)}
                      </span>
                    ) : (
                      <span className="text-gray-400">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <input
                      type="text" value={line.memo}
                      onChange={(e) => setLine(line.id, { memo: e.target.value })}
                      className="w-full px-2 py-1.5 border border-gray-200 rounded-lg text-xs"
                    />
                  </td>
                  <td className="px-3 py-2">
                    <button onClick={() => removeLine(line.id)} disabled={lines.length === 1}
                      className="text-gray-400 hover:text-red-500 disabled:opacity-30">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot className="bg-gray-50">
            <tr>
              <td colSpan={3} className="px-3 py-2 text-right text-xs font-semibold text-gray-600 uppercase">
                Net cost impact
              </td>
              <td className={`px-3 py-2 text-right font-mono font-bold ${totalImpact < 0 ? 'text-red-700' : totalImpact > 0 ? 'text-emerald-700' : 'text-gray-500'}`}>
                {formatMoney(totalImpact)}
              </td>
              <td colSpan={2}></td>
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
        <label className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">Memo</label>
        <textarea value={memo} onChange={(e) => setMemo(e.target.value)} rows={2}
          placeholder="Context for why this adjustment is being made"
          className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-amber-500/20 focus:border-amber-400" />
      </div>

      <div className="flex gap-3">
        <button onClick={handleSubmit} disabled={saving || validLines.length === 0}
          className="px-5 py-2.5 text-sm text-white bg-amber-600 rounded-xl hover:bg-amber-700 disabled:opacity-50 flex items-center gap-2 shadow-sm">
          <Check className="w-4 h-4" /> {saving ? 'Posting…' : 'Post adjustment'}
        </button>
        <button type="button" onClick={() => router.push('/admin/inventory/adjustments')}
          className="px-5 py-2.5 text-sm text-gray-600 bg-gray-100 rounded-xl hover:bg-gray-200">
          Cancel
        </button>
      </div>
    </div>
  );
}

function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">
        {label}{required && <span className="text-red-500 ml-0.5">*</span>}
      </label>
      {children}
    </div>
  );
}
