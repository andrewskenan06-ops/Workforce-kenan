'use client';

import { useState, useEffect } from 'react';
import { FileText, Plus, Upload, Eye, EyeOff, CheckCircle, Loader2, Trash2, X, Users } from 'lucide-react';
import { cn } from '@/lib/utils';

interface Doc {
  id: number;
  title: string;
  category: string;
  description: string | null;
  file_url: string;
  file_name: string | null;
  visible_to_employees: boolean;
  requires_ack: boolean;
  version: number;
  employee_id: number | null;
  first_name: string | null;
  last_name: string | null;
  created_at: string;
}

const CATEGORIES = [
  { value: 'policy', label: 'Company Policy' },
  { value: 'handbook', label: 'Employee Handbook' },
  { value: 'offer_letter', label: 'Offer Letter' },
  { value: 'tax_form', label: 'Tax Form' },
  { value: 'other', label: 'Other' },
];

export default function AdminDocumentsPage() {
  const [documents, setDocuments] = useState<Doc[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ title: '', category: 'policy', description: '', file_url: '', file_name: '', visible_to_employees: true, requires_ack: false, employee_id: '' });

  useEffect(() => {
    fetch('/api/workforce/documents').then(r => r.json()).then(d => { setDocuments(d.documents ?? []); setLoading(false); });
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const res = await fetch('/api/workforce/documents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...form, employee_id: form.employee_id ? parseInt(form.employee_id) : null }),
    });
    if (res.ok) {
      const data = await res.json();
      setDocuments(prev => [data.document, ...prev]);
      setShowForm(false);
      setForm({ title: '', category: 'policy', description: '', file_url: '', file_name: '', visible_to_employees: true, requires_ack: false, employee_id: '' });
    }
    setSaving(false);
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-gray-900">Document Center</h1>
          <p className="text-sm text-gray-500 mt-1">Upload and manage company and employee documents</p>
        </div>
        <button onClick={() => setShowForm(!showForm)} className="flex items-center gap-1.5 px-3 py-2 text-sm font-medium bg-teal-600 text-white rounded-lg hover:bg-teal-700">
          <Plus className="w-4 h-4" /> Add Document
        </button>
      </div>

      {/* Create form */}
      {showForm && (
        <form onSubmit={handleCreate} className="bg-white border border-gray-200 rounded-xl p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Title *</label>
              <input value={form.title} onChange={e => setForm({...form, title: e.target.value})} required className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Category</label>
              <select value={form.category} onChange={e => setForm({...form, category: e.target.value})} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm">
                {CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Description</label>
            <textarea value={form.description} onChange={e => setForm({...form, description: e.target.value})} rows={2} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">File URL *</label>
              <input value={form.file_url} onChange={e => setForm({...form, file_url: e.target.value})} required placeholder="https://..." className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Employee ID (blank = company-wide)</label>
              <input value={form.employee_id} onChange={e => setForm({...form, employee_id: e.target.value})} placeholder="Leave blank for all employees" className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
            </div>
          </div>
          <div className="flex items-center gap-6">
            <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
              <input type="checkbox" checked={form.visible_to_employees} onChange={e => setForm({...form, visible_to_employees: e.target.checked})} className="rounded border-gray-300 text-teal-600" />
              Visible to employees
            </label>
            <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
              <input type="checkbox" checked={form.requires_ack} onChange={e => setForm({...form, requires_ack: e.target.checked})} className="rounded border-gray-300 text-teal-600" />
              Require acknowledgment
            </label>
          </div>
          <div className="flex gap-2">
            <button type="submit" disabled={saving} className="px-4 py-2 text-sm font-medium bg-teal-600 text-white rounded-lg hover:bg-teal-700 disabled:opacity-50">
              {saving ? 'Saving...' : 'Upload Document'}
            </button>
            <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 text-sm text-gray-600 bg-gray-100 rounded-lg hover:bg-gray-200">Cancel</button>
          </div>
        </form>
      )}

      {/* Document list */}
      {loading ? (
        <div className="text-center py-16"><Loader2 className="w-6 h-6 animate-spin mx-auto text-gray-400" /></div>
      ) : documents.length === 0 ? (
        <div className="text-center py-16 text-gray-400">
          <FileText className="w-8 h-8 mx-auto mb-2 opacity-50" />
          <p className="text-sm">No documents uploaded yet</p>
        </div>
      ) : (
        <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500">
              <tr>
                <th className="px-4 py-3 text-left">Document</th>
                <th className="px-4 py-3 text-left">Category</th>
                <th className="px-4 py-3 text-left">Assigned To</th>
                <th className="px-4 py-3 text-center">Visible</th>
                <th className="px-4 py-3 text-center">Ack Required</th>
                <th className="px-4 py-3 text-left">Uploaded</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {documents.map(doc => (
                <tr key={doc.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3">
                    <a href={doc.file_url} target="_blank" className="font-medium text-teal-600 hover:text-teal-800">{doc.title}</a>
                    {doc.description && <p className="text-xs text-gray-500 mt-0.5 truncate max-w-xs">{doc.description}</p>}
                  </td>
                  <td className="px-4 py-3 text-gray-600 capitalize">{doc.category.replace('_', ' ')}</td>
                  <td className="px-4 py-3 text-gray-600">
                    {doc.employee_id ? `${doc.first_name} ${doc.last_name}` : <span className="flex items-center gap-1 text-xs"><Users className="w-3 h-3" /> All</span>}
                  </td>
                  <td className="px-4 py-3 text-center">
                    {doc.visible_to_employees ? <Eye className="w-4 h-4 text-green-500 mx-auto" /> : <EyeOff className="w-4 h-4 text-gray-300 mx-auto" />}
                  </td>
                  <td className="px-4 py-3 text-center">
                    {doc.requires_ack ? <CheckCircle className="w-4 h-4 text-amber-500 mx-auto" /> : <span className="text-gray-300">—</span>}
                  </td>
                  <td className="px-4 py-3 text-xs text-gray-500">{new Date(doc.created_at).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
