'use client';

// New Inventory Transfer — pick from/to locations, add items, post.

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight, Check, AlertCircle, Plus, Trash2, Warehouse } from 'lucide-react';

interface ItemOption {
  id: number;
  item_number: string;
  name: string;
}

interface LocationOption {
  id: number;
  code: string;
  name: string;
}

interface LineDraft {
  id: string;
  item_id: string;
  qty: string;
  memo: string;
}

const today = () => new Date().toISOString().slice(0, 10);
const randId = () => Math.random().toString(36).slice(2, 10);

export default function NewInventoryTransferPage() {
  const router = useRouter();

  const [items, setItems] = useState<ItemOption[]>([]);
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [loadingMasters, setLoadingMasters] = useState(true);

  const [transferDate, setTransferDate] = useState(today());
  const [fromLocationId, setFromLocationId] = useState<string>('');
  const [toLocationId, setToLocationId] = useState<string>('');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [memo, setMemo] = useState('');

  const [lines, setLines] = useState<LineDraft[]>([
    { id: randId(), item_id: '', qty: '', memo: '' },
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
          .filter((i: { is_active?: boolean }) => i.is_active !== false)
          .sort((a: ItemOption, b: ItemOption) => a.item_number.localeCompare(b.item_number));
        setItems(activeItems);
        const activeLocs = (lData.locations ?? []).filter((l: { is_active?: boolean }) => l.is_active !== false);
        setLocations(activeLocs);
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
    setLines((ls) => [...ls, { id: randId(), item_id: '', qty: '', memo: '' }]);
  }
  function removeLine(id: string) {
    setLines((ls) => (ls.length > 1 ? ls.filter((l) => l.id !== id) : ls));
  }

  const validLines = useMemo(
    () =>
      lines.filter((l) => {
        const qty = Number(l.qty);
        return l.item_id && !Number.isNaN(qty) && qty > 0;
      }),
    [lines]
  );

  async function handleSubmit() {
    setError('');
    if (!fromLocationId) { setError('Pick a source location'); return; }
    if (!toLocationId)   { setError('Pick a destination location'); return; }
    if (fromLocationId === toLocationId) { setError('Source and destination must differ'); return; }
    if (validLines.length === 0) { setError('Add at least one line with qty > 0'); return; }

    setSaving(true);
    try {
      const payload = {
        transfer_date: transferDate,
        from_location_id: parseInt(fromLocationId, 10),
        to_location_id: parseInt(toLocationId, 10),
        reference_number: referenceNumber || null,
        memo: memo || null,
        lines: validLines.map((l) => ({
          item_id: parseInt(l.item_id, 10),
          qty: Number(l.qty),
          memo: l.memo || null,
        })),
      };
      const res = await fetch('/api/erp/inventory/transfers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Transfer failed');
      router.push(`/admin/inventory/transfers/${data.id}`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Transfer failed');
      setSaving(false);
    }
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div>
        <Link href="/admin/inventory/transfers" className="text-sm text-gray-500 hover:text-gray-700 inline-flex items-center gap-1 mb-2">
          <ArrowLeft className="w-3.5 h-3.5" /> Back to transfers
        </Link>
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
          <Warehouse className="w-6 h-6 text-indigo-600" /> New Inventory Transfer
        </h1>
        <p className="text-sm text-gray-500 mt-1">Move stock from one location to another at its current weighted-average cost.</p>
      </div>

      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" /><span>{error}</span>
        </div>
      )}

      <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
        <h2 className="text-lg font-semibold text-gray-900 mb-5">Header</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Date" required>
            <input type="date" value={transferDate} onChange={(e) => setTransferDate(e.target.value)}
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400" />
          </Field>
          <Field label="Reference #">
            <input type="text" value={referenceNumber} onChange={(e) => setReferenceNumber(e.target.value)}
              placeholder="Truck run ID, BOL, etc."
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400" />
          </Field>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] gap-4 mt-4 items-end">
          <Field label="From location" required>
            <select value={fromLocationId} onChange={(e) => setFromLocationId(e.target.value)}
              disabled={loadingMasters}
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400">
              <option value="">{loadingMasters ? 'Loading…' : '— select —'}</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.code} — {l.name}</option>)}
            </select>
          </Field>
          <div className="pb-2 text-gray-400"><ArrowRight className="w-5 h-5" /></div>
          <Field label="To location" required>
            <select value={toLocationId} onChange={(e) => setToLocationId(e.target.value)}
              disabled={loadingMasters}
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400">
              <option value="">{loadingMasters ? 'Loading…' : '— select —'}</option>
              {locations.filter((l) => String(l.id) !== fromLocationId).map((l) => (
                <option key={l.id} value={l.id}>{l.code} — {l.name}</option>
              ))}
            </select>
          </Field>
        </div>
      </div>

      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-gray-700">Lines</h3>
          <button onClick={addLine} className="inline-flex items-center gap-1 px-3 py-1.5 text-xs text-indigo-700 bg-indigo-50 rounded-lg hover:bg-indigo-100">
            <Plus className="w-3.5 h-3.5" /> Add line
          </button>
        </div>
        <table className="min-w-full text-sm">
          <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
            <tr>
              <th className="px-3 py-2 text-left font-semibold w-1/2">Item</th>
              <th className="px-3 py-2 text-right font-semibold w-28">Qty</th>
              <th className="px-3 py-2 text-left font-semibold">Memo</th>
              <th className="px-3 py-2 w-10"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {lines.map((line) => (
              <tr key={line.id}>
                <td className="px-3 py-2">
                  <select value={line.item_id} onChange={(e) => setLine(line.id, { item_id: e.target.value })}
                    disabled={loadingMasters}
                    className="w-full px-2 py-1.5 border border-gray-200 rounded-lg text-xs">
                    <option value="">{loadingMasters ? 'Loading…' : '— select —'}</option>
                    {items.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.item_number} — {i.name}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="px-3 py-2">
                  <input type="number" step="0.0001" min="0" value={line.qty}
                    onChange={(e) => setLine(line.id, { qty: e.target.value })}
                    className="w-full px-2 py-1.5 border border-gray-200 rounded-lg text-xs text-right font-mono" />
                </td>
                <td className="px-3 py-2">
                  <input type="text" value={line.memo}
                    onChange={(e) => setLine(line.id, { memo: e.target.value })}
                    className="w-full px-2 py-1.5 border border-gray-200 rounded-lg text-xs" />
                </td>
                <td className="px-3 py-2">
                  <button onClick={() => removeLine(line.id)} disabled={lines.length === 1}
                    className="text-gray-400 hover:text-red-500 disabled:opacity-30">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
        <label className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">Memo</label>
        <textarea value={memo} onChange={(e) => setMemo(e.target.value)} rows={2}
          className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400" />
      </div>

      <div className="flex gap-3">
        <button onClick={handleSubmit} disabled={saving || validLines.length === 0 || !fromLocationId || !toLocationId}
          className="px-5 py-2.5 text-sm text-white bg-indigo-600 rounded-xl hover:bg-indigo-700 disabled:opacity-50 flex items-center gap-2 shadow-sm">
          <Check className="w-4 h-4" /> {saving ? 'Posting…' : 'Post transfer'}
        </button>
        <button type="button" onClick={() => router.push('/admin/inventory/transfers')}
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
