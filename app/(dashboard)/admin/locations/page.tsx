'use client';

// Locations master — list + form for the new multi-tenant ERP.
// Locations are physical sites: yards, warehouses, offices, job sites.

import { useState, useEffect, useCallback } from 'react';
import { Warehouse, Plus, Pencil, X, Check, RefreshCw, Star } from 'lucide-react';

interface Location {
  id: number;
  code: string;
  name: string;
  type: string;
  address_line1: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  latitude: number | null;
  longitude: number | null;
  is_active: boolean;
  is_default: boolean;
}

const LOCATION_TYPES = [
  { value: 'warehouse', label: 'Warehouse' },
  { value: 'yard', label: 'Yard' },
  { value: 'office', label: 'Office' },
  { value: 'site', label: 'Job site' },
  { value: 'transit', label: 'In transit' },
];

interface FormState {
  code: string;
  name: string;
  type: string;
  address_line1: string;
  address_line2: string;
  city: string;
  state: string;
  postal_code: string;
  latitude: string;
  longitude: string;
  is_active: boolean;
  is_default: boolean;
}

const EMPTY_FORM: FormState = {
  code: '',
  name: '',
  type: 'warehouse',
  address_line1: '',
  address_line2: '',
  city: '',
  state: '',
  postal_code: '',
  latitude: '',
  longitude: '',
  is_active: true,
  is_default: false,
};

export default function LocationsPage() {
  const [locations, setLocations] = useState<Location[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Location | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const fetchLocations = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/erp/locations');
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) setError('You need to sign in.');
        else if (res.status === 403) setError('Inventory module is not enabled for your tenant.');
        else setError(data.error || 'Failed to load locations');
        setLocations([]);
      } else {
        const data = await res.json();
        setLocations(data.locations ?? []);
      }
    } catch {
      setError('Network error loading locations');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchLocations();
  }, [fetchLocations]);

  function resetForm() {
    setForm(EMPTY_FORM);
    setEditing(null);
    setShowForm(false);
  }

  function openEdit(loc: Location) {
    setEditing(loc);
    setForm({
      code: loc.code,
      name: loc.name,
      type: loc.type,
      address_line1: loc.address_line1 ?? '',
      address_line2: '',
      city: loc.city ?? '',
      state: loc.state ?? '',
      postal_code: loc.postal_code ?? '',
      latitude: loc.latitude?.toString() ?? '',
      longitude: loc.longitude?.toString() ?? '',
      is_active: loc.is_active,
      is_default: loc.is_default,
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
      code: form.code.trim(),
      name: form.name.trim(),
      type: form.type,
      address_line1: form.address_line1.trim() || null,
      address_line2: form.address_line2.trim() || null,
      city: form.city.trim() || null,
      state: form.state.trim() || null,
      postal_code: form.postal_code.trim() || null,
      latitude: form.latitude.trim() === '' ? null : Number(form.latitude),
      longitude: form.longitude.trim() === '' ? null : Number(form.longitude),
      is_active: form.is_active,
      is_default: form.is_default,
    };

    try {
      const res = await fetch('/api/erp/locations', {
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
      fetchLocations();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    }
    setSaving(false);
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
            <div className="w-10 h-10 bg-orange-100 rounded-xl flex items-center justify-center">
              <Warehouse className="w-5 h-5 text-orange-600" />
            </div>
            Locations
          </h1>
          <p className="text-sm text-gray-500 mt-1">Yards, warehouses, offices, and job sites for the active tenant.</p>
        </div>
        <button
          onClick={() => { resetForm(); setShowForm(true); }}
          className="px-4 py-2.5 text-sm text-white bg-orange-600 rounded-xl hover:bg-orange-700 flex items-center gap-2 shadow-sm transition-colors"
        >
          <Plus className="w-4 h-4" /> Add Location
        </button>
      </div>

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
            {editing ? `Edit ${editing.name}` : 'New Location'}
          </h2>
          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Field label="Code" required>
                <input type="text" value={form.code}
                  onChange={(e) => setForm({ ...form, code: e.target.value })}
                  required disabled={!!editing}
                  placeholder="e.g. CONLEY-YARD"
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm disabled:bg-gray-50 focus:ring-2 focus:ring-orange-500/20 focus:border-orange-400" />
              </Field>
              <Field label="Name" required>
                <input type="text" value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  required
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-orange-500/20 focus:border-orange-400" />
              </Field>
              <Field label="Type">
                <select value={form.type}
                  onChange={(e) => setForm({ ...form, type: e.target.value })}
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-orange-500/20 focus:border-orange-400">
                  {LOCATION_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                </select>
              </Field>
            </div>

            <div className="space-y-4">
              <Field label="Address line 1">
                <input type="text" value={form.address_line1}
                  onChange={(e) => setForm({ ...form, address_line1: e.target.value })}
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-orange-500/20 focus:border-orange-400" />
              </Field>
              <Field label="Address line 2">
                <input type="text" value={form.address_line2}
                  onChange={(e) => setForm({ ...form, address_line2: e.target.value })}
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-orange-500/20 focus:border-orange-400" />
              </Field>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <Field label="City">
                  <input type="text" value={form.city}
                    onChange={(e) => setForm({ ...form, city: e.target.value })}
                    className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-orange-500/20 focus:border-orange-400" />
                </Field>
                <Field label="State">
                  <input type="text" value={form.state} maxLength={2}
                    onChange={(e) => setForm({ ...form, state: e.target.value })}
                    className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-orange-500/20 focus:border-orange-400" />
                </Field>
                <Field label="Postal code">
                  <input type="text" value={form.postal_code}
                    onChange={(e) => setForm({ ...form, postal_code: e.target.value })}
                    className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-orange-500/20 focus:border-orange-400" />
                </Field>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="Latitude">
                  <input type="number" step="0.000001" value={form.latitude}
                    onChange={(e) => setForm({ ...form, latitude: e.target.value })}
                    className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-orange-500/20 focus:border-orange-400" />
                </Field>
                <Field label="Longitude">
                  <input type="number" step="0.000001" value={form.longitude}
                    onChange={(e) => setForm({ ...form, longitude: e.target.value })}
                    className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-orange-500/20 focus:border-orange-400" />
                </Field>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" checked={form.is_default}
                  onChange={(e) => setForm({ ...form, is_default: e.target.checked })}
                  className="rounded border-gray-300 text-orange-600 focus:ring-orange-500" />
                Default location for this tenant
              </label>
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" checked={form.is_active}
                  onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
                  className="rounded border-gray-300 text-orange-600 focus:ring-orange-500" />
                Active
              </label>
            </div>

            <div className="flex gap-3 pt-2">
              <button type="submit" disabled={saving}
                className="px-5 py-2.5 text-sm text-white bg-orange-600 rounded-xl hover:bg-orange-700 disabled:opacity-50 flex items-center gap-2 shadow-sm transition-colors">
                <Check className="w-4 h-4" /> {saving ? 'Saving…' : editing ? 'Update location' : 'Create location'}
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
            <span className="text-sm">Loading locations…</span>
          </div>
        ) : locations.length === 0 ? (
          <div className="p-16 text-center text-gray-400">
            <Warehouse className="w-10 h-10 mx-auto mb-3 opacity-40" />
            <p className="font-medium">No locations yet</p>
            <p className="text-sm mt-1">Click "Add Location" to create the first one.</p>
          </div>
        ) : (
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Code</th>
                <th className="px-4 py-3 text-left font-semibold">Name</th>
                <th className="px-4 py-3 text-left font-semibold">Type</th>
                <th className="px-4 py-3 text-left font-semibold">City</th>
                <th className="px-4 py-3 text-left font-semibold">State</th>
                <th className="px-4 py-3 text-left font-semibold">Default</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {locations.map((loc) => (
                <tr key={loc.id} className={!loc.is_active ? 'opacity-50' : ''}>
                  <td className="px-4 py-3 font-mono text-xs text-gray-700">{loc.code}</td>
                  <td className="px-4 py-3 text-gray-900">{loc.name}</td>
                  <td className="px-4 py-3 text-gray-500">{loc.type}</td>
                  <td className="px-4 py-3 text-gray-500">{loc.city ?? '—'}</td>
                  <td className="px-4 py-3 text-gray-500">{loc.state ?? '—'}</td>
                  <td className="px-4 py-3">
                    {loc.is_default && <Star className="w-4 h-4 text-orange-500 fill-orange-500" />}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={() => openEdit(loc)}
                      className="p-1.5 text-gray-400 hover:text-orange-600 hover:bg-orange-50 rounded-lg transition-colors"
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
