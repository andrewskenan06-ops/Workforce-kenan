'use client';

import { useState, useEffect } from 'react';

interface JobPosting {
  id: number;
  title: string;
  slug: string;
  department: string;
  location: string;
  employment_type: string;
  description: string;
  requirements: string;
  pay_range: string;
  is_driver_position: boolean;
  status: string;
  sort_order: number;
  created_at: string;
}

const positionPresets = [
  { title: 'Flatbed Driver', dept: 'Operations', driver: true },
  { title: 'Dump Truck Driver', dept: 'Operations', driver: true },
  { title: 'Loader', dept: 'Yard', driver: false },
  { title: 'Heavy Equipment Operator', dept: 'Yard', driver: false },
  { title: 'Developer', dept: 'Technology', driver: false },
  { title: 'Office Attendant', dept: 'Office', driver: false },
  { title: 'Customer Service Attendant', dept: 'Office', driver: false },
];

export default function JobPostingsAdmin() {
  const [postings, setPostings] = useState<JobPosting[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Partial<JobPosting> | null>(null);
  const [saving, setSaving] = useState(false);

  const loadPostings = () => {
    fetch('/api/admin/hiring/postings')
      .then(r => r.json())
      .then(data => { setPostings(data); setLoading(false); });
  };

  useEffect(() => { loadPostings(); }, []);

  const handleSave = async () => {
    if (!editing?.title) return;
    setSaving(true);

    const method = editing.id ? 'PATCH' : 'POST';
    const res = await fetch('/api/admin/hiring/postings', {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(editing),
    });

    if (res.ok) {
      setEditing(null);
      loadPostings();
    }
    setSaving(false);
  };

  const toggleStatus = async (posting: JobPosting) => {
    const newStatus = posting.status === 'active' ? 'closed' : 'active';
    await fetch('/api/admin/hiring/postings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: posting.id, status: newStatus }),
    });
    loadPostings();
  };

  const deletePosting = async (id: number) => {
    if (!confirm('Delete this job posting?')) return;
    await fetch(`/api/admin/hiring/postings?id=${id}`, { method: 'DELETE' });
    loadPostings();
  };

  const applyPreset = (preset: typeof positionPresets[0]) => {
    setEditing(prev => ({
      ...prev,
      title: preset.title,
      department: preset.dept,
      is_driver_position: preset.driver,
    }));
  };

  return (
    <div>
      <div className="flex justify-between items-center mb-6">
        <h1 className="text-2xl font-bold text-gray-800">Job Postings</h1>
        <button onClick={() => setEditing({ status: 'draft', employment_type: 'full_time', location: 'Conley, GA' })}
          className="bg-[#0082ca] text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-[#006ba7]">
          + New Posting
        </button>
      </div>

      {/* Editor Modal */}
      {editing && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg shadow-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6">
            <h2 className="text-lg font-bold text-gray-800 mb-4">{editing.id ? 'Edit' : 'New'} Job Posting</h2>

            {/* Quick presets */}
            {!editing.id && (
              <div className="mb-4">
                <label className="block text-sm font-medium text-gray-700 mb-2">Quick Fill from Position</label>
                <div className="flex flex-wrap gap-2">
                  {positionPresets.map(p => (
                    <button key={p.title} onClick={() => applyPreset(p)}
                      className="text-xs bg-gray-100 hover:bg-gray-200 px-3 py-1 rounded-full">{p.title}</button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Title *</label>
                  <input type="text" value={editing.title || ''} onChange={e => setEditing(p => ({ ...p, title: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Department</label>
                  <input type="text" value={editing.department || ''} onChange={e => setEditing(p => ({ ...p, department: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" placeholder="e.g. Operations, Office" />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Location</label>
                  <input type="text" value={editing.location || ''} onChange={e => setEditing(p => ({ ...p, location: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Type</label>
                  <select value={editing.employment_type || 'full_time'} onChange={e => setEditing(p => ({ ...p, employment_type: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm">
                    <option value="full_time">Full Time</option>
                    <option value="part_time">Part Time</option>
                    <option value="seasonal">Seasonal</option>
                    <option value="contract">Contract</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Pay Range</label>
                  <input type="text" value={editing.pay_range || ''} onChange={e => setEditing(p => ({ ...p, pay_range: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" placeholder="$15-$20/hr" />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Description</label>
                <textarea value={editing.description || ''} onChange={e => setEditing(p => ({ ...p, description: e.target.value }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" rows={4} placeholder="Describe the role..." />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Requirements</label>
                <textarea value={editing.requirements || ''} onChange={e => setEditing(p => ({ ...p, requirements: e.target.value }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" rows={4} placeholder="List requirements..." />
              </div>
              <div className="flex items-center gap-4">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={editing.is_driver_position || false}
                    onChange={e => setEditing(p => ({ ...p, is_driver_position: e.target.checked }))} />
                  <span className="text-sm text-gray-700">CDL / Driver position (adds DOT drug testing form to new hire docs)</span>
                </label>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Status</label>
                <select value={editing.status || 'draft'} onChange={e => setEditing(p => ({ ...p, status: e.target.value }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm">
                  <option value="draft">Draft</option>
                  <option value="active">Active (visible on /careers)</option>
                  <option value="closed">Closed</option>
                </select>
              </div>
            </div>

            <div className="flex gap-3 mt-6">
              <button onClick={handleSave} disabled={saving}
                className="bg-[#00ce7c] text-white px-6 py-2 rounded-lg font-medium hover:bg-[#00b86e] disabled:opacity-50">
                {saving ? 'Saving...' : 'Save'}
              </button>
              <button onClick={() => setEditing(null)} className="border border-gray-300 px-6 py-2 rounded-lg text-gray-700 hover:bg-gray-50">
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Postings list */}
      {loading ? (
        <div className="text-gray-500">Loading...</div>
      ) : postings.length === 0 ? (
        <div className="bg-white rounded-lg border border-gray-200 p-12 text-center">
          <p className="text-gray-500 mb-4">No job postings yet. Create your first one to start receiving applications.</p>
        </div>
      ) : (
        <div className="bg-white rounded-lg border border-gray-200 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b">
              <tr>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Position</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Department</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Type</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Status</th>
                <th className="text-right px-4 py-3 font-medium text-gray-600">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {postings.map(p => (
                <tr key={p.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3">
                    <span className="font-medium text-gray-800">{p.title}</span>
                    {p.is_driver_position && <span className="ml-2 bg-blue-100 text-blue-700 text-xs px-1.5 py-0.5 rounded">CDL</span>}
                    {p.pay_range && <div className="text-xs text-gray-500">{p.pay_range}</div>}
                  </td>
                  <td className="px-4 py-3 text-gray-600">{p.department || '-'}</td>
                  <td className="px-4 py-3 text-gray-600 capitalize">{p.employment_type?.replace('_', ' ')}</td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-1 rounded-full text-xs font-medium ${
                      p.status === 'active' ? 'bg-green-100 text-green-700' :
                      p.status === 'closed' ? 'bg-red-100 text-red-700' : 'bg-gray-100 text-gray-600'
                    }`}>{p.status}</span>
                  </td>
                  <td className="px-4 py-3 text-right space-x-2">
                    <button onClick={() => toggleStatus(p)} className="text-xs text-[#0082ca] hover:underline">
                      {p.status === 'active' ? 'Close' : 'Activate'}
                    </button>
                    <button onClick={() => setEditing(p)} className="text-xs text-gray-600 hover:underline">Edit</button>
                    <button onClick={() => deletePosting(p.id)} className="text-xs text-red-500 hover:underline">Delete</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
