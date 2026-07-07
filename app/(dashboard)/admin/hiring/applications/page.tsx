'use client';

import { useState, useEffect, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';

interface Application {
  id: number;
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  zip_code: string;
  date_of_birth: string;
  position_applied: string;
  job_title: string;
  status: string;
  created_at: string;
  admin_notes: string;
  drivers_license_state: string;
  drivers_license_number: string;
  drivers_license_expiration: string;
  drivers_license_photo_url: string;
  resume_url: string;
  employment_history: any[];
  criminal_charges_pending: string;
  deferred_prosecution: string;
  emergency_contact_name: string;
  emergency_contact_phone: string;
  marital_status: string;
  token: string;
}

const statusColors: Record<string, string> = {
  new: 'bg-blue-100 text-blue-700',
  reviewing: 'bg-yellow-100 text-yellow-700',
  interview: 'bg-purple-100 text-purple-700',
  offered: 'bg-green-100 text-green-700',
  hired: 'bg-emerald-100 text-emerald-700',
  rejected: 'bg-red-100 text-red-700',
};

const statusOrder = ['new', 'reviewing', 'interview', 'offered', 'hired', 'rejected'];

function formatDate(val: string | null | undefined): string {
  if (!val) return '-';
  const d = new Date(val);
  if (isNaN(d.getTime())) return val;
  return d.toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' });
}

export default function ApplicationsAdminPage() {
  return (
    <Suspense fallback={<div className="p-6 text-gray-500">Loading...</div>}>
      <ApplicationsAdmin />
    </Suspense>
  );
}

function ApplicationsAdmin() {
  const searchParams = useSearchParams();
  const [applications, setApplications] = useState<Application[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState(searchParams.get('status') || '');
  const [selected, setSelected] = useState<Application | null>(null);
  const [updating, setUpdating] = useState(false);
  const [showOfferForm, setShowOfferForm] = useState(false);
  const [offerData, setOfferData] = useState({ pay_rate: '', pay_type: 'hourly', start_date: '', schedule: '', additional_terms: '' });
  const [sendingOffer, setSendingOffer] = useState(false);
  const [showInterviewForm, setShowInterviewForm] = useState(false);
  const [interviewDate, setInterviewDate] = useState('');
  const [interviewNotes, setInterviewNotes] = useState('');

  const loadApplications = () => {
    const params = filter ? `?status=${filter}` : '';
    fetch(`/api/admin/hiring/applications${params}`)
      .then(r => r.json())
      .then(data => { setApplications(data); setLoading(false); });
  };

  useEffect(() => { loadApplications(); }, [filter]);

  const updateStatus = async (id: number, status: string, notes?: string) => {
    if (status === 'offered') {
      setShowOfferForm(true);
      return;
    }
    if (status === 'interview') {
      setShowInterviewForm(true);
      return;
    }
    setUpdating(true);
    const res = await fetch('/api/admin/hiring/applications', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, status, notes }),
    });
    if (res.ok) {
      const updated = await res.json();
      loadApplications();
      if (selected?.id === id) {
        setSelected(prev => prev ? { ...prev, status: updated.status, admin_notes: updated.admin_notes } : null);
      }
    }
    setUpdating(false);
  };

  const createAndSendOffer = async () => {
    if (!selected || !offerData.pay_rate) return;
    setSendingOffer(true);
    try {
      // 1. Create the offer letter
      const createRes = await fetch('/api/admin/hiring/offers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          application_id: selected.id,
          position_title: selected.job_title || selected.position_applied,
          ...offerData,
        }),
      });
      if (!createRes.ok) throw new Error('Failed to create offer');
      const offer = await createRes.json();

      // 2. Send it immediately
      await fetch('/api/admin/hiring/offers', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: offer.id, action: 'send' }),
      });

      setShowOfferForm(false);
      setOfferData({ pay_rate: '', pay_type: 'hourly', start_date: '', schedule: '', additional_terms: '' });
      loadApplications();
      setSelected(prev => prev ? { ...prev, status: 'offered' } : null);
      alert(`Offer letter sent to ${selected.email}!`);
    } catch (err) {
      alert('Failed to send offer letter. Please try again.');
    } finally {
      setSendingOffer(false);
    }
  };

  const confirmInterview = async () => {
    if (!selected) return;
    const notes = interviewDate
      ? `Interview scheduled: ${new Date(interviewDate).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}${interviewNotes ? '. ' + interviewNotes : ''}`
      : interviewNotes || undefined;

    setUpdating(true);
    const res = await fetch('/api/admin/hiring/applications', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: selected.id, status: 'interview', notes }),
    });
    if (res.ok) {
      const updated = await res.json();
      loadApplications();
      setSelected(prev => prev ? { ...prev, status: updated.status, admin_notes: updated.admin_notes } : null);
    }
    setShowInterviewForm(false);
    setInterviewDate('');
    setInterviewNotes('');
    setUpdating(false);
  };

  return (
    <div>
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 mb-6">
        <h1 className="text-2xl font-bold text-gray-800">Applications <span className="text-lg font-normal text-gray-500">({applications.length})</span></h1>
        <div className="flex gap-2 flex-wrap">
          <button onClick={() => setFilter('')}
            className={`px-3 py-1 rounded-full text-xs font-medium border ${!filter ? 'bg-[#023F62] text-white border-[#023F62]' : 'border-gray-300 text-gray-600 hover:bg-gray-50'}`}>
            All
          </button>
          {statusOrder.map(s => (
            <button key={s} onClick={() => setFilter(s)}
              className={`px-3 py-1 rounded-full text-xs font-medium border capitalize ${filter === s ? 'bg-[#023F62] text-white border-[#023F62]' : 'border-gray-300 text-gray-600 hover:bg-gray-50'}`}>
              {s}
            </button>
          ))}
        </div>
      </div>

      {/* Detail Panel */}
      {selected && (
        <div className="fixed inset-0 bg-black/50 flex items-start justify-center z-50 p-4 pt-10 overflow-y-auto">
          <div className="bg-white rounded-lg shadow-xl max-w-2xl w-full p-6">
            <div className="flex justify-between items-start mb-4">
              <div>
                <h2 className="text-xl font-bold text-gray-800">{selected.first_name} {selected.last_name} <span className="text-sm font-normal text-gray-400">#{selected.id}</span></h2>
                <p className="text-sm text-gray-500">{selected.job_title || selected.position_applied} &bull; Applied {new Date(selected.created_at).toLocaleDateString()}</p>
              </div>
              <button onClick={() => setSelected(null)} className="text-gray-400 hover:text-gray-700 text-xl">&times;</button>
            </div>

            <div className="space-y-4">
              {/* Status actions — click to change */}
              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1.5">Click to change status:</label>
                <div className="flex gap-2 flex-wrap">
                  {statusOrder.map(s => (
                    <button key={s} onClick={() => { if (s !== selected.status && confirm(`Move ${selected.first_name} to "${s}"?`)) updateStatus(selected.id, s); }}
                      disabled={updating}
                      className={`px-3 py-1.5 rounded text-xs font-medium capitalize transition-all ${
                        s === selected.status
                          ? `${statusColors[s]} ring-2 ring-offset-1 ring-gray-400 cursor-default`
                          : `${statusColors[s]} opacity-60 hover:opacity-100 hover:scale-105 cursor-pointer`
                      } ${updating ? 'opacity-30' : ''}`}>
                      {s === selected.status ? `${s} (current)` : `Move to ${s}`}
                    </button>
                  ))}
                </div>
              </div>

              {/* Offer letter form - shown when clicking "Move to offered" */}
              {/* Interview date picker */}
              {showInterviewForm && (
                <div className="bg-purple-50 border border-purple-200 rounded-lg p-4">
                  <h4 className="font-bold text-purple-800 mb-3">Schedule Interview for {selected.first_name}</h4>
                  <div className="grid grid-cols-2 gap-3 mb-3">
                    <div>
                      <label className="block text-xs font-medium text-gray-700 mb-1">Interview Date & Time</label>
                      <input type="datetime-local" value={interviewDate} onChange={e => setInterviewDate(e.target.value)}
                        className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-700 mb-1">Notes (location, who to ask for, etc.)</label>
                      <input type="text" value={interviewNotes} onChange={e => setInterviewNotes(e.target.value)}
                        placeholder="e.g. Ask for Justin at the front office" className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button onClick={confirmInterview} disabled={updating}
                      className="bg-purple-600 text-white px-4 py-2 rounded text-sm font-medium hover:bg-purple-700 disabled:opacity-50">
                      {updating ? 'Saving...' : 'Confirm Interview'}
                    </button>
                    <button onClick={() => setShowInterviewForm(false)} className="border border-gray-300 px-4 py-2 rounded text-sm text-gray-600">
                      Cancel
                    </button>
                  </div>
                  <p className="text-xs text-gray-500 mt-2">The candidate will receive an email notification that they&apos;ve been selected for an interview.</p>
                </div>
              )}

              {/* Offer letter form */}
              {showOfferForm && (
                <div className="bg-green-50 border border-green-200 rounded-lg p-4">
                  <h4 className="font-bold text-green-800 mb-3">Send Offer Letter to {selected.first_name}</h4>
                  <div className="grid grid-cols-2 gap-3 mb-3">
                    <div>
                      <label className="block text-xs font-medium text-gray-700 mb-1">Pay Rate *</label>
                      <div className="flex gap-2">
                        <input type="text" value={offerData.pay_rate} onChange={e => setOfferData(p => ({ ...p, pay_rate: e.target.value }))}
                          placeholder="18.00" className="flex-1 border border-gray-300 rounded px-3 py-2 text-sm" />
                        <select value={offerData.pay_type} onChange={e => setOfferData(p => ({ ...p, pay_type: e.target.value }))}
                          className="border border-gray-300 rounded px-2 py-2 text-sm">
                          <option value="hourly">/hr</option>
                          <option value="salary">/yr</option>
                        </select>
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-700 mb-1">Start Date</label>
                      <input type="date" value={offerData.start_date} onChange={e => setOfferData(p => ({ ...p, start_date: e.target.value }))}
                        className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
                    </div>
                  </div>
                  <div className="mb-3">
                    <label className="block text-xs font-medium text-gray-700 mb-1">Schedule</label>
                    <input type="text" value={offerData.schedule} onChange={e => setOfferData(p => ({ ...p, schedule: e.target.value }))}
                      placeholder="Monday-Friday, 7:00am - 4:00pm" className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
                  </div>
                  <div className="mb-3">
                    <label className="block text-xs font-medium text-gray-700 mb-1">Additional Terms (optional)</label>
                    <textarea value={offerData.additional_terms} onChange={e => setOfferData(p => ({ ...p, additional_terms: e.target.value }))}
                      placeholder="Any additional terms, bonuses, benefits..." className="w-full border border-gray-300 rounded px-3 py-2 text-sm" rows={2} />
                  </div>
                  <div className="flex gap-2">
                    <button onClick={createAndSendOffer} disabled={sendingOffer || !offerData.pay_rate}
                      className="bg-green-600 text-white px-4 py-2 rounded text-sm font-medium hover:bg-green-700 disabled:opacity-50">
                      {sendingOffer ? 'Sending...' : 'Create & Send Offer Letter'}
                    </button>
                    <button onClick={() => setShowOfferForm(false)} className="border border-gray-300 px-4 py-2 rounded text-sm text-gray-600">
                      Cancel
                    </button>
                  </div>
                  <p className="text-xs text-gray-500 mt-2">This will email {selected.email} with the offer letter and a link to accept & sign.</p>
                </div>
              )}

              {/* Contact info */}
              <div className="grid grid-cols-2 gap-3 bg-gray-50 rounded-lg p-4">
                <div><span className="text-xs text-gray-500 block">Email</span><a href={`mailto:${selected.email}`} className="text-sm text-[#0082ca]">{selected.email}</a></div>
                <div><span className="text-xs text-gray-500 block">Phone</span><a href={`tel:${selected.phone}`} className="text-sm text-[#0082ca]">{selected.phone}</a></div>
                <div className="col-span-2"><span className="text-xs text-gray-500 block">Address</span><span className="text-sm">{selected.address}, {selected.city}, {selected.state} {selected.zip_code}</span></div>
                {selected.date_of_birth && <div><span className="text-xs text-gray-500 block">DOB</span><span className="text-sm">{formatDate(selected.date_of_birth)}</span></div>}
                {selected.marital_status && <div><span className="text-xs text-gray-500 block">Marital Status</span><span className="text-sm capitalize">{selected.marital_status}</span></div>}
                {selected.emergency_contact_name && <div><span className="text-xs text-gray-500 block">Emergency Contact</span><span className="text-sm">{selected.emergency_contact_name} - {selected.emergency_contact_phone}</span></div>}
              </div>

              {/* Driver's license */}
              {(selected.drivers_license_number || selected.drivers_license_photo_url) && (
                <div className="bg-blue-50 rounded-lg p-4">
                  <h4 className="text-sm font-semibold text-gray-700 mb-2">Driver&apos;s License</h4>
                  <div className="grid grid-cols-3 gap-3 text-sm mb-3">
                    <div><span className="text-xs text-gray-500 block">State</span>{selected.drivers_license_state}</div>
                    <div><span className="text-xs text-gray-500 block">Number</span>{selected.drivers_license_number}</div>
                    <div><span className="text-xs text-gray-500 block">Expires</span>{formatDate(selected.drivers_license_expiration)}</div>
                  </div>
                  {selected.drivers_license_photo_url && (
                    <a href={selected.drivers_license_photo_url} target="_blank" rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-[#0082ca] hover:underline">
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                      View License Photo
                    </a>
                  )}
                </div>
              )}

              {/* Resume */}
              {selected.resume_url && (
                <div className="bg-gray-50 rounded-lg p-4">
                  <a href={selected.resume_url} target="_blank" rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 text-sm text-[#0082ca] hover:underline font-medium">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                    View Resume
                  </a>
                </div>
              )}

              {/* Employment history */}
              {selected.employment_history && selected.employment_history.length > 0 && (
                <div>
                  <h4 className="text-sm font-semibold text-gray-700 mb-2">Employment History</h4>
                  <div className="space-y-3">
                    {selected.employment_history.map((emp: any, idx: number) => (
                      <div key={idx} className="bg-gray-50 rounded-lg p-3 text-sm">
                        <div className="font-medium">{emp.employer_name} — {emp.position_held}</div>
                        <div className="text-gray-500">{emp.address}</div>
                        <div className="text-gray-500">{formatDate(emp.from_date)} to {formatDate(emp.to_date)} {emp.salary && `| ${emp.salary}`}</div>
                        {emp.reason_for_leaving && <div className="text-gray-500">Left: {emp.reason_for_leaving}</div>}
                        {emp.contact_person && <div className="text-gray-500">Contact: {emp.contact_person} {emp.phone}</div>}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Background answers */}
              {(selected.criminal_charges_pending || selected.deferred_prosecution) && (
                <div className="bg-red-50 rounded-lg p-4">
                  <h4 className="text-sm font-semibold text-red-700 mb-2">Background Answers</h4>
                  {selected.criminal_charges_pending && (
                    <div className="mb-2"><span className="text-xs text-red-500 block">Criminal charges pending?</span><span className="text-sm">{selected.criminal_charges_pending}</span></div>
                  )}
                  {selected.deferred_prosecution && (
                    <div><span className="text-xs text-red-500 block">Deferred prosecution?</span><span className="text-sm">{selected.deferred_prosecution}</span></div>
                  )}
                </div>
              )}

              {/* Notes */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Admin Notes</label>
                <textarea value={selected.admin_notes || ''} onChange={e => setSelected(prev => prev ? { ...prev, admin_notes: e.target.value } : null)}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" rows={3} placeholder="Internal notes..." />
                <button onClick={() => updateStatus(selected.id, selected.status, selected.admin_notes)} disabled={updating}
                  className="mt-2 bg-gray-100 text-gray-700 px-4 py-1 rounded text-sm hover:bg-gray-200 disabled:opacity-50">
                  Save Notes
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Applications list */}
      {loading ? (
        <div className="text-gray-500">Loading...</div>
      ) : applications.length === 0 ? (
        <div className="bg-white rounded-lg border border-gray-200 p-12 text-center text-gray-500">
          No applications {filter ? `with status "${filter}"` : 'yet'}.
        </div>
      ) : (
        <div className="bg-white rounded-lg border border-gray-200 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b">
              <tr>
                <th className="text-left px-4 py-3 font-medium text-gray-600 w-12">#</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Applicant</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Position</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Contact</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Applied</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Status</th>
                <th className="text-right px-4 py-3 font-medium text-gray-600">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {applications.map(app => (
                <tr key={app.id} className="hover:bg-gray-50 cursor-pointer" onClick={() => setSelected(app)}>
                  <td className="px-4 py-3 text-xs text-gray-400">{app.id}</td>
                  <td className="px-4 py-3 font-medium text-gray-800">{app.first_name} {app.last_name}</td>
                  <td className="px-4 py-3 text-gray-600">{app.job_title || app.position_applied}</td>
                  <td className="px-4 py-3">
                    <div className="text-gray-600">{app.email}</div>
                    <div className="text-xs text-gray-400">{app.phone}</div>
                  </td>
                  <td className="px-4 py-3 text-gray-500">{new Date(app.created_at).toLocaleDateString()}</td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-1 rounded-full text-xs font-medium capitalize ${statusColors[app.status] || 'bg-gray-100'}`}>
                      {app.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button onClick={(e) => { e.stopPropagation(); setSelected(app); }}
                      className="text-xs text-[#0082ca] hover:underline">View</button>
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
