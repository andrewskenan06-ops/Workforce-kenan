'use client';

// Cases — observations, kudos, concerns, near-miss, coaching, disciplinary.
// Admin opens cases against employees, tracks them to resolution.

import { useState, useEffect, useCallback } from 'react';
import { Plus, AlertCircle, Heart, Eye, Zap, Briefcase, Shield, Loader2, Sparkles, X } from 'lucide-react';
import { cn } from '@/lib/utils';

interface Case {
  id: number;
  case_number: string;
  employee_id: number;
  employee_name: string;
  case_type: 'observation' | 'kudos' | 'concern' | 'near_miss' | 'disciplinary' | 'coaching';
  severity: 'info' | 'low' | 'med' | 'high' | 'critical';
  category: string | null;
  title: string;
  description: string;
  status: 'open' | 'in_progress' | 'resolved' | 'closed' | 'dismissed';
  due_date: string | null;
  ai_suggested_actions: string[] | null;
  created_at: string;
}

interface Employee {
  id: number;
  first_name: string;
  last_name: string;
  employee_number: string;
}

const TYPE_CONFIG = {
  observation: { label: 'Observation', icon: Eye, cls: 'bg-blue-100 text-blue-700' },
  kudos: { label: 'Kudos', icon: Heart, cls: 'bg-pink-100 text-pink-700' },
  concern: { label: 'Concern', icon: AlertCircle, cls: 'bg-amber-100 text-amber-700' },
  near_miss: { label: 'Near Miss', icon: Zap, cls: 'bg-orange-100 text-orange-700' },
  disciplinary: { label: 'Disciplinary', icon: Shield, cls: 'bg-red-100 text-red-700' },
  coaching: { label: 'Coaching', icon: Briefcase, cls: 'bg-purple-100 text-purple-700' },
};

const SEVERITY_CONFIG: Record<Case['severity'], string> = {
  info: 'bg-gray-100 text-gray-700',
  low: 'bg-blue-50 text-blue-700',
  med: 'bg-yellow-50 text-yellow-800',
  high: 'bg-orange-100 text-orange-800',
  critical: 'bg-red-100 text-red-800',
};

const STATUS_CONFIG: Record<Case['status'], string> = {
  open: 'bg-red-50 text-red-700',
  in_progress: 'bg-amber-50 text-amber-700',
  resolved: 'bg-emerald-50 text-emerald-700',
  closed: 'bg-gray-100 text-gray-600',
  dismissed: 'bg-gray-100 text-gray-400 line-through',
};

export default function CasesPage() {
  const [cases, setCases] = useState<Case[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [filter, setFilter] = useState<{ status?: string; case_type?: string; overdue?: boolean }>({});
  const [loading, setLoading] = useState(true);
  const [showNew, setShowNew] = useState(false);
  const [selected, setSelected] = useState<Case | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    const qs = new URLSearchParams();
    if (filter.status) qs.set('status', filter.status);
    if (filter.case_type) qs.set('case_type', filter.case_type);
    if (filter.overdue) qs.set('overdue', 'true');
    const [casesRes, empRes] = await Promise.all([
      fetch(`/api/workforce/cases?${qs}`).then((r) => r.json()),
      fetch('/api/workforce/employees').then((r) => r.json()),
    ]);
    setCases(casesRes.cases ?? []);
    setEmployees(empRes.employees ?? []);
    setLoading(false);
  }, [filter]);

  useEffect(() => { refresh(); }, [refresh]);

  return (
    <div className="max-w-7xl mx-auto">
      <div className="flex justify-between items-start mb-6">
        <div>
          <h1 className="text-2xl font-bold text-cls-navy">Cases</h1>
          <p className="text-sm text-gray-600 mt-1">Observations, kudos, concerns, near-misses, coaching, and disciplinary actions.</p>
        </div>
        <button
          onClick={() => setShowNew(true)}
          className="inline-flex items-center gap-2 px-4 py-2 bg-cls-blue text-white text-sm rounded-lg hover:bg-cls-blue-dark"
        >
          <Plus className="w-4 h-4" /> New Case
        </button>
      </div>

      <div className="flex flex-wrap gap-2 mb-4">
        {(['open', 'in_progress', 'resolved', 'closed'] as const).map((s) => (
          <button
            key={s}
            onClick={() => setFilter({ ...filter, status: filter.status === s ? undefined : s })}
            className={cn('px-3 py-1.5 text-xs rounded-lg border', filter.status === s ? 'bg-cls-blue text-white' : 'bg-white text-gray-600 hover:bg-gray-50')}
          >
            {s.replace('_', ' ')}
          </button>
        ))}
        <button
          onClick={() => setFilter({ ...filter, overdue: !filter.overdue })}
          className={cn('px-3 py-1.5 text-xs rounded-lg border', filter.overdue ? 'bg-red-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50')}
        >
          Overdue only
        </button>
        <div className="flex-1" />
        <select
          value={filter.case_type ?? ''}
          onChange={(e) => setFilter({ ...filter, case_type: e.target.value || undefined })}
          className="px-3 py-1.5 text-xs rounded-lg border bg-white text-gray-700"
        >
          <option value="">All types</option>
          {Object.entries(TYPE_CONFIG).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
      </div>

      {loading ? (
        <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-cls-blue" /></div>
      ) : cases.length === 0 ? (
        <div className="text-center py-12 text-gray-500 border-2 border-dashed border-gray-200 rounded-lg">
          No cases match. Open a new case to start tracking.
        </div>
      ) : (
        <div className="bg-white rounded-lg border border-gray-200 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left text-xs text-gray-600 uppercase tracking-wider">
              <tr>
                <th className="px-4 py-3">#</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Employee</th>
                <th className="px-4 py-3">Title</th>
                <th className="px-4 py-3">Severity</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Due</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {cases.map((c) => {
                const tc = TYPE_CONFIG[c.case_type];
                const Icon = tc.icon;
                return (
                  <tr key={c.id} onClick={() => setSelected(c)} className="cursor-pointer hover:bg-gray-50">
                    <td className="px-4 py-3 font-mono text-xs text-gray-500">{c.case_number}</td>
                    <td className="px-4 py-3">
                      <span className={cn('inline-flex items-center gap-1 px-2 py-0.5 text-xs rounded-full', tc.cls)}>
                        <Icon className="w-3 h-3" /> {tc.label}
                      </span>
                    </td>
                    <td className="px-4 py-3">{c.employee_name}</td>
                    <td className="px-4 py-3 font-medium text-gray-900">{c.title}</td>
                    <td className="px-4 py-3">
                      <span className={cn('px-2 py-0.5 text-xs rounded-full', SEVERITY_CONFIG[c.severity])}>{c.severity}</span>
                    </td>
                    <td className="px-4 py-3">
                      <span className={cn('px-2 py-0.5 text-xs rounded-full', STATUS_CONFIG[c.status])}>{c.status.replace('_', ' ')}</span>
                    </td>
                    <td className="px-4 py-3 text-gray-600">{c.due_date ?? '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {showNew && (
        <NewCaseModal
          employees={employees}
          onClose={() => setShowNew(false)}
          onCreated={() => {
            setShowNew(false);
            refresh();
          }}
        />
      )}
      {selected && (
        <CaseDetailModal
          caseId={selected.id}
          onClose={() => setSelected(null)}
          onUpdated={() => {
            setSelected(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}

function NewCaseModal({ employees, onClose, onCreated }: { employees: Employee[]; onClose: () => void; onCreated: () => void }) {
  const [form, setForm] = useState({
    employee_id: employees[0]?.id ?? 0,
    case_type: 'observation',
    severity: 'info',
    title: '',
    description: '',
    due_date: '',
  });
  const [saving, setSaving] = useState(false);
  const [aiSuggest, setAiSuggest] = useState(true);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    await fetch('/api/workforce/cases', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ...form,
        due_date: form.due_date || undefined,
        ai_suggest: aiSuggest,
      }),
    });
    setSaving(false);
    onCreated();
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg max-w-2xl w-full max-h-[90vh] overflow-y-auto">
        <div className="flex justify-between items-center p-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold">New Case</h2>
          <button onClick={onClose}><X className="w-5 h-5 text-gray-400" /></button>
        </div>
        <form onSubmit={submit} className="p-4 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <label className="text-sm">
              <span className="text-gray-600 block mb-1">Employee</span>
              <select
                value={form.employee_id}
                onChange={(e) => setForm({ ...form, employee_id: Number(e.target.value) })}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                required
              >
                {employees.map((e) => (
                  <option key={e.id} value={e.id}>{e.first_name} {e.last_name} ({e.employee_number})</option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="text-gray-600 block mb-1">Type</span>
              <select
                value={form.case_type}
                onChange={(e) => setForm({ ...form, case_type: e.target.value })}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
              >
                {Object.entries(TYPE_CONFIG).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
            </label>
            <label className="text-sm">
              <span className="text-gray-600 block mb-1">Severity</span>
              <select
                value={form.severity}
                onChange={(e) => setForm({ ...form, severity: e.target.value })}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
              >
                {(['info', 'low', 'med', 'high', 'critical'] as const).map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
            <label className="text-sm">
              <span className="text-gray-600 block mb-1">Due date</span>
              <input
                type="date"
                value={form.due_date}
                onChange={(e) => setForm({ ...form, due_date: e.target.value })}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
              />
            </label>
          </div>
          <label className="text-sm block">
            <span className="text-gray-600 block mb-1">Title</span>
            <input
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
              required
            />
          </label>
          <label className="text-sm block">
            <span className="text-gray-600 block mb-1">Description</span>
            <textarea
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              rows={4}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
              required
            />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={aiSuggest} onChange={(e) => setAiSuggest(e.target.checked)} />
            <Sparkles className="w-4 h-4 text-purple-500" />
            Let AI suggest next actions + related cases
          </label>
          <div className="flex gap-2 justify-end pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-lg">Cancel</button>
            <button type="submit" disabled={saving} className="px-4 py-2 bg-cls-blue text-white text-sm rounded-lg hover:bg-cls-blue-dark disabled:opacity-50">
              {saving ? 'Creating...' : 'Create Case'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function CaseDetailModal({ caseId, onClose, onUpdated }: { caseId: number; onClose: () => void; onUpdated: () => void }) {
  const [c, setC] = useState<any>(null);
  const [updates, setUpdates] = useState<any[]>([]);
  const [newComment, setNewComment] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const res = await fetch(`/api/workforce/cases/${caseId}`).then((r) => r.json());
    setC(res.case);
    setUpdates(res.updates ?? []);
    setLoading(false);
  }, [caseId]);
  useEffect(() => { load(); }, [load]);

  async function comment() {
    if (!newComment.trim()) return;
    await fetch(`/api/workforce/cases/${caseId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'comment', body: newComment }),
    });
    setNewComment('');
    load();
  }

  async function setStatus(status: string) {
    await fetch(`/api/workforce/cases/${caseId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'status', status }),
    });
    onUpdated();
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg max-w-3xl w-full max-h-[90vh] overflow-y-auto">
        <div className="flex justify-between items-center p-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold">{loading ? 'Loading...' : c?.title}</h2>
          <button onClick={onClose}><X className="w-5 h-5 text-gray-400" /></button>
        </div>
        {loading || !c ? (
          <div className="p-12 flex justify-center"><Loader2 className="w-6 h-6 animate-spin" /></div>
        ) : (
          <div className="p-4 space-y-4">
            <div className="text-xs text-gray-500 font-mono">{c.case_number}</div>
            <p className="text-sm text-gray-800 whitespace-pre-line">{c.description}</p>
            {c.ai_suggested_actions && c.ai_suggested_actions.length > 0 && (
              <div className="bg-purple-50 border border-purple-200 rounded-lg p-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-purple-700 mb-2">
                  <Sparkles className="w-3.5 h-3.5" /> AI suggested actions
                </div>
                <ul className="list-disc list-inside text-sm text-purple-900 space-y-1">
                  {c.ai_suggested_actions.map((a: string, i: number) => <li key={i}>{a}</li>)}
                </ul>
              </div>
            )}
            <div className="flex gap-2 flex-wrap">
              {(['open', 'in_progress', 'resolved', 'closed', 'dismissed'] as const).map((s) => (
                <button
                  key={s}
                  onClick={() => setStatus(s)}
                  className={cn('px-3 py-1.5 text-xs rounded-lg border', c.status === s ? 'bg-cls-blue text-white' : 'bg-white text-gray-600 hover:bg-gray-50')}
                >
                  {s.replace('_', ' ')}
                </button>
              ))}
            </div>
            <div className="border-t pt-4">
              <h3 className="text-xs font-semibold text-gray-600 mb-2">UPDATES</h3>
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {updates.map((u) => (
                  <div key={u.id} className="text-sm text-gray-700 bg-gray-50 rounded-lg p-2">
                    <div className="text-xs text-gray-400">{new Date(u.created_at).toLocaleString()}{u.update_type !== 'comment' ? ` • ${u.update_type}` : ''}</div>
                    {u.body}
                  </div>
                ))}
              </div>
              <div className="flex gap-2 mt-3">
                <input
                  value={newComment}
                  onChange={(e) => setNewComment(e.target.value)}
                  placeholder="Add a comment..."
                  className="flex-1 px-3 py-2 border border-gray-300 rounded-lg text-sm"
                />
                <button onClick={comment} className="px-3 py-2 bg-cls-blue text-white text-sm rounded-lg hover:bg-cls-blue-dark">Post</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
