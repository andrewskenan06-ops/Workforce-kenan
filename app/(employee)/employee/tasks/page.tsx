'use client';

// Employee → My Tasks. Lists personal tasks assigned to the current user
// (open + recently completed) and lets them mark tasks complete.

import { useEffect, useState, useCallback } from 'react';
import { ListChecks, Loader2, Check, Calendar, RotateCcw, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatDateSafe, parseDate } from '@/lib/dates';
import { BriefingVideoPlayer } from '@/components/workforce/briefing-video-player';

interface Task {
  assignment_id: number;
  task_id: number;
  title: string;
  description: string | null;
  due_date: string | null;
  assigned_at: string;
  completed_at: string | null;
  completion_note: string | null;
  // Rich content (mirrors briefings)
  content_type?: 'text' | 'video' | 'audio' | 'mixed';
  text_content?: string | null;
  video_url?: string | null;
  video_playback_id?: string | null;
  audio_url?: string | null;
  interaction_type?: 'acknowledge' | 'quiz' | 'checklist' | 'response';
  interaction_prompt?: string | null;
}

const fmtDue = (s: string | null) =>
  parseDate(s) ? formatDateSafe(s, { weekday: 'short', month: 'short', day: 'numeric' }) : null;

export default function MyTasksPage() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [completing, setCompleting] = useState<number | null>(null);
  const [noteFor, setNoteFor] = useState<number | null>(null);
  const [note, setNote] = useState('');

  const fetchTasks = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/workforce/me/tasks');
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || 'Failed to load tasks');
      } else {
        const data = await res.json();
        setTasks(data.tasks ?? []);
        setError('');
      }
    } catch {
      setError('Network error loading tasks');
    }
    setLoading(false);
  }, []);

  useEffect(() => { fetchTasks(); }, [fetchTasks]);

  async function complete(assignmentId: number, withNote?: string) {
    setCompleting(assignmentId);
    try {
      const res = await fetch('/api/workforce/me/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignment_id: assignmentId, action: 'complete', note: withNote ?? null }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || 'Failed to mark complete');
      } else {
        setNoteFor(null);
        setNote('');
        fetchTasks();
      }
    } catch {
      setError('Network error');
    }
    setCompleting(null);
  }

  async function reopen(assignmentId: number) {
    setCompleting(assignmentId);
    try {
      const res = await fetch('/api/workforce/me/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignment_id: assignmentId, action: 'reopen' }),
      });
      if (res.ok) fetchTasks();
    } catch { /* ignore */ }
    setCompleting(null);
  }

  const open = tasks.filter((t) => !t.completed_at);
  const done = tasks.filter((t) => t.completed_at);

  return (
    <div className="space-y-6 pb-20 lg:pb-0 max-w-3xl">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 bg-indigo-100 rounded-xl flex items-center justify-center">
          <ListChecks className="w-5 h-5 text-indigo-600" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-gray-900">My Tasks</h1>
          <p className="text-sm text-gray-500">Personal assignments from your manager.</p>
        </div>
      </div>

      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center justify-between">
          {error}
          <button onClick={() => setError('')}><X className="w-4 h-4" /></button>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="w-6 h-6 animate-spin text-indigo-600" />
        </div>
      ) : (
        <>
          <Section title="To do" emptyText="You're all caught up.">
            {open.map((t) => (
              <TaskRow
                key={t.assignment_id}
                task={t}
                noteOpen={noteFor === t.assignment_id}
                noteValue={note}
                onNoteChange={setNote}
                onOpenNote={() => { setNoteFor(t.assignment_id); setNote(''); }}
                onCloseNote={() => { setNoteFor(null); setNote(''); }}
                onComplete={(withNote) => complete(t.assignment_id, withNote)}
                onReopen={() => reopen(t.assignment_id)}
                busy={completing === t.assignment_id}
              />
            ))}
          </Section>

          {done.length > 0 && (
            <Section title="Completed" emptyText="">
              {done.map((t) => (
                <TaskRow
                  key={t.assignment_id}
                  task={t}
                  noteOpen={false}
                  noteValue=""
                  onNoteChange={() => {}}
                  onOpenNote={() => {}}
                  onCloseNote={() => {}}
                  onComplete={() => {}}
                  onReopen={() => reopen(t.assignment_id)}
                  busy={completing === t.assignment_id}
                />
              ))}
            </Section>
          )}
        </>
      )}
    </div>
  );
}

function Section({ title, emptyText, children }: { title: string; emptyText: string; children: React.ReactNode }) {
  const arr = Array.isArray(children) ? children : [children];
  const isEmpty = arr.filter(Boolean).length === 0;
  return (
    <div>
      <h2 className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-2">{title}</h2>
      {isEmpty ? (
        emptyText ? <p className="text-sm text-gray-400 italic">{emptyText}</p> : null
      ) : (
        <ul className="space-y-3">{children}</ul>
      )}
    </div>
  );
}

interface TaskRowProps {
  task: Task;
  noteOpen: boolean;
  noteValue: string;
  onNoteChange: (s: string) => void;
  onOpenNote: () => void;
  onCloseNote: () => void;
  onComplete: (note?: string) => void;
  onReopen: () => void;
  busy: boolean;
}

function TaskRow({ task, noteOpen, noteValue, onNoteChange, onOpenNote, onCloseNote, onComplete, onReopen, busy }: TaskRowProps) {
  const isDone = !!task.completed_at;
  const due = fmtDue(task.due_date);
  return (
    <li
      className={cn(
        'bg-white border rounded-2xl p-4 shadow-sm transition-colors',
        isDone ? 'border-gray-200 opacity-70' : 'border-slate-200/70',
      )}
    >
      <div className="flex items-start gap-3">
        <div className={cn(
          'mt-1 w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0',
          isDone ? 'bg-emerald-500 text-white' : 'border-2 border-gray-300',
        )}>
          {isDone && <Check className="w-3 h-3" />}
        </div>
        <div className="flex-1 min-w-0">
          <p className={cn('font-medium', isDone ? 'text-gray-500 line-through' : 'text-gray-900')}>
            {task.title}
          </p>
          {task.description && (
            <p className="text-sm text-gray-600 mt-1 whitespace-pre-wrap">{task.description}</p>
          )}
          {task.text_content && (
            <div className="mt-2 text-sm text-gray-700 whitespace-pre-wrap bg-gray-50 rounded-lg p-3 border border-gray-100">
              {task.text_content}
            </div>
          )}
          {(task.video_url || task.video_playback_id) && (
            <div className="mt-2">
              <BriefingVideoPlayer
                videoUrl={task.video_url ?? null}
                playbackId={task.video_playback_id ?? null}
                className="w-full rounded-lg overflow-hidden"
              />
            </div>
          )}
          {task.audio_url && (
            <audio src={task.audio_url} controls className="mt-2 w-full" />
          )}
          {task.interaction_prompt && (
            <p className="mt-2 text-sm text-amber-700 font-medium">{task.interaction_prompt}</p>
          )}
          {due && (
            <p className={cn('text-xs mt-2 inline-flex items-center gap-1', isDone ? 'text-gray-400' : 'text-amber-700')}>
              <Calendar className="w-3 h-3" /> Due {due}
            </p>
          )}
          {isDone && task.completed_at && (
            <p className="text-xs text-gray-500 mt-2">
              Completed {new Date(task.completed_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
            </p>
          )}
          {task.completion_note && (
            <p className="text-xs text-gray-500 italic mt-1">"{task.completion_note}"</p>
          )}

          {!isDone && (
            noteOpen ? (
              <div className="mt-3 space-y-2">
                <textarea
                  value={noteValue}
                  onChange={(e) => onNoteChange(e.target.value)}
                  rows={2}
                  placeholder="Optional note for your manager..."
                  className="w-full px-3 py-2 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400"
                />
                <div className="flex gap-2">
                  <button
                    onClick={() => onComplete(noteValue)}
                    disabled={busy}
                    className="flex-1 px-3 py-2 text-sm bg-emerald-600 text-white rounded-xl hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {busy ? 'Saving...' : 'Mark complete'}
                  </button>
                  <button onClick={onCloseNote} className="px-3 py-2 text-sm text-gray-600 bg-gray-100 rounded-xl hover:bg-gray-200">
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-3 flex gap-2">
                <button
                  onClick={() => onComplete()}
                  disabled={busy}
                  className="px-3 py-1.5 text-sm bg-emerald-600 text-white rounded-xl hover:bg-emerald-700 disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  <Check className="w-4 h-4" />
                  {busy ? 'Saving...' : 'Mark complete'}
                </button>
                <button
                  onClick={onOpenNote}
                  className="px-3 py-1.5 text-sm text-gray-600 bg-gray-100 rounded-xl hover:bg-gray-200"
                >
                  Add note...
                </button>
              </div>
            )
          )}

          {isDone && (
            <button
              onClick={onReopen}
              disabled={busy}
              className="mt-2 text-xs text-gray-500 hover:text-gray-700 inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3" /> Undo
            </button>
          )}
        </div>
      </div>
    </li>
  );
}
