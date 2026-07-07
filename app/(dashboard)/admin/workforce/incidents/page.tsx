'use client';

// Safety incidents — log an incident, AI classifies, and optionally auto-drafts
// the next morning's briefing.

import { useState, useEffect, useCallback } from 'react';
import { Plus, AlertTriangle, Shield, Loader2, X, Sparkles, FileText } from 'lucide-react';
import { cn } from '@/lib/utils';

interface Incident {
  id: number;
  incident_number: string;
  occurred_at: string;
  severity: 'near_miss' | 'minor' | 'recordable' | 'serious' | 'critical';
  category: string | null;
  summary: string;
  status: 'open' | 'investigating' | 'resolved';
  briefing_id: number | null;
  briefing_generated_at: string | null;
  ai_suggested_topics: string[] | null;
}

const SEVERITY_CONFIG: Record<Incident['severity'], string> = {
  near_miss: 'bg-blue-100 text-blue-700',
  minor: 'bg-yellow-100 text-yellow-800',
  recordable: 'bg-orange-100 text-orange-800',
  serious: 'bg-red-100 text-red-800',
  critical: 'bg-red-600 text-white',
};

export default function IncidentsPage() {
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [loading, setLoading] = useState(true);
  const [showNew, setShowNew] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    const res = await fetch('/api/workforce/incidents').then((r) => r.json());
    setIncidents(res.incidents ?? []);
    setLoading(false);
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  async function generateBriefing(id: number) {
    await fetch('/api/workforce/incidents', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'generate_briefing', incident_id: id }),
    });
    refresh();
  }

  return (
    <div className="max-w-6xl mx-auto">
      <div className="flex justify-between items-start mb-6">
        <div>
          <h1 className="text-2xl font-bold text-cls-navy flex items-center gap-2"><Shield className="w-6 h-6 text-red-600" /> Safety Incidents</h1>
          <p className="text-sm text-gray-600 mt-1">Every incident becomes tomorrow's briefing. AI classifies severity + topics, drafts the briefing for admin review.</p>
        </div>
        <button onClick={() => setShowNew(true)} className="inline-flex items-center gap-2 px-4 py-2 bg-red-600 text-white text-sm rounded-lg hover:bg-red-700">
          <Plus className="w-4 h-4" /> Log Incident
        </button>
      </div>

      {loading ? (
        <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin" /></div>
      ) : incidents.length === 0 ? (
        <div className="text-center py-12 text-gray-500 border-2 border-dashed border-gray-200 rounded-lg">
          No incidents logged. Log one to test the incident-to-briefing pipeline.
        </div>
      ) : (
        <div className="space-y-3">
          {incidents.map((i) => (
            <div key={i.id} className="bg-white border border-gray-200 rounded-lg p-4">
              <div className="flex justify-between items-start mb-2">
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <span className={cn('text-xs px-2 py-0.5 rounded-full uppercase font-semibold', SEVERITY_CONFIG[i.severity])}>{i.severity.replace('_', ' ')}</span>
                    {i.category && <span className="text-xs px-2 py-0.5 bg-gray-100 text-gray-700 rounded-full">{i.category}</span>}
                    <span className="text-xs text-gray-500 font-mono">{i.incident_number}</span>
                  </div>
                  <p className="text-sm text-gray-800 whitespace-pre-line">{i.summary}</p>
                </div>
                <span className="text-xs text-gray-500 whitespace-nowrap">{new Date(i.occurred_at).toLocaleDateString()}</span>
              </div>
              {i.ai_suggested_topics && i.ai_suggested_topics.length > 0 && (
                <div className="flex gap-1 flex-wrap mb-2">
                  {i.ai_suggested_topics.map((t) => (
                    <span key={t} className="text-xs px-2 py-0.5 bg-purple-100 text-purple-700 rounded-full flex items-center gap-1">
                      <Sparkles className="w-3 h-3" /> {t}
                    </span>
                  ))}
                </div>
              )}
              <div className="flex items-center gap-2 mt-2">
                {i.briefing_id ? (
                  <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 bg-emerald-100 text-emerald-700 rounded-full">
                    <FileText className="w-3 h-3" /> Briefing drafted
                  </span>
                ) : (
                  <button onClick={() => generateBriefing(i.id)} className="inline-flex items-center gap-1 text-xs px-2 py-1 bg-purple-100 text-purple-700 rounded hover:bg-purple-200">
                    <Sparkles className="w-3 h-3" /> Generate briefing
                  </button>
                )}
                <span className="text-xs text-gray-500">Status: {i.status}</span>
              </div>
            </div>
          ))}
        </div>
      )}

      {showNew && <NewIncidentModal onClose={() => setShowNew(false)} onCreated={() => { setShowNew(false); refresh(); }} />}
    </div>
  );
}

function NewIncidentModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [form, setForm] = useState({
    occurred_at: new Date().toISOString().slice(0, 16),
    severity: '',
    category: '',
    summary: '',
    root_cause: '',
    corrective_action: '',
    auto_generate_briefing: true,
  });
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    await fetch('/api/workforce/incidents', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ...form,
        occurred_at: new Date(form.occurred_at).toISOString(),
        severity: form.severity || undefined,
        category: form.category || undefined,
      }),
    });
    setSaving(false);
    onCreated();
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg max-w-2xl w-full max-h-[90vh] overflow-y-auto">
        <div className="flex justify-between items-center p-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold flex items-center gap-2"><AlertTriangle className="w-5 h-5 text-red-500" /> Log Safety Incident</h2>
          <button onClick={onClose}><X className="w-5 h-5 text-gray-400" /></button>
        </div>
        <form onSubmit={submit} className="p-4 space-y-3">
          <label className="text-sm block">
            <span className="text-gray-600 block mb-1">When</span>
            <input type="datetime-local" value={form.occurred_at} onChange={(e) => setForm({ ...form, occurred_at: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" required />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-sm">
              <span className="text-gray-600 block mb-1">Severity (or let AI classify)</span>
              <select value={form.severity} onChange={(e) => setForm({ ...form, severity: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm">
                <option value="">AI classify</option>
                {['near_miss', 'minor', 'recordable', 'serious', 'critical'].map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
              </select>
            </label>
            <label className="text-sm">
              <span className="text-gray-600 block mb-1">Category (or let AI classify)</span>
              <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm">
                <option value="">AI classify</option>
                {['fall', 'strike', 'ppe_violation', 'vehicle', 'chemical', 'tool', 'other'].map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
          </div>
          <label className="text-sm block">
            <span className="text-gray-600 block mb-1">Summary</span>
            <textarea value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} rows={4} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" required />
          </label>
          <label className="text-sm block">
            <span className="text-gray-600 block mb-1">Root cause (if known)</span>
            <textarea value={form.root_cause} onChange={(e) => setForm({ ...form, root_cause: e.target.value })} rows={2} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" />
          </label>
          <label className="text-sm block">
            <span className="text-gray-600 block mb-1">Corrective action</span>
            <textarea value={form.corrective_action} onChange={(e) => setForm({ ...form, corrective_action: e.target.value })} rows={2} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.auto_generate_briefing} onChange={(e) => setForm({ ...form, auto_generate_briefing: e.target.checked })} />
            <Sparkles className="w-4 h-4 text-purple-500" />
            Auto-draft tomorrow's safety briefing from this incident
          </label>
          <div className="flex gap-2 justify-end pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-lg">Cancel</button>
            <button type="submit" disabled={saving} className="px-4 py-2 bg-red-600 text-white text-sm rounded-lg hover:bg-red-700 disabled:opacity-50">
              {saving ? 'Logging...' : 'Log Incident'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
