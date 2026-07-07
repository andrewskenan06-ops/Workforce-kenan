'use client';

import { useState, useEffect } from 'react';

interface OfferLetter {
  id: number;
  application_id: number;
  token: string;
  position_title: string;
  pay_rate: string;
  pay_type: string;
  start_date: string;
  schedule: string;
  status: string;
  sent_at: string;
  viewed_at: string;
  accepted_at: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  created_at: string;
}

interface Application {
  id: number;
  first_name: string;
  last_name: string;
  email: string;
  position_applied: string;
  job_title: string;
  status: string;
}

const statusColors: Record<string, string> = {
  draft: 'bg-gray-100 text-gray-600',
  sent: 'bg-blue-100 text-blue-700',
  viewed: 'bg-yellow-100 text-yellow-700',
  accepted: 'bg-green-100 text-green-700',
  declined: 'bg-red-100 text-red-700',
};

export default function OffersAdmin() {
  const [offers, setOffers] = useState<OfferLetter[]>([]);
  const [candidates, setCandidates] = useState<Application[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [newOffer, setNewOffer] = useState({ application_id: 0, position_title: '', pay_rate: '', pay_type: 'hourly', start_date: '', schedule: '', additional_terms: '' });
  const [saving, setSaving] = useState(false);

  const loadOffers = () => {
    fetch('/api/admin/hiring/offers').then(r => r.json()).then(data => { setOffers(data); setLoading(false); });
  };

  useEffect(() => {
    loadOffers();
    // Load interview-stage candidates for creating offers
    fetch('/api/admin/hiring/applications?status=interview')
      .then(r => r.json())
      .then(setCandidates);
  }, []);

  const createOffer = async () => {
    if (!newOffer.application_id || !newOffer.position_title || !newOffer.pay_rate) return;
    setSaving(true);
    const res = await fetch('/api/admin/hiring/offers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newOffer),
    });
    if (res.ok) {
      setCreating(false);
      setNewOffer({ application_id: 0, position_title: '', pay_rate: '', pay_type: 'hourly', start_date: '', schedule: '', additional_terms: '' });
      loadOffers();
    }
    setSaving(false);
  };

  const sendOffer = async (id: number) => {
    if (!confirm('Send this offer letter to the candidate?')) return;
    await fetch('/api/admin/hiring/offers', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, action: 'send' }),
    });
    loadOffers();
  };

  const sendDocuments = async (id: number) => {
    if (!confirm('Send new hire documents to this candidate?')) return;
    await fetch('/api/admin/hiring/offers', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, action: 'send_documents' }),
    });
    alert('Documents sent! The candidate will receive an email with a link to complete all forms.');
    loadOffers();
  };

  const selectCandidate = (appId: number) => {
    const c = candidates.find(c => c.id === appId);
    if (c) {
      setNewOffer(prev => ({
        ...prev,
        application_id: appId,
        position_title: c.job_title || c.position_applied,
      }));
    }
  };

  return (
    <div>
      <div className="flex justify-between items-center mb-6">
        <h1 className="text-2xl font-bold text-gray-800">Offer Letters</h1>
        <button onClick={() => setCreating(true)}
          className="bg-[#0082ca] text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-[#006ba7]">
          + New Offer
        </button>
      </div>

      {/* Create Offer Modal */}
      {creating && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg shadow-xl max-w-lg w-full p-6">
            <h2 className="text-lg font-bold text-gray-800 mb-4">Create Offer Letter</h2>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Candidate *</label>
                {candidates.length === 0 ? (
                  <p className="text-sm text-gray-500">No candidates at interview stage. Move an applicant to &quot;Interview&quot; status first.</p>
                ) : (
                  <select value={newOffer.application_id} onChange={e => selectCandidate(parseInt(e.target.value))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm">
                    <option value={0}>Select candidate...</option>
                    {candidates.map(c => (
                      <option key={c.id} value={c.id}>{c.first_name} {c.last_name} — {c.job_title || c.position_applied}</option>
                    ))}
                  </select>
                )}
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Position Title *</label>
                  <input type="text" value={newOffer.position_title} onChange={e => setNewOffer(p => ({ ...p, position_title: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Pay Rate *</label>
                  <div className="flex gap-2">
                    <input type="text" value={newOffer.pay_rate} onChange={e => setNewOffer(p => ({ ...p, pay_rate: e.target.value }))}
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" placeholder="18.00" />
                    <select value={newOffer.pay_type} onChange={e => setNewOffer(p => ({ ...p, pay_type: e.target.value }))}
                      className="border border-gray-300 rounded-lg px-3 py-2 text-sm">
                      <option value="hourly">hourly</option>
                      <option value="salary">salary</option>
                    </select>
                  </div>
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Start Date</label>
                <input type="date" value={newOffer.start_date} onChange={e => setNewOffer(p => ({ ...p, start_date: e.target.value }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Schedule</label>
                <input type="text" value={newOffer.schedule} onChange={e => setNewOffer(p => ({ ...p, schedule: e.target.value }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" placeholder="Monday-Friday, 7am-4pm" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Additional Terms</label>
                <textarea value={newOffer.additional_terms} onChange={e => setNewOffer(p => ({ ...p, additional_terms: e.target.value }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" rows={3} placeholder="Any additional terms or notes..." />
              </div>
            </div>
            <div className="flex gap-3 mt-6">
              <button onClick={createOffer} disabled={saving || !newOffer.application_id}
                className="bg-[#00ce7c] text-white px-6 py-2 rounded-lg font-medium hover:bg-[#00b86e] disabled:opacity-50">
                {saving ? 'Creating...' : 'Create Offer Letter'}
              </button>
              <button onClick={() => setCreating(false)} className="border border-gray-300 px-6 py-2 rounded-lg text-gray-700">Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* Offers list */}
      {loading ? (
        <div className="text-gray-500">Loading...</div>
      ) : offers.length === 0 ? (
        <div className="bg-white rounded-lg border border-gray-200 p-12 text-center text-gray-500">
          No offer letters yet. Create one to send to a candidate.
        </div>
      ) : (
        <div className="bg-white rounded-lg border border-gray-200 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b">
              <tr>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Candidate</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Position</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Pay</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Start Date</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Status</th>
                <th className="text-right px-4 py-3 font-medium text-gray-600">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {offers.map(o => (
                <tr key={o.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3">
                    <div className="font-medium text-gray-800">{o.first_name} {o.last_name}</div>
                    <div className="text-xs text-gray-500">{o.email}</div>
                  </td>
                  <td className="px-4 py-3 text-gray-600">{o.position_title}</td>
                  <td className="px-4 py-3 text-gray-600">${o.pay_rate} {o.pay_type}</td>
                  <td className="px-4 py-3 text-gray-600">{o.start_date ? new Date(o.start_date).toLocaleDateString() : '-'}</td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-1 rounded-full text-xs font-medium capitalize ${statusColors[o.status] || 'bg-gray-100'}`}>
                      {o.status}
                    </span>
                    {o.viewed_at && o.status === 'viewed' && <div className="text-xs text-gray-400 mt-1">Viewed {new Date(o.viewed_at).toLocaleDateString()}</div>}
                  </td>
                  <td className="px-4 py-3 text-right space-x-2">
                    {o.status === 'draft' && (
                      <button onClick={() => sendOffer(o.id)} className="text-xs bg-[#0082ca] text-white px-3 py-1 rounded hover:bg-[#006ba7]">
                        Send Offer
                      </button>
                    )}
                    {o.status === 'accepted' && (
                      <button onClick={() => sendDocuments(o.id)} className="text-xs bg-[#00ce7c] text-white px-3 py-1 rounded hover:bg-[#00b86e]">
                        Send Documents
                      </button>
                    )}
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
