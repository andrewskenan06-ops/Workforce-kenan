'use client';

// Tenant branding admin — logo, colors, mission, core values.
// Surfaces white-label the kiosk + employee app.

import { useEffect, useState } from 'react';
import { Loader2, Plus, Save, Trash2, Image as ImageIcon, Palette, Heart, Target } from 'lucide-react';
import { cn } from '@/lib/utils';

interface CoreValue { title: string; description: string }

interface Branding {
  name: string;
  brand_logo_url: string | null;
  brand_primary_color: string | null;
  brand_secondary_color: string | null;
  mission_statement: string | null;
  core_values: CoreValue[];
  incentives_enabled: boolean;
}

const EMPTY: Branding = {
  name: '',
  brand_logo_url: '',
  brand_primary_color: '#0d9488',
  brand_secondary_color: '#134B70',
  mission_statement: '',
  core_values: [],
  incentives_enabled: false,
};

export default function BrandingPage() {
  const [b, setB] = useState<Branding>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    fetch('/api/workforce/branding').then(async (r) => {
      if (r.ok) {
        const data = await r.json();
        setB({
          name: data.branding.name || '',
          brand_logo_url: data.branding.brand_logo_url || '',
          brand_primary_color: data.branding.brand_primary_color || '#0d9488',
          brand_secondary_color: data.branding.brand_secondary_color || '#134B70',
          mission_statement: data.branding.mission_statement || '',
          core_values: data.branding.core_values || [],
          incentives_enabled: !!data.branding.incentives_enabled,
        });
      }
      setLoading(false);
    });
  }, []);

  async function save() {
    setSaving(true);
    setMsg(null);
    try {
      const res = await fetch('/api/workforce/branding', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          brand_logo_url: b.brand_logo_url?.trim() || null,
          brand_primary_color: b.brand_primary_color || null,
          brand_secondary_color: b.brand_secondary_color || null,
          mission_statement: b.mission_statement?.trim() || null,
          core_values: b.core_values.filter((v) => v.title.trim()),
          incentives_enabled: b.incentives_enabled,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setMsg({ kind: 'err', text: data.error || 'Save failed' });
      } else {
        setMsg({ kind: 'ok', text: 'Saved' });
      }
    } catch {
      setMsg({ kind: 'err', text: 'Network error' });
    } finally {
      setSaving(false);
    }
  }

  function addValue() {
    setB({ ...b, core_values: [...b.core_values, { title: '', description: '' }] });
  }
  function setValue(i: number, patch: Partial<CoreValue>) {
    setB({ ...b, core_values: b.core_values.map((v, idx) => (idx === i ? { ...v, ...patch } : v)) });
  }
  function removeValue(i: number) {
    setB({ ...b, core_values: b.core_values.filter((_, idx) => idx !== i) });
  }

  if (loading) {
    return <div className="flex items-center justify-center py-20"><Loader2 className="w-6 h-6 animate-spin text-teal-600" /></div>;
  }

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <header>
        <h1 className="text-2xl font-bold text-gray-900">Company branding & culture</h1>
        <p className="text-sm text-gray-500 mt-1">
          What employees see when they open the app, the kiosk, and complete briefings.
        </p>
      </header>

      {msg && (
        <div className={cn(
          'rounded-xl border px-4 py-2 text-sm',
          msg.kind === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-800'
        )}>
          {msg.text}
        </div>
      )}

      {/* Logo + colors */}
      <section className="bg-white rounded-2xl border border-gray-200 p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Palette className="w-5 h-5 text-indigo-600" />
          <h2 className="font-semibold text-gray-900">Visual identity</h2>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1 flex items-center gap-2">
            <ImageIcon className="w-4 h-4" /> Logo URL
          </label>
          <input
            type="url"
            value={b.brand_logo_url ?? ''}
            onChange={(e) => setB({ ...b, brand_logo_url: e.target.value })}
            placeholder="https://your-cdn.com/logo.png"
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
          {b.brand_logo_url && (
            <div className="mt-3 inline-flex items-center gap-3 px-3 py-2 rounded-lg bg-gray-50 border border-gray-200">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={b.brand_logo_url} alt="Logo preview" className="h-10 max-w-[180px] object-contain" />
              <span className="text-xs text-gray-500">Preview</span>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Primary color</label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={b.brand_primary_color ?? '#0d9488'}
                onChange={(e) => setB({ ...b, brand_primary_color: e.target.value })}
                className="h-10 w-14 rounded-lg border border-gray-300 cursor-pointer"
              />
              <input
                type="text"
                value={b.brand_primary_color ?? ''}
                onChange={(e) => setB({ ...b, brand_primary_color: e.target.value })}
                placeholder="#0d9488"
                className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm font-mono"
              />
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Secondary color</label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={b.brand_secondary_color ?? '#134B70'}
                onChange={(e) => setB({ ...b, brand_secondary_color: e.target.value })}
                className="h-10 w-14 rounded-lg border border-gray-300 cursor-pointer"
              />
              <input
                type="text"
                value={b.brand_secondary_color ?? ''}
                onChange={(e) => setB({ ...b, brand_secondary_color: e.target.value })}
                placeholder="#134B70"
                className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm font-mono"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Mission */}
      <section className="bg-white rounded-2xl border border-gray-200 p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Target className="w-5 h-5 text-indigo-600" />
          <h2 className="font-semibold text-gray-900">Mission statement</h2>
        </div>
        <p className="text-xs text-gray-500">
          Shown on the briefings landing screen so employees see it daily.
        </p>
        <textarea
          rows={3}
          value={b.mission_statement ?? ''}
          onChange={(e) => setB({ ...b, mission_statement: e.target.value })}
          placeholder="Why your company exists — in one or two sentences."
          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
        />
      </section>

      {/* Core values */}
      <section className="bg-white rounded-2xl border border-gray-200 p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Heart className="w-5 h-5 text-indigo-600" />
            <h2 className="font-semibold text-gray-900">Core values</h2>
          </div>
          <button onClick={addValue} className="text-xs text-indigo-600 hover:text-indigo-700 font-medium flex items-center gap-1">
            <Plus className="w-3.5 h-3.5" /> Add value
          </button>
        </div>
        <p className="text-xs text-gray-500">
          Available as tags on praise / kudos and shown alongside the mission.
        </p>
        {b.core_values.length === 0 ? (
          <div className="text-center py-6 text-sm text-gray-400 border border-dashed border-gray-200 rounded-lg">
            No core values yet.
          </div>
        ) : (
          <div className="space-y-2">
            {b.core_values.map((v, i) => (
              <div key={i} className="flex gap-2 items-start">
                <div className="flex-1 grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    value={v.title}
                    onChange={(e) => setValue(i, { title: e.target.value })}
                    placeholder="e.g. Reliability"
                    className="rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  />
                  <input
                    value={v.description}
                    onChange={(e) => setValue(i, { description: e.target.value })}
                    placeholder="Short tagline employees will see."
                    className="sm:col-span-2 rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  />
                </div>
                <button
                  onClick={() => removeValue(i)}
                  className="p-2 rounded-lg text-red-400 hover:bg-red-50 hover:text-red-600"
                  title="Remove"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="flex justify-end">
        <button
          onClick={save}
          disabled={saving}
          className="px-5 py-2.5 rounded-xl bg-indigo-600 text-white font-semibold hover:bg-indigo-700 flex items-center gap-2 disabled:opacity-50"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          Save changes
        </button>
      </div>
    </div>
  );
}
