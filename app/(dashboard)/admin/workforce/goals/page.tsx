'use client';

// SMART goals per employee — manual or AI auto-tracked.

import { useState, useEffect, useCallback } from 'react';
import { Plus, Target, TrendingUp, AlertTriangle, CheckCircle2, Loader2, X, Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils';

interface Goal {
  id: number;
  employee_id: number;
  employee_name: string;
  title: string;
  description: string | null;
  category: string | null;
  target_metric: string | null;
  target_value: number | null;
  current_value: number | null;
  unit: string | null;
  measurement_source: string | null;
  start_date: string;
  target_date: string;
  cadence: string;
  status: 'draft' | 'active' | 'at_risk' | 'achieved' | 'missed' | 'cancelled';
  progress_pct: number;
  ai_risk_score: number | null;
  ai_auto_track: boolean;
}

interface Employee {
  id: number;
  first_name: string;
  last_name: string;
}

const STATUS_CONFIG: Record<Goal['status'], { cls: string; icon: typeof Target }> = {
  draft: { cls: 'bg-gray-100 text-gray-600', icon: Target },
  active: { cls: 'bg-blue-100 text-blue-700', icon: Target },
  at_risk: { cls: 'bg-orange-100 text-orange-700', icon: AlertTriangle },
  achieved: { cls: 'bg-emerald-100 text-emerald-700', icon: CheckCircle2 },
  missed: { cls: 'bg-red-100 text-red-700', icon: AlertTriangle },
  cancelled: { cls: 'bg-gray-100 text-gray-400 line-through', icon: X },
};

export default function GoalsPage() {
  const [goals, setGoals] = useState<Goal[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [statusFilter, setStatusFilter] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [selected, setSelected] = useState<Goal | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    const qs = statusFilter ? `?status=${statusFilter}` : '';
    const [gRes, eRes] = await Promise.all([
      fetch(`/api/workforce/goals${qs}`).then((r) => r.json()),
      fetch('/api/workforce/employees').then((r) => r.json()),
    ]);
    setGoals(gRes.goals ?? []);
    setEmployees(eRes.employees ?? []);
    setLoading(false);
  }, [statusFilter]);
  useEffect(() => { refresh(); }, [refresh]);

  async function runAutoTrack() {
    await fetch('/api/workforce/goals', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'auto_track' }),
    });
    refresh();
  }

  return (
    <div className="max-w-6xl mx-auto">
      <div className="flex justify-between items-start mb-6">
        <div>
          <h1 className="text-2xl font-bold text-cls-navy">Goals</h1>
          <p className="text-sm text-gray-600 mt-1">SMART goals per employee. AI auto-tracks sources where possible and scores risk.</p>
        </div>
        <div className="flex gap-2">
          <button onClick={runAutoTrack} className="inline-flex items-center gap-2 px-4 py-2 bg-purple-100 text-purple-700 text-sm rounded-lg hover:bg-purple-200">
            <Sparkles className="w-4 h-4" /> Run auto-track
          </button>
          <button onClick={() => setShowNew(true)} className="inline-flex items-center gap-2 px-4 py-2 bg-cls-blue text-white text-sm rounded-lg hover:bg-cls-blue-dark">
            <Plus className="w-4 h-4" /> New Goal
          </button>
        </div>
      </div>

      <div className="flex gap-2 mb-4">
        {(['active', 'at_risk', 'achieved', 'missed'] as const).map((s) => (
          <button
            key={s}
            onClick={() => setStatusFilter(statusFilter === s ? null : s)}
            className={cn('px-3 py-1.5 text-xs rounded-lg border', statusFilter === s ? 'bg-cls-blue text-white' : 'bg-white text-gray-600 hover:bg-gray-50')}
          >
            {s.replace('_', ' ')}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-cls-blue" /></div>
      ) : goals.length === 0 ? (
        <div className="text-center py-12 text-gray-500 border-2 border-dashed border-gray-200 rounded-lg">
          No goals yet. Create one to start tracking progress.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {goals.map((g) => {
            const sc = STATUS_CONFIG[g.status];
            const Icon = sc.icon;
            return (
              <button
                key={g.id}
                onClick={() => setSelected(g)}
                className="bg-white border border-gray-200 rounded-lg p-4 text-left hover:shadow-md transition"
              >
                <div className="flex justify-between items-start gap-2 mb-2">
                  <div>
                    <div className="font-semibold text-gray-900">{g.title}</div>
                    <div className="text-xs text-gray-500">{g.employee_name}</div>
                  </div>
                  <span className={cn('inline-flex items-center gap-1 px-2 py-0.5 text-xs rounded-full', sc.cls)}>
                    <Icon className="w-3 h-3" /> {g.status.replace('_', ' ')}
                  </span>
                </div>
                {g.target_metric && (
                  <div className="text-xs text-gray-600 mb-2">
                    {g.current_value ?? 0} / {g.target_value} {g.unit ?? ''} — {g.target_metric}
                  </div>
                )}
                <div className="h-2 bg-gray-200 rounded-full overflow-hidden mb-2">
                  <div
                    className={cn('h-full', g.status === 'at_risk' ? 'bg-orange-500' : 'bg-emerald-500')}
                    style={{ width: `${g.progress_pct}%` }}
                  />
                </div>
                <div className="flex justify-between items-center text-xs text-gray-500">
                  <span>{g.progress_pct}%</span>
                  <span>Due {new Date(g.target_date).toLocaleDateString()}</span>
                </div>
                {g.ai_risk_score != null && g.ai_risk_score > 0.4 && (
                  <div className="mt-2 flex items-center gap-1 text-xs text-orange-700">
                    <Sparkles className="w-3 h-3" /> AI risk: {(g.ai_risk_score * 100).toFixed(0)}%
                  </div>
                )}
              </button>
            );
          })}
        </div>
      )}

      {showNew && <NewGoalModal employees={employees} onClose={() => setShowNew(false)} onCreated={() => { setShowNew(false); refresh(); }} />}
      {selected && <GoalDetail goalId={selected.id} onClose={() => setSelected(null)} onUpdated={() => { setSelected(null); refresh(); }} />}
    </div>
  );
}

function NewGoalModal({ employees, onClose, onCreated }: { employees: Employee[]; onClose: () => void; onCreated: () => void }) {
  const [form, setForm] = useState({
    employee_id: employees[0]?.id ?? 0,
    title: '',
    description: '',
    category: 'performance',
    target_metric: '',
    target_value: 0,
    unit: '',
    measurement_source: 'manual',
    start_date: new Date().toISOString().slice(0, 10),
    target_date: new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10),
    cadence: 'monthly',
    ai_auto_track: false,
  });
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    await fetch('/api/workforce/goals', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(form),
    });
    setSaving(false);
    onCreated();
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg max-w-2xl w-full max-h-[90vh] overflow-y-auto">
        <div className="flex justify-between items-center p-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold">New Goal</h2>
          <button onClick={onClose}><X className="w-5 h-5 text-gray-400" /></button>
        </div>
        <form onSubmit={submit} className="p-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <label className="text-sm">
              <span className="text-gray-600 block mb-1">Employee</span>
              <select value={form.employee_id} onChange={(e) => setForm({ ...form, employee_id: Number(e.target.value) })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" required>
                {employees.map((e) => <option key={e.id} value={e.id}>{e.first_name} {e.last_name}</option>)}
              </select>
            </label>
            <label className="text-sm">
              <span className="text-gray-600 block mb-1">Category</span>
              <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm">
                {['performance', 'safety', 'skills', 'behavior', 'career', 'custom'].map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
          </div>
          <label className="text-sm block">
            <span className="text-gray-600 block mb-1">Title</span>
            <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" required />
          </label>
          <label className="text-sm block">
            <span className="text-gray-600 block mb-1">Description</span>
            <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" />
          </label>
          <div className="grid grid-cols-3 gap-3">
            <label className="text-sm col-span-2">
              <span className="text-gray-600 block mb-1">Metric</span>
              <input value={form.target_metric} onChange={(e) => setForm({ ...form, target_metric: e.target.value })} placeholder="e.g. briefings completed on time" className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" />
            </label>
            <label className="text-sm">
              <span className="text-gray-600 block mb-1">Target</span>
              <input type="number" value={form.target_value} onChange={(e) => setForm({ ...form, target_value: Number(e.target.value) })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" />
            </label>
            <label className="text-sm">
              <span className="text-gray-600 block mb-1">Unit</span>
              <input value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} placeholder="count, %, hours" className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" />
            </label>
            <label className="text-sm col-span-2">
              <span className="text-gray-600 block mb-1">Source (for auto-tracking)</span>
              <select value={form.measurement_source} onChange={(e) => setForm({ ...form, measurement_source: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm">
                {['manual', 'briefings', 'incidents', 'attendance', 'ai_assessed'].map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <label className="text-sm">
              <span className="text-gray-600 block mb-1">Start</span>
              <input type="date" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" />
            </label>
            <label className="text-sm">
              <span className="text-gray-600 block mb-1">Target Date</span>
              <input type="date" value={form.target_date} onChange={(e) => setForm({ ...form, target_date: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" />
            </label>
            <label className="text-sm">
              <span className="text-gray-600 block mb-1">Cadence</span>
              <select value={form.cadence} onChange={(e) => setForm({ ...form, cadence: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm">
                {['weekly', 'biweekly', 'monthly', 'quarterly'].map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.ai_auto_track} onChange={(e) => setForm({ ...form, ai_auto_track: e.target.checked })} />
            <Sparkles className="w-4 h-4 text-purple-500" />
            AI auto-tracks progress from source data
          </label>
          <div className="flex gap-2 justify-end pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-lg">Cancel</button>
            <button type="submit" disabled={saving} className="px-4 py-2 bg-cls-blue text-white text-sm rounded-lg hover:bg-cls-blue-dark disabled:opacity-50">
              {saving ? 'Saving...' : 'Create Goal'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function GoalDetail({ goalId, onClose, onUpdated }: { goalId: number; onClose: () => void; onUpdated: () => void }) {
  const [g, setG] = useState<Goal | null>(null);
  const [checkins, setCheckins] = useState<any[]>([]);
  const [newVal, setNewVal] = useState<string>('');
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [checkingIn, setCheckingIn] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/workforce/goals/${goalId}`).then((r) => r.json());
    setG(res.goal);
    setCheckins(res.checkins ?? []);
    setLoading(false);
  }, [goalId]);
  useEffect(() => { load(); }, [load]);

  async function doCheckin(e: React.FormEvent) {
    e.preventDefault();
    setCheckingIn(true);
    await fetch(`/api/workforce/goals/${goalId}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'checkin', new_value: newVal ? Number(newVal) : undefined, status_note: note, ai_analyze: true }),
    });
    setNewVal('');
    setNote('');
    setCheckingIn(false);
    load();
    onUpdated();
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg max-w-2xl w-full max-h-[90vh] overflow-y-auto">
        <div className="flex justify-between items-center p-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold">{loading ? 'Loading...' : g?.title}</h2>
          <button onClick={onClose}><X className="w-5 h-5 text-gray-400" /></button>
        </div>
        {loading || !g ? (
          <div className="p-12 flex justify-center"><Loader2 className="w-6 h-6 animate-spin" /></div>
        ) : (
          <div className="p-4 space-y-4 text-sm">
            <div className="text-xs text-gray-500">{g.employee_name}</div>
            {g.description && <p className="text-gray-700">{g.description}</p>}
            <div className="bg-gray-50 rounded-lg p-3">
              <div className="text-xs text-gray-600 mb-1">Progress</div>
              <div className="text-2xl font-bold text-gray-900">{g.progress_pct}%</div>
              <div className="h-2 bg-gray-200 rounded-full overflow-hidden mt-2">
                <div className="h-full bg-emerald-500" style={{ width: `${g.progress_pct}%` }} />
              </div>
              <div className="text-xs text-gray-600 mt-2">
                {g.current_value ?? 0} / {g.target_value} {g.unit ?? ''}
              </div>
            </div>
            {g.ai_risk_score != null && (
              <div className="bg-purple-50 border border-purple-200 rounded-lg p-3">
                <div className="text-xs font-semibold text-purple-700 mb-1 flex items-center gap-1"><Sparkles className="w-3.5 h-3.5" /> AI RISK SCORE</div>
                <div className="text-purple-900">{(g.ai_risk_score * 100).toFixed(0)}% probability of missing the goal</div>
              </div>
            )}
            <form onSubmit={doCheckin} className="border-t pt-4">
              <h3 className="text-xs font-semibold text-gray-600 mb-2">NEW CHECK-IN</h3>
              <div className="grid grid-cols-2 gap-2 mb-2">
                <input type="number" value={newVal} onChange={(e) => setNewVal(e.target.value)} placeholder="New value" className="px-3 py-2 border border-gray-300 rounded-lg text-sm" />
                <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note / blockers" className="px-3 py-2 border border-gray-300 rounded-lg text-sm" />
              </div>
              <button type="submit" disabled={checkingIn} className="w-full px-4 py-2 bg-cls-blue text-white text-sm rounded-lg hover:bg-cls-blue-dark disabled:opacity-50">
                {checkingIn ? 'Checking in...' : 'Check In'}
              </button>
            </form>
            <div>
              <h3 className="text-xs font-semibold text-gray-600 mb-2">HISTORY</h3>
              <div className="space-y-2">
                {checkins.map((c) => (
                  <div key={c.id} className="bg-gray-50 rounded p-2 text-xs">
                    <div className="flex justify-between">
                      <span className="text-gray-500">{new Date(c.checkin_date).toLocaleDateString()}</span>
                      <span className="text-gray-700">{c.new_value} ({c.progress_pct}%)</span>
                    </div>
                    {c.status_note && <div className="text-gray-700 mt-1">{c.status_note}</div>}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
