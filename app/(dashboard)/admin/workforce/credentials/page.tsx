'use client';

import { useState, useEffect } from 'react';
import { Award, Plus, CheckCircle, AlertTriangle, Clock, Loader2, Shield, Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatDateSafe } from '@/lib/dates';

interface Credential {
  id: number;
  employee_id: number;
  first_name: string;
  last_name: string;
  employee_number: string;
  credential_type: string;
  credential_name: string;
  issuing_authority: string | null;
  credential_number: string | null;
  issued_date: string | null;
  expiry_date: string | null;
  status: string;
  is_verified: boolean;
  document_url: string | null;
}

const CRED_TYPES = [
  { value: 'cdl', label: 'CDL' },
  { value: 'osha', label: 'OSHA' },
  { value: 'first_aid', label: 'First Aid/CPR' },
  { value: 'forklift', label: 'Forklift Certification' },
  { value: 'hazmat', label: 'Hazmat' },
  { value: 'custom', label: 'Other' },
];

type ViewFilter = 'all' | 'expiring' | 'expired';

export default function AdminCredentialsPage() {
  const [credentials, setCredentials] = useState<Credential[]>([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<ViewFilter>('all');
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [employees, setEmployees] = useState<Array<{ id: number; first_name: string; last_name: string }>>([]);
  const [form, setForm] = useState({ employee_id: '', credential_type: 'cdl', credential_name: '', issuing_authority: '', credential_number: '', issued_date: '', expiry_date: '', document_url: '' });

  useEffect(() => {
    const endpoint = view === 'expiring' ? '/api/workforce/credentials?expiring_soon=true' : '/api/workforce/credentials';
    Promise.all([
      fetch(endpoint).then(r => r.json()),
      fetch('/api/workforce/employees?limit=200').then(r => r.json()),
    ]).then(([credData, empData]) => {
      setCredentials(credData.credentials ?? []);
      setEmployees(empData.employees ?? []);
      setLoading(false);
    });
  }, [view]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const res = await fetch('/api/workforce/credentials', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...form, employee_id: parseInt(form.employee_id) }),
    });
    if (res.ok) {
      setShowForm(false);
      // Reload
      const data = await fetch('/api/workforce/credentials').then(r => r.json());
      setCredentials(data.credentials ?? []);
    }
    setSaving(false);
  }

  async function handleVerify(id: number) {
    await fetch('/api/workforce/credentials', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'verify', id }),
    });
    setCredentials(prev => prev.map(c => c.id === id ? { ...c, is_verified: true } : c));
  }

  const filtered = view === 'expired'
    ? credentials.filter(c => c.status === 'expired' || (c.expiry_date && new Date(c.expiry_date) < new Date()))
    : credentials;

  const expiringCount = credentials.filter(c => {
    if (!c.expiry_date) return false;
    const days = (new Date(c.expiry_date).getTime() - Date.now()) / 86400000;
    return days <= 30 && days > 0;
  }).length;
  const expiredCount = credentials.filter(c => c.expiry_date && new Date(c.expiry_date) < new Date()).length;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-gray-900">Credential Management</h1>
          <p className="text-sm text-gray-500 mt-1">Track certifications, licenses, and safety cards</p>
        </div>
        <button onClick={() => setShowForm(!showForm)} className="flex items-center gap-1.5 px-3 py-2 text-sm font-medium bg-teal-600 text-white rounded-lg hover:bg-teal-700">
          <Plus className="w-4 h-4" /> Add Credential
        </button>
      </div>

      {/* Alert cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <button onClick={() => setView('all')} className={cn('p-4 rounded-xl border text-left', view === 'all' ? 'border-teal-300 bg-teal-50' : 'border-gray-200 bg-white')}>
          <p className="text-xs text-gray-500">Total Credentials</p>
          <p className="text-2xl font-bold text-gray-900">{credentials.length}</p>
        </button>
        <button onClick={() => setView('expiring')} className={cn('p-4 rounded-xl border text-left', view === 'expiring' ? 'border-amber-300 bg-amber-50' : 'border-gray-200 bg-white')}>
          <p className="text-xs text-amber-600">Expiring (30 days)</p>
          <p className="text-2xl font-bold text-amber-700">{expiringCount}</p>
        </button>
        <button onClick={() => setView('expired')} className={cn('p-4 rounded-xl border text-left', view === 'expired' ? 'border-red-300 bg-red-50' : 'border-gray-200 bg-white')}>
          <p className="text-xs text-red-600">Expired</p>
          <p className="text-2xl font-bold text-red-700">{expiredCount}</p>
        </button>
      </div>

      {/* Create form */}
      {showForm && (
        <form onSubmit={handleCreate} className="bg-white border border-gray-200 rounded-xl p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Employee *</label>
              <select value={form.employee_id} onChange={e => setForm({...form, employee_id: e.target.value})} required className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm">
                <option value="">Select...</option>
                {employees.map(e => <option key={e.id} value={e.id}>{e.first_name} {e.last_name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Type *</label>
              <select value={form.credential_type} onChange={e => setForm({...form, credential_type: e.target.value})} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm">
                {CRED_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Credential Name *</label>
              <input value={form.credential_name} onChange={e => setForm({...form, credential_name: e.target.value})} required className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Issuing Authority</label>
              <input value={form.issuing_authority} onChange={e => setForm({...form, issuing_authority: e.target.value})} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Number</label>
              <input value={form.credential_number} onChange={e => setForm({...form, credential_number: e.target.value})} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Issued Date</label>
              <input type="date" value={form.issued_date} onChange={e => setForm({...form, issued_date: e.target.value})} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Expiry Date</label>
              <input type="date" value={form.expiry_date} onChange={e => setForm({...form, expiry_date: e.target.value})} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
            </div>
          </div>
          <div className="flex gap-2">
            <button type="submit" disabled={saving} className="px-4 py-2 text-sm font-medium bg-teal-600 text-white rounded-lg hover:bg-teal-700 disabled:opacity-50">
              {saving ? 'Saving...' : 'Add Credential'}
            </button>
            <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 text-sm text-gray-600 bg-gray-100 rounded-lg">Cancel</button>
          </div>
        </form>
      )}

      {/* Credentials table */}
      {loading ? (
        <div className="text-center py-16"><Loader2 className="w-6 h-6 animate-spin mx-auto text-gray-400" /></div>
      ) : filtered.length === 0 ? (
        <div className="text-center py-16 text-gray-400">
          <Award className="w-8 h-8 mx-auto mb-2 opacity-50" />
          <p className="text-sm">No credentials found</p>
        </div>
      ) : (
        <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500">
              <tr>
                <th className="px-4 py-3 text-left">Employee</th>
                <th className="px-4 py-3 text-left">Credential</th>
                <th className="px-4 py-3 text-left">Type</th>
                <th className="px-4 py-3 text-left">Expiry</th>
                <th className="px-4 py-3 text-center">Verified</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.map(cred => {
                const isExpired = cred.expiry_date && new Date(cred.expiry_date) < new Date();
                const isExpiring = !isExpired && cred.expiry_date && (new Date(cred.expiry_date).getTime() - Date.now()) / 86400000 <= 30;
                const daysLeft = cred.expiry_date ? Math.ceil((new Date(cred.expiry_date).getTime() - Date.now()) / 86400000) : null;

                return (
                  <tr key={cred.id} className={cn('hover:bg-gray-50', isExpired && 'bg-red-50/50')}>
                    <td className="px-4 py-3 font-medium text-gray-900">{cred.first_name} {cred.last_name}</td>
                    <td className="px-4 py-3">
                      <p className="text-gray-900">{cred.credential_name}</p>
                      {cred.credential_number && <p className="text-xs text-gray-500">#{cred.credential_number}</p>}
                    </td>
                    <td className="px-4 py-3 text-gray-600 capitalize">{cred.credential_type.replace('_', ' ')}</td>
                    <td className="px-4 py-3">
                      {cred.expiry_date ? (
                        <span className={cn('text-xs font-medium flex items-center gap-1',
                          isExpired ? 'text-red-600' : isExpiring ? 'text-amber-600' : 'text-gray-500')}>
                          {isExpired ? <AlertTriangle className="w-3 h-3" /> : isExpiring ? <Clock className="w-3 h-3" /> : null}
                          {formatDateSafe(cred.expiry_date)}
                          {daysLeft != null && !isExpired && <span className="text-[10px] ml-1">({daysLeft}d)</span>}
                        </span>
                      ) : <span className="text-gray-300">—</span>}
                    </td>
                    <td className="px-4 py-3 text-center">
                      {cred.is_verified ? (
                        <CheckCircle className="w-4 h-4 text-green-500 mx-auto" />
                      ) : (
                        <button onClick={() => handleVerify(cred.id)} className="text-xs text-teal-600 hover:text-teal-800 font-medium">Verify</button>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {cred.document_url && (
                        <a href={cred.document_url} target="_blank" className="text-xs text-teal-600 hover:text-teal-800">View</a>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
