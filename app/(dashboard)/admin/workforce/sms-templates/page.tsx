'use client';

// Admin → SMS Templates. One card per template_key. Each card lets the admin
// edit the title + body (with {{variable}} placeholders the system will
// substitute at send time) and optionally reset back to the built-in default.

import { useCallback, useEffect, useState } from 'react';
import { MessageSquare, Loader2, Save, RotateCcw, Check, X, Info } from 'lucide-react';
import { cn } from '@/lib/utils';

interface Template {
  key: string;
  label: string;
  description: string;
  variables: { name: string; description: string }[];
  title: string;
  body: string;
  is_default: boolean;
  updated_at: string | null;
}

export default function SmsTemplatesPage() {
  const [templates, setTemplates] = useState<Template[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Track per-card local edits + saving state.
  const [drafts, setDrafts] = useState<Record<string, { title: string; body: string }>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState<string | null>(null);
  const [savedFlash, setSavedFlash] = useState<string | null>(null);

  const fetchTemplates = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/workforce/sms-templates');
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || 'Failed to load templates');
      } else {
        const data = await res.json();
        setTemplates(data.templates ?? []);
        // Seed drafts with current values.
        const seed: typeof drafts = {};
        for (const t of data.templates ?? []) seed[t.key] = { title: t.title, body: t.body };
        setDrafts(seed);
      }
    } catch {
      setError('Network error loading templates');
    }
    setLoading(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { fetchTemplates(); }, [fetchTemplates]);

  function updateDraft(key: string, patch: Partial<{ title: string; body: string }>) {
    setDrafts((d) => ({ ...d, [key]: { ...d[key], ...patch } }));
  }

  function isDirty(t: Template): boolean {
    const d = drafts[t.key];
    if (!d) return false;
    return d.title.trim() !== t.title || d.body.trim() !== t.body;
  }

  async function save(key: string) {
    const draft = drafts[key];
    if (!draft) return;
    setSavingKey(key);
    setError('');
    try {
      const res = await fetch('/api/workforce/sms-templates', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, title: draft.title, body: draft.body }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Save failed');
      }
      setSavedFlash(key);
      setTimeout(() => setSavedFlash(null), 2000);
      await fetchTemplates();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Save failed');
    }
    setSavingKey(null);
  }

  async function reset(key: string) {
    if (!confirm('Reset this template back to the built-in default?')) return;
    setResetKey(key);
    setError('');
    try {
      const res = await fetch(`/api/workforce/sms-templates?key=${encodeURIComponent(key)}`, { method: 'DELETE' });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Reset failed');
      }
      await fetchTemplates();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Reset failed');
    }
    setResetKey(null);
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
          <div className="w-10 h-10 bg-emerald-100 rounded-xl flex items-center justify-center">
            <MessageSquare className="w-5 h-5 text-emerald-600" />
          </div>
          SMS Templates
        </h1>
        <p className="text-sm text-gray-500 mt-1">
          Customize the text employees receive for time-off decisions, schedule publishes, briefing reminders, and more.
          Use <code className="px-1 py-0.5 rounded bg-gray-100 text-xs">{'{{variable}}'}</code> placeholders — the system substitutes them at send time.
        </p>
      </div>

      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center justify-between">
          {error}
          <button onClick={() => setError('')}><X className="w-4 h-4" /></button>
        </div>
      )}

      {loading ? (
        <div className="p-16 text-center text-gray-400 flex flex-col items-center gap-3">
          <Loader2 className="w-6 h-6 animate-spin" />
          <span className="text-sm">Loading templates...</span>
        </div>
      ) : (
        <div className="space-y-4">
          {templates.map((t) => {
            const draft = drafts[t.key] ?? { title: t.title, body: t.body };
            const dirty = isDirty(t);
            const justSaved = savedFlash === t.key;
            return (
              <div key={t.key} className="bg-white border border-gray-200 rounded-2xl shadow-sm p-5 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-gray-900">{t.label}</h2>
                    <p className="text-xs text-gray-500 mt-0.5">{t.description}</p>
                  </div>
                  <div className="flex items-center gap-2 text-[11px]">
                    {t.is_default ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-gray-100 text-gray-500 font-medium">
                        Using default
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-medium">
                        Customized
                      </span>
                    )}
                  </div>
                </div>

                <Field label="Title (push notification heading)">
                  <input
                    type="text"
                    value={draft.title}
                    onChange={(e) => updateDraft(t.key, { title: e.target.value })}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-400"
                  />
                </Field>

                <Field label="Message body">
                  <textarea
                    value={draft.body}
                    onChange={(e) => updateDraft(t.key, { body: e.target.value })}
                    rows={3}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm font-mono focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-400 resize-y"
                  />
                  {/* Live preview using placeholder names as their literal labels */}
                  <p className="mt-2 text-xs text-gray-500">
                    <span className="font-semibold uppercase tracking-wider mr-2">Preview:</span>
                    {previewWithPlaceholders(draft.body)}
                  </p>
                </Field>

                {t.variables.length > 0 && (
                  <div className="text-xs text-gray-500 bg-gray-50 border border-gray-100 rounded-lg p-3">
                    <p className="flex items-center gap-1.5 font-semibold text-gray-600 mb-1">
                      <Info className="w-3 h-3" /> Available variables
                    </p>
                    <ul className="space-y-0.5">
                      {t.variables.map((v) => (
                        <li key={v.name}>
                          <code className="px-1 py-0.5 rounded bg-white border border-gray-200 text-[11px]">{`{{${v.name}}}`}</code>
                          <span className="ml-2">{v.description}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="flex items-center justify-between border-t border-gray-100 pt-3">
                  <button
                    type="button"
                    onClick={() => reset(t.key)}
                    disabled={t.is_default || resetKey === t.key}
                    className="text-xs text-gray-500 hover:text-gray-700 inline-flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {resetKey === t.key
                      ? <Loader2 className="w-3 h-3 animate-spin" />
                      : <RotateCcw className="w-3 h-3" />}
                    Reset to default
                  </button>
                  <div className="flex items-center gap-3">
                    {justSaved && (
                      <span className="text-xs text-emerald-600 inline-flex items-center gap-1">
                        <Check className="w-3 h-3" /> Saved
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => save(t.key)}
                      disabled={!dirty || savingKey === t.key}
                      className={cn(
                        'px-4 py-1.5 text-sm font-medium rounded-lg inline-flex items-center gap-2 transition-colors',
                        dirty
                          ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                          : 'bg-gray-100 text-gray-400 cursor-not-allowed',
                      )}
                    >
                      {savingKey === t.key
                        ? <Loader2 className="w-4 h-4 animate-spin" />
                        : <Save className="w-4 h-4" />}
                      Save
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">{label}</label>
      {children}
    </div>
  );
}

// Render a sample of the body with the {{var}} placeholders left visible so
// the admin can see exactly where substitution will happen.
function previewWithPlaceholders(body: string): string {
  return body.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name) => `[${name}]`);
}
