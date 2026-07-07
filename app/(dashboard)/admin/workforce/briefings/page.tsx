'use client';

// Workforce Briefings — admin manager for daily clock-in/out briefings.
// Three pillars: culture, standards, accountability.

import { useState, useEffect, useCallback } from 'react';
import {
  PlayCircle, Video, Volume2, FileText, Plus, CheckCircle, Clock,
  Shield, Wrench, BookOpen, Eye, Trash2, Loader2, X, ChevronDown,
  ChevronUp, Send, Archive, RotateCcw, ListChecks, MessageSquare,
  HelpCircle, Megaphone, Pencil, Camera, Users, Building2, UserCircle2, Search,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { VideoRecorder, type RecordedVideo } from '@/components/workforce/video-recorder';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type Audience = 'all' | 'department' | 'individual';

interface Briefing {
  id: number;
  title: string;
  description: string | null;
  content_type: 'video' | 'audio' | 'text' | 'mixed';
  briefing_type: 'daily' | 'one_time' | 'recurring' | 'on_demand';
  briefing_category: 'culture' | 'safety' | 'operational' | 'equipment' | 'compliance' | 'custom';
  scheduled_date: string | null;
  status: 'draft' | 'published' | 'archived';
  gates_clock_in: boolean;
  gates_clock_out: boolean;
  interaction_type: 'acknowledge' | 'quiz' | 'checklist' | 'response';
  interaction_prompt: string | null;
  checklist_items: string[] | null;
  text_content: string | null;
  video_url: string | null;
  audio_url: string | null;
  min_watch_pct: number;
  ai_generated: boolean;
  // Targeting: who sees this briefing on the clock terminal.
  // - 'all'        → every active employee
  // - 'department' → target_ids are department IDs
  // - 'individual' → target_ids are employee IDs
  target_audience: Audience;
  target_ids: number[] | null;
  created_at: string;
  completion_count?: number;
  total_assigned?: number;
}

interface BriefingForm {
  title: string;
  description: string;
  content_type: Briefing['content_type'];
  briefing_type: Briefing['briefing_type'];
  briefing_category: Briefing['briefing_category'];
  text_content: string;
  video_url: string;
  video_playback_id: string;
  video_duration_sec: number | null;
  thumbnail_url: string;
  audio_url: string;
  gates_clock_in: boolean;
  gates_clock_out: boolean;
  always_show: boolean;
  interaction_type: Briefing['interaction_type'];
  interaction_prompt: string;
  checklist_items: string[];
  scheduled_date: string;
  min_watch_pct: number;
  target_audience: Audience;
  target_ids: number[];
}

const EMPTY_FORM: BriefingForm = {
  title: '',
  description: '',
  content_type: 'text',
  briefing_type: 'recurring',
  briefing_category: 'operational',
  text_content: '',
  video_url: '',
  video_playback_id: '',
  video_duration_sec: null,
  thumbnail_url: '',
  audio_url: '',
  gates_clock_in: true,
  gates_clock_out: false,
  always_show: false,
  interaction_type: 'acknowledge',
  interaction_prompt: '',
  checklist_items: [''],
  scheduled_date: '',
  min_watch_pct: 80,
  target_audience: 'all',
  target_ids: [],
};

function briefingToForm(b: Briefing): BriefingForm {
  return {
    title: b.title,
    description: b.description ?? '',
    content_type: b.content_type,
    briefing_type: b.briefing_type,
    briefing_category: b.briefing_category,
    text_content: b.text_content ?? '',
    video_url: b.video_url ?? '',
    video_playback_id: (b as { video_playback_id?: string | null }).video_playback_id ?? '',
    video_duration_sec: (b as { video_duration_sec?: number | null }).video_duration_sec ?? null,
    thumbnail_url: (b as { thumbnail_url?: string | null }).thumbnail_url ?? '',
    audio_url: b.audio_url ?? '',
    gates_clock_in: b.gates_clock_in,
    gates_clock_out: b.gates_clock_out,
    always_show: (b as { always_show?: boolean }).always_show ?? false,
    interaction_type: b.interaction_type,
    interaction_prompt: b.interaction_prompt ?? '',
    checklist_items: b.checklist_items && b.checklist_items.length > 0 ? b.checklist_items : [''],
    scheduled_date: b.scheduled_date ?? '',
    min_watch_pct: b.min_watch_pct ?? 80,
    // Position-targeted briefings collapse to 'all' in the UI for now — the
    // form only exposes Everyone / Department / Individual. The backend still
    // honors a 'position' value if one was set elsewhere.
    target_audience: (b.target_audience === 'department' || b.target_audience === 'individual')
      ? b.target_audience
      : 'all',
    target_ids: Array.isArray(b.target_ids) ? b.target_ids : [],
  };
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const CATEGORY_CONFIG: Record<Briefing['briefing_category'], { label: string; cls: string; icon: React.ComponentType<{ className?: string }> }> = {
  culture:    { label: 'Culture',    cls: 'bg-purple-100 text-purple-700 border-purple-200', icon: Megaphone },
  safety:     { label: 'Safety',     cls: 'bg-red-100 text-red-700 border-red-200',          icon: Shield },
  operational:{ label: 'Operational',cls: 'bg-blue-100 text-blue-700 border-blue-200',       icon: ListChecks },
  equipment:  { label: 'Equipment',  cls: 'bg-amber-100 text-amber-700 border-amber-200',    icon: Wrench },
  compliance: { label: 'Compliance', cls: 'bg-green-100 text-green-700 border-green-200',    icon: BookOpen },
  custom:     { label: 'Custom',     cls: 'bg-gray-100 text-gray-700 border-gray-200',       icon: FileText },
};

const STATUS_CONFIG: Record<Briefing['status'], { label: string; cls: string }> = {
  draft:     { label: 'Draft',     cls: 'bg-gray-100 text-gray-600' },
  published: { label: 'Published', cls: 'bg-emerald-100 text-emerald-700' },
  archived:  { label: 'Archived',  cls: 'bg-gray-100 text-gray-400 line-through' },
};

const CONTENT_TYPE_ICONS: Record<Briefing['content_type'], React.ComponentType<{ className?: string }>> = {
  video: Video,
  audio: Volume2,
  text:  FileText,
  mixed: PlayCircle,
};

const INTERACTION_LABELS: Record<Briefing['interaction_type'], { label: string; desc: string }> = {
  acknowledge: { label: 'Acknowledge',     desc: 'Quick tap to confirm they read/watched' },
  quiz:        { label: 'Quiz',            desc: 'Must answer a question correctly' },
  checklist:   { label: 'Checklist',       desc: 'Must check off every item' },
  response:    { label: 'Written Response', desc: 'Must type a response' },
};

const BRIEFING_TYPES: Record<Briefing['briefing_type'], string> = {
  daily: 'Daily',
  one_time: 'One-time',
  recurring: 'Recurring',
  on_demand: 'On Demand',
};

const formatDate = (d: string | null) => {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

interface DepartmentOption {
  id: number;
  name: string;
  employee_count: number;
}

interface EmployeeOption {
  id: number;
  first_name: string;
  last_name: string;
  department_id: number | null;
  department_name?: string | null;
  employment_status: string;
}

export default function BriefingsPage() {
  const [briefings, setBriefings] = useState<Briefing[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | Briefing['status']>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | Briefing['briefing_category']>('all');

  // Audience picker data — loaded once when the form opens.
  const [departments, setDepartments] = useState<DepartmentOption[]>([]);
  const [employees, setEmployees] = useState<EmployeeOption[]>([]);
  const [audienceLoaded, setAudienceLoaded] = useState(false);
  const [employeeSearch, setEmployeeSearch] = useState('');

  // form state
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<BriefingForm>({ ...EMPTY_FORM });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [showRecorder, setShowRecorder] = useState(false);

  // action loading
  const [actionLoading, setActionLoading] = useState<number | null>(null);

  // preview
  const [previewId, setPreviewId] = useState<number | null>(null);

  // ---------- fetch ----------
  const fetchBriefings = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      params.set('view', 'admin');
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (categoryFilter !== 'all') params.set('category', categoryFilter);
      const res = await fetch(`/api/workforce/briefings?${params.toString()}`);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || 'Failed to load briefings');
        setBriefings([]);
      } else {
        const data = await res.json();
        setBriefings(data.briefings ?? []);
      }
    } catch {
      setError('Network error loading briefings');
    }
    setLoading(false);
  }, [statusFilter, categoryFilter]);

  useEffect(() => {
    fetchBriefings();
  }, [fetchBriefings]);

  // Load audience options once — they're cheap and the briefings list rows
  // also reference department names for the audience chip.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [dRes, eRes] = await Promise.all([
          fetch('/api/workforce/departments'),
          fetch('/api/workforce/employees?status=active&limit=500'),
        ]);
        const dData = dRes.ok ? await dRes.json() : { departments: [] };
        const eData = eRes.ok ? await eRes.json() : { employees: [] };
        if (cancelled) return;
        setDepartments(dData.departments ?? []);
        setEmployees(eData.employees ?? []);
        setAudienceLoaded(true);
      } catch {
        // Fail-soft: audience picker will say "couldn't load" inline.
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // ---------- create / update ----------
  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!form.title.trim()) { setSaveError('Title is required'); return; }
    if (!form.gates_clock_in && !form.gates_clock_out) { setSaveError('Briefing must gate at least one clock action'); return; }

    if (form.target_audience !== 'all' && form.target_ids.length === 0) {
      setSaveError(
        form.target_audience === 'department'
          ? 'Pick at least one department, or change audience to Everyone.'
          : 'Pick at least one person, or change audience to Everyone.'
      );
      return;
    }

    setSaving(true);
    setSaveError('');
    try {
      const body: Record<string, unknown> = {
        title: form.title.trim(),
        description: form.description.trim() || null,
        content_type: form.content_type,
        briefing_type: form.briefing_type,
        briefing_category: form.briefing_category,
        text_content: form.text_content.trim() || null,
        video_url: form.video_url.trim() || null,
        video_playback_id: form.video_playback_id.trim() || null,
        video_duration_sec: form.video_duration_sec ?? null,
        thumbnail_url: form.thumbnail_url.trim() || null,
        audio_url: form.audio_url.trim() || null,
        gates_clock_in: form.gates_clock_in,
        gates_clock_out: form.gates_clock_out,
        always_show: form.always_show,
        interaction_type: form.interaction_type,
        interaction_prompt: form.interaction_prompt.trim() || null,
        scheduled_date: form.scheduled_date || null,
        min_watch_pct: form.min_watch_pct,
        target_audience: form.target_audience,
        target_ids: form.target_audience === 'all' ? null : form.target_ids,
      };
      if (form.interaction_type === 'checklist') {
        body.checklist_items = form.checklist_items.filter(i => i.trim());
      }
      if (editingId) {
        body.action = 'update';
        body.id = editingId;
      }
      const res = await fetch('/api/workforce/briefings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setSaveError(d.error || (editingId ? 'Failed to update briefing' : 'Failed to create briefing'));
      } else {
        setShowForm(false);
        setEditingId(null);
        setForm({ ...EMPTY_FORM });
        fetchBriefings();
      }
    } catch {
      setSaveError('Network error');
    }
    setSaving(false);
  }

  function openEdit(b: Briefing) {
    setEditingId(b.id);
    setForm(briefingToForm(b));
    setSaveError('');
    setShowForm(true);
  }

  function openCreate() {
    setEditingId(null);
    setForm({ ...EMPTY_FORM });
    setSaveError('');
    setShowForm(true);
  }

  function handleVideoRecorded(v: RecordedVideo) {
    setForm(prev => ({
      ...prev,
      video_url: v.video_url,
      video_playback_id: v.video_playback_id,
      video_duration_sec: v.video_duration_sec,
      thumbnail_url: v.thumbnail_url ?? '',
    }));
    setShowRecorder(false);
  }

  // ---------- actions ----------
  async function handleAction(id: number, action: 'publish' | 'archive' | 'delete') {
    setActionLoading(id);
    try {
      const res = await fetch('/api/workforce/briefings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, id }),
      });
      if (res.ok) fetchBriefings();
    } catch { /* ignore */ }
    setActionLoading(null);
  }

  async function handleDelete(b: Briefing) {
    if (!confirm(`Delete "${b.title}"?\n\nThis permanently removes the briefing and every employee's completion history for it. This cannot be undone.`)) return;
    // Optimistic: drop the row immediately so the UI feels instant. If the
    // server rejects, re-fetch to put it back and surface the error.
    setBriefings(prev => prev.filter(x => x.id !== b.id));
    if (previewId === b.id) setPreviewId(null);
    try {
      const res = await fetch('/api/workforce/briefings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete', id: b.id }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || 'Failed to delete briefing');
        fetchBriefings();
      }
    } catch {
      setError('Network error deleting briefing');
      fetchBriefings();
    }
  }

  async function handleToggleActive(id: number, makeActive: boolean) {
    setActionLoading(id);
    try {
      const res = await fetch('/api/workforce/briefings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'set_active', id, active: makeActive }),
      });
      if (res.ok) fetchBriefings();
    } catch { /* ignore */ }
    setActionLoading(null);
  }

  async function handleResetCompletions(id: number, title: string) {
    if (!confirm(`Reset completions for "${title}"?\n\nThis wipes ALL employees' acknowledgements so the briefing pops up again on the kiosk. Use this for testing.`)) return;
    setActionLoading(id);
    try {
      const res = await fetch('/api/workforce/briefings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reset_completions', id }),
      });
      const data = await res.json();
      if (res.ok) {
        alert(`Done. ${data.deleted ?? 'All'} completion(s) cleared.`);
        fetchBriefings();
      } else {
        alert(`Failed: ${data.error ?? 'unknown error'}`);
      }
    } catch {
      alert('Network error');
    }
    setActionLoading(null);
  }

  // ---------- helpers ----------
  function updateForm<K extends keyof BriefingForm>(field: K, value: BriefingForm[K]) {
    setForm(prev => ({ ...prev, [field]: value }));
  }

  function addChecklistItem() {
    setForm(prev => ({ ...prev, checklist_items: [...prev.checklist_items, ''] }));
  }

  function removeChecklistItem(idx: number) {
    setForm(prev => ({ ...prev, checklist_items: prev.checklist_items.filter((_, i) => i !== idx) }));
  }

  function updateChecklistItem(idx: number, value: string) {
    setForm(prev => {
      const items = [...prev.checklist_items];
      items[idx] = value;
      return { ...prev, checklist_items: items };
    });
  }

  const previewBriefing = previewId ? briefings.find(b => b.id === previewId) : null;

  // ---------- render ----------
  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
            <div className="w-10 h-10 bg-indigo-100 rounded-xl flex items-center justify-center">
              <PlayCircle className="w-5 h-5 text-indigo-600" />
            </div>
            Briefings
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            Create and manage clock-in and clock-out briefings. Culture, standards, accountability.
          </p>
        </div>
        <button
          onClick={openCreate}
          className="px-4 py-2.5 text-sm text-white bg-indigo-600 rounded-xl hover:bg-indigo-700 flex items-center gap-2 shadow-sm transition-colors"
        >
          <Plus className="w-4 h-4" /> New Briefing
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-4">
        <div className="flex gap-1.5">
          {(['all', 'draft', 'published', 'archived'] as const).map(s => (
            <button
              key={s}
              onClick={() => setStatusFilter(s)}
              className={cn(
                'px-3 py-1.5 rounded-full text-xs font-medium border transition-colors',
                statusFilter === s
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50',
              )}
            >
              {s === 'all' ? 'All Statuses' : STATUS_CONFIG[s].label}
            </button>
          ))}
        </div>
        <div className="flex gap-1.5">
          {(['all', 'culture', 'safety', 'operational', 'equipment', 'compliance', 'custom'] as const).map(c => (
            <button
              key={c}
              onClick={() => setCategoryFilter(c)}
              className={cn(
                'px-3 py-1.5 rounded-full text-xs font-medium border transition-colors',
                categoryFilter === c
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50',
              )}
            >
              {c === 'all' ? 'All Categories' : CATEGORY_CONFIG[c].label}
            </button>
          ))}
        </div>
      </div>

      {/* Error */}
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Loading */}
      {loading && (
        <div className="flex items-center justify-center py-16 text-gray-400 gap-2">
          <Loader2 className="w-5 h-5 animate-spin" /> Loading briefings...
        </div>
      )}

      {/* Empty state */}
      {!loading && !error && briefings.length === 0 && (
        <div className="text-center py-20 bg-white rounded-2xl border border-gray-200">
          <PlayCircle className="w-12 h-12 text-gray-300 mx-auto mb-3" />
          <h3 className="text-lg font-semibold text-gray-700">No briefings yet</h3>
          <p className="text-sm text-gray-500 mt-1 max-w-md mx-auto">
            Create your first briefing to start building a daily culture of accountability. Employees must complete briefings before clocking in or out.
          </p>
          <button
            onClick={openCreate}
            className="mt-6 px-5 py-2.5 text-sm text-white bg-indigo-600 rounded-xl hover:bg-indigo-700 inline-flex items-center gap-2 transition-colors"
          >
            <Plus className="w-4 h-4" /> Create First Briefing
          </button>
        </div>
      )}

      {/* Briefings list */}
      {!loading && briefings.length > 0 && (
        <div className="grid gap-4">
          {briefings.map(b => {
            const catCfg = CATEGORY_CONFIG[b.briefing_category] ?? CATEGORY_CONFIG.custom;
            const statusCfg = STATUS_CONFIG[b.status] ?? STATUS_CONFIG.draft;
            const ContentIcon = CONTENT_TYPE_ICONS[b.content_type] ?? FileText;
            const CatIcon = catCfg.icon;
            const isActioning = actionLoading === b.id;
            const completionPct = (b.total_assigned && b.total_assigned > 0)
              ? Math.round(((b.completion_count ?? 0) / b.total_assigned) * 100)
              : null;

            return (
              <div
                key={b.id}
                className="bg-white rounded-2xl border border-gray-200 hover:border-gray-300 transition-colors"
              >
                <div className="p-5 flex items-start gap-4">
                  {/* Content type icon */}
                  <div className={cn('w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0', catCfg.cls)}>
                    <CatIcon className="w-5 h-5" />
                  </div>

                  {/* Main info */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-sm font-semibold text-gray-900 truncate">{b.title}</h3>
                      <span className={cn('text-[10px] px-2 py-0.5 rounded-full font-medium', statusCfg.cls)}>
                        {statusCfg.label}
                      </span>
                      <span className={cn('text-[10px] px-2 py-0.5 rounded-full font-medium border', catCfg.cls)}>
                        {catCfg.label}
                      </span>
                      {b.ai_generated && (
                        <span className="text-[10px] px-2 py-0.5 rounded-full font-medium bg-violet-100 text-violet-700">
                          AI Generated
                        </span>
                      )}
                    </div>

                    {b.description && (
                      <p className="text-xs text-gray-500 mt-1 line-clamp-2">{b.description}</p>
                    )}

                    {/* Meta row */}
                    <div className="flex items-center gap-4 mt-2.5 text-[11px] text-gray-400 flex-wrap">
                      <AudienceChip briefing={b} departments={departments} />
                      <span className="flex items-center gap-1">
                        <ContentIcon className="w-3.5 h-3.5" />
                        {b.content_type.charAt(0).toUpperCase() + b.content_type.slice(1)}
                      </span>
                      <span className="flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" />
                        {BRIEFING_TYPES[b.briefing_type]}
                      </span>
                      {b.scheduled_date && (
                        <span>{formatDate(b.scheduled_date)}</span>
                      )}
                      <span className="flex items-center gap-1">
                        {INTERACTION_LABELS[b.interaction_type].label}
                      </span>

                      {/* Gate badges */}
                      {b.gates_clock_in && (
                        <span className="flex items-center gap-1 text-emerald-600 font-medium">
                          <CheckCircle className="w-3 h-3" /> Clock-in
                        </span>
                      )}
                      {b.gates_clock_out && (
                        <span className="flex items-center gap-1 text-orange-600 font-medium">
                          <CheckCircle className="w-3 h-3" /> Clock-out
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Completion stats */}
                  {completionPct !== null && (
                    <div className="text-center flex-shrink-0 hidden sm:block">
                      <div className="text-xl font-bold text-gray-900">{completionPct}%</div>
                      <div className="text-[10px] text-gray-400">
                        {b.completion_count}/{b.total_assigned} completed
                      </div>
                    </div>
                  )}

                  {/* Actions */}
                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    {/* Active / Inactive toggle */}
                    <button
                      onClick={() => handleToggleActive(b.id, b.status !== 'published')}
                      disabled={isActioning}
                      className={cn(
                        'flex items-center gap-1.5 px-3 py-1 rounded-full border text-xs font-semibold transition-colors disabled:opacity-50',
                        b.status === 'published'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
                          : 'bg-gray-100 border-gray-200 text-gray-500 hover:bg-gray-200'
                      )}
                      title={b.status === 'published' ? 'Click to deactivate' : 'Click to activate'}
                    >
                      {isActioning ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <span
                          className={cn(
                            'w-2 h-2 rounded-full',
                            b.status === 'published' ? 'bg-emerald-500' : 'bg-gray-400'
                          )}
                        />
                      )}
                      {b.status === 'published' ? 'Active' : 'Inactive'}
                    </button>

                    <button
                      onClick={() => setPreviewId(previewId === b.id ? null : b.id)}
                      className="p-2 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-600 transition-colors"
                      title="Preview"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => openEdit(b)}
                      className="p-2 rounded-lg text-gray-400 hover:bg-indigo-50 hover:text-indigo-600 transition-colors"
                      title="Edit"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => handleResetCompletions(b.id, b.title)}
                      disabled={isActioning}
                      className="p-2 rounded-lg text-gray-400 hover:bg-amber-50 hover:text-amber-600 transition-colors disabled:opacity-50"
                      title="Reset completions (testing — pops up briefing again)"
                    >
                      <RotateCcw className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => handleDelete(b)}
                      disabled={isActioning}
                      className="p-2 rounded-lg text-red-400 hover:bg-red-50 hover:text-red-600 transition-colors disabled:opacity-50"
                      title="Delete"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Preview panel */}
                {previewId === b.id && (
                  <div className="border-t border-gray-100 px-5 py-4 bg-gray-50/50 rounded-b-2xl space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-semibold text-gray-700 uppercase tracking-wider">Briefing Preview</h4>
                      <button onClick={() => setPreviewId(null)} className="text-gray-400 hover:text-gray-600">
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    {b.video_url && (
                      <div className="flex items-center gap-2 text-sm text-gray-600">
                        <Video className="w-4 h-4 text-indigo-500" />
                        <a href={b.video_url} target="_blank" rel="noopener noreferrer" className="text-indigo-600 hover:underline truncate">{b.video_url}</a>
                        <span className="text-[10px] text-gray-400">(min {b.min_watch_pct}% watch)</span>
                      </div>
                    )}
                    {b.audio_url && (
                      <div className="flex items-center gap-2 text-sm text-gray-600">
                        <Volume2 className="w-4 h-4 text-indigo-500" />
                        <a href={b.audio_url} target="_blank" rel="noopener noreferrer" className="text-indigo-600 hover:underline truncate">{b.audio_url}</a>
                      </div>
                    )}
                    {b.text_content && (
                      <div className="text-sm text-gray-700 bg-white rounded-lg border border-gray-200 p-3 whitespace-pre-wrap">
                        {b.text_content}
                      </div>
                    )}

                    {/* Interaction preview */}
                    <div className="bg-white rounded-lg border border-gray-200 p-3">
                      <p className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider mb-1.5">
                        Interaction: {INTERACTION_LABELS[b.interaction_type].label}
                      </p>
                      {b.interaction_prompt && (
                        <p className="text-sm text-gray-700 mb-2">{b.interaction_prompt}</p>
                      )}
                      {b.interaction_type === 'acknowledge' && (
                        <div className="flex items-center gap-2 text-xs text-gray-400">
                          <CheckCircle className="w-4 h-4" /> Employee taps to acknowledge
                        </div>
                      )}
                      {b.interaction_type === 'quiz' && (
                        <div className="flex items-center gap-2 text-xs text-gray-400">
                          <HelpCircle className="w-4 h-4" /> Employee must answer correctly to proceed
                        </div>
                      )}
                      {b.interaction_type === 'checklist' && b.checklist_items && (
                        <ul className="space-y-1">
                          {b.checklist_items.map((item, i) => (
                            <li key={i} className="flex items-center gap-2 text-sm text-gray-600">
                              <div className="w-4 h-4 rounded border border-gray-300 flex-shrink-0" />
                              {item}
                            </li>
                          ))}
                        </ul>
                      )}
                      {b.interaction_type === 'response' && (
                        <div className="flex items-center gap-2 text-xs text-gray-400">
                          <MessageSquare className="w-4 h-4" /> Employee must type a written response
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* ----------------------------------------------------------------- */}
      {/* Create briefing modal */}
      {/* ----------------------------------------------------------------- */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 py-8 px-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-gray-200 w-full max-w-2xl animate-in fade-in slide-in-from-bottom-4">
            {/* Modal header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200">
              <h2 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
                {editingId
                  ? <><Pencil className="w-5 h-5 text-indigo-600" /> Edit Briefing</>
                  : <><Plus className="w-5 h-5 text-indigo-600" /> New Briefing</>}
              </h2>
              <button onClick={() => { setShowForm(false); setEditingId(null); }} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400 hover:text-gray-600 transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-6 space-y-5 max-h-[calc(100vh-12rem)] overflow-y-auto">
              {saveError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700">
                  {saveError}
                </div>
              )}

              {/* Title */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Title <span className="text-red-500">*</span></label>
                <input
                  type="text"
                  value={form.title}
                  onChange={e => updateForm('title', e.target.value)}
                  placeholder="Monday Safety Stand-up"
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-shadow"
                />
              </div>

              {/* Description */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Description</label>
                <input
                  type="text"
                  value={form.description}
                  onChange={e => updateForm('description', e.target.value)}
                  placeholder="Brief summary shown in the employee app"
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-shadow"
                />
              </div>

              {/* Category + Content type row */}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Category</label>
                  <select
                    value={form.briefing_category}
                    onChange={e => updateForm('briefing_category', e.target.value as Briefing['briefing_category'])}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none bg-white"
                  >
                    {(Object.keys(CATEGORY_CONFIG) as Briefing['briefing_category'][]).map(k => (
                      <option key={k} value={k}>{CATEGORY_CONFIG[k].label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Content Type</label>
                  <select
                    value={form.content_type}
                    onChange={e => updateForm('content_type', e.target.value as Briefing['content_type'])}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none bg-white"
                  >
                    <option value="text">Text</option>
                    <option value="video">Video</option>
                    <option value="audio">Audio</option>
                    <option value="mixed">Mixed (text + media)</option>
                  </select>
                </div>
              </div>

              {/* Conditional content fields */}
              {(form.content_type === 'text' || form.content_type === 'mixed') && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Text Content</label>
                  <textarea
                    value={form.text_content}
                    onChange={e => updateForm('text_content', e.target.value)}
                    rows={4}
                    placeholder="The briefing message employees will read..."
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-shadow resize-y"
                  />
                </div>
              )}
              {(form.content_type === 'video' || form.content_type === 'mixed') && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-sm font-medium text-gray-700">Video</label>
                    <button
                      type="button"
                      onClick={() => setShowRecorder(true)}
                      className="text-xs font-medium text-indigo-600 hover:text-indigo-700 flex items-center gap-1"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      Record now
                    </button>
                  </div>
                  <input
                    type="url"
                    value={form.video_url}
                    onChange={e => updateForm('video_url', e.target.value)}
                    placeholder="Paste a video URL or click 'Record now'"
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-shadow"
                  />
                  {form.video_playback_id && (
                    <div className="mt-2 flex items-center gap-2 text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                      <CheckCircle className="w-3.5 h-3.5" />
                      <span className="flex-1 truncate">
                        Mux video ready
                        {form.video_duration_sec ? ` (${Math.round(form.video_duration_sec)}s)` : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateForm('video_playback_id', '')}
                        className="text-emerald-600 hover:text-emerald-800"
                        title="Clear"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              )}
              {(form.content_type === 'audio' || form.content_type === 'mixed') && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Audio URL</label>
                  <input
                    type="url"
                    value={form.audio_url}
                    onChange={e => updateForm('audio_url', e.target.value)}
                    placeholder="https://..."
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-shadow"
                  />
                </div>
              )}
              {(form.content_type === 'video' || form.content_type === 'mixed') && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Minimum Watch % <span className="text-gray-400 font-normal">({form.min_watch_pct}%)</span>
                  </label>
                  <input
                    type="range"
                    min={10}
                    max={100}
                    step={5}
                    value={form.min_watch_pct}
                    onChange={e => updateForm('min_watch_pct', Number(e.target.value))}
                    className="w-full accent-indigo-600"
                  />
                  <div className="flex justify-between text-[10px] text-gray-400 mt-0.5">
                    <span>10%</span><span>100%</span>
                  </div>
                </div>
              )}

              {/* Gates */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Gates Clock Action</label>
                <div className="flex gap-6">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.gates_clock_in}
                      onChange={e => updateForm('gates_clock_in', e.target.checked)}
                      className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 w-4 h-4"
                    />
                    <span className="text-sm text-gray-700">Clock-in</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.gates_clock_out}
                      onChange={e => updateForm('gates_clock_out', e.target.checked)}
                      className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 w-4 h-4"
                    />
                    <span className="text-sm text-gray-700">Clock-out</span>
                  </label>
                </div>
                <p className="text-[11px] text-gray-400 mt-1">Employees cannot clock in/out until they complete this briefing.</p>
              </div>

              {/* Audience */}
              <AudienceSection
                form={form}
                updateForm={updateForm}
                departments={departments}
                employees={employees}
                audienceLoaded={audienceLoaded}
                employeeSearch={employeeSearch}
                setEmployeeSearch={setEmployeeSearch}
              />

              {/* Always-show */}
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.always_show}
                    onChange={(e) => updateForm('always_show', e.target.checked)}
                    className="mt-0.5 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 w-4 h-4"
                  />
                  <div>
                    <span className="text-sm font-medium text-gray-700">Show every clock action</span>
                    <span className="block text-[11px] text-gray-500 mt-0.5">
                      Pops up on every clock-in/out, not just once per day. Use for high-priority briefings (safety stand-up, pre-shift attestation).
                    </span>
                  </div>
                </label>
              </div>

              {/* Interaction type */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Interaction Required</label>
                <div className="grid grid-cols-2 gap-2">
                  {(Object.keys(INTERACTION_LABELS) as Briefing['interaction_type'][]).map(k => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => updateForm('interaction_type', k)}
                      className={cn(
                        'text-left px-3 py-2.5 rounded-lg border text-sm transition-colors',
                        form.interaction_type === k
                          ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                          : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50',
                      )}
                    >
                      <span className="font-medium block">{INTERACTION_LABELS[k].label}</span>
                      <span className="text-[11px] text-gray-400">{INTERACTION_LABELS[k].desc}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Interaction prompt */}
              {(form.interaction_type === 'quiz' || form.interaction_type === 'response') && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    {form.interaction_type === 'quiz' ? 'Quiz Question' : 'Response Prompt'}
                  </label>
                  <input
                    type="text"
                    value={form.interaction_prompt}
                    onChange={e => updateForm('interaction_prompt', e.target.value)}
                    placeholder={form.interaction_type === 'quiz' ? 'What is the required PPE for Zone 3?' : 'What is your focus for today?'}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-shadow"
                  />
                </div>
              )}

              {/* Checklist items */}
              {form.interaction_type === 'checklist' && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Checklist Items</label>
                  <div className="space-y-2">
                    {form.checklist_items.map((item, idx) => (
                      <div key={idx} className="flex gap-2">
                        <input
                          type="text"
                          value={item}
                          onChange={e => updateChecklistItem(idx, e.target.value)}
                          placeholder={`Item ${idx + 1} — e.g., "Radio collected"`}
                          className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-shadow"
                        />
                        {form.checklist_items.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeChecklistItem(idx)}
                            className="p-2 rounded-lg text-red-400 hover:bg-red-50 hover:text-red-600 transition-colors"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={addChecklistItem}
                    className="mt-2 text-xs text-indigo-600 hover:text-indigo-700 font-medium flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add item
                  </button>
                </div>
              )}

              {/* Briefing type + schedule row */}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Briefing Schedule</label>
                  <select
                    value={form.briefing_type}
                    onChange={e => updateForm('briefing_type', e.target.value as Briefing['briefing_type'])}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none bg-white"
                  >
                    {(Object.entries(BRIEFING_TYPES)).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </select>
                </div>
                {(form.briefing_type === 'daily' || form.briefing_type === 'one_time') && (
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Scheduled Date</label>
                    <input
                      type="date"
                      value={form.scheduled_date}
                      onChange={e => updateForm('scheduled_date', e.target.value)}
                      className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-shadow"
                    />
                  </div>
                )}
              </div>

              {/* Submit */}
              <div className="flex justify-end gap-3 pt-2 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => { setShowForm(false); setEditingId(null); }}
                  className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-sm text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg font-medium flex items-center gap-2 disabled:opacity-50 transition-colors"
                >
                  {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                  {editingId ? 'Save changes' : 'Create Briefing'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Video recorder modal */}
      <VideoRecorder
        open={showRecorder}
        onClose={() => setShowRecorder(false)}
        onUploaded={handleVideoRecorded}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// AudienceChip — compact "who sees this" pill on each briefing row
// ---------------------------------------------------------------------------

function AudienceChip({
  briefing, departments,
}: {
  briefing: Briefing;
  departments: DepartmentOption[];
}) {
  const aud = briefing.target_audience;
  const ids = briefing.target_ids ?? [];

  let label: string;
  let cls: string;
  let Icon: React.ComponentType<{ className?: string }>;

  if (aud === 'all' || !aud) {
    label = 'Everyone';
    cls = 'text-emerald-700 bg-emerald-50 border-emerald-200';
    Icon = Users;
  } else if (aud === 'department') {
    const names = ids
      .map((id) => departments.find((d) => d.id === id)?.name)
      .filter(Boolean) as string[];
    if (names.length === 0) {
      label = ids.length > 0 ? `${ids.length} dept${ids.length === 1 ? '' : 's'}` : 'No targets';
    } else if (names.length === 1) {
      label = names[0];
    } else if (names.length === 2) {
      label = names.join(', ');
    } else {
      label = `${names[0]} +${names.length - 1}`;
    }
    cls = ids.length === 0
      ? 'text-red-700 bg-red-50 border-red-200'
      : 'text-blue-700 bg-blue-50 border-blue-200';
    Icon = Building2;
  } else if (aud === 'individual') {
    label = ids.length === 0
      ? 'No targets'
      : `${ids.length} ${ids.length === 1 ? 'person' : 'people'}`;
    cls = ids.length === 0
      ? 'text-red-700 bg-red-50 border-red-200'
      : 'text-purple-700 bg-purple-50 border-purple-200';
    Icon = UserCircle2;
  } else {
    // position or unknown — surface verbatim so admins notice and can
    // edit (the form only writes all/department/individual).
    label = aud;
    cls = 'text-gray-700 bg-gray-50 border-gray-200';
    Icon = Users;
  }

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border',
        cls,
      )}
      title="Audience for this briefing"
    >
      <Icon className="w-3 h-3" />
      {label}
    </span>
  );
}

// ---------------------------------------------------------------------------
// AudienceSection — picks who the briefing reaches
// ---------------------------------------------------------------------------

function AudienceSection({
  form, updateForm, departments, employees, audienceLoaded,
  employeeSearch, setEmployeeSearch,
}: {
  form: BriefingForm;
  updateForm: <K extends keyof BriefingForm>(field: K, value: BriefingForm[K]) => void;
  departments: DepartmentOption[];
  employees: EmployeeOption[];
  audienceLoaded: boolean;
  employeeSearch: string;
  setEmployeeSearch: (v: string) => void;
}) {
  const totalActive = employees.length;
  const selectedIds = new Set(form.target_ids);

  // Reach count — how many people will actually see this briefing.
  let reachCount = 0;
  if (form.target_audience === 'all') {
    reachCount = totalActive;
  } else if (form.target_audience === 'department') {
    reachCount = departments
      .filter((d) => selectedIds.has(d.id))
      .reduce((sum, d) => sum + (d.employee_count || 0), 0);
  } else {
    reachCount = form.target_ids.length;
  }

  function toggleId(id: number) {
    const next = selectedIds.has(id)
      ? form.target_ids.filter((x) => x !== id)
      : [...form.target_ids, id];
    updateForm('target_ids', next);
  }

  function switchAudience(next: Audience) {
    // Clear ids when changing dimensions so a list of dept ids doesn't bleed
    // into the individual picker (or vice versa).
    if (next !== form.target_audience) {
      updateForm('target_ids', []);
      setEmployeeSearch('');
    }
    updateForm('target_audience', next);
  }

  const filteredEmployees = employeeSearch.trim()
    ? employees.filter((e) =>
        `${e.first_name} ${e.last_name}`.toLowerCase().includes(employeeSearch.toLowerCase()),
      )
    : employees;

  const audienceTabs: { value: Audience; label: string; icon: React.ComponentType<{ className?: string }>; sub: string }[] = [
    { value: 'all',        label: 'Everyone',       icon: Users,        sub: 'Every active employee' },
    { value: 'department', label: 'By department',  icon: Building2,    sub: 'Pick one or more teams' },
    { value: 'individual', label: 'Specific people', icon: UserCircle2, sub: 'Hand-pick the list' },
  ];

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4 space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm font-semibold text-gray-700">Audience</p>
          <p className="text-[11px] text-gray-500">Who sees this briefing on the clock terminal.</p>
        </div>
        <span
          className={cn(
            'text-[11px] font-semibold px-2.5 py-1 rounded-full tabular-nums',
            reachCount === 0
              ? 'bg-red-50 text-red-700 border border-red-200'
              : 'bg-emerald-50 text-emerald-700 border border-emerald-200',
          )}
        >
          Reaches {reachCount} {reachCount === 1 ? 'person' : 'people'}
        </span>
      </div>

      <div className="grid grid-cols-3 gap-2">
        {audienceTabs.map((t) => {
          const Icon = t.icon;
          const active = form.target_audience === t.value;
          return (
            <button
              key={t.value}
              type="button"
              onClick={() => switchAudience(t.value)}
              className={cn(
                'text-left rounded-lg border px-3 py-2.5 transition-colors',
                active
                  ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                  : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50',
              )}
            >
              <div className="flex items-center gap-2">
                <Icon className="w-4 h-4" />
                <span className="text-sm font-medium">{t.label}</span>
              </div>
              <p className="text-[11px] text-gray-400 mt-0.5">{t.sub}</p>
            </button>
          );
        })}
      </div>

      {form.target_audience === 'all' && (
        <p className="text-[11px] text-gray-500">
          Every active employee will see this briefing the next time they clock in
          {form.gates_clock_out ? ' or out' : ''}.
        </p>
      )}

      {form.target_audience === 'department' && (
        <div className="space-y-2">
          {!audienceLoaded ? (
            <p className="text-xs text-gray-400">Loading departments…</p>
          ) : departments.length === 0 ? (
            <p className="text-xs text-gray-400">No departments yet. Create one in Workforce → Settings.</p>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {departments.map((d) => {
                const checked = selectedIds.has(d.id);
                return (
                  <label
                    key={d.id}
                    className={cn(
                      'flex items-center justify-between gap-2 rounded-lg border px-3 py-2 cursor-pointer transition-colors',
                      checked
                        ? 'border-indigo-500 bg-indigo-50'
                        : 'border-gray-200 bg-white hover:bg-gray-50',
                    )}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleId(d.id)}
                        className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 w-4 h-4"
                      />
                      <span className="text-sm text-gray-700 truncate">{d.name}</span>
                    </div>
                    <span className="text-[11px] text-gray-400 tabular-nums shrink-0">
                      {d.employee_count}
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      )}

      {form.target_audience === 'individual' && (
        <div className="space-y-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-2.5" />
            <input
              type="text"
              placeholder="Search employees…"
              value={employeeSearch}
              onChange={(e) => setEmployeeSearch(e.target.value)}
              className="w-full rounded-lg border border-gray-300 pl-8 pr-3 py-1.5 text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
            />
          </div>
          {!audienceLoaded ? (
            <p className="text-xs text-gray-400">Loading employees…</p>
          ) : (
            <div className="max-h-56 overflow-y-auto rounded-lg border border-gray-200 divide-y divide-gray-100">
              {filteredEmployees.length === 0 ? (
                <p className="text-xs text-gray-400 p-3">No employees match that search.</p>
              ) : (
                filteredEmployees.map((e) => {
                  const checked = selectedIds.has(e.id);
                  return (
                    <label
                      key={e.id}
                      className={cn(
                        'flex items-center gap-2 px-3 py-2 cursor-pointer transition-colors',
                        checked ? 'bg-indigo-50' : 'hover:bg-gray-50',
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleId(e.id)}
                        className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 w-4 h-4"
                      />
                      <span className="text-sm text-gray-700 flex-1">
                        {e.first_name} {e.last_name}
                      </span>
                      {e.department_name && (
                        <span className="text-[10px] text-gray-400">{e.department_name}</span>
                      )}
                    </label>
                  );
                })
              )}
            </div>
          )}
          {form.target_ids.length > 0 && (
            <p className="text-[11px] text-gray-500">
              {form.target_ids.length} selected ·{' '}
              <button
                type="button"
                onClick={() => updateForm('target_ids', [])}
                className="text-indigo-600 hover:underline"
              >
                clear
              </button>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
