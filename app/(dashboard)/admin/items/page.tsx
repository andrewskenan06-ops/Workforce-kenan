'use client';

// Items master — list + create/edit form for the new multi-tenant ERP.
// Mirrors the visual language of /admin/users so it feels native.

import { useState, useEffect, useCallback } from 'react';
import {
  Package, Plus, Pencil, X, Check, RefreshCw, Search, Truck, Landmark, Scale,
} from 'lucide-react';

interface Item {
  id: number;
  item_number: string;
  name: string;
  description: string | null;
  item_type: string;
  category: string | null;
  sales_uom: string | null;
  weight_per_unit: number | null;
  weight_uom: string | null;
  default_cost: number | null;
  default_sales_price: number | null;
  default_landed_cost_allocation: string | null;
  default_inventory_account_id: number | null;
  default_cogs_account_id: number | null;
  default_revenue_account_id: number | null;
  default_expense_account_id: number | null;
  uom_type_id: number | null;
  packaging_type: number | null;
  tsv_per_unit: number | null;
  is_active: boolean;
}

interface GlAccountOption {
  id: number;
  account_number: string;
  name: string;
  account_type: string;
}

interface UomTypeOption {
  id: number;
  name: string;
  description: string | null;
  units: { id: number; name: string; is_base: boolean; conversion_rate: number }[];
}

const ITEM_TYPES = [
  { value: 'inventory', label: 'Inventory' },
  { value: 'non_inventory', label: 'Non-inventory' },
  { value: 'service', label: 'Service' },
  { value: 'assembly', label: 'Assembly' },
];

const ALLOCATION_METHODS = [
  { value: 'weight', label: 'By weight (recommended for bulk)' },
  { value: 'qty', label: 'By quantity' },
  { value: 'value', label: 'By value' },
];

const PACKAGING_TYPES = [
  { value: 1, label: '1 — Flatbed (palletized)' },
  { value: 2, label: '2 — Dump (bulk)' },
  { value: 3, label: '3 — Dump (supersack)' },
  { value: 4, label: '4 — Dump (other)' },
];

const formatMoney = (n: number | null) =>
  n == null ? '—' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n));

interface FormState {
  item_number: string;
  name: string;
  description: string;
  item_type: string;
  category: string;
  sales_uom: string;
  weight_per_unit: string;
  weight_uom: string;
  default_cost: string;
  default_sales_price: string;
  default_landed_cost_allocation: string;
  default_inventory_account_id: string;
  default_cogs_account_id: string;
  default_revenue_account_id: string;
  default_expense_account_id: string;
  uom_type_id: string;
  packaging_type: string;
  tsv_per_unit: string;
  is_active: boolean;
}

const EMPTY_FORM: FormState = {
  item_number: '',
  name: '',
  description: '',
  item_type: 'inventory',
  category: '',
  sales_uom: 'each',
  weight_per_unit: '',
  weight_uom: 'lb',
  default_cost: '',
  default_sales_price: '',
  default_landed_cost_allocation: 'weight',
  default_inventory_account_id: '',
  default_cogs_account_id: '',
  default_revenue_account_id: '',
  default_expense_account_id: '',
  uom_type_id: '',
  packaging_type: '',
  tsv_per_unit: '',
  is_active: true,
};

export default function ItemsPage() {
  const [items, setItems] = useState<Item[]>([]);
  const [glAccounts, setGlAccounts] = useState<GlAccountOption[]>([]);
  const [uomTypes, setUomTypes] = useState<UomTypeOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Item | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');

  const fetchItems = useCallback(async (q = '') => {
    setLoading(true);
    setError('');
    try {
      const url = q ? `/api/erp/items?q=${encodeURIComponent(q)}` : '/api/erp/items';
      const res = await fetch(url);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) setError('You need to sign in.');
        else if (res.status === 403) setError('Inventory module is not enabled for your tenant.');
        else setError(data.error || 'Failed to load items');
        setItems([]);
      } else {
        const data = await res.json();
        setItems(data.items ?? []);
      }
    } catch {
      setError('Network error loading items');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchItems();
  }, [fetchItems]);

  // Load GL accounts + UOM types once for the form selectors
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [glRes, uomRes] = await Promise.all([
          fetch('/api/erp/gl-accounts?limit=2000'),
          fetch('/api/erp/uom-types'),
        ]);
        if (cancelled) return;
        if (glRes.ok) {
          const data = await glRes.json();
          setGlAccounts(data.accounts ?? []);
        }
        if (uomRes.ok) {
          const data = await uomRes.json();
          setUomTypes(data.uom_types ?? []);
        }
      } catch {
        // GL / UOM modules may be disabled — non-fatal here
      }
    })();
    return () => { cancelled = true; };
  }, []);

  function resetForm() {
    setForm(EMPTY_FORM);
    setEditing(null);
    setShowForm(false);
  }

  function openEdit(item: Item) {
    setEditing(item);
    setForm({
      item_number: item.item_number,
      name: item.name,
      description: item.description ?? '',
      item_type: item.item_type,
      category: item.category ?? '',
      sales_uom: item.sales_uom ?? 'each',
      weight_per_unit: item.weight_per_unit?.toString() ?? '',
      weight_uom: item.weight_uom ?? 'lb',
      default_cost: item.default_cost?.toString() ?? '',
      default_sales_price: item.default_sales_price?.toString() ?? '',
      default_landed_cost_allocation: item.default_landed_cost_allocation ?? 'weight',
      default_inventory_account_id: item.default_inventory_account_id?.toString() ?? '',
      default_cogs_account_id: item.default_cogs_account_id?.toString() ?? '',
      default_revenue_account_id: item.default_revenue_account_id?.toString() ?? '',
      default_expense_account_id: item.default_expense_account_id?.toString() ?? '',
      uom_type_id: item.uom_type_id?.toString() ?? '',
      packaging_type: item.packaging_type?.toString() ?? '',
      tsv_per_unit: item.tsv_per_unit?.toString() ?? '',
      is_active: item.is_active,
    });
    setShowForm(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    setSaving(true);

    const numOrNull = (s: string) => (s.trim() === '' ? null : Number(s));
    const intOrNull = (s: string) => (s.trim() === '' ? null : parseInt(s, 10));

    const payload = {
      ...(editing ? { id: editing.id } : {}),
      item_number: form.item_number.trim(),
      name: form.name.trim(),
      description: form.description.trim() || null,
      item_type: form.item_type,
      category: form.category.trim() || null,
      sales_uom: form.sales_uom.trim() || 'each',
      weight_per_unit: numOrNull(form.weight_per_unit),
      weight_uom: form.weight_uom.trim() || 'lb',
      default_cost: numOrNull(form.default_cost),
      default_sales_price: numOrNull(form.default_sales_price),
      default_landed_cost_allocation: form.default_landed_cost_allocation,
      default_inventory_account_id: intOrNull(form.default_inventory_account_id),
      default_cogs_account_id: intOrNull(form.default_cogs_account_id),
      default_revenue_account_id: intOrNull(form.default_revenue_account_id),
      default_expense_account_id: intOrNull(form.default_expense_account_id),
      uom_type_id: intOrNull(form.uom_type_id),
      packaging_type: intOrNull(form.packaging_type),
      tsv_per_unit: numOrNull(form.tsv_per_unit),
      is_active: form.is_active,
    };

    try {
      const res = await fetch('/api/erp/items', {
        method: editing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `${editing ? 'Update' : 'Create'} failed`);
      }
      setSuccess(`${editing ? 'Updated' : 'Created'} ${form.item_number}`);
      resetForm();
      fetchItems(search);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    }
    setSaving(false);
  }

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    fetchItems(search);
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
            <div className="w-10 h-10 bg-emerald-100 rounded-xl flex items-center justify-center">
              <Package className="w-5 h-5 text-emerald-600" />
            </div>
            Items
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            Item master — products, services, and assemblies for the active tenant.
          </p>
        </div>
        <button
          onClick={() => { resetForm(); setShowForm(true); }}
          className="px-4 py-2.5 text-sm text-white bg-emerald-600 rounded-xl hover:bg-emerald-700 flex items-center gap-2 shadow-sm transition-colors"
        >
          <Plus className="w-4 h-4" /> Add Item
        </button>
      </div>

      {/* Search */}
      <form onSubmit={handleSearchSubmit} className="flex gap-2">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by item number or name…"
            className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-400"
          />
        </div>
        <button type="submit" className="px-4 py-2 text-sm text-gray-600 bg-gray-100 rounded-xl hover:bg-gray-200">
          Search
        </button>
      </form>

      {/* Messages */}
      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center justify-between">
          {error}
          <button onClick={() => setError('')}><X className="w-4 h-4" /></button>
        </div>
      )}
      {success && (
        <div className="text-sm text-green-600 bg-green-50 border border-green-200 rounded-xl px-4 py-3 flex items-center justify-between">
          {success}
          <button onClick={() => setSuccess('')} className="ml-2"><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* Form */}
      {showForm && (
        <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-gray-900 mb-5">
            {editing ? `Edit ${editing.item_number}` : 'New Item'}
          </h2>
          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Item number" required>
                <input
                  type="text" value={form.item_number}
                  onChange={(e) => setForm({ ...form, item_number: e.target.value })}
                  required disabled={!!editing}
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm disabled:bg-gray-50 focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-400"
                />
              </Field>
              <Field label="Name" required>
                <input
                  type="text" value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  required
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-400"
                />
              </Field>
            </div>

            <Field label="Description">
              <textarea
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                rows={2}
                className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-400"
              />
            </Field>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Field label="Type">
                <select
                  value={form.item_type}
                  onChange={(e) => setForm({ ...form, item_type: e.target.value })}
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-400"
                >
                  {ITEM_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                </select>
              </Field>
              <Field label="Category">
                <input
                  type="text" value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                  placeholder="e.g. Stone, Mulch, Sand"
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-400"
                />
              </Field>
              <Field label="Sales UOM">
                <input
                  type="text" value={form.sales_uom}
                  onChange={(e) => setForm({ ...form, sales_uom: e.target.value })}
                  placeholder="ton, yd³, each"
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-400"
                />
              </Field>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Default cost">
                <input
                  type="number" step="0.0001" value={form.default_cost}
                  onChange={(e) => setForm({ ...form, default_cost: e.target.value })}
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-400"
                />
              </Field>
              <Field label="Default sales price">
                <input
                  type="number" step="0.0001" value={form.default_sales_price}
                  onChange={(e) => setForm({ ...form, default_sales_price: e.target.value })}
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-400"
                />
              </Field>
            </div>

            {/* UOM section */}
            <div className="border-t border-gray-100 pt-5">
              <div className="flex items-center gap-2 mb-3">
                <Scale className="w-4 h-4 text-gray-400" />
                <h3 className="text-sm font-semibold text-gray-700">Unit of Measure</h3>
                <span className="text-xs text-gray-400">— drives pallet / conversion math</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="UOM type">
                  <select
                    value={form.uom_type_id}
                    onChange={(e) => setForm({ ...form, uom_type_id: e.target.value })}
                    className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-400"
                  >
                    <option value="">— none —</option>
                    {uomTypes.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.units.length} units)
                      </option>
                    ))}
                  </select>
                </Field>
                <div className="flex items-end pb-1">
                  {form.uom_type_id && (() => {
                    const t = uomTypes.find((x) => String(x.id) === form.uom_type_id);
                    const base = t?.units.find((u) => u.is_base);
                    return base ? (
                      <p className="text-xs text-gray-500">
                        Base unit: <span className="font-semibold text-gray-700">{base.name}</span> • {t?.units.length ?? 0} total units
                      </p>
                    ) : null;
                  })()}
                </div>
              </div>
            </div>

            {/* GL accounts section */}
            <div className="border-t border-gray-100 pt-5">
              <div className="flex items-center gap-2 mb-3">
                <Landmark className="w-4 h-4 text-gray-400" />
                <h3 className="text-sm font-semibold text-gray-700">GL Account Defaults</h3>
                <span className="text-xs text-gray-400">— required for posting receipts and invoices</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="Inventory account">
                  <GlAccountSelect
                    accounts={glAccounts}
                    value={form.default_inventory_account_id}
                    onChange={(v) => setForm({ ...form, default_inventory_account_id: v })}
                    types={['asset']}
                    placeholder="— select inventory account —"
                  />
                </Field>
                <Field label="COGS account">
                  <GlAccountSelect
                    accounts={glAccounts}
                    value={form.default_cogs_account_id}
                    onChange={(v) => setForm({ ...form, default_cogs_account_id: v })}
                    types={['cogs', 'expense']}
                    placeholder="— select COGS account —"
                  />
                </Field>
                <Field label="Revenue account">
                  <GlAccountSelect
                    accounts={glAccounts}
                    value={form.default_revenue_account_id}
                    onChange={(v) => setForm({ ...form, default_revenue_account_id: v })}
                    types={['income', 'other_income']}
                    placeholder="— select revenue account —"
                  />
                </Field>
                <Field label="Expense account (non-inventory)">
                  <GlAccountSelect
                    accounts={glAccounts}
                    value={form.default_expense_account_id}
                    onChange={(v) => setForm({ ...form, default_expense_account_id: v })}
                    types={['expense', 'other_expense', 'cogs']}
                    placeholder="— select expense account —"
                  />
                </Field>
              </div>
            </div>

            {/* Shipping section */}
            <div className="border-t border-gray-100 pt-5">
              <div className="flex items-center gap-2 mb-3">
                <Truck className="w-4 h-4 text-gray-400" />
                <h3 className="text-sm font-semibold text-gray-700">Shipping & Landed Cost</h3>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <Field label="Weight per unit">
                  <input
                    type="number" step="0.0001" value={form.weight_per_unit}
                    onChange={(e) => setForm({ ...form, weight_per_unit: e.target.value })}
                    className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-400"
                  />
                </Field>
                <Field label="Weight UOM">
                  <input
                    type="text" value={form.weight_uom}
                    onChange={(e) => setForm({ ...form, weight_uom: e.target.value })}
                    placeholder="lb, ton, kg"
                    className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-400"
                  />
                </Field>
                <Field label="TSV per unit">
                  <input
                    type="number" step="0.0001" value={form.tsv_per_unit}
                    onChange={(e) => setForm({ ...form, tsv_per_unit: e.target.value })}
                    className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-400"
                  />
                </Field>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-4">
                <Field label="Packaging type">
                  <select
                    value={form.packaging_type}
                    onChange={(e) => setForm({ ...form, packaging_type: e.target.value })}
                    className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-400"
                  >
                    <option value="">— none —</option>
                    {PACKAGING_TYPES.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
                  </select>
                </Field>
                <Field label="Default landed cost allocation">
                  <select
                    value={form.default_landed_cost_allocation}
                    onChange={(e) => setForm({ ...form, default_landed_cost_allocation: e.target.value })}
                    className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-400"
                  >
                    {ALLOCATION_METHODS.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
                  </select>
                </Field>
              </div>
            </div>

            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input
                type="checkbox" checked={form.is_active}
                onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
                className="rounded border-gray-300 text-emerald-600 focus:ring-emerald-500"
              />
              Active
            </label>

            <div className="flex gap-3 pt-2">
              <button type="submit" disabled={saving}
                className="px-5 py-2.5 text-sm text-white bg-emerald-600 rounded-xl hover:bg-emerald-700 disabled:opacity-50 flex items-center gap-2 shadow-sm transition-colors">
                <Check className="w-4 h-4" /> {saving ? 'Saving…' : editing ? 'Update item' : 'Create item'}
              </button>
              <button type="button" onClick={resetForm}
                className="px-5 py-2.5 text-sm text-gray-600 bg-gray-100 rounded-xl hover:bg-gray-200 transition-colors">
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* List */}
      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-16 text-center text-gray-400 flex flex-col items-center gap-3">
            <RefreshCw className="w-6 h-6 animate-spin" />
            <span className="text-sm">Loading items…</span>
          </div>
        ) : items.length === 0 ? (
          <div className="p-16 text-center text-gray-400">
            <Package className="w-10 h-10 mx-auto mb-3 opacity-40" />
            <p className="font-medium">No items yet</p>
            <p className="text-sm mt-1">Click "Add Item" to create the first one.</p>
          </div>
        ) : (
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Number</th>
                <th className="px-4 py-3 text-left font-semibold">Name</th>
                <th className="px-4 py-3 text-left font-semibold">Type</th>
                <th className="px-4 py-3 text-left font-semibold">Category</th>
                <th className="px-4 py-3 text-right font-semibold">Cost</th>
                <th className="px-4 py-3 text-right font-semibold">Price</th>
                <th className="px-4 py-3 text-left font-semibold">Pkg</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {items.map((item) => (
                <tr key={item.id} className={!item.is_active ? 'opacity-50' : ''}>
                  <td className="px-4 py-3 font-mono text-xs text-gray-700">{item.item_number}</td>
                  <td className="px-4 py-3 text-gray-900">{item.name}</td>
                  <td className="px-4 py-3 text-gray-500">{item.item_type}</td>
                  <td className="px-4 py-3 text-gray-500">{item.category ?? '—'}</td>
                  <td className="px-4 py-3 text-right text-gray-700">{formatMoney(item.default_cost)}</td>
                  <td className="px-4 py-3 text-right text-gray-700">{formatMoney(item.default_sales_price)}</td>
                  <td className="px-4 py-3 text-gray-500">{item.packaging_type ?? '—'}</td>
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={() => openEdit(item)}
                      className="p-1.5 text-gray-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-colors"
                      title="Edit"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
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

function GlAccountSelect({
  accounts,
  value,
  onChange,
  types,
  placeholder,
}: {
  accounts: GlAccountOption[];
  value: string;
  onChange: (v: string) => void;
  types?: string[];
  placeholder: string;
}) {
  // Filter to relevant account types but always include the currently
  // selected account even if its type would normally be excluded.
  const filtered = accounts.filter(
    (a) => !types || types.length === 0 || types.includes(a.account_type) || String(a.id) === value
  );
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-400"
    >
      <option value="">{placeholder}</option>
      {filtered.map((a) => (
        <option key={a.id} value={a.id}>
          {a.account_number} — {a.name}
        </option>
      ))}
    </select>
  );
}
