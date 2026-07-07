'use client';

import { useEffect, useState, useCallback } from 'react';
import { Plus, PiggyBank, ArrowDownRight, ArrowUpRight, X } from 'lucide-react';

interface Source {
  id: number;
  source_code: string;
  source_type: string;
  name: string;
  ownership_pct: string | null;
  commitment_amount: string | null;
  is_active: boolean;
}

interface Event {
  id: number;
  source_id: number | null;
  source_name: string | null;
  event_date: string;
  direction: 'in' | 'out';
  event_type: string;
  amount: string;
  account: string | null;
  reference: string | null;
  description: string | null;
}

function money(n: string | number): string {
  return Number(n).toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

export default function CapitalPage() {
  const [sources, setSources] = useState<Source[]>([]);
  const [events, setEvents] = useState<Event[]>([]);
  const [tab, setTab] = useState<'events' | 'sources'>('events');
  const [showNewSource, setShowNewSource] = useState(false);
  const [showNewEvent, setShowNewEvent] = useState(false);

  const load = useCallback(() => {
    fetch('/api/andco/capital/sources').then(r => r.ok ? r.json() : null).then(d => d && setSources(d.sources ?? []));
    fetch('/api/andco/capital/events').then(r => r.ok ? r.json() : null).then(d => d && setEvents(d.events ?? []));
  }, []);

  useEffect(() => { load(); }, [load]);

  const totalIn = events.filter(e => e.direction === 'in').reduce((s, e) => s + Number(e.amount), 0);
  const totalOut = events.filter(e => e.direction === 'out').reduce((s, e) => s + Number(e.amount), 0);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <PiggyBank className="w-6 h-6 text-emerald-600" />
        <h1 className="text-2xl font-semibold text-gray-900">Capital</h1>
      </div>

      <div className="grid grid-cols-3 gap-4">
        <SumCard label="Raised" value={money(totalIn)} color="emerald" />
        <SumCard label="Distributed" value={money(totalOut)} color="amber" />
        <SumCard label="Net" value={money(totalIn - totalOut)} color="blue" />
      </div>

      <div className="border-b border-gray-200 flex gap-1">
        {([['events', 'Events'], ['sources', 'Sources']] as const).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px ${
              tab === key ? 'border-emerald-600 text-emerald-700' : 'border-transparent text-gray-500 hover:text-gray-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'events' && (
        <>
          <div className="flex justify-end">
            <button onClick={() => setShowNewEvent(true)}
              className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700">
              <Plus className="w-4 h-4" /> Record event
            </button>
          </div>
          <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
            {events.length === 0 ? (
              <div className="p-10 text-center text-sm text-gray-500">No capital events yet.</div>
            ) : (
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                  <tr>
                    <th className="text-left px-4 py-3">Date</th>
                    <th className="text-left px-4 py-3">Direction</th>
                    <th className="text-left px-4 py-3">Type</th>
                    <th className="text-left px-4 py-3">Source</th>
                    <th className="text-right px-4 py-3">Amount</th>
                    <th className="text-left px-4 py-3">Account</th>
                    <th className="text-left px-4 py-3">Reference</th>
                  </tr>
                </thead>
                <tbody>
                  {events.map(e => (
                    <tr key={e.id} className="border-t border-gray-100">
                      <td className="px-4 py-3">{e.event_date}</td>
                      <td className="px-4 py-3">
                        {e.direction === 'in' ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700"><ArrowDownRight className="w-3 h-3" /> In</span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-amber-700"><ArrowUpRight className="w-3 h-3" /> Out</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-gray-600 capitalize">{e.event_type.replace(/_/g, ' ')}</td>
                      <td className="px-4 py-3 text-gray-600">{e.source_name ?? '—'}</td>
                      <td className="px-4 py-3 text-right font-medium">{money(e.amount)}</td>
                      <td className="px-4 py-3 text-gray-600">{e.account ?? '—'}</td>
                      <td className="px-4 py-3 text-gray-600">{e.reference ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}

      {tab === 'sources' && (
        <>
          <div className="flex justify-end">
            <button onClick={() => setShowNewSource(true)}
              className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700">
              <Plus className="w-4 h-4" /> New source
            </button>
          </div>
          <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
            {sources.length === 0 ? (
              <div className="p-10 text-center text-sm text-gray-500">No capital sources yet.</div>
            ) : (
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                  <tr>
                    <th className="text-left px-4 py-3">Code</th>
                    <th className="text-left px-4 py-3">Name</th>
                    <th className="text-left px-4 py-3">Type</th>
                    <th className="text-right px-4 py-3">Ownership</th>
                    <th className="text-right px-4 py-3">Commitment</th>
                  </tr>
                </thead>
                <tbody>
                  {sources.map(s => (
                    <tr key={s.id} className="border-t border-gray-100">
                      <td className="px-4 py-3 text-gray-500">{s.source_code}</td>
                      <td className="px-4 py-3 font-medium text-gray-900">{s.name}</td>
                      <td className="px-4 py-3 text-gray-600 capitalize">{s.source_type.replace(/_/g, ' ')}</td>
                      <td className="px-4 py-3 text-right">{s.ownership_pct ? (Number(s.ownership_pct) * 100).toFixed(2) + '%' : '—'}</td>
                      <td className="px-4 py-3 text-right">{s.commitment_amount ? money(s.commitment_amount) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}

      {showNewSource && <NewSourceModal onClose={() => setShowNewSource(false)} onSaved={() => { setShowNewSource(false); load(); }} />}
      {showNewEvent && <NewEventModal sources={sources} onClose={() => setShowNewEvent(false)} onSaved={() => { setShowNewEvent(false); load(); }} />}
    </div>
  );
}

function SumCard({ label, value, color }: { label: string; value: string; color: 'emerald' | 'amber' | 'blue' }) {
  const cls = { emerald: 'text-emerald-700', amber: 'text-amber-700', blue: 'text-blue-700' }[color];
  return (
    <div className="bg-white border border-gray-200 rounded-xl p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">{label}</p>
      <p className={`text-xl font-semibold mt-1 ${cls}`}>{value}</p>
    </div>
  );
}

function NewSourceModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [f, setF] = useState({
    source_code: '',
    source_type: 'member_equity',
    name: '',
    legal_name: '',
    contact_name: '',
    email: '',
    ownership_pct: '',
    commitment_amount: '',
    notes: '',
  });
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true); setErr(null);
    try {
      const body: Record<string, unknown> = { ...f };
      if (f.ownership_pct) body.ownership_pct = Number(f.ownership_pct) / 100;
      else delete body.ownership_pct;
      if (f.commitment_amount) body.commitment_amount = Number(f.commitment_amount);
      else delete body.commitment_amount;
      const res = await fetch('/api/andco/capital/sources', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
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
      <form onSubmit={submit} className="bg-white rounded-xl max-w-lg w-full p-6 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">New capital source</h2>
          <button type="button" onClick={onClose}><X className="w-4 h-4 text-gray-400" /></button>
        </div>
        {err && <div className="bg-red-50 border border-red-200 rounded px-3 py-2 text-sm text-red-700">{err}</div>}
        <div className="grid grid-cols-2 gap-3">
          <FieldInput label="Code *" value={f.source_code} onChange={v => setF({ ...f, source_code: v })} />
          <div>
            <span className="block text-xs font-medium text-gray-700 mb-1">Type</span>
            <select value={f.source_type} onChange={e => setF({ ...f, source_type: e.target.value })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm">
              <option value="member_equity">Member equity</option>
              <option value="member_loan">Member loan</option>
              <option value="bank_line">Bank line</option>
              <option value="self_funded">Self-funded</option>
              <option value="outside_investor">Outside investor</option>
            </select>
          </div>
        </div>
        <FieldInput label="Name *" value={f.name} onChange={v => setF({ ...f, name: v })} />
        <FieldInput label="Legal name" value={f.legal_name} onChange={v => setF({ ...f, legal_name: v })} />
        <div className="grid grid-cols-2 gap-3">
          <FieldInput label="Contact" value={f.contact_name} onChange={v => setF({ ...f, contact_name: v })} />
          <FieldInput label="Email" value={f.email} onChange={v => setF({ ...f, email: v })} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <FieldInput label="Ownership (%)" value={f.ownership_pct} onChange={v => setF({ ...f, ownership_pct: v })} type="number" />
          <FieldInput label="Commitment ($)" value={f.commitment_amount} onChange={v => setF({ ...f, commitment_amount: v })} type="number" />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded border border-gray-300 text-sm">Cancel</button>
          <button type="submit" disabled={saving} className="px-4 py-2 rounded bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 disabled:opacity-50">
            {saving ? 'Saving…' : 'Add'}
          </button>
        </div>
      </form>
    </div>
  );
}

function NewEventModal({ sources, onClose, onSaved }: { sources: Source[]; onClose: () => void; onSaved: () => void }) {
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [f, setF] = useState({
    event_date: new Date().toISOString().slice(0, 10),
    direction: 'in' as 'in' | 'out',
    event_type: 'contribution',
    source_id: '',
    amount: '',
    account: '',
    reference: '',
    description: '',
  });
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true); setErr(null);
    try {
      const body: Record<string, unknown> = {
        event_date: f.event_date,
        direction: f.direction,
        event_type: f.event_type,
        amount: Number(f.amount),
      };
      if (f.source_id) body.source_id = Number(f.source_id);
      if (f.account) body.account = f.account;
      if (f.reference) body.reference = f.reference;
      if (f.description) body.description = f.description;
      const res = await fetch('/api/andco/capital/events', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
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
      <form onSubmit={submit} className="bg-white rounded-xl max-w-lg w-full p-6 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">New capital event</h2>
          <button type="button" onClick={onClose}><X className="w-4 h-4 text-gray-400" /></button>
        </div>
        {err && <div className="bg-red-50 border border-red-200 rounded px-3 py-2 text-sm text-red-700">{err}</div>}
        <div className="grid grid-cols-2 gap-3">
          <FieldInput label="Date *" type="date" value={f.event_date} onChange={v => setF({ ...f, event_date: v })} />
          <FieldInput label="Amount ($) *" type="number" value={f.amount} onChange={v => setF({ ...f, amount: v })} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <span className="block text-xs font-medium text-gray-700 mb-1">Direction</span>
            <select value={f.direction} onChange={e => setF({ ...f, direction: e.target.value as 'in' | 'out' })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm">
              <option value="in">In (raise / contribution)</option>
              <option value="out">Out (distribution)</option>
            </select>
          </div>
          <div>
            <span className="block text-xs font-medium text-gray-700 mb-1">Type</span>
            <select value={f.event_type} onChange={e => setF({ ...f, event_type: e.target.value })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm">
              <option value="contribution">Contribution</option>
              <option value="distribution">Distribution</option>
              <option value="loan_from_member">Loan from member</option>
              <option value="repayment_to_member">Repayment to member</option>
              <option value="dividend">Dividend</option>
              <option value="return_of_capital">Return of capital</option>
              <option value="fee_income">Fee income</option>
              <option value="other">Other</option>
            </select>
          </div>
        </div>
        <div>
          <span className="block text-xs font-medium text-gray-700 mb-1">Source</span>
          <select value={f.source_id} onChange={e => setF({ ...f, source_id: e.target.value })}
            className="w-full border border-gray-300 rounded px-3 py-2 text-sm">
            <option value="">— none / unattributed —</option>
            {sources.map(s => <option key={s.id} value={s.id}>{s.source_code} · {s.name}</option>)}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <FieldInput label="Account" value={f.account} onChange={v => setF({ ...f, account: v })} />
          <FieldInput label="Reference" value={f.reference} onChange={v => setF({ ...f, reference: v })} />
        </div>
        <FieldInput label="Description" value={f.description} onChange={v => setF({ ...f, description: v })} />
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded border border-gray-300 text-sm">Cancel</button>
          <button type="submit" disabled={saving} className="px-4 py-2 rounded bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 disabled:opacity-50">
            {saving ? 'Saving…' : 'Record'}
          </button>
        </div>
      </form>
    </div>
  );
}

function FieldInput({ label, value, onChange, type = 'text' }: { label: string; value: string; onChange: (v: string) => void; type?: string }) {
  return (
    <label className="block">
      <span className="block text-xs font-medium text-gray-700 mb-1">{label}</span>
      <input type={type} value={value} onChange={e => onChange(e.target.value)}
        className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
    </label>
  );
}
