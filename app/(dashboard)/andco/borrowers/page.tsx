'use client';

import { useEffect, useState, useCallback } from 'react';
import { Plus, Users, X } from 'lucide-react';

interface Borrower {
  id: number;
  borrower_number: string;
  borrower_type: 'company' | 'individual';
  name: string;
  legal_name: string | null;
  contact_name: string | null;
  email: string | null;
  phone: string | null;
  city: string | null;
  state: string | null;
  relationship: string | null;
  is_active: boolean;
}

export default function BorrowersPage() {
  const [borrowers, setBorrowers] = useState<Borrower[]>([]);
  const [loading, setLoading] = useState(true);
  const [showNew, setShowNew] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    fetch('/api/andco/borrowers')
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        if (d) setBorrowers(d.borrowers ?? []);
        setLoading(false);
      });
  }, []);

  useEffect(() => { load(); }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Users className="w-6 h-6 text-emerald-600" />
          <h1 className="text-2xl font-semibold text-gray-900">Borrowers</h1>
        </div>
        <button
          onClick={() => setShowNew(true)}
          className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700"
        >
          <Plus className="w-4 h-4" /> New borrower
        </button>
      </div>

      <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 text-sm text-gray-500">Loading…</div>
        ) : borrowers.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm text-gray-500">No borrowers yet.</p>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="text-left px-4 py-3">#</th>
                <th className="text-left px-4 py-3">Name</th>
                <th className="text-left px-4 py-3">Type</th>
                <th className="text-left px-4 py-3">Relationship</th>
                <th className="text-left px-4 py-3">Contact</th>
                <th className="text-left px-4 py-3">Location</th>
              </tr>
            </thead>
            <tbody>
              {borrowers.map(b => (
                <tr key={b.id} className="border-t border-gray-100 hover:bg-gray-50">
                  <td className="px-4 py-3 text-gray-500">{b.borrower_number}</td>
                  <td className="px-4 py-3 font-medium text-gray-900">
                    {b.name}
                    {b.legal_name && b.legal_name !== b.name && <span className="block text-xs text-gray-500">{b.legal_name}</span>}
                  </td>
                  <td className="px-4 py-3 capitalize">{b.borrower_type}</td>
                  <td className="px-4 py-3 text-gray-600 capitalize">{b.relationship?.replace(/_/g, ' ') ?? '—'}</td>
                  <td className="px-4 py-3 text-gray-600">
                    {b.contact_name && <span>{b.contact_name}</span>}
                    {b.email && <span className="block text-xs text-gray-500">{b.email}</span>}
                  </td>
                  <td className="px-4 py-3 text-gray-600">{[b.city, b.state].filter(Boolean).join(', ') || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {showNew && <NewBorrowerModal onClose={() => setShowNew(false)} onSaved={() => { setShowNew(false); load(); }} />}
    </div>
  );
}

function NewBorrowerModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [f, setF] = useState({
    borrower_type: 'company' as 'company' | 'individual',
    name: '',
    legal_name: '',
    contact_name: '',
    email: '',
    phone: '',
    address_line1: '',
    city: '',
    state: '',
    postal_code: '',
    tax_id_last4: '',
    relationship: '',
    notes: '',
  });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setErr(null);
    try {
      const res = await fetch('/api/andco/borrowers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(f),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed');
      onSaved();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Error');
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <form onSubmit={submit} className="bg-white rounded-xl max-w-xl w-full p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">New borrower</h2>
          <button type="button" onClick={onClose}><X className="w-4 h-4 text-gray-400" /></button>
        </div>
        {err && <div className="bg-red-50 border border-red-200 rounded px-3 py-2 text-sm text-red-700">{err}</div>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Type">
            <select value={f.borrower_type}
              onChange={e => setF({ ...f, borrower_type: e.target.value as 'company' | 'individual' })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm">
              <option value="company">Company</option>
              <option value="individual">Individual</option>
            </select>
          </Field>
          <Field label="Relationship">
            <select value={f.relationship}
              onChange={e => setF({ ...f, relationship: e.target.value })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm">
              <option value="">—</option>
              <option value="family">Family</option>
              <option value="portfolio_company">Portfolio company</option>
              <option value="friend">Friend</option>
              <option value="employee">Employee</option>
              <option value="other">Other</option>
            </select>
          </Field>
        </div>
        <Field label="Display name *">
          <input required value={f.name} onChange={e => setF({ ...f, name: e.target.value })}
            className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
        </Field>
        <Field label="Legal name">
          <input value={f.legal_name} onChange={e => setF({ ...f, legal_name: e.target.value })}
            className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Contact name">
            <input value={f.contact_name} onChange={e => setF({ ...f, contact_name: e.target.value })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
          </Field>
          <Field label="Tax ID last 4">
            <input maxLength={4} value={f.tax_id_last4} onChange={e => setF({ ...f, tax_id_last4: e.target.value })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Email">
            <input type="email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
          </Field>
          <Field label="Phone">
            <input value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
          </Field>
        </div>
        <Field label="Address">
          <input value={f.address_line1} onChange={e => setF({ ...f, address_line1: e.target.value })}
            className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
        </Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="City">
            <input value={f.city} onChange={e => setF({ ...f, city: e.target.value })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
          </Field>
          <Field label="State">
            <input value={f.state} onChange={e => setF({ ...f, state: e.target.value })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
          </Field>
          <Field label="Postal">
            <input value={f.postal_code} onChange={e => setF({ ...f, postal_code: e.target.value })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
          </Field>
        </div>
        <Field label="Notes">
          <textarea value={f.notes} onChange={e => setF({ ...f, notes: e.target.value })}
            rows={2} className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded border border-gray-300 text-sm text-gray-700 hover:bg-gray-50">Cancel</button>
          <button type="submit" disabled={saving} className="px-4 py-2 rounded bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 disabled:opacity-50">
            {saving ? 'Saving…' : 'Add'}
          </button>
        </div>
      </form>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-xs font-medium text-gray-700 mb-1">{label}</span>
      {children}
    </label>
  );
}
