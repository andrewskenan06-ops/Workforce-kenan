'use client';

// Admin → Lateness Messages. One card per template_key. Edits the message
// body shown at the kiosk during the lateness coaching screen.

import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Loader2, Save, RotateCcw, Check, X, Info, Volume2, Play } from 'lucide-react';
import { cn } from '@/lib/utils';

interface Template {
  key: string;
  label: string;
  description: string;
  variables: { name: string; description: string }[];
  body: string;
  is_default: boolean;
  updated_at: string | null;
}

// AWS Polly neural voices we expose. Keep in sync with ALLOWED_VOICES in
// app/api/tts/polly/route.ts.
const VOICE_OPTIONS: Array<{ id: string; label: string }> = [
  { id: 'Matthew',  label: 'Matthew — US male, calm' },
  { id: 'Stephen',  label: 'Stephen — US male, warm' },
  { id: 'Gregory',  label: 'Gregory — US male, deep' },
  { id: 'Joey',     label: 'Joey — US male, casual' },
  { id: 'Kevin',    label: 'Kevin — US male, younger' },
  { id: 'Joanna',   label: 'Joanna — US female, friendly' },
  { id: 'Ruth',     label: 'Ruth — US female, professional' },
  { id: 'Danielle', label: 'Danielle — US female, warm' },
  { id: 'Kendra',   label: 'Kendra — US female' },
  { id: 'Kimberly', label: 'Kimberly — US female' },
  { id: 'Salli',    label: 'Salli — US female, upbeat' },
  { id: 'Ivy',      label: 'Ivy — US female, younger' },
];

export default function LatenessMessagesPage() {
  const [templates, setTemplates] = useState<Template[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [drafts, setDrafts] = useState<Record<string, { body: string }>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState<string | null>(null);
  const [savedFlash, setSavedFlash] = useState<string | null>(null);

  // Voice picker state.
  const [voice, setVoice] = useState<string>('Matthew');
  const [savedVoice, setSavedVoice] = useState<string>('Matthew');
  const [savingVoice, setSavingVoice] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const voiceDirty = voice !== savedVoice;

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/admin/ui-prefs/kiosk_tts_voice');
        if (res.ok) {
          const data = await res.json();
          const v = typeof data.value === 'string' ? data.value : 'Matthew';
          setVoice(v);
          setSavedVoice(v);
        }
      } catch { /* keep default */ }
    })();
  }, []);

  async function saveVoice() {
    setSavingVoice(true);
    setError('');
    try {
      const res = await fetch('/api/admin/ui-prefs/kiosk_tts_voice', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: voice }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Save failed');
      }
      setSavedVoice(voice);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Save failed');
    }
    setSavingVoice(false);
  }

  async function previewVoice() {
    setPreviewing(true);
    setError('');
    try {
      const sample = "You're 15 minutes late today. No big deal — please be on time tomorrow.";
      const res = await fetch('/api/tts/polly', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: sample, voice }),
      });
      if (!res.ok) throw new Error(`Preview failed (${res.status})`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.onended = () => URL.revokeObjectURL(url);
      await audio.play();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Preview failed');
    }
    setPreviewing(false);
  }

  const fetchTemplates = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/workforce/lateness-templates');
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || 'Failed to load templates');
      } else {
        const data = await res.json();
        setTemplates(data.templates ?? []);
        const seed: Record<string, { body: string }> = {};
        for (const t of data.templates ?? []) seed[t.key] = { body: t.body };
        setDrafts(seed);
      }
    } catch {
      setError('Network error loading templates');
    }
    setLoading(false);
  }, []);

  useEffect(() => { fetchTemplates(); }, [fetchTemplates]);

  function updateDraft(key: string, body: string) {
    setDrafts((d) => ({ ...d, [key]: { body } }));
  }

  function isDirty(t: Template): boolean {
    const d = drafts[t.key];
    if (!d) return false;
    return d.body.trim() !== t.body;
  }

  async function save(key: string) {
    const draft = drafts[key];
    if (!draft) return;
    setSavingKey(key);
    setError('');
    try {
      const res = await fetch('/api/workforce/lateness-templates', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, body: draft.body }),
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
    if (!confirm('Reset this message back to the built-in default?')) return;
    setResetKey(key);
    setError('');
    try {
      const res = await fetch(`/api/workforce/lateness-templates?key=${encodeURIComponent(key)}`, { method: 'DELETE' });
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
      <div>
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
          <div className="w-10 h-10 bg-amber-100 rounded-xl flex items-center justify-center">
            <AlertTriangle className="w-5 h-5 text-amber-600" />
          </div>
          Lateness Messages
        </h1>
        <p className="text-sm text-gray-500 mt-1">
          Wording shown at the kiosk when an employee clocks in. Six tiers cover repeat lateness, early arrivals, and on-time greetings.
          Use <code className="px-1 py-0.5 rounded bg-gray-100 text-xs">{'{{variable}}'}</code> placeholders — the system substitutes them at clock-in.
        </p>
      </div>

      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm p-5">
        <div className="flex items-start gap-3 mb-3">
          <div className="w-9 h-9 bg-blue-100 rounded-xl flex items-center justify-center flex-shrink-0">
            <Volume2 className="w-4 h-4 text-blue-600" />
          </div>
          <div className="flex-1">
            <h2 className="text-base font-semibold text-gray-900">Kiosk voice</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              AWS Polly neural voice the kiosk uses to speak the lateness message aloud.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <select
            value={voice}
            onChange={(e) => setVoice(e.target.value)}
            className="flex-1 min-w-[240px] px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400 bg-white"
          >
            {VOICE_OPTIONS.map((v) => (
              <option key={v.id} value={v.id}>{v.label}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={previewVoice}
            disabled={previewing}
            className="px-3 py-2 text-sm font-medium rounded-lg inline-flex items-center gap-2 bg-gray-100 hover:bg-gray-200 text-gray-700 disabled:opacity-50"
          >
            {previewing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
            Preview
          </button>
          <button
            type="button"
            onClick={saveVoice}
            disabled={!voiceDirty || savingVoice}
            className={cn(
              'px-4 py-2 text-sm font-medium rounded-lg inline-flex items-center gap-2',
              voiceDirty ? 'bg-blue-600 text-white hover:bg-blue-700' : 'bg-gray-100 text-gray-400 cursor-not-allowed',
            )}
          >
            {savingVoice ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            Save voice
          </button>
        </div>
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
          <span className="text-sm">Loading messages...</span>
        </div>
      ) : (
        <div className="space-y-4">
          {templates.map((t) => {
            const draft = drafts[t.key] ?? { body: t.body };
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
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 font-medium">
                        Customized
                      </span>
                    )}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">Message</label>
                  <textarea
                    value={draft.body}
                    onChange={(e) => updateDraft(t.key, e.target.value)}
                    rows={3}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm font-mono focus:ring-2 focus:ring-amber-500/20 focus:border-amber-400 resize-y"
                  />
                  <p className="mt-2 text-xs text-gray-500">
                    <span className="font-semibold uppercase tracking-wider mr-2">Preview:</span>
                    {previewWithPlaceholders(draft.body)}
                  </p>
                </div>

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
                          ? 'bg-amber-600 text-white hover:bg-amber-700'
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

function previewWithPlaceholders(body: string): string {
  return body.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name) => `[${name}]`);
}
