'use client';

// Customers master — list + form for the new multi-tenant ERP.

import { useState, useEffect, useCallback } from 'react';
import { Users2, Plus, Pencil, X, Check, RefreshCw, Search } from 'lucide-react';

interface Customer {
  id: number;
  customer_number: string;
  name: string;
  legal_name: string | null;
  customer_type: string | null;
  email: string | null;
  phone: string | null;
  payment_terms: string | null;
  credit_limit: number | null;
  is_taxable: boolean;
  bill_to_line1: string | null;
  bill_to_city: string | null;
  bill_to_state: string | null;
  is_active: boolean;
}

const CUSTOMER_TYPES = [
  { value: 'business', label: 'Business' },
  { value: 'individual', label: 'Individual' },
  { value: 'government', label: 'Government' },
  { value: 'tax_exempt', label: 'Tax-exempt' },
];

interface FormState {
  customer_number: string;
  name: string;
  legal_name: string;
  customer_type: string;
  email: string;
  phone: string;
  alt_phone: string;
  payment_terms: string;
  credit_limit: string;
  is_taxable: boolean;
  bill_to_line1: string;
  bill_to_line2: string;
  bill_to_city: string;
  bill_to_state: string;
  bill_to_postal_code: string;
  notes: string;
  is_active: boolean;
}

const EMPTY_FORM: FormState = {
  customer_number: '',
  name: '',
  legal_name: '',
  customer_type: 'business',
  email: '',
  phone: '',
  alt_phone: '',
  payment_terms: 'net30',
  credit_limit: '',
  is_taxable: true,
  bill_to_line1: '',
  bill_to_line2: '',
  bill_to_city: '',
  bill_to_state: '',
  bill_to_postal_code: '',
  notes: '',
  is_active: true,
};

const formatMoney = (n: number | null) =>
  n == null ? '—' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(Number(n));

export default function CustomersPage() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');

  const fetchCustomers = useCallback(async (q = '') => {
    setLoading(true);
    setError('');
    try {
      const url = q ? `/api/erp/customers?q=${encodeURIComponent(q)}` : '/api/erp/customers';
      const res = await fetch(url);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) setError('You need to sign in.');
        else if (res.status === 403) setError('AR module is not enabled for your tenant.');
        else setError(data.error || 'Failed to load customers');
        setCustomers([]);
      } else {
        const data = await res.json();
        setCustomers(data.customers ?? []);
      }
    } catch {
      setError('Network error loading customers');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchCustomers();
  }, [fetchCustomers]);

  function resetForm() {
    setForm(EMPTY_FORM);
    setEditing(null);
    setShowForm(false);
  }

  function openEdit(c: Customer) {
    setEditing(c);
    setForm({
      customer_number: c.customer_number,
      name: c.name,
      legal_name: c.legal_name ?? '',
      customer_type: c.customer_type ?? 'business',
      email: c.email ?? '',
      phone: c.phone ?? '',
      alt_phone: '',
      payment_terms: c.payment_terms ?? 'net30',
      credit_limit: c.credit_limit?.toString() ?? '',
      is_taxable: c.is_taxable,
      bill_to_line1: c.bill_to_line1 ?? '',
      bill_to_line2: '',
      bill_to_city: c.bill_to_city ?? '',
      bill_to_state: c.bill_to_state ?? '',
      bill_to_postal_code: '',
      notes: '',
      is_active: c.is_active,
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
      customer_number: form.customer_number.trim(),
      name: form.name.trim(),
      legal_name: form.legal_name.trim() || null,
      customer_type: form.customer_type,
      email: form.email.trim() || null,
      phone: form.phone.trim() || null,
      alt_phone: form.alt_phone.trim() || null,
      payment_terms: form.payment_terms.trim() || 'net30',
      credit_limit: form.credit_limit.trim() === '' ? null : Number(form.credit_limit),
      is_taxable: form.is_taxable,
      bill_to_line1: form.bill_to_line1.trim() || null,
      bill_to_line2: form.bill_to_line2.trim() || null,
      bill_to_city: form.bill_to_city.trim() || null,
      bill_to_state: form.bill_to_state.trim() || null,
      bill_to_postal_code: form.bill_to_postal_code.trim() || null,
      notes: form.notes.trim() || null,
      is_active: form.is_active,
    };

    try {
      const res = await fetch('/api/erp/customers', {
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
      fetchCustomers(search);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    }
    setSaving(false);
  }

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    fetchCustomers(search);
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
            <div className="w-10 h-10 bg-purple-100 rounded-xl flex items-center justify-center">
              <Users2 className="w-5 h-5 text-purple-600" />
            </div>
            Customers
          </h1>
          <p className="text-sm text-gray-500 mt-1">Customer master for the active tenant.</p>
        </div>
        <button
          onClick={() => { resetForm(); setShowForm(true); }}
          className="px-4 py-2.5 text-sm text-white bg-purple-600 rounded-xl hover:bg-purple-700 flex items-center gap-2 shadow-sm transition-colors"
        >
          <Plus className="w-4 h-4" /> Add Customer
        </button>
      </div>

      {/* Search */}
      <form onSubmit={handleSearchSubmit} className="flex gap-2">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text" value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by customer number or name…"
            className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-purple-500/20 focus:border-purple-400"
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
            {editing ? `Edit ${editing.name}` : 'New Customer'}
          </h2>
          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Customer number" required>
                <input
                  type="text" value={form.customer_number}
                  onChange={(e) => setForm({ ...form, customer_number: e.target.value })}
                  required disabled={!!editing}
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm disabled:bg-gray-50 focus:ring-2 focus:ring-purple-500/20 focus:border-purple-400"
                />
              </Field>
              <Field label="Display name" required>
                <input
                  type="text" value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  required
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-purple-500/20 focus:border-purple-400"
                />
              </Field>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Legal name">
                <input
                  type="text" value={form.legal_name}
                  onChange={(e) => setForm({ ...form, legal_name: e.target.value })}
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-purple-500/20 focus:border-purple-400"
                />
              </Field>
              <Field label="Customer type">
                <select
                  value={form.customer_type}
                  onChange={(e) => setForm({ ...form, customer_type: e.target.value })}
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-purple-500/20 focus:border-purple-400"
                >
                  {CUSTOMER_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                </select>
              </Field>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Field label="Email">
                <input type="email" value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-purple-500/20 focus:border-purple-400" />
              </Field>
              <Field label="Phone">
                <input type="text" value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-purple-500/20 focus:border-purple-400" />
              </Field>
              <Field label="Alt phone">
                <input type="text" value={form.alt_phone}
                  onChange={(e) => setForm({ ...form, alt_phone: e.target.value })}
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-purple-500/20 focus:border-purple-400" />
              </Field>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Field label="Payment terms">
                <input type="text" value={form.payment_terms}
                  onChange={(e) => setForm({ ...form, payment_terms: e.target.value })}
                  placeholder="net30, net15, cod"
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-purple-500/20 focus:border-purple-400" />
              </Field>
              <Field label="Credit limit">
                <input type="number" step="0.01" value={form.credit_limit}
                  onChange={(e) => setForm({ ...form, credit_limit: e.target.value })}
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-purple-500/20 focus:border-purple-400" />
              </Field>
              <div className="flex items-end pb-1">
                <label className="flex items-center gap-2 text-sm text-gray-700">
                  <input type="checkbox" checked={form.is_taxable}
                    onChange={(e) => setForm({ ...form, is_taxable: e.target.checked })}
                    className="rounded border-gray-300 text-purple-600 focus:ring-purple-500" />
                  Taxable
                </label>
              </div>
            </div>

            {/* Bill-to address */}
            <div className="border-t border-gray-100 pt-5">
              <h3 className="text-sm font-semibold text-gray-700 mb-3">Bill-to Address</h3>
              <div className="space-y-4">
                <Field label="Line 1">
                  <input type="text" value={form.bill_to_line1}
                    onChange={(e) => setForm({ ...form, bill_to_line1: e.target.value })}
                    className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-purple-500/20 focus:border-purple-400" />
                </Field>
                <Field label="Line 2">
                  <input type="text" value={form.bill_to_line2}
                    onChange={(e) => setForm({ ...form, bill_to_line2: e.target.value })}
                    className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-purple-500/20 focus:border-purple-400" />
                </Field>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <Field label="City">
                    <input type="text" value={form.bill_to_city}
                      onChange={(e) => setForm({ ...form, bill_to_city: e.target.value })}
                      className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-purple-500/20 focus:border-purple-400" />
                  </Field>
                  <Field label="State">
                    <input type="text" value={form.bill_to_state} maxLength={2}
                      onChange={(e) => setForm({ ...form, bill_to_state: e.target.value })}
                      className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-purple-500/20 focus:border-purple-400" />
                  </Field>
                  <Field label="Postal code">
                    <input type="text" value={form.bill_to_postal_code}
                      onChange={(e) => setForm({ ...form, bill_to_postal_code: e.target.value })}
                      className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-purple-500/20 focus:border-purple-400" />
                  </Field>
                </div>
              </div>
            </div>

            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input
                type="checkbox" checked={form.is_active}
                onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
                className="rounded border-gray-300 text-purple-600 focus:ring-purple-500"
              />
              Active
            </label>

            <div className="flex gap-3 pt-2">
              <button type="submit" disabled={saving}
                className="px-5 py-2.5 text-sm text-white bg-purple-600 rounded-xl hover:bg-purple-700 disabled:opacity-50 flex items-center gap-2 shadow-sm transition-colors">
                <Check className="w-4 h-4" /> {saving ? 'Saving…' : editing ? 'Update customer' : 'Create customer'}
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
            <span className="text-sm">Loading customers…</span>
          </div>
        ) : customers.length === 0 ? (
          <div className="p-16 text-center text-gray-400">
            <Users2 className="w-10 h-10 mx-auto mb-3 opacity-40" />
            <p className="font-medium">No customers yet</p>
            <p className="text-sm mt-1">Click "Add Customer" to create the first one.</p>
          </div>
        ) : (
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Number</th>
                <th className="px-4 py-3 text-left font-semibold">Name</th>
                <th className="px-4 py-3 text-left font-semibold">Type</th>
                <th className="px-4 py-3 text-left font-semibold">City</th>
                <th className="px-4 py-3 text-left font-semibold">Terms</th>
                <th className="px-4 py-3 text-right font-semibold">Credit</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {customers.map((c) => (
                <tr key={c.id} className={!c.is_active ? 'opacity-50' : ''}>
                  <td className="px-4 py-3 font-mono text-xs text-gray-700">{c.customer_number}</td>
                  <td className="px-4 py-3 text-gray-900">{c.name}</td>
                  <td className="px-4 py-3 text-gray-500">{c.customer_type}</td>
                  <td className="px-4 py-3 text-gray-500">{c.bill_to_city ?? '—'}</td>
                  <td className="px-4 py-3 text-gray-500">{c.payment_terms ?? '—'}</td>
                  <td className="px-4 py-3 text-right text-gray-700">{formatMoney(c.credit_limit)}</td>
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={() => openEdit(c)}
                      className="p-1.5 text-gray-400 hover:text-purple-600 hover:bg-purple-50 rounded-lg transition-colors"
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
