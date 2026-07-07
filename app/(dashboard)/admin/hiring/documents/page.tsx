'use client';

import { useState, useEffect } from 'react';

interface OfferWithDocs {
  id: number;
  first_name: string;
  last_name: string;
  email: string;
  position_title: string;
  status: string;
  accepted_at: string;
}

interface DocumentSubmission {
  id: number;
  token: string;
  template_name: string;
  template_slug: string;
  document_type: string;
  status: string;
  form_data: Record<string, string>;
  signature_url: string;
  signed_name: string;
  signed_at: string;
  reviewed_at: string;
}

interface ChecklistItem {
  id: number;
  name: string;
  category: string;
  description: string;
  is_driver_only: boolean;
  completed: boolean;
  completed_by_name: string;
  completed_at: string;
  notes: string;
}

export default function DocumentsAdmin() {
  const [offers, setOffers] = useState<OfferWithDocs[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedOffer, setSelectedOffer] = useState<OfferWithDocs | null>(null);
  const [submissions, setSubmissions] = useState<DocumentSubmission[]>([]);
  const [checklist, setChecklist] = useState<ChecklistItem[]>([]);
  const [viewingDoc, setViewingDoc] = useState<DocumentSubmission | null>(null);
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [activeTab, setActiveTab] = useState<'documents' | 'checklist' | 'credentials'>('documents');
  const [editingNotes, setEditingNotes] = useState<number | null>(null);
  const [noteText, setNoteText] = useState('');
  const [creds, setCreds] = useState({
    employee_name: '', position: '', start_date: '',
    company_email: '', email_password: '', teams_notes: '',
    netsuite_url: 'https://system.netsuite.com', netsuite_email: '', netsuite_password: '', netsuite_role: '',
    workforce_url: '', workforce_username: '', workforce_password: '',
    contivio_extension: '', contivio_username: '', contivio_password: '',
    additional_systems: '', wifi_password: '', manager_notes: '',
  });
  const [sendingCreds, setSendingCreds] = useState(false);
  const [credsSent, setCredsSent] = useState(false);

  // Email packet modal state
  const [showEmailPacket, setShowEmailPacket] = useState(false);
  const [packetRecipient, setPacketRecipient] = useState(process.env.NEXT_PUBLIC_HIRING_MANAGER_EMAIL || '');
  const [packetMessage, setPacketMessage] = useState('');
  const [packetIncludeResume, setPacketIncludeResume] = useState(true);
  const [sendingPacket, setSendingPacket] = useState(false);

  useEffect(() => {
    fetch('/api/admin/hiring/offers?status=accepted')
      .then(r => r.json())
      .then(data => { setOffers(data); setLoading(false); });
  }, []);

  const sendCredentials = async () => {
    if (!selectedOffer) return;
    setSendingCreds(true);
    try {
      const res = await fetch('/api/admin/hiring/credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ offer_id: selectedOffer.id, credentials: creds }),
      });
      if (res.ok) {
        setCredsSent(true);
        alert(`Credentials sent to ${selectedOffer.email}!`);
      } else {
        const data = await res.json();
        alert(data.error || 'Failed to send');
      }
    } catch {
      alert('Failed to send credentials');
    } finally {
      setSendingCreds(false);
    }
  };

  const sendPacket = async () => {
    if (!selectedOffer || !packetRecipient) return;
    setSendingPacket(true);
    try {
      const res = await fetch('/api/admin/hiring/documents/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          offer_id: selectedOffer.id,
          recipient_email: packetRecipient,
          message: packetMessage || undefined,
          include_resume: packetIncludeResume,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        alert(`Packet sent to ${packetRecipient}`);
        setShowEmailPacket(false);
        setPacketMessage('');
      } else {
        alert(data.error || 'Failed to send packet');
      }
    } catch {
      alert('Failed to send packet');
    } finally {
      setSendingPacket(false);
    }
  };

  const loadDocuments = async (offer: OfferWithDocs) => {
    setSelectedOffer(offer);
    setLoadingDocs(true);
    setActiveTab('documents');
    setCredsSent(false);
    setCreds(prev => ({
      ...prev,
      employee_name: `${offer.first_name} ${offer.last_name}`,
      position: offer.position_title,
      company_email: '',
      email_password: '',
    }));

    const [docsRes, checklistRes] = await Promise.all([
      fetch(`/api/admin/hiring/documents?offer=${offer.id}`),
      fetch(`/api/admin/hiring/checklist?offer=${offer.id}`),
    ]);

    const docs = await docsRes.json();
    const checklistData = await checklistRes.json();

    setSubmissions(docs);
    setChecklist(checklistData);
    setLoadingDocs(false);
  };

  const loadChecklist = async (offerId: number) => {
    const res = await fetch(`/api/admin/hiring/checklist?offer=${offerId}`);
    const data = await res.json();
    setChecklist(data);
  };

  const initChecklist = async () => {
    if (!selectedOffer) return;
    await fetch('/api/admin/hiring/checklist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'create', offer_id: selectedOffer.id }),
    });
    loadChecklist(selectedOffer.id);
  };

  const toggleItem = async (id: number, completed: boolean) => {
    await fetch('/api/admin/hiring/checklist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'toggle', id, completed }),
    });
    if (selectedOffer) loadChecklist(selectedOffer.id);
  };

  const saveNotes = async (id: number) => {
    await fetch('/api/admin/hiring/checklist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'notes', id, notes: noteText }),
    });
    setEditingNotes(null);
    if (selectedOffer) loadChecklist(selectedOffer.id);
  };

  const markReviewed = async (id: number) => {
    await fetch('/api/admin/hiring/documents', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    if (selectedOffer) loadDocuments(selectedOffer);
  };

  const statusBadge = (status: string) => {
    const colors: Record<string, string> = {
      pending: 'bg-gray-100 text-gray-600',
      completed: 'bg-green-100 text-green-700',
      reviewed: 'bg-blue-100 text-blue-700',
    };
    return <span className={`px-2 py-1 rounded-full text-xs font-medium capitalize ${colors[status] || 'bg-gray-100'}`}>{status}</span>;
  };

  // Group checklist by category
  const checklistByCategory: Record<string, ChecklistItem[]> = {};
  checklist.forEach(item => {
    if (!checklistByCategory[item.category]) checklistByCategory[item.category] = [];
    checklistByCategory[item.category].push(item);
  });

  const completedCount = checklist.filter(c => c.completed).length;
  const totalCount = checklist.length;

  return (
    <div>
      <h1 className="text-2xl font-bold text-gray-800 mb-6">New Hire Documents & Onboarding</h1>

      {/* Email Packet modal */}
      {showEmailPacket && selectedOffer && (
        <div className="fixed inset-0 bg-black/50 flex items-start justify-center z-50 p-4 pt-20 overflow-y-auto">
          <div className="bg-white rounded-lg shadow-xl max-w-lg w-full p-6">
            <div className="flex justify-between items-start mb-4">
              <div>
                <h2 className="text-lg font-bold text-gray-800">Email Document Packet</h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  {selectedOffer.first_name} {selectedOffer.last_name} — {selectedOffer.position_title}
                </p>
              </div>
              <button onClick={() => setShowEmailPacket(false)} className="text-gray-400 hover:text-gray-700 text-xl">&times;</button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Send to</label>
                <input
                  type="email"
                  value={packetRecipient}
                  onChange={e => setPacketRecipient(e.target.value)}
                  placeholder="manager@cumminlandscapesupply.com"
                  className="w-full border border-gray-300 rounded px-3 py-2 text-sm focus:ring-2 focus:ring-[#0082ca] focus:border-transparent"
                />
                <p className="text-xs text-gray-400 mt-1">Defaults to the manager email set in NEXT_PUBLIC_HIRING_MANAGER_EMAIL.</p>
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Message (optional)</label>
                <textarea
                  value={packetMessage}
                  onChange={e => setPacketMessage(e.target.value)}
                  rows={4}
                  placeholder="Hey — here's the packet for the new hire. Let me know if anything is missing."
                  className="w-full border border-gray-300 rounded px-3 py-2 text-sm focus:ring-2 focus:ring-[#0082ca] focus:border-transparent"
                />
              </div>

              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input
                  type="checkbox"
                  checked={packetIncludeResume}
                  onChange={e => setPacketIncludeResume(e.target.checked)}
                  className="w-4 h-4"
                />
                Include resume as a separate attachment
              </label>

              <div className="bg-gray-50 border border-gray-200 rounded p-3 text-xs text-gray-600">
                <div className="font-semibold text-gray-700 mb-1">Packet contents (1 PDF):</div>
                <ul className="list-disc pl-4 space-y-0.5">
                  <li>Cover page with applicant + offer details</li>
                  <li>Every completed new hire form with signature</li>
                  <li>Driver&apos;s license photo (if on file)</li>
                </ul>
              </div>
            </div>

            <div className="flex gap-3 mt-6 pt-4 border-t">
              <button
                onClick={sendPacket}
                disabled={sendingPacket || !packetRecipient}
                className="bg-[#0082ca] text-white px-6 py-2 rounded-lg text-sm font-medium hover:bg-[#006ba7] disabled:opacity-50"
              >
                {sendingPacket ? 'Sending...' : 'Send Packet'}
              </button>
              <button
                onClick={() => setShowEmailPacket(false)}
                disabled={sendingPacket}
                className="border border-gray-300 px-4 py-2 rounded-lg text-sm text-gray-700 hover:bg-gray-50"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Document detail viewer */}
      {viewingDoc && (
        <div className="fixed inset-0 bg-black/50 flex items-start justify-center z-50 p-4 pt-10 overflow-y-auto">
          <div className="bg-white rounded-lg shadow-xl max-w-2xl w-full p-6">
            <div className="flex justify-between items-start mb-4">
              <h2 className="text-lg font-bold text-gray-800">{viewingDoc.template_name}</h2>
              <button onClick={() => setViewingDoc(null)} className="text-gray-400 hover:text-gray-700 text-xl">&times;</button>
            </div>

            {viewingDoc.status === 'pending' ? (
              <p className="text-gray-500">This document has not been completed yet.</p>
            ) : (
              <>
                <div className="space-y-3 mb-6">
                  {Object.entries(viewingDoc.form_data || {}).map(([key, value]) => (
                    <div key={key} className="flex justify-between border-b pb-2">
                      <span className="text-sm text-gray-600 capitalize">{key.replace(/_/g, ' ')}</span>
                      <span className="text-sm font-medium text-gray-800">{value || '-'}</span>
                    </div>
                  ))}
                </div>

                {viewingDoc.signature_url && (
                  <div className="border-t pt-4">
                    <p className="text-sm text-gray-600 mb-2">Signature — {viewingDoc.signed_name} ({viewingDoc.signed_at ? new Date(viewingDoc.signed_at).toLocaleString() : ''})</p>
                    <img src={viewingDoc.signature_url} alt="Signature" className="border rounded h-20" />
                  </div>
                )}

                <div className="flex gap-3 mt-6">
                  {viewingDoc.status === 'completed' && (
                    <button onClick={() => { markReviewed(viewingDoc.id); setViewingDoc(null); }}
                      className="bg-[#00ce7c] text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-[#00b86e]">
                      Mark as Reviewed
                    </button>
                  )}
                  <button onClick={() => setViewingDoc(null)} className="border border-gray-300 px-4 py-2 rounded-lg text-sm text-gray-700">
                    Close
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      <div className="grid md:grid-cols-3 gap-6">
        {/* Offers list */}
        <div className="md:col-span-1">
          <h2 className="text-sm font-semibold text-gray-600 mb-3 uppercase tracking-wide">New Hires</h2>
          {loading ? (
            <div className="text-gray-500 text-sm">Loading...</div>
          ) : offers.length === 0 ? (
            <div className="bg-white rounded-lg border border-gray-200 p-6 text-center text-gray-500 text-sm">
              No accepted offers yet. Documents appear here after a candidate accepts an offer letter.
            </div>
          ) : (
            <div className="space-y-2">
              {offers.map(o => (
                <button key={o.id} onClick={() => loadDocuments(o)}
                  className={`w-full text-left p-3 rounded-lg border transition-colors ${selectedOffer?.id === o.id ? 'bg-[#023F62] text-white border-[#023F62]' : 'bg-white border-gray-200 hover:border-[#0082ca]'}`}>
                  <div className="font-medium text-sm">{o.first_name} {o.last_name}</div>
                  <div className={`text-xs ${selectedOffer?.id === o.id ? 'text-blue-200' : 'text-gray-500'}`}>{o.position_title}</div>
                  {o.accepted_at && <div className={`text-xs ${selectedOffer?.id === o.id ? 'text-blue-200' : 'text-gray-400'}`}>Accepted {new Date(o.accepted_at).toLocaleDateString()}</div>}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right panel with tabs */}
        <div className="md:col-span-2">
          {selectedOffer ? (
            <>
              {/* Tabs */}
              <div className="flex gap-1 mb-4 border-b">
                <button onClick={() => setActiveTab('documents')}
                  className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${activeTab === 'documents' ? 'border-[#0082ca] text-[#0082ca]' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>
                  Employee Documents
                  {submissions.length > 0 && (
                    <span className="ml-2 bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded text-xs">
                      {submissions.filter(s => s.status === 'completed' || s.status === 'reviewed').length}/{submissions.length}
                    </span>
                  )}
                </button>
                <button onClick={() => setActiveTab('checklist')}
                  className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${activeTab === 'checklist' ? 'border-[#0082ca] text-[#0082ca]' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>
                  Onboarding Checklist
                  {totalCount > 0 && (
                    <span className={`ml-2 px-1.5 py-0.5 rounded text-xs ${completedCount === totalCount ? 'bg-green-100 text-green-700' : 'bg-orange-100 text-orange-700'}`}>
                      {completedCount}/{totalCount}
                    </span>
                  )}
                </button>
                <button onClick={() => setActiveTab('credentials')}
                  className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${activeTab === 'credentials' ? 'border-[#0082ca] text-[#0082ca]' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>
                  Send Credentials
                  {credsSent && <span className="ml-2 bg-green-100 text-green-700 px-1.5 py-0.5 rounded text-xs">Sent</span>}
                </button>
              </div>

              {loadingDocs ? (
                <div className="text-gray-500 text-sm">Loading...</div>
              ) : null}

              {!loadingDocs && activeTab === 'documents' && (
                submissions.length === 0 ? (
                  <div className="bg-white rounded-lg border border-gray-200 p-6 text-center text-gray-500 text-sm">
                    No documents sent yet. Use the &quot;Send Documents&quot; button on the Offers page.
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex justify-end mb-2">
                      <button
                        onClick={() => setShowEmailPacket(true)}
                        disabled={!submissions.some(s => s.status === 'completed' || s.status === 'reviewed')}
                        className="bg-[#023F62] text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-[#012d48] disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-2"
                        title="Send combined PDF packet + driver's license photo to your manager"
                      >
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /></svg>
                        Email Packet to Manager
                      </button>
                    </div>
                    {submissions.map(sub => (
                      <div key={sub.id} className="bg-white rounded-lg border border-gray-200 p-4 flex items-center justify-between">
                        <div>
                          <div className="font-medium text-sm text-gray-800">{sub.template_name}</div>
                          <div className="flex items-center gap-2 mt-1">
                            {statusBadge(sub.status)}
                            {sub.signed_at && <span className="text-xs text-gray-400">Signed {new Date(sub.signed_at).toLocaleDateString()}</span>}
                          </div>
                        </div>
                        <div className="flex gap-2">
                          {(sub.status === 'completed' || sub.status === 'reviewed') && (
                            <button onClick={() => setViewingDoc(sub)}
                              className="text-xs bg-[#0082ca] text-white px-3 py-1 rounded hover:bg-[#006ba7]">
                              View
                            </button>
                          )}
                          {sub.status === 'completed' && (
                            <button onClick={() => markReviewed(sub.id)}
                              className="text-xs bg-[#00ce7c] text-white px-3 py-1 rounded hover:bg-[#00b86e]">
                              Approve
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                    <div className="mt-4 p-3 bg-gray-50 rounded-lg text-sm text-gray-600">
                      {submissions.filter(s => s.status === 'completed' || s.status === 'reviewed').length} of {submissions.length} completed
                      {submissions.every(s => s.status === 'reviewed') && (
                        <span className="ml-2 text-green-600 font-medium">All reviewed!</span>
                      )}
                    </div>
                  </div>
                )
              )}

              {!loadingDocs && activeTab === 'checklist' && (
                checklist.length === 0 ? (
                  <div className="bg-white rounded-lg border border-gray-200 p-8 text-center">
                    <p className="text-gray-500 text-sm mb-4">
                      No onboarding checklist created yet for {selectedOffer.first_name}.
                    </p>
                    <button onClick={initChecklist}
                      className="bg-[#0082ca] text-white px-6 py-2 rounded-lg text-sm font-medium hover:bg-[#006ba7]">
                      Create Onboarding Checklist
                    </button>
                    <p className="text-xs text-gray-400 mt-2">
                      This will generate all onboarding tasks based on the position type.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-6">
                    {/* Progress bar */}
                    <div className="bg-white rounded-lg border border-gray-200 p-4">
                      <div className="flex justify-between text-sm text-gray-600 mb-2">
                        <span className="font-medium">Onboarding Progress</span>
                        <span>{completedCount} of {totalCount} tasks ({Math.round((completedCount / totalCount) * 100)}%)</span>
                      </div>
                      <div className="w-full bg-gray-200 rounded-full h-3">
                        <div className={`h-3 rounded-full transition-all ${completedCount === totalCount ? 'bg-green-500' : 'bg-[#0082ca]'}`}
                          style={{ width: `${(completedCount / totalCount) * 100}%` }} />
                      </div>
                    </div>

                    {/* Checklist by category */}
                    {Object.entries(checklistByCategory).map(([category, items]) => {
                      const catCompleted = items.filter(i => i.completed).length;
                      return (
                        <div key={category} className="bg-white rounded-lg border border-gray-200 overflow-hidden">
                          <div className="bg-gray-50 px-4 py-3 flex justify-between items-center border-b">
                            <h3 className="font-semibold text-sm text-gray-800">{category}</h3>
                            <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${catCompleted === items.length ? 'bg-green-100 text-green-700' : 'bg-gray-200 text-gray-600'}`}>
                              {catCompleted}/{items.length}
                            </span>
                          </div>
                          <div className="divide-y">
                            {items.map(item => (
                              <div key={item.id} className={`px-4 py-3 flex items-start gap-3 ${item.completed ? 'bg-green-50/50' : ''}`}>
                                <button
                                  onClick={() => toggleItem(item.id, !item.completed)}
                                  className={`mt-0.5 w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 transition-colors ${
                                    item.completed ? 'bg-green-500 border-green-500 text-white' : 'border-gray-300 hover:border-[#0082ca]'
                                  }`}>
                                  {item.completed && (
                                    <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" /></svg>
                                  )}
                                </button>
                                <div className="flex-1 min-w-0">
                                  <div className={`text-sm font-medium ${item.completed ? 'text-gray-500 line-through' : 'text-gray-800'}`}>
                                    {item.name}
                                    {item.is_driver_only && <span className="ml-2 bg-blue-100 text-blue-600 text-xs px-1.5 py-0.5 rounded no-underline inline-block" style={{ textDecoration: 'none' }}>Driver</span>}
                                  </div>
                                  {item.description && <p className="text-xs text-gray-500 mt-0.5">{item.description}</p>}
                                  {item.completed && item.completed_by_name && (
                                    <p className="text-xs text-green-600 mt-1">
                                      Completed by {item.completed_by_name} on {new Date(item.completed_at).toLocaleDateString()}
                                    </p>
                                  )}
                                  {/* Notes */}
                                  {editingNotes === item.id ? (
                                    <div className="mt-2 flex gap-2">
                                      <input type="text" value={noteText} onChange={e => setNoteText(e.target.value)}
                                        className="flex-1 border border-gray-300 rounded px-2 py-1 text-xs" placeholder="Add a note..." autoFocus />
                                      <button onClick={() => saveNotes(item.id)} className="text-xs bg-[#0082ca] text-white px-2 py-1 rounded">Save</button>
                                      <button onClick={() => setEditingNotes(null)} className="text-xs text-gray-500">Cancel</button>
                                    </div>
                                  ) : item.notes ? (
                                    <button onClick={() => { setEditingNotes(item.id); setNoteText(item.notes); }}
                                      className="text-xs text-gray-500 mt-1 hover:text-gray-700 italic">
                                      Note: {item.notes}
                                    </button>
                                  ) : (
                                    <button onClick={() => { setEditingNotes(item.id); setNoteText(''); }}
                                      className="text-xs text-gray-400 mt-1 hover:text-gray-600">
                                      + Add note
                                    </button>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )
              )}

              {!loadingDocs && activeTab === 'credentials' && (
                <div className="bg-white rounded-lg border border-gray-200 p-6">
                  <h3 className="font-bold text-gray-800 mb-1">System Access & Credentials</h3>
                  <p className="text-sm text-gray-500 mb-4">Fill in the credentials and click send. The new hire will receive a formatted email with all their login information.</p>

                  {([
                    { title: 'Email & Microsoft Teams', fields: [
                      { key: 'company_email', label: 'Company Email', placeholder: 'firstname@cumminlandscapesupply.com' },
                      { key: 'email_password', label: 'Temporary Password', placeholder: 'TempPass123!' },
                      { key: 'teams_notes', label: 'Teams Notes', placeholder: 'Added to #general, #operations' },
                    ]},
                    { title: 'NetSuite', fields: [
                      { key: 'netsuite_url', label: 'URL', placeholder: 'https://system.netsuite.com' },
                      { key: 'netsuite_email', label: 'Login Email', placeholder: '' },
                      { key: 'netsuite_password', label: 'Temporary Password', placeholder: '' },
                      { key: 'netsuite_role', label: 'Role', placeholder: 'e.g. Warehouse, Sales Rep' },
                    ]},
                    { title: 'Workforce Management', fields: [
                      { key: 'workforce_url', label: 'URL', placeholder: '' },
                      { key: 'workforce_username', label: 'Username', placeholder: '' },
                      { key: 'workforce_password', label: 'Temporary Password', placeholder: '' },
                    ]},
                    { title: 'Contivio Phone System', fields: [
                      { key: 'contivio_extension', label: 'Extension', placeholder: 'e.g. 204' },
                      { key: 'contivio_username', label: 'Username', placeholder: '' },
                      { key: 'contivio_password', label: 'Password', placeholder: '' },
                    ]},
                    { title: 'Additional', fields: [
                      { key: 'wifi_password', label: 'Office WiFi Password', placeholder: '' },
                      { key: 'additional_systems', label: 'Other Systems / Notes', placeholder: 'Any other system access...' },
                      { key: 'manager_notes', label: 'Notes from Manager', placeholder: 'Welcome message, first day instructions...' },
                    ]},
                  ] as { title: string; fields: { key: string; label: string; placeholder: string }[] }[]).map(section => (
                    <div key={section.title} className="mb-5">
                      <h4 className="text-sm font-semibold text-gray-700 mb-2 border-b pb-1">{section.title}</h4>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {section.fields.map(f => (
                          <div key={f.key} className={f.key.includes('notes') || f.key.includes('additional') || f.key.includes('manager') ? 'sm:col-span-2' : ''}>
                            <label className="block text-xs font-medium text-gray-600 mb-1">{f.label}</label>
                            <input type="text"
                              value={(creds as any)[f.key] || ''}
                              onChange={e => setCreds(prev => ({ ...prev, [f.key]: e.target.value }))}
                              placeholder={f.placeholder}
                              className="w-full border border-gray-300 rounded px-3 py-2 text-sm focus:ring-2 focus:ring-[#0082ca] focus:border-transparent" />
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}

                  <div className="flex items-center gap-3 mt-4 pt-4 border-t">
                    <button onClick={sendCredentials} disabled={sendingCreds || !creds.company_email}
                      className="bg-[#0082ca] text-white px-6 py-2 rounded-lg text-sm font-medium hover:bg-[#006ba7] disabled:opacity-50">
                      {sendingCreds ? 'Sending...' : credsSent ? 'Resend Credentials' : 'Send Credentials Email'}
                    </button>
                    <span className="text-xs text-gray-500">
                      Will be sent to {selectedOffer?.email}
                    </span>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="bg-white rounded-lg border border-gray-200 p-12 text-center text-gray-500 text-sm">
              Select a new hire to view their documents and onboarding checklist
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
