'use client';

// Workforce — Personal Tasks. Mirrors the Team Briefings form (text/video/
// audio/interaction) but each task is targeted at specific employees rather
// than the whole tenant, with per-employee completion tracking.

import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  ListChecks, Plus, Loader2, X, Check, Pencil, Trash2,
  Calendar, Users, Search, ChevronRight,
  Video, Volume2, FileText, PlayCircle, Camera, CheckCircle,
  Shield, Wrench, BookOpen, Megaphone, MessageSquare, HelpCircle,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatDateSafe } from '@/lib/dates';
import { VideoRecorder, type RecordedVideo } from '@/components/workforce/video-recorder';

// ── Types ──────────────────────────────────────────────────────────

type TaskCategory = 'culture' | 'safety' | 'operational' | 'equipment' | 'compliance' | 'custom';
type ContentType = 'text' | 'video' | 'audio' | 'mixed';
type InteractionType = 'acknowledge' | 'quiz' | 'checklist' | 'response';

interface Task {
  id: number;
  title: string;
  description: string | null;
  due_date: string | null;
  created_at: string;
  assigned_count: number;
  completed_count: number;
  briefing_category: TaskCategory;
  content_type: ContentType;
  text_content: string | null;
  video_url: string | null;
  video_playback_id: string | null;
  video_duration_sec: number | null;
  thumbnail_url: string | null;
  audio_url: string | null;
  interaction_type: InteractionType;
  interaction_prompt: string | null;
  checklist_items: string[] | null;
  min_watch_pct: number;
  gates_clock_in: boolean;
  gates_clock_out: boolean;
}

interface AssigneeStatus {
  assignment_id: number;
  employee_id: number;
  first_name: string;
  last_name: string;
  preferred_name: string | null;
  employee_number: string;
  completed_at: string | null;
  completion_note: string | null;
  assigned_at: string;
}

interface EmployeeOption {
  id: number;
  employee_number: string;
  first_name: string;
  last_name: string;
  preferred_name: string | null;
}

interface FormState {
  title: string;
  description: string;
  due_date: string;
  briefing_category: TaskCategory;
  content_type: ContentType;
  text_content: string;
  video_url: string;
  video_playback_id: string;
  video_duration_sec: number | null;
  thumbnail_url: string;
  audio_url: string;
  interaction_type: InteractionType;
  interaction_prompt: string;
  checklist_items: string[];
  min_watch_pct: number;
  gates_clock_in: boolean;
  gates_clock_out: boolean;
  employee_ids: Set<number>;
}

const EMPTY_FORM: FormState = {
  title: '',
  description: '',
  due_date: '',
  briefing_category: 'custom',
  content_type: 'text',
  text_content: '',
  video_url: '',
  video_playback_id: '',
  video_duration_sec: null,
  thumbnail_url: '',
  audio_url: '',
  interaction_type: 'acknowledge',
  interaction_prompt: '',
  checklist_items: [''],
  min_watch_pct: 80,
  gates_clock_in: true,
  gates_clock_out: false,
  employee_ids: new Set(),
};

// ── Constants (mirror briefings) ───────────────────────────────────

const CATEGORY_CONFIG: Record<TaskCategory, { label: string; cls: string; icon: React.ComponentType<{ className?: string }> }> = {
  culture:    { label: 'Culture',    cls: 'bg-purple-100 text-purple-700 border-purple-200', icon: Megaphone },
  safety:     { label: 'Safety',     cls: 'bg-red-100 text-red-700 border-red-200',          icon: Shield },
  operational:{ label: 'Operational',cls: 'bg-blue-100 text-blue-700 border-blue-200',       icon: ListChecks },
  equipment:  { label: 'Equipment',  cls: 'bg-amber-100 text-amber-700 border-amber-200',    icon: Wrench },
  compliance: { label: 'Compliance', cls: 'bg-green-100 text-green-700 border-green-200',    icon: BookOpen },
  custom:     { label: 'Custom',     cls: 'bg-gray-100 text-gray-700 border-gray-200',       icon: FileText },
};

const CONTENT_TYPE_ICONS: Record<ContentType, React.ComponentType<{ className?: string }>> = {
  video: Video,
  audio: Volume2,
  text:  FileText,
  mixed: PlayCircle,
};

const INTERACTION_LABELS: Record<InteractionType, { label: string; desc: string }> = {
  acknowledge: { label: 'Acknowledge',     desc: 'Quick tap to confirm they read/watched' },
  quiz:        { label: 'Quiz',            desc: 'Must answer a question correctly' },
  checklist:   { label: 'Checklist',       desc: 'Must check off every item' },
  response:    { label: 'Written Response', desc: 'Must type a response' },
};

const fmtDate = (s: string | null) => formatDateSafe(s, { month: 'short', day: 'numeric', year: 'numeric' });

const displayName = (e: { first_name: string; last_name: string; preferred_name: string | null }) =>
  e.preferred_name ? `${e.preferred_name} ${e.last_name}` : `${e.first_name} ${e.last_name}`;

// ── Page ───────────────────────────────────────────────────────────

export default function PersonalTasksPage() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [employees, setEmployees] = useState<EmployeeOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Task | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [showRecorder, setShowRecorder] = useState(false);

  const [detailTask, setDetailTask] = useState<Task | null>(null);
  const [detailAssignees, setDetailAssignees] = useState<AssigneeStatus[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);

  const [empSearch, setEmpSearch] = useState('');

  // ── Fetch ──

  const fetchTasks = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/workforce/personal-tasks');
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) setError('You need to sign in.');
        else if (res.status === 403) setError(data.error || 'Workforce module not enabled.');
        else setError(data.error || 'Failed to load tasks');
        setTasks([]);
      } else {
        const data = await res.json();
        setTasks(data.tasks ?? []);
      }
    } catch {
      setError('Network error loading tasks');
    }
    setLoading(false);
  }, []);

  const fetchEmployees = useCallback(async () => {
    try {
      const res = await fetch('/api/workforce/employees?status=active');
      if (res.ok) {
        const data = await res.json();
        setEmployees(data.employees ?? []);
      }
    } catch { /* ignore */ }
  }, []);

  useEffect(() => { fetchTasks(); fetchEmployees(); }, [fetchTasks, fetchEmployees]);

  // ── Form helpers ──

  function updateForm<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  function resetForm() {
    setForm(EMPTY_FORM);
    setEditing(null);
    setShowForm(false);
    setEmpSearch('');
  }

  function openCreate() {
    resetForm();
    setShowForm(true);
  }

  async function openEdit(task: Task) {
    setEditing(task);
    setShowForm(true);
    setEmpSearch('');
    setForm({
      title: task.title,
      description: task.description ?? '',
      due_date: task.due_date ? String(task.due_date).slice(0, 10) : '',
      briefing_category: task.briefing_category,
      content_type: task.content_type,
      text_content: task.text_content ?? '',
      video_url: task.video_url ?? '',
      video_playback_id: task.video_playback_id ?? '',
      video_duration_sec: task.video_duration_sec,
      thumbnail_url: task.thumbnail_url ?? '',
      audio_url: task.audio_url ?? '',
      interaction_type: task.interaction_type,
      interaction_prompt: task.interaction_prompt ?? '',
      checklist_items: task.checklist_items && task.checklist_items.length > 0 ? task.checklist_items : [''],
      min_watch_pct: task.min_watch_pct,
      gates_clock_in: task.gates_clock_in,
      gates_clock_out: task.gates_clock_out,
      employee_ids: new Set(),
    });
    // Pull current assignees so the multi-select pre-selects them.
    try {
      const res = await fetch(`/api/workforce/personal-tasks/${task.id}`);
      if (res.ok) {
        const data = await res.json();
        const ids = new Set<number>((data.assignees ?? []).map((a: AssigneeStatus) => a.employee_id));
        setForm((f) => ({ ...f, employee_ids: ids }));
      }
    } catch { /* ignore */ }
  }

  function toggleAssignee(id: number) {
    setForm((f) => {
      const next = new Set(f.employee_ids);
      if (next.has(id)) next.delete(id); else next.add(id);
      return { ...f, employee_ids: next };
    });
  }

  function selectAllVisible(ids: number[]) {
    setForm((f) => {
      const next = new Set(f.employee_ids);
      ids.forEach((id) => next.add(id));
      return { ...f, employee_ids: next };
    });
  }

  function clearAssignees() {
    setForm((f) => ({ ...f, employee_ids: new Set() }));
  }

  function addChecklistItem() {
    setForm((f) => ({ ...f, checklist_items: [...f.checklist_items, ''] }));
  }

  function updateChecklistItem(idx: number, value: string) {
    setForm((f) => ({
      ...f,
      checklist_items: f.checklist_items.map((it, i) => (i === idx ? value : it)),
    }));
  }

  function removeChecklistItem(idx: number) {
    setForm((f) => ({
      ...f,
      checklist_items: f.checklist_items.filter((_, i) => i !== idx),
    }));
  }

  function handleVideoRecorded(v: RecordedVideo) {
    setForm((f) => ({
      ...f,
      video_url: v.video_url,
      video_playback_id: v.video_playback_id,
      video_duration_sec: v.video_duration_sec,
      thumbnail_url: v.thumbnail_url ?? '',
    }));
    setShowRecorder(false);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    if (!form.title.trim()) { setError('Title is required'); return; }
    if (form.employee_ids.size === 0) { setError('Assign at least one employee'); return; }
    setSaving(true);
    const payload = {
      title: form.title.trim(),
      description: form.description.trim() || null,
      due_date: form.due_date || null,
      briefing_category: form.briefing_category,
      content_type: form.content_type,
      text_content: form.text_content.trim() || null,
      video_url: form.video_url.trim() || null,
      video_playback_id: form.video_playback_id.trim() || null,
      video_duration_sec: form.video_duration_sec ?? null,
      thumbnail_url: form.thumbnail_url.trim() || null,
      audio_url: form.audio_url.trim() || null,
      interaction_type: form.interaction_type,
      interaction_prompt: form.interaction_prompt.trim() || null,
      checklist_items:
        form.interaction_type === 'checklist'
          ? form.checklist_items.filter((i) => i.trim())
          : null,
      min_watch_pct: form.min_watch_pct,
      gates_clock_in: form.gates_clock_in,
      gates_clock_out: form.gates_clock_out,
      employee_ids: [...form.employee_ids],
    };
    try {
      const res = await fetch(
        editing ? `/api/workforce/personal-tasks/${editing.id}` : '/api/workforce/personal-tasks',
        {
          method: editing ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Save failed');
      }
      setSuccess(editing ? `Updated "${payload.title}"` : `Created "${payload.title}"`);
      resetForm();
      fetchTasks();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    }
    setSaving(false);
  }

  async function handleDelete(task: Task) {
    if (!confirm(`Delete "${task.title}"? Completion history is also removed.`)) return;
    try {
      const res = await fetch(`/api/workforce/personal-tasks/${task.id}`, { method: 'DELETE' });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Delete failed');
      }
      setSuccess(`Deleted "${task.title}"`);
      if (detailTask?.id === task.id) setDetailTask(null);
      fetchTasks();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to delete');
    }
  }

  async function openDetail(task: Task) {
    setDetailTask(task);
    setDetailLoading(true);
    setDetailAssignees([]);
    try {
      const res = await fetch(`/api/workforce/personal-tasks/${task.id}`);
      if (res.ok) {
        const data = await res.json();
        setDetailAssignees(data.assignees ?? []);
      }
    } catch { /* ignore */ }
    setDetailLoading(false);
  }

  // ── Derived ──

  const visibleEmployees = useMemo(() => {
    const q = empSearch.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter((e) => {
      const full = `${e.first_name} ${e.last_name} ${e.preferred_name ?? ''} ${e.employee_number}`.toLowerCase();
      return full.includes(q);
    });
  }, [employees, empSearch]);

  // ── Render ─────────────────────────────────────────────────────

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
            <div className="w-10 h-10 bg-indigo-100 rounded-xl flex items-center justify-center">
              <ListChecks className="w-5 h-5 text-indigo-600" />
            </div>
            Personal Tasks
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            Same as a team briefing, but assigned to specific employees with per-employee completion.
          </p>
        </div>
        <button
          onClick={openCreate}
          className="px-4 py-2.5 text-sm text-white bg-indigo-600 rounded-xl hover:bg-indigo-700 flex items-center gap-2 shadow-sm transition-colors"
        >
          <Plus className="w-4 h-4" /> New Task
        </button>
      </div>

      {/* Messages */}
      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center justify-between">
          {error}
          <button onClick={() => setError('')}><X className="w-4 h-4" /></button>
        </div>
      )}
      {success && (
        <div className="text-sm text-green-700 bg-green-50 border border-green-200 rounded-xl px-4 py-3 flex items-center justify-between">
          {success}
          <button onClick={() => setSuccess('')}><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* Task list */}
      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-16 text-center text-gray-400 flex flex-col items-center gap-3">
            <Loader2 className="w-6 h-6 animate-spin" />
            <span className="text-sm">Loading tasks...</span>
          </div>
        ) : tasks.length === 0 ? (
          <div className="p-16 text-center text-gray-400">
            <ListChecks className="w-10 h-10 mx-auto mb-3 opacity-40" />
            <p className="font-medium">No personal tasks yet</p>
            <p className="text-sm mt-1">Click "New Task" to create one and assign it.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold">Task</th>
                  <th className="px-4 py-3 text-left font-semibold">Type</th>
                  <th className="px-4 py-3 text-left font-semibold">Due</th>
                  <th className="px-4 py-3 text-left font-semibold">Completion</th>
                  <th className="px-4 py-3"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {tasks.map((t) => {
                  const cat = CATEGORY_CONFIG[t.briefing_category] ?? CATEGORY_CONFIG.custom;
                  const CatIcon = cat.icon;
                  const ContentIcon = CONTENT_TYPE_ICONS[t.content_type] ?? FileText;
                  const pct = t.assigned_count > 0 ? (t.completed_count / t.assigned_count) * 100 : 0;
                  return (
                    <tr
                      key={t.id}
                      className="hover:bg-gray-50/50 transition-colors cursor-pointer"
                      onClick={() => openDetail(t)}
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-start gap-3">
                          <div className={cn('w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0', cat.cls)}>
                            <CatIcon className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-gray-900 font-medium truncate">{t.title}</p>
                            <div className="flex items-center gap-2 mt-1 flex-wrap">
                              <span className={cn('text-[10px] px-2 py-0.5 rounded-full font-medium border', cat.cls)}>
                                {cat.label}
                              </span>
                              {t.gates_clock_in && (
                                <span className="text-[10px] text-emerald-700 inline-flex items-center gap-1 font-medium">
                                  <CheckCircle className="w-3 h-3" /> Gates clock-in
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-gray-500 text-xs">
                        <span className="inline-flex items-center gap-1">
                          <ContentIcon className="w-3.5 h-3.5" />
                          {t.content_type.charAt(0).toUpperCase() + t.content_type.slice(1)}
                        </span>
                        <span className="block text-[10px] text-gray-400 mt-0.5">
                          {INTERACTION_LABELS[t.interaction_type]?.label ?? t.interaction_type}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-gray-500 text-xs">
                        {t.due_date ? (
                          <span className="inline-flex items-center gap-1">
                            <Calendar className="w-3 h-3" /> {fmtDate(t.due_date)}
                          </span>
                        ) : '—'}
                      </td>
                      <td className="px-4 py-3 w-64">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 bg-gray-100 rounded-full h-1.5">
                            <div
                              className="bg-emerald-500 h-1.5 rounded-full transition-all"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="text-xs text-gray-600 tabular-nums whitespace-nowrap">
                            {t.completed_count}/{t.assigned_count}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center gap-1 justify-end" onClick={(e) => e.stopPropagation()}>
                          <button
                            onClick={() => openEdit(t)}
                            className="p-1.5 text-gray-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors"
                            title="Edit"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => handleDelete(t)}
                            className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                            title="Delete"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                          <ChevronRight className="w-4 h-4 text-gray-300" />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Slide-out form */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div className="absolute inset-0 bg-black/20" onClick={resetForm} />
          <div className="relative w-full max-w-xl bg-white shadow-xl overflow-y-auto">
            <div className="sticky top-0 bg-white border-b border-gray-200 px-6 py-4 flex items-center justify-between z-10">
              <h2 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
                {editing ? <Pencil className="w-4 h-4 text-gray-400" /> : <Plus className="w-4 h-4 text-indigo-600" />}
                {editing ? `Edit "${editing.title}"` : 'New Personal Task'}
              </h2>
              <button onClick={resetForm} className="p-1.5 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-5">
              {/* Title + description */}
              <Field label="Title" required>
                <input
                  type="text"
                  value={form.title}
                  onChange={(e) => updateForm('title', e.target.value)}
                  required
                  placeholder="e.g. Sign updated handbook"
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400"
                />
              </Field>

              <Field label="Description">
                <input
                  type="text"
                  value={form.description}
                  onChange={(e) => updateForm('description', e.target.value)}
                  placeholder="Brief summary shown in the employee app"
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400"
                />
              </Field>

              {/* Category + content type */}
              <div className="grid grid-cols-2 gap-4">
                <Field label="Category">
                  <select
                    value={form.briefing_category}
                    onChange={(e) => updateForm('briefing_category', e.target.value as TaskCategory)}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400"
                  >
                    {(Object.keys(CATEGORY_CONFIG) as TaskCategory[]).map((k) => (
                      <option key={k} value={k}>{CATEGORY_CONFIG[k].label}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Content type">
                  <select
                    value={form.content_type}
                    onChange={(e) => updateForm('content_type', e.target.value as ContentType)}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400"
                  >
                    <option value="text">Text</option>
                    <option value="video">Video</option>
                    <option value="audio">Audio</option>
                    <option value="mixed">Mixed (text + media)</option>
                  </select>
                </Field>
              </div>

              {/* Conditional content fields */}
              {(form.content_type === 'text' || form.content_type === 'mixed') && (
                <Field label="Text content">
                  <textarea
                    value={form.text_content}
                    onChange={(e) => updateForm('text_content', e.target.value)}
                    rows={4}
                    placeholder="The message employees will read..."
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400 resize-y"
                  />
                </Field>
              )}

              {(form.content_type === 'video' || form.content_type === 'mixed') && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wide">Video</label>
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
                    onChange={(e) => updateForm('video_url', e.target.value)}
                    placeholder="Paste a video URL or click 'Record now'"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400"
                  />
                  {form.video_playback_id && (
                    <div className="mt-2 flex items-center gap-2 text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                      <CheckCircle className="w-3.5 h-3.5" />
                      <span className="flex-1 truncate">
                        Mux video ready{form.video_duration_sec ? ` (${Math.round(form.video_duration_sec)}s)` : ''}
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
                <Field label="Audio URL">
                  <input
                    type="url"
                    value={form.audio_url}
                    onChange={(e) => updateForm('audio_url', e.target.value)}
                    placeholder="https://..."
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400"
                  />
                </Field>
              )}

              {(form.content_type === 'video' || form.content_type === 'mixed') && (
                <div>
                  <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1.5">
                    Minimum watch % <span className="text-gray-400 font-normal normal-case">({form.min_watch_pct}%)</span>
                  </label>
                  <input
                    type="range"
                    min={10}
                    max={100}
                    step={5}
                    value={form.min_watch_pct}
                    onChange={(e) => updateForm('min_watch_pct', Number(e.target.value))}
                    className="w-full accent-indigo-600"
                  />
                </div>
              )}

              {/* Gates */}
              <div>
                <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-2">Gates clock action</label>
                <div className="flex gap-6">
                  <label className="flex items-center gap-2 cursor-pointer text-sm text-gray-700">
                    <input
                      type="checkbox"
                      checked={form.gates_clock_in}
                      onChange={(e) => updateForm('gates_clock_in', e.target.checked)}
                      className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    Clock-in
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer text-sm text-gray-700">
                    <input
                      type="checkbox"
                      checked={form.gates_clock_out}
                      onChange={(e) => updateForm('gates_clock_out', e.target.checked)}
                      className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    Clock-out
                  </label>
                </div>
                <p className="text-[11px] text-gray-400 mt-1">Assigned employees can't clock in/out until they complete this task.</p>
              </div>

              {/* Interaction type */}
              <div>
                <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-2">Interaction</label>
                <div className="grid grid-cols-2 gap-2">
                  {(Object.keys(INTERACTION_LABELS) as InteractionType[]).map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => updateForm('interaction_type', k)}
                      className={cn(
                        'text-left px-3 py-2 rounded-lg border text-sm transition-colors',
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

              {(form.interaction_type === 'quiz' || form.interaction_type === 'response') && (
                <Field label={form.interaction_type === 'quiz' ? 'Quiz question' : 'Response prompt'}>
                  <input
                    type="text"
                    value={form.interaction_prompt}
                    onChange={(e) => updateForm('interaction_prompt', e.target.value)}
                    placeholder={form.interaction_type === 'quiz' ? 'What is the required PPE for Zone 3?' : 'What is your focus for today?'}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400"
                  />
                </Field>
              )}

              {form.interaction_type === 'checklist' && (
                <div>
                  <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-2">Checklist items</label>
                  <div className="space-y-2">
                    {form.checklist_items.map((item, idx) => (
                      <div key={idx} className="flex gap-2">
                        <input
                          type="text"
                          value={item}
                          onChange={(e) => updateChecklistItem(idx, e.target.value)}
                          placeholder={`Item ${idx + 1} — e.g., "Radio collected"`}
                          className="flex-1 px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400"
                        />
                        {form.checklist_items.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeChecklistItem(idx)}
                            className="p-2 text-red-400 hover:bg-red-50 hover:text-red-600 rounded-lg transition-colors"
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

              <Field label="Due date (optional)">
                <input
                  type="date"
                  value={form.due_date}
                  onChange={(e) => updateForm('due_date', e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400"
                />
              </Field>

              {/* Assignees */}
              <div className="border-t border-gray-100 pt-5">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-sm font-semibold text-gray-700 flex items-center gap-2">
                    <Users className="w-4 h-4 text-gray-400" />
                    Assign to ({form.employee_ids.size})
                  </h3>
                  <div className="flex gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => selectAllVisible(visibleEmployees.map((e) => e.id))}
                      className="text-indigo-600 hover:text-indigo-700"
                    >
                      Select all
                    </button>
                    {form.employee_ids.size > 0 && (
                      <button type="button" onClick={clearAssignees} className="text-gray-500 hover:text-gray-700">
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                <div className="relative mb-2">
                  <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={empSearch}
                    onChange={(e) => setEmpSearch(e.target.value)}
                    placeholder="Search by name or employee number..."
                    className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400"
                  />
                </div>

                <div className="border border-gray-200 rounded-lg max-h-64 overflow-y-auto divide-y divide-gray-100">
                  {visibleEmployees.length === 0 ? (
                    <p className="text-sm text-gray-400 p-4 text-center">No employees match.</p>
                  ) : visibleEmployees.map((e) => {
                    const checked = form.employee_ids.has(e.id);
                    return (
                      <label
                        key={e.id}
                        className={cn(
                          'flex items-center gap-3 px-3 py-2 cursor-pointer text-sm transition-colors',
                          checked ? 'bg-indigo-50' : 'hover:bg-gray-50',
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleAssignee(e.id)}
                          className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
                        />
                        <div className="flex-1 min-w-0">
                          <p className="text-gray-900 truncate">{displayName(e)}</p>
                          <p className="text-xs text-gray-400 font-mono">{e.employee_number}</p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Submit */}
              <div className="border-t border-gray-100 pt-5 flex gap-3">
                <button
                  type="submit"
                  disabled={saving}
                  className="flex-1 px-5 py-2.5 text-sm text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 flex items-center justify-center gap-2 shadow-sm transition-colors"
                >
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  {saving ? 'Saving...' : editing ? 'Update Task' : 'Create Task'}
                </button>
                <button
                  type="button"
                  onClick={resetForm}
                  className="px-5 py-2.5 text-sm text-gray-600 bg-gray-100 rounded-lg hover:bg-gray-200 transition-colors"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Detail drawer */}
      {detailTask && (
        <div className="fixed inset-0 z-40 flex justify-end">
          <div className="absolute inset-0 bg-black/20" onClick={() => setDetailTask(null)} />
          <div className="relative w-full max-w-lg bg-white shadow-xl overflow-y-auto">
            <div className="sticky top-0 bg-white border-b border-gray-200 px-6 py-4 flex items-center justify-between z-10">
              <h2 className="text-lg font-semibold text-gray-900">{detailTask.title}</h2>
              <button onClick={() => setDetailTask(null)} className="p-1.5 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5">
              {detailTask.description && (
                <div className="text-sm text-gray-700 whitespace-pre-wrap bg-gray-50 rounded-xl p-4 border border-gray-100">
                  {detailTask.description}
                </div>
              )}
              {detailTask.text_content && (
                <div className="text-sm text-gray-700 whitespace-pre-wrap bg-white rounded-xl p-4 border border-gray-200">
                  {detailTask.text_content}
                </div>
              )}

              {detailTask.video_url && (
                <p className="text-xs text-gray-500 inline-flex items-center gap-1">
                  <Video className="w-3.5 h-3.5" /> Video attached
                </p>
              )}
              {detailTask.audio_url && (
                <p className="text-xs text-gray-500 inline-flex items-center gap-1">
                  <Volume2 className="w-3.5 h-3.5" /> Audio attached
                </p>
              )}

              <div className="bg-white rounded-xl border border-gray-200 p-3">
                <p className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider mb-1.5">
                  Interaction: {INTERACTION_LABELS[detailTask.interaction_type]?.label}
                </p>
                {detailTask.interaction_prompt && (
                  <p className="text-sm text-gray-700 mb-2">{detailTask.interaction_prompt}</p>
                )}
                {detailTask.interaction_type === 'acknowledge' && (
                  <div className="flex items-center gap-2 text-xs text-gray-400">
                    <CheckCircle className="w-4 h-4" /> Employee taps to acknowledge
                  </div>
                )}
                {detailTask.interaction_type === 'quiz' && (
                  <div className="flex items-center gap-2 text-xs text-gray-400">
                    <HelpCircle className="w-4 h-4" /> Employee must answer correctly
                  </div>
                )}
                {detailTask.interaction_type === 'checklist' && detailTask.checklist_items && (
                  <ul className="space-y-1">
                    {detailTask.checklist_items.map((item, i) => (
                      <li key={i} className="flex items-center gap-2 text-sm text-gray-600">
                        <div className="w-4 h-4 rounded border border-gray-300 flex-shrink-0" />
                        {item}
                      </li>
                    ))}
                  </ul>
                )}
                {detailTask.interaction_type === 'response' && (
                  <div className="flex items-center gap-2 text-xs text-gray-400">
                    <MessageSquare className="w-4 h-4" /> Employee must type a response
                  </div>
                )}
              </div>

              <div className="flex items-center gap-4 text-xs text-gray-500">
                {detailTask.due_date && (
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="w-3 h-3" /> Due {fmtDate(detailTask.due_date)}
                  </span>
                )}
                <span>{detailTask.completed_count}/{detailTask.assigned_count} done</span>
              </div>

              <div>
                <h3 className="text-sm font-semibold text-gray-700 mb-2">Assignees</h3>
                {detailLoading ? (
                  <div className="flex items-center gap-2 text-sm text-gray-400">
                    <Loader2 className="w-4 h-4 animate-spin" /> Loading...
                  </div>
                ) : detailAssignees.length === 0 ? (
                  <p className="text-sm text-gray-400">No assignees.</p>
                ) : (
                  <ul className="divide-y divide-gray-100 border border-gray-200 rounded-xl">
                    {detailAssignees.map((a) => (
                      <li key={a.assignment_id} className="px-4 py-3 flex items-start gap-3">
                        <div className={cn(
                          'mt-0.5 w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0',
                          a.completed_at ? 'bg-emerald-500 text-white' : 'bg-gray-200',
                        )}>
                          {a.completed_at && <Check className="w-3 h-3" />}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm text-gray-900 font-medium">{displayName(a)}</p>
                          <p className="text-xs text-gray-400 font-mono">{a.employee_number}</p>
                          {a.completed_at ? (
                            <p className="text-xs text-emerald-700 mt-0.5">
                              Completed {new Date(a.completed_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                            </p>
                          ) : (
                            <p className="text-xs text-gray-400 mt-0.5">Pending</p>
                          )}
                          {a.completion_note && (
                            <p className="text-xs text-gray-600 mt-1 italic">"{a.completion_note}"</p>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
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

function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">
        {label}
        {required && <span className="text-red-500 ml-0.5">*</span>}
      </label>
      {children}
    </div>
  );
}
