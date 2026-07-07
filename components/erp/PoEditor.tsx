'use client';

// Shared editor for Purchase Orders. Used by both /admin/purchase-orders/new
// (create mode) and /admin/purchase-orders/[id] (edit mode for drafts).
//
// In edit mode the parent passes `initial` (loaded from GET) and an `id`.
// Save uses POST in create mode, PUT in edit mode.

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, Trash2, Check, Loader2 } from 'lucide-react';

export interface VendorOption {
  id: number;
  vendor_number: string;
  name: string;
  payment_terms: string | null;
}

export interface LocationOption {
  id: number;
  code: string;
  name: string;
  is_default: boolean;
}

export interface ItemOption {
  id: number;
  item_number: string;
  name: string;
  default_cost: number | null;
  default_sales_price: number | null;
  sales_uom: string | null;
}

export interface PoLineDraft {
  id?: number; // present in edit mode
  item_id: number | null;
  description: string;
  qty_ordered: string; // form values are strings, parsed on save
  unit_cost: string;
  required_by_date: string;
  memo: string;
}

export interface PoFormState {
  vendor_id: number | null;
  ship_to_location_id: number | null;
  order_date: string;
  expected_date: string;
  payment_terms: string;
  freight_estimate: string;
  tax_total: string;
  memo: string;
  internal_notes: string;
  lines: PoLineDraft[];
}

export interface PoEditorProps {
  mode: 'create' | 'edit';
  poId?: number;
  initial?: PoFormState;
  poNumber?: string;
  status?: string;
}

const today = () => new Date().toISOString().slice(0, 10);

const EMPTY_LINE: PoLineDraft = {
  item_id: null,
  description: '',
  qty_ordered: '1',
  unit_cost: '0',
  required_by_date: '',
  memo: '',
};

const EMPTY_FORM: PoFormState = {
  vendor_id: null,
  ship_to_location_id: null,
  order_date: today(),
  expected_date: '',
  payment_terms: '',
  freight_estimate: '0',
  tax_total: '0',
  memo: '',
  internal_notes: '',
  lines: [{ ...EMPTY_LINE }],
};

const formatMoney = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n);

export function PoEditor({ mode, poId, initial, poNumber, status }: PoEditorProps) {
  const router = useRouter();

  const [vendors, setVendors] = useState<VendorOption[]>([]);
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [items, setItems] = useState<ItemOption[]>([]);
  const [loadingMasters, setLoadingMasters] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState<PoFormState>(initial ?? EMPTY_FORM);

  // Load masters once
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [vRes, lRes, iRes] = await Promise.all([
          fetch('/api/erp/vendors?limit=2000'),
          fetch('/api/erp/locations'),
          fetch('/api/erp/items?limit=2000'),
        ]);
        if (cancelled) return;
        const vData = vRes.ok ? await vRes.json() : { vendors: [] };
        const lData = lRes.ok ? await lRes.json() : { locations: [] };
        const iData = iRes.ok ? await iRes.json() : { items: [] };
        setVendors(vData.vendors ?? []);
        setLocations(lData.locations ?? []);
        setItems(iData.items ?? []);

        // In create mode, default ship-to to the tenant's default location
        if (mode === 'create' && !initial) {
          const def = (lData.locations ?? []).find((l: LocationOption) => l.is_default);
          if (def) {
            setForm((f) => ({ ...f, ship_to_location_id: def.id }));
          }
        }
      } catch {
        if (!cancelled) setError('Failed to load masters');
      } finally {
        if (!cancelled) setLoadingMasters(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mode, initial]);

  const itemsById = useMemo(() => {
    const map = new Map<number, ItemOption>();
    for (const it of items) map.set(it.id, it);
    return map;
  }, [items]);

  const subtotal = useMemo(
    () => form.lines.reduce((s, l) => s + (Number(l.qty_ordered) || 0) * (Number(l.unit_cost) || 0), 0),
    [form.lines]
  );
  const freight = Number(form.freight_estimate) || 0;
  const tax = Number(form.tax_total) || 0;
  const total = subtotal + freight + tax;

  const editable = mode === 'create' || status === 'draft';

  function setLine(idx: number, patch: Partial<PoLineDraft>) {
    setForm((f) => ({
      ...f,
      lines: f.lines.map((l, i) => (i === idx ? { ...l, ...patch } : l)),
    }));
  }

  function addLine() {
    setForm((f) => ({ ...f, lines: [...f.lines, { ...EMPTY_LINE }] }));
  }

  function removeLine(idx: number) {
    setForm((f) => ({
      ...f,
      lines: f.lines.length === 1 ? f.lines : f.lines.filter((_, i) => i !== idx),
    }));
  }

  function onItemPicked(idx: number, itemIdStr: string) {
    if (!itemIdStr) {
      setLine(idx, { item_id: null });
      return;
    }
    const itemId = parseInt(itemIdStr, 10);
    const item = itemsById.get(itemId);
    if (!item) return;
    const current = form.lines[idx];
    setLine(idx, {
      item_id: itemId,
      // Auto-fill description and unit_cost only if currently blank/zero
      description: current.description?.trim() ? current.description : item.name,
      unit_cost:
        Number(current.unit_cost) > 0
          ? current.unit_cost
          : item.default_cost != null
          ? String(item.default_cost)
          : current.unit_cost,
    });
  }

  function onVendorPicked(vendorIdStr: string) {
    const vendorId = vendorIdStr ? parseInt(vendorIdStr, 10) : null;
    const vendor = vendorId ? vendors.find((v) => v.id === vendorId) : null;
    setForm((f) => ({
      ...f,
      vendor_id: vendorId,
      payment_terms: f.payment_terms || vendor?.payment_terms || '',
    }));
  }

  async function handleSave() {
    setError('');
    if (!form.vendor_id) {
      setError('Vendor is required');
      return;
    }
    if (!form.order_date) {
      setError('Order date is required');
      return;
    }
    const validLines = form.lines.filter(
      (l) => Number(l.qty_ordered) > 0 && (l.item_id != null || l.description.trim() !== '')
    );
    if (validLines.length === 0) {
      setError('At least one line with qty > 0 and item or description is required');
      return;
    }

    setSaving(true);
    const payload = {
      vendor_id: form.vendor_id,
      ship_to_location_id: form.ship_to_location_id,
      order_date: form.order_date,
      expected_date: form.expected_date || null,
      payment_terms: form.payment_terms || null,
      freight_estimate: Number(form.freight_estimate) || 0,
      tax_total: Number(form.tax_total) || 0,
      memo: form.memo || null,
      internal_notes: form.internal_notes || null,
      lines: validLines.map((l) => ({
        item_id: l.item_id,
        description: l.description || null,
        qty_ordered: Number(l.qty_ordered),
        unit_cost: Number(l.unit_cost) || 0,
        required_by_date: l.required_by_date || null,
        memo: l.memo || null,
      })),
    };

    try {
      const url = mode === 'create' ? '/api/erp/purchase-orders' : `/api/erp/purchase-orders/${poId}`;
      const method = mode === 'create' ? 'POST' : 'PUT';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Save failed');
      }
      const data = await res.json();
      const newId = mode === 'create' ? data.id : poId;
      router.push(`/admin/purchase-orders/${newId}`);
      router.refresh();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Save failed');
    }
    setSaving(false);
  }

  if (loadingMasters) {
    return (
      <div className="p-16 text-center text-gray-400 flex flex-col items-center gap-3">
        <Loader2 className="w-6 h-6 animate-spin" />
        <span className="text-sm">Loading vendors, items, and locations…</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3">
          {error}
        </div>
      )}

      {/* Header card */}
      <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
        <div className="flex items-start justify-between mb-5">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">
              {mode === 'create' ? 'New Purchase Order' : poNumber ?? `PO #${poId}`}
            </h2>
            {mode === 'edit' && status && (
              <span className="inline-block mt-1 text-xs text-gray-500">Status: {status}</span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Vendor" required>
            <select
              value={form.vendor_id ?? ''}
              onChange={(e) => onVendorPicked(e.target.value)}
              disabled={!editable}
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm disabled:bg-gray-50 focus:ring-2 focus:ring-cyan-500/20 focus:border-cyan-400"
            >
              <option value="">— select vendor —</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>{v.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Ship to location">
            <select
              value={form.ship_to_location_id ?? ''}
              onChange={(e) => setForm({ ...form, ship_to_location_id: e.target.value ? parseInt(e.target.value, 10) : null })}
              disabled={!editable}
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm disabled:bg-gray-50 focus:ring-2 focus:ring-cyan-500/20 focus:border-cyan-400"
            >
              <option value="">— none —</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}{l.is_default ? ' (default)' : ''}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-4">
          <Field label="Order date" required>
            <input
              type="date" value={form.order_date}
              onChange={(e) => setForm({ ...form, order_date: e.target.value })}
              disabled={!editable}
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm disabled:bg-gray-50 focus:ring-2 focus:ring-cyan-500/20 focus:border-cyan-400"
            />
          </Field>
          <Field label="Expected date">
            <input
              type="date" value={form.expected_date}
              onChange={(e) => setForm({ ...form, expected_date: e.target.value })}
              disabled={!editable}
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm disabled:bg-gray-50 focus:ring-2 focus:ring-cyan-500/20 focus:border-cyan-400"
            />
          </Field>
          <Field label="Payment terms">
            <input
              type="text" value={form.payment_terms}
              onChange={(e) => setForm({ ...form, payment_terms: e.target.value })}
              disabled={!editable}
              placeholder="net30, net15, cod"
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm disabled:bg-gray-50 focus:ring-2 focus:ring-cyan-500/20 focus:border-cyan-400"
            />
          </Field>
        </div>
      </div>

      {/* Lines card */}
      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-gray-700">Line Items</h3>
          {editable && (
            <button
              type="button"
              onClick={addLine}
              className="px-3 py-1.5 text-xs text-cyan-700 bg-cyan-50 rounded-lg hover:bg-cyan-100 flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" /> Add line
            </button>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
              <tr>
                <th className="px-3 py-2 text-left font-semibold w-10">#</th>
                <th className="px-3 py-2 text-left font-semibold">Item</th>
                <th className="px-3 py-2 text-left font-semibold">Description</th>
                <th className="px-3 py-2 text-right font-semibold w-24">Qty</th>
                <th className="px-3 py-2 text-right font-semibold w-32">Unit cost</th>
                <th className="px-3 py-2 text-right font-semibold w-32">Extended</th>
                {editable && <th className="px-3 py-2 w-10"></th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {form.lines.map((line, idx) => {
                const ext = (Number(line.qty_ordered) || 0) * (Number(line.unit_cost) || 0);
                return (
                  <tr key={idx}>
                    <td className="px-3 py-2 text-gray-400 text-xs">{idx + 1}</td>
                    <td className="px-3 py-2">
                      <select
                        value={line.item_id ?? ''}
                        onChange={(e) => onItemPicked(idx, e.target.value)}
                        disabled={!editable}
                        className="w-full px-2 py-1.5 border border-gray-200 rounded-lg text-xs disabled:bg-gray-50"
                      >
                        <option value="">— select —</option>
                        {items.map((it) => (
                          <option key={it.id} value={it.id}>
                            {it.item_number} — {it.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="text" value={line.description}
                        onChange={(e) => setLine(idx, { description: e.target.value })}
                        disabled={!editable}
                        placeholder={line.item_id ? '' : 'Description (no item)'}
                        className="w-full px-2 py-1.5 border border-gray-200 rounded-lg text-xs disabled:bg-gray-50"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="number" step="0.0001" value={line.qty_ordered}
                        onChange={(e) => setLine(idx, { qty_ordered: e.target.value })}
                        disabled={!editable}
                        className="w-full px-2 py-1.5 border border-gray-200 rounded-lg text-xs text-right disabled:bg-gray-50"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="number" step="0.0001" value={line.unit_cost}
                        onChange={(e) => setLine(idx, { unit_cost: e.target.value })}
                        disabled={!editable}
                        className="w-full px-2 py-1.5 border border-gray-200 rounded-lg text-xs text-right disabled:bg-gray-50"
                      />
                    </td>
                    <td className="px-3 py-2 text-right text-gray-700 text-xs font-mono">
                      {formatMoney(ext)}
                    </td>
                    {editable && (
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => removeLine(idx)}
                          className="p-1 text-gray-300 hover:text-red-500 hover:bg-red-50 rounded"
                          disabled={form.lines.length === 1}
                          title="Remove line"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {/* Totals */}
        <div className="px-6 py-4 border-t border-gray-100 bg-gray-50/50">
          <div className="ml-auto max-w-xs space-y-2 text-sm">
            <Row label="Subtotal" value={formatMoney(subtotal)} />
            <div className="flex justify-between items-center">
              <span className="text-gray-500">Freight</span>
              <input
                type="number" step="0.01" value={form.freight_estimate}
                onChange={(e) => setForm({ ...form, freight_estimate: e.target.value })}
                disabled={!editable}
                className="w-28 px-2 py-1 border border-gray-200 rounded text-xs text-right disabled:bg-transparent disabled:border-transparent"
              />
            </div>
            <div className="flex justify-between items-center">
              <span className="text-gray-500">Tax</span>
              <input
                type="number" step="0.01" value={form.tax_total}
                onChange={(e) => setForm({ ...form, tax_total: e.target.value })}
                disabled={!editable}
                className="w-28 px-2 py-1 border border-gray-200 rounded text-xs text-right disabled:bg-transparent disabled:border-transparent"
              />
            </div>
            <div className="border-t border-gray-200 pt-2">
              <Row label={<span className="font-semibold text-gray-900">Total</span>} value={<span className="font-bold text-lg">{formatMoney(total)}</span>} />
            </div>
          </div>
        </div>
      </div>

      {/* Memo */}
      <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
        <h3 className="text-sm font-semibold text-gray-700 mb-3">Notes</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Memo (visible to vendor)">
            <textarea
              value={form.memo}
              onChange={(e) => setForm({ ...form, memo: e.target.value })}
              disabled={!editable}
              rows={3}
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm disabled:bg-gray-50 focus:ring-2 focus:ring-cyan-500/20 focus:border-cyan-400"
            />
          </Field>
          <Field label="Internal notes">
            <textarea
              value={form.internal_notes}
              onChange={(e) => setForm({ ...form, internal_notes: e.target.value })}
              disabled={!editable}
              rows={3}
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm disabled:bg-gray-50 focus:ring-2 focus:ring-cyan-500/20 focus:border-cyan-400"
            />
          </Field>
        </div>
      </div>

      {/* Save bar */}
      {editable && (
        <div className="flex gap-3">
          <button
            type="button" onClick={handleSave} disabled={saving}
            className="px-5 py-2.5 text-sm text-white bg-cyan-600 rounded-xl hover:bg-cyan-700 disabled:opacity-50 flex items-center gap-2 shadow-sm"
          >
            <Check className="w-4 h-4" /> {saving ? 'Saving…' : mode === 'create' ? 'Create PO' : 'Save changes'}
          </button>
          <button
            type="button"
            onClick={() => router.push('/admin/purchase-orders')}
            className="px-5 py-2.5 text-sm text-gray-600 bg-gray-100 rounded-xl hover:bg-gray-200"
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}

function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">
        {label}
        {required && <span className="text-red-500 ml-0.5">*</span>}
      </label>
      {children}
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
