'use client';

// Coaching — supervisor 1:1s with AI-generated agenda from recent data.

import { useState, useEffect, useCallback } from 'react';
import { Plus, Sparkles, Loader2, X, MessageSquare, Calendar } from 'lucide-react';
import { cn } from '@/lib/utils';

interface CoachingSession {
  id: number;
  employee_id: number;
  employee_name: string;
  manager_id: number;
  manager_name: string;
  session_date: string;
  session_type: string;
  duration_min: number | null;
  agenda: string | null;
  notes: string | null;
  ai_summary: string | null;
  ai_followups: Array<{ text: string; reason?: string }> | null;
  created_at: string;
}

interface Employee {
  id: number;
  first_name: string;
  last_name: string;
}

export default function CoachingPage() {
  const [sessions, setSessions] = useState<CoachingSession[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [showNew, setShowNew] = useState(false);
  const [selected, setSelected] = useState<CoachingSession | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    const [sRes, eRes] = await Promise.all([
      fetch('/api/workforce/coaching').then((r) => r.json()),
      fetch('/api/workforce/employees').then((r) => r.json()),
    ]);
    setSessions(sRes.sessions ?? []);
    setEmployees(eRes.employees ?? []);
    setLoading(false);
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  return (
    <div className="max-w-6xl mx-auto">
      <div className="flex justify-between items-start mb-6">
        <div>
          <h1 className="text-2xl font-bold text-cls-navy">Coaching</h1>
          <p className="text-sm text-gray-600 mt-1">1:1 sessions with AI-drafted agendas pulled from live data.</p>
        </div>
        <button
          onClick={() => setShowNew(true)}
          className="inline-flex items-center gap-2 px-4 py-2 bg-cls-blue text-white text-sm rounded-lg hover:bg-cls-blue-dark"
        >
          <Plus className="w-4 h-4" /> New Session
        </button>
      </div>

      {loading ? (
        <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-cls-blue" /></div>
      ) : sessions.length === 0 ? (
        <div className="text-center py-12 text-gray-500 border-2 border-dashed border-gray-200 rounded-lg">
          No coaching sessions yet. Start one to begin building a record.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {sessions.map((s) => (
            <button
              key={s.id}
              onClick={() => setSelected(s)}
              className="bg-white border border-gray-200 rounded-lg p-4 text-left hover:shadow-md transition"
            >
              <div className="flex justify-between items-start mb-2">
                <div>
                  <div className="font-semibold text-gray-900">{s.employee_name}</div>
                  <div className="text-xs text-gray-500">with {s.manager_name}</div>
                </div>
                <span className="text-xs px-2 py-0.5 bg-purple-100 text-purple-700 rounded-full">{s.session_type.replace('_', ' ')}</span>
              </div>
              <div className="flex items-center gap-2 text-xs text-gray-500 mb-2">
                <Calendar className="w-3.5 h-3.5" />
                {new Date(s.session_date).toLocaleDateString()}
                {s.duration_min && <span>• {s.duration_min} min</span>}
              </div>
              {s.ai_summary && (
                <div className="mt-2 flex items-start gap-2 bg-purple-50 rounded p-2 text-xs text-purple-900">
                  <Sparkles className="w-3.5 h-3.5 text-purple-500 flex-shrink-0 mt-0.5" />
                  <span>{s.ai_summary}</span>
                </div>
              )}
            </button>
          ))}
        </div>
      )}

      {showNew && <NewSessionModal employees={employees} onClose={() => setShowNew(false)} onCreated={() => { setShowNew(false); refresh(); }} />}
      {selected && <SessionDetail session={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}

function NewSessionModal({ employees, onClose, onCreated }: { employees: Employee[]; onClose: () => void; onCreated: () => void }) {
  const [form, setForm] = useState({
    employee_id: employees[0]?.id ?? 0,
    session_date: new Date().toISOString().slice(0, 10),
    session_type: '1on1',
    duration_min: 30,
    agenda: '',
    notes: '',
  });
  const [agendaLoading, setAgendaLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [aiAnalyze, setAiAnalyze] = useState(true);

  async function generateAgenda() {
    if (!form.employee_id) return;
    setAgendaLoading(true);
    try {
      const res = await fetch(`/api/workforce/coaching?action=generate_agenda&employee_id=${form.employee_id}`).then((r) => r.json());
      setForm((f) => ({ ...f, agenda: res.agenda }));
    } finally {
      setAgendaLoading(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    await fetch('/api/workforce/coaching', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...form, ai_analyze: aiAnalyze }),
    });
    setSaving(false);
    onCreated();
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg max-w-2xl w-full max-h-[90vh] overflow-y-auto">
        <div className="flex justify-between items-center p-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold">New Coaching Session</h2>
          <button onClick={onClose}><X className="w-5 h-5 text-gray-400" /></button>
        </div>
        <form onSubmit={submit} className="p-4 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <label className="text-sm">
              <span className="text-gray-600 block mb-1">Employee</span>
              <select value={form.employee_id} onChange={(e) => setForm({ ...form, employee_id: Number(e.target.value) })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" required>
                {employees.map((e) => <option key={e.id} value={e.id}>{e.first_name} {e.last_name}</option>)}
              </select>
            </label>
            <label className="text-sm">
              <span className="text-gray-600 block mb-1">Date</span>
              <input type="date" value={form.session_date} onChange={(e) => setForm({ ...form, session_date: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" required />
            </label>
            <label className="text-sm">
              <span className="text-gray-600 block mb-1">Type</span>
              <select value={form.session_type} onChange={(e) => setForm({ ...form, session_type: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm">
                <option value="1on1">1:1</option>
                <option value="check_in">Check-in</option>
                <option value="post_incident">Post-incident</option>
                <option value="performance">Performance</option>
              </select>
            </label>
            <label className="text-sm">
              <span className="text-gray-600 block mb-1">Duration (min)</span>
              <input type="number" value={form.duration_min} onChange={(e) => setForm({ ...form, duration_min: Number(e.target.value) })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" />
            </label>
          </div>
          <div>
            <div className="flex justify-between items-center mb-1">
              <label className="text-sm text-gray-600">Agenda</label>
              <button type="button" onClick={generateAgenda} disabled={agendaLoading} className="inline-flex items-center gap-1 text-xs px-2 py-1 bg-purple-100 text-purple-700 rounded hover:bg-purple-200 disabled:opacity-50">
                {agendaLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                AI: draft agenda from recent data
              </button>
            </div>
            <textarea value={form.agenda} onChange={(e) => setForm({ ...form, agenda: e.target.value })} rows={6} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" />
          </div>
          <label className="text-sm block">
            <span className="text-gray-600 block mb-1">Notes</span>
            <textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={4} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={aiAnalyze} onChange={(e) => setAiAnalyze(e.target.checked)} />
            <Sparkles className="w-4 h-4 text-purple-500" />
            Summarize + extract follow-ups on save
          </label>
          <div className="flex gap-2 justify-end pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-lg">Cancel</button>
            <button type="submit" disabled={saving} className="px-4 py-2 bg-cls-blue text-white text-sm rounded-lg hover:bg-cls-blue-dark disabled:opacity-50">
              {saving ? 'Saving...' : 'Save Session'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function SessionDetail({ session, onClose }: { session: CoachingSession; onClose: () => void }) {
  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg max-w-3xl w-full max-h-[90vh] overflow-y-auto">
        <div className="flex justify-between items-center p-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold">Coaching: {session.employee_name}</h2>
          <button onClick={onClose}><X className="w-5 h-5 text-gray-400" /></button>
        </div>
        <div className="p-4 space-y-4 text-sm">
          <div className="text-xs text-gray-500">
            {new Date(session.session_date).toLocaleDateString()} • {session.session_type.replace('_', ' ')} • with {session.manager_name}
          </div>
          {session.agenda && (
            <div>
              <div className="text-xs font-semibold text-gray-600 mb-1 flex items-center gap-1"><Calendar className="w-3.5 h-3.5" /> AGENDA</div>
              <div className="whitespace-pre-line bg-gray-50 rounded-lg p-3">{session.agenda}</div>
            </div>
          )}
          {session.notes && (
            <div>
              <div className="text-xs font-semibold text-gray-600 mb-1 flex items-center gap-1"><MessageSquare className="w-3.5 h-3.5" /> NOTES</div>
              <div className="whitespace-pre-line bg-gray-50 rounded-lg p-3">{session.notes}</div>
            </div>
          )}
          {session.ai_summary && (
            <div className="bg-purple-50 border border-purple-200 rounded-lg p-3">
              <div className="text-xs font-semibold text-purple-700 mb-1 flex items-center gap-1"><Sparkles className="w-3.5 h-3.5" /> AI SUMMARY</div>
              <div className="text-purple-900">{session.ai_summary}</div>
            </div>
          )}
          {session.ai_followups && session.ai_followups.length > 0 && (
            <div className="bg-purple-50 border border-purple-200 rounded-lg p-3">
              <div className="text-xs font-semibold text-purple-700 mb-1 flex items-center gap-1"><Sparkles className="w-3.5 h-3.5" /> AI FOLLOW-UPS</div>
              <ul className="list-disc list-inside text-purple-900 space-y-1">
                {session.ai_followups.map((f, i) => (
                  <li key={i}>{f.text}{f.reason && <span className="text-purple-600"> — {f.reason}</span>}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
