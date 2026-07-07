'use client';

// Review cycles + individual reviews. AI-drafted from the data corpus.

import { useState, useEffect, useCallback } from 'react';
import { Plus, Sparkles, Loader2, X, ChevronRight, Clipboard, Play } from 'lucide-react';
import { cn } from '@/lib/utils';

interface Cycle {
  id: number;
  cycle_code: string;
  name: string;
  cycle_type: string;
  period_start: string;
  period_end: string;
  status: 'draft' | 'open' | 'closed' | 'archived';
  target_audience: string;
  published_at: string | null;
}

interface Review {
  id: number;
  employee_id: number;
  employee_name: string;
  reviewer_id: number;
  reviewer_name: string;
  status: string;
  overall_score: number | null;
  ai_draft_review: string | null;
}

export default function ReviewsPage() {
  const [cycles, setCycles] = useState<Cycle[]>([]);
  const [selectedCycle, setSelectedCycle] = useState<Cycle | null>(null);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [showNewCycle, setShowNewCycle] = useState(false);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    const res = await fetch('/api/workforce/reviews/cycles').then((r) => r.json());
    setCycles(res.cycles ?? []);
    setLoading(false);
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  useEffect(() => {
    if (!selectedCycle) { setReviews([]); return; }
    fetch(`/api/workforce/reviews?cycle_id=${selectedCycle.id}`)
      .then((r) => r.json())
      .then((d) => setReviews(d.reviews ?? []));
  }, [selectedCycle]);

  async function openCycle(id: number) {
    await fetch('/api/workforce/reviews/cycles', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'open', cycle_id: id }),
    });
    refresh();
  }

  return (
    <div className="max-w-7xl mx-auto">
      <div className="flex justify-between items-start mb-6">
        <div>
          <h1 className="text-2xl font-bold text-cls-navy">Performance Reviews</h1>
          <p className="text-sm text-gray-600 mt-1">Run review cycles quarterly or annually. AI drafts manager narratives from briefing, case, goal, and recognition data.</p>
        </div>
        <button onClick={() => setShowNewCycle(true)} className="inline-flex items-center gap-2 px-4 py-2 bg-cls-blue text-white text-sm rounded-lg hover:bg-cls-blue-dark">
          <Plus className="w-4 h-4" /> New Cycle
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-1">
          <h2 className="text-sm font-semibold text-gray-700 mb-3">Cycles</h2>
          {loading ? (
            <Loader2 className="w-5 h-5 animate-spin text-gray-400" />
          ) : cycles.length === 0 ? (
            <div className="text-center py-8 text-sm text-gray-500 border-2 border-dashed rounded-lg">No cycles yet.</div>
          ) : (
            <div className="space-y-2">
              {cycles.map((c) => (
                <button
                  key={c.id}
                  onClick={() => setSelectedCycle(c)}
                  className={cn(
                    'w-full text-left px-3 py-2 rounded-lg border text-sm transition',
                    selectedCycle?.id === c.id ? 'bg-cls-blue text-white border-cls-blue' : 'bg-white border-gray-200 hover:bg-gray-50'
                  )}
                >
                  <div className="flex items-center justify-between">
                    <div className="font-semibold">{c.name}</div>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </div>
                  <div className={cn('text-xs', selectedCycle?.id === c.id ? 'text-blue-100' : 'text-gray-500')}>
                    {c.cycle_type} • {c.status}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-2">
          {selectedCycle ? (
            <>
              <div className="flex justify-between items-start mb-3">
                <div>
                  <h2 className="text-lg font-semibold">{selectedCycle.name}</h2>
                  <div className="text-xs text-gray-500">{selectedCycle.period_start} → {selectedCycle.period_end}</div>
                </div>
                {selectedCycle.status === 'draft' && (
                  <button onClick={() => openCycle(selectedCycle.id)} className="inline-flex items-center gap-2 px-3 py-1.5 bg-emerald-600 text-white text-xs rounded-lg">
                    <Play className="w-3.5 h-3.5" /> Open Cycle
                  </button>
                )}
              </div>
              {reviews.length === 0 ? (
                <div className="text-center py-8 text-sm text-gray-500 border-2 border-dashed rounded-lg">
                  {selectedCycle.status === 'draft' ? 'Cycle is still a draft — open it to create reviews.' : 'No reviews yet.'}
                </div>
              ) : (
                <div className="space-y-2">
                  {reviews.map((r) => (
                    <ReviewRow key={r.id} review={r} />
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="text-center py-16 text-gray-400">
              <Clipboard className="w-12 h-12 mx-auto mb-2 opacity-40" />
              <div className="text-sm">Select a cycle on the left.</div>
            </div>
          )}
        </div>
      </div>

      {showNewCycle && <NewCycleModal onClose={() => setShowNewCycle(false)} onCreated={() => { setShowNewCycle(false); refresh(); }} />}
    </div>
  );
}

function ReviewRow({ review }: { review: Review }) {
  const [drafting, setDrafting] = useState(false);
  const [draft, setDraft] = useState<string | null>(review.ai_draft_review);
  const [expanded, setExpanded] = useState(false);

  async function draftNow() {
    setDrafting(true);
    try {
      const res = await fetch('/api/workforce/reviews', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'draft', review_id: review.id }),
      }).then((r) => r.json());
      setDraft(res.draft);
    } finally {
      setDrafting(false);
    }
  }

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-3">
      <div className="flex items-start justify-between">
        <div>
          <div className="font-semibold text-sm">{review.employee_name}</div>
          <div className="text-xs text-gray-500">Reviewed by {review.reviewer_name} • {review.status}</div>
        </div>
        <div className="flex items-center gap-2">
          {review.overall_score != null && <span className="text-xs px-2 py-0.5 bg-emerald-100 text-emerald-700 rounded-full">{review.overall_score}/5</span>}
          {!draft && (
            <button onClick={draftNow} disabled={drafting} className="inline-flex items-center gap-1 text-xs px-2 py-1 bg-purple-100 text-purple-700 rounded hover:bg-purple-200 disabled:opacity-50">
              {drafting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
              AI Draft
            </button>
          )}
          {draft && (
            <button onClick={() => setExpanded(!expanded)} className="text-xs px-2 py-1 bg-gray-100 text-gray-700 rounded hover:bg-gray-200">
              {expanded ? 'Hide' : 'View'} draft
            </button>
          )}
        </div>
      </div>
      {expanded && draft && (
        <div className="mt-3 bg-purple-50 border border-purple-200 rounded-lg p-3 text-xs text-purple-900 whitespace-pre-line max-h-64 overflow-y-auto">
          {draft}
        </div>
      )}
    </div>
  );
}

function NewCycleModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [form, setForm] = useState({
    cycle_code: `${new Date().getFullYear()}-Q${Math.floor((new Date().getMonth()) / 3) + 1}`,
    name: `${new Date().getFullYear()} Q${Math.floor((new Date().getMonth()) / 3) + 1} Reviews`,
    cycle_type: 'quarterly',
    period_start: new Date(new Date().getFullYear(), Math.floor(new Date().getMonth() / 3) * 3, 1).toISOString().slice(0, 10),
    period_end: new Date(new Date().getFullYear(), Math.floor(new Date().getMonth() / 3) * 3 + 3, 0).toISOString().slice(0, 10),
    self_review_due: '',
    manager_review_due: '',
    target_audience: 'all',
    ai_draft_enabled: true,
  });
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    await fetch('/api/workforce/reviews/cycles', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(form),
    });
    setSaving(false);
    onCreated();
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg max-w-lg w-full">
        <div className="flex justify-between items-center p-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold">New Review Cycle</h2>
          <button onClick={onClose}><X className="w-5 h-5 text-gray-400" /></button>
        </div>
        <form onSubmit={submit} className="p-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <label className="text-sm">
              <span className="text-gray-600 block mb-1">Code</span>
              <input value={form.cycle_code} onChange={(e) => setForm({ ...form, cycle_code: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" required />
            </label>
            <label className="text-sm">
              <span className="text-gray-600 block mb-1">Type</span>
              <select value={form.cycle_type} onChange={(e) => setForm({ ...form, cycle_type: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm">
                {['quarterly', 'annual', 'probationary', 'custom'].map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
          </div>
          <label className="text-sm block">
            <span className="text-gray-600 block mb-1">Name</span>
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" required />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-sm">
              <span className="text-gray-600 block mb-1">Period Start</span>
              <input type="date" value={form.period_start} onChange={(e) => setForm({ ...form, period_start: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" required />
            </label>
            <label className="text-sm">
              <span className="text-gray-600 block mb-1">Period End</span>
              <input type="date" value={form.period_end} onChange={(e) => setForm({ ...form, period_end: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" required />
            </label>
            <label className="text-sm">
              <span className="text-gray-600 block mb-1">Self Review Due</span>
              <input type="date" value={form.self_review_due} onChange={(e) => setForm({ ...form, self_review_due: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" />
            </label>
            <label className="text-sm">
              <span className="text-gray-600 block mb-1">Manager Review Due</span>
              <input type="date" value={form.manager_review_due} onChange={(e) => setForm({ ...form, manager_review_due: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" />
            </label>
          </div>
          <label className="text-sm block">
            <span className="text-gray-600 block mb-1">Audience</span>
            <select value={form.target_audience} onChange={(e) => setForm({ ...form, target_audience: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm">
              <option value="all">All active employees</option>
              <option value="department">Selected departments</option>
              <option value="individual">Selected employees</option>
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.ai_draft_enabled} onChange={(e) => setForm({ ...form, ai_draft_enabled: e.target.checked })} />
            <Sparkles className="w-4 h-4 text-purple-500" />
            Enable AI draft narrative for each review
          </label>
          <div className="flex gap-2 justify-end pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-lg">Cancel</button>
            <button type="submit" disabled={saving} className="px-4 py-2 bg-cls-blue text-white text-sm rounded-lg hover:bg-cls-blue-dark disabled:opacity-50">
              {saving ? 'Saving...' : 'Create Cycle'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
