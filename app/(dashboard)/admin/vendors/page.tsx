'use client';

// Vendors master — list + create/edit form for the new multi-tenant ERP.

import { useState, useEffect, useCallback } from 'react';
import {
  Building2, Plus, Pencil, X, Check, RefreshCw, Search, ShieldAlert, ShieldCheck,
} from 'lucide-react';

interface Vendor {
  id: number;
  vendor_number: string;
  name: string;
  legal_name: string | null;
  vendor_type: string | null;
  email: string | null;
  phone: string | null;
  tax_id: string | null;
  is_1099: boolean;
  w9_on_file: boolean;
  insurance_on_file: boolean;
  payment_terms: string | null;
  address_line1: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  is_active: boolean;
}

const VENDOR_TYPES = [
  { value: 'item_vendor', label: 'Item vendor' },
  { value: 'freight_carrier', label: 'Freight carrier' },
  { value: 'service_provider', label: 'Service provider' },
  { value: 'subcontractor', label: 'Subcontractor' },
  { value: 'utility', label: 'Utility' },
  { value: 'other', label: 'Other' },
];

interface FormState {
  vendor_number: string;
  name: string;
  legal_name: string;
  vendor_type: string;
  email: string;
  phone: string;
  tax_id: string;
  is_1099: boolean;
  w9_on_file: boolean;
  insurance_on_file: boolean;
  payment_terms: string;
  address_line1: string;
  address_line2: string;
  city: string;
  state: string;
  postal_code: string;
  notes: string;
  is_active: boolean;
}

const EMPTY_FORM: FormState = {
  vendor_number: '',
  name: '',
  legal_name: '',
  vendor_type: 'item_vendor',
  email: '',
  phone: '',
  tax_id: '',
  is_1099: false,
  w9_on_file: false,
  insurance_on_file: false,
  payment_terms: 'net30',
  address_line1: '',
  address_line2: '',
  city: '',
  state: '',
  postal_code: '',
  notes: '',
  is_active: true,
};

export default function VendorsPage() {
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Vendor | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');

  const fetchVendors = useCallback(async (q = '') => {
    setLoading(true);
    setError('');
    try {
      const url = q ? `/api/erp/vendors?q=${encodeURIComponent(q)}` : '/api/erp/vendors';
      const res = await fetch(url);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) setError('You need to sign in.');
        else if (res.status === 403) setError('AP module is not enabled for your tenant.');
        else setError(data.error || 'Failed to load vendors');
        setVendors([]);
      } else {
        const data = await res.json();
        setVendors(data.vendors ?? []);
      }
    } catch {
      setError('Network error loading vendors');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchVendors();
  }, [fetchVendors]);

  function resetForm() {
    setForm(EMPTY_FORM);
    setEditing(null);
    setShowForm(false);
  }

  function openEdit(v: Vendor) {
    setEditing(v);
    setForm({
      vendor_number: v.vendor_number,
      name: v.name,
      legal_name: v.legal_name ?? '',
      vendor_type: v.vendor_type ?? 'item_vendor',
      email: v.email ?? '',
      phone: v.phone ?? '',
      tax_id: v.tax_id ?? '',
      is_1099: v.is_1099,
      w9_on_file: v.w9_on_file,
      insurance_on_file: v.insurance_on_file,
      payment_terms: v.payment_terms ?? 'net30',
      address_line1: v.address_line1 ?? '',
      address_line2: '',
      city: v.city ?? '',
      state: v.state ?? '',
      postal_code: v.postal_code ?? '',
      notes: '',
      is_active: v.is_active,
    });
    setShowForm(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    setSaving(true);

    const payload = {
      ...(editing ? { id: editing.id } : {}),
      vendor_number: form.vendor_number.trim(),
      name: form.name.trim(),
      legal_name: form.legal_name.trim() || null,
      vendor_type: form.vendor_type,
      email: form.email.trim() || null,
      phone: form.phone.trim() || null,
      tax_id: form.tax_id.trim() || null,
      is_1099: form.is_1099,
      w9_on_file: form.w9_on_file,
      insurance_on_file: form.insurance_on_file,
      payment_terms: form.payment_terms.trim() || 'net30',
      address_line1: form.address_line1.trim() || null,
      address_line2: form.address_line2.trim() || null,
      city: form.city.trim() || null,
      state: form.state.trim() || null,
      postal_code: form.postal_code.trim() || null,
      notes: form.notes.trim() || null,
      is_active: form.is_active,
    };

    try {
      const res = await fetch('/api/erp/vendors', {
        method: editing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `${editing ? 'Update' : 'Create'} failed`);
      }
      setSuccess(`${editing ? 'Updated' : 'Created'} ${form.name}`);
      resetForm();
      fetchVendors(search);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    }
    setSaving(false);
  }

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    fetchVendors(search);
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
            <div className="w-10 h-10 bg-indigo-100 rounded-xl flex items-center justify-center">
              <Building2 className="w-5 h-5 text-indigo-600" />
            </div>
            Vendors
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            Vendor master — anyone you pay (item suppliers, carriers, services, 1099s).
          </p>
        </div>
        <button
          onClick={() => { resetForm(); setShowForm(true); }}
          className="px-4 py-2.5 text-sm text-white bg-indigo-600 rounded-xl hover:bg-indigo-700 flex items-center gap-2 shadow-sm transition-colors"
        >
          <Plus className="w-4 h-4" /> Add Vendor
        </button>
      </div>

      {/* Search */}
      <form onSubmit={handleSearchSubmit} className="flex gap-2">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text" value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by vendor number or name…"
            className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400"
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
            {editing ? `Edit ${editing.name}` : 'New Vendor'}
          </h2>
          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Vendor number" required>
                <input
                  type="text" value={form.vendor_number}
                  onChange={(e) => setForm({ ...form, vendor_number: e.target.value })}
                  required disabled={!!editing}
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm disabled:bg-gray-50 focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400"
                />
              </Field>
              <Field label="Display name" required>
                <input
                  type="text" value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  required
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400"
                />
              </Field>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Legal name">
                <input
                  type="text" value={form.legal_name}
                  onChange={(e) => setForm({ ...form, legal_name: e.target.value })}
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400"
                />
              </Field>
              <Field label="Vendor type">
                <select
                  value={form.vendor_type}
                  onChange={(e) => setForm({ ...form, vendor_type: e.target.value })}
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400"
                >
                  {VENDOR_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                </select>
              </Field>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Field label="Email">
                <input
                  type="email" value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400"
                />
              </Field>
              <Field label="Phone">
                <input
                  type="text" value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400"
                />
              </Field>
              <Field label="Payment terms">
                <input
                  type="text" value={form.payment_terms}
                  onChange={(e) => setForm({ ...form, payment_terms: e.target.value })}
                  placeholder="net30, net15, cod"
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400"
                />
              </Field>
            </div>

            {/* Address */}
            <div className="border-t border-gray-100 pt-5">
              <h3 className="text-sm font-semibold text-gray-700 mb-3">Address</h3>
              <div className="space-y-4">
                <Field label="Line 1">
                  <input
                    type="text" value={form.address_line1}
                    onChange={(e) => setForm({ ...form, address_line1: e.target.value })}
                    className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400"
                  />
                </Field>
                <Field label="Line 2">
                  <input
                    type="text" value={form.address_line2}
                    onChange={(e) => setForm({ ...form, address_line2: e.target.value })}
                    className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400"
                  />
                </Field>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <Field label="City">
                    <input
                      type="text" value={form.city}
                      onChange={(e) => setForm({ ...form, city: e.target.value })}
                      className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400"
                    />
                  </Field>
                  <Field label="State">
                    <input
                      type="text" value={form.state}
                      onChange={(e) => setForm({ ...form, state: e.target.value })}
                      maxLength={2}
                      className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400"
                    />
                  </Field>
                  <Field label="Postal code">
                    <input
                      type="text" value={form.postal_code}
                      onChange={(e) => setForm({ ...form, postal_code: e.target.value })}
                      className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400"
                    />
                  </Field>
                </div>
              </div>
            </div>

            {/* Compliance */}
            <div className="border-t border-gray-100 pt-5">
              <h3 className="text-sm font-semibold text-gray-700 mb-3">Compliance</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="Tax ID / EIN">
                  <input
                    type="text" value={form.tax_id}
                    onChange={(e) => setForm({ ...form, tax_id: e.target.value })}
                    className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400"
                  />
                </Field>
                <div className="flex flex-col gap-2 pt-6">
                  <label className="flex items-center gap-2 text-sm text-gray-700">
                    <input type="checkbox" checked={form.is_1099}
                      onChange={(e) => setForm({ ...form, is_1099: e.target.checked })}
                      className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500" />
                    1099 vendor
                  </label>
                  <label className="flex items-center gap-2 text-sm text-gray-700">
                    <input type="checkbox" checked={form.w9_on_file}
                      onChange={(e) => setForm({ ...form, w9_on_file: e.target.checked })}
                      className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500" />
                    W-9 on file
                  </label>
                  <label className="flex items-center gap-2 text-sm text-gray-700">
                    <input type="checkbox" checked={form.insurance_on_file}
                      onChange={(e) => setForm({ ...form, insurance_on_file: e.target.checked })}
                      className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500" />
                    Insurance on file
                  </label>
                </div>
              </div>
            </div>

            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input
                type="checkbox" checked={form.is_active}
                onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
                className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
              />
              Active
            </label>

            <div className="flex gap-3 pt-2">
              <button type="submit" disabled={saving}
                className="px-5 py-2.5 text-sm text-white bg-indigo-600 rounded-xl hover:bg-indigo-700 disabled:opacity-50 flex items-center gap-2 shadow-sm transition-colors">
                <Check className="w-4 h-4" /> {saving ? 'Saving…' : editing ? 'Update vendor' : 'Create vendor'}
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
            <span className="text-sm">Loading vendors…</span>
          </div>
        ) : vendors.length === 0 ? (
          <div className="p-16 text-center text-gray-400">
            <Building2 className="w-10 h-10 mx-auto mb-3 opacity-40" />
            <p className="font-medium">No vendors yet</p>
            <p className="text-sm mt-1">Click "Add Vendor" to create the first one.</p>
          </div>
        ) : (
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Number</th>
                <th className="px-4 py-3 text-left font-semibold">Name</th>
                <th className="px-4 py-3 text-left font-semibold">Type</th>
                <th className="px-4 py-3 text-left font-semibold">Phone</th>
                <th className="px-4 py-3 text-left font-semibold">City</th>
                <th className="px-4 py-3 text-left font-semibold">Terms</th>
                <th className="px-4 py-3 text-left font-semibold">1099</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {vendors.map((v) => (
                <tr key={v.id} className={!v.is_active ? 'opacity-50' : ''}>
                  <td className="px-4 py-3 font-mono text-xs text-gray-700">{v.vendor_number}</td>
                  <td className="px-4 py-3 text-gray-900">{v.name}</td>
                  <td className="px-4 py-3 text-gray-500">{v.vendor_type}</td>
                  <td className="px-4 py-3 text-gray-500">{v.phone ?? '—'}</td>
                  <td className="px-4 py-3 text-gray-500">{v.city ?? '—'}</td>
                  <td className="px-4 py-3 text-gray-500">{v.payment_terms ?? '—'}</td>
                  <td className="px-4 py-3">
                    {v.is_1099 ? (
                      v.w9_on_file ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 text-[10px] font-semibold">
                          <ShieldCheck className="w-3 h-3" /> W-9
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 text-[10px] font-semibold">
                          <ShieldAlert className="w-3 h-3" /> No W-9
                        </span>
                      )
                    ) : '—'}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={() => openEdit(v)}
                      className="p-1.5 text-gray-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors"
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
