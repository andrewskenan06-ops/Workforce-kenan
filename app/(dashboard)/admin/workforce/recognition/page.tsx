'use client';

// Recognition wall — public kudos feed + streaks leaderboard.

import { useState, useEffect, useCallback } from 'react';
import { Heart, Award, Flame, Plus, X, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

interface Recognition {
  id: number;
  from_employee_id: number | null;
  from_name: string | null;
  to_employee_id: number;
  to_name: string;
  recognition_type: 'kudos' | 'milestone' | 'streak' | 'award';
  title: string | null;
  message: string;
  value: string | null;
  ai_generated: boolean;
  ai_source: string | null;
  reactions: Record<string, string>;
  created_at: string;
}

interface Streak {
  id: number;
  employee_name: string;
  streak_type: string;
  current_days: number;
  longest_days: number;
}

interface Employee {
  id: number;
  first_name: string;
  last_name: string;
}

const STREAK_TYPES = [
  { key: 'briefings_on_time', label: 'Briefings On-Time' },
  { key: 'attendance', label: 'Attendance' },
  { key: 'safety_clean', label: 'Safety Clean' },
  { key: 'kudos_given', label: 'Kudos Given' },
];

export default function RecognitionPage() {
  const [feed, setFeed] = useState<Recognition[]>([]);
  const [streakType, setStreakType] = useState('briefings_on_time');
  const [streaks, setStreaks] = useState<Streak[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [showGive, setShowGive] = useState(false);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    const [fRes, sRes, eRes] = await Promise.all([
      fetch('/api/workforce/recognition').then((r) => r.json()),
      fetch(`/api/workforce/recognition?what=streaks&type=${streakType}`).then((r) => r.json()),
      fetch('/api/workforce/employees').then((r) => r.json()),
    ]);
    setFeed(fRes.feed ?? []);
    setStreaks(sRes.streaks ?? []);
    setEmployees(eRes.employees ?? []);
    setLoading(false);
  }, [streakType]);
  useEffect(() => { refresh(); }, [refresh]);

  return (
    <div className="max-w-6xl mx-auto">
      <div className="flex justify-between items-start mb-6">
        <div>
          <h1 className="text-2xl font-bold text-cls-navy">Recognition</h1>
          <p className="text-sm text-gray-600 mt-1">Public kudos feed + streaks leaderboard. System fires milestone kudos at 7/30/90/180/365-day streaks.</p>
        </div>
        <button onClick={() => setShowGive(true)} className="inline-flex items-center gap-2 px-4 py-2 bg-pink-500 text-white text-sm rounded-lg hover:bg-pink-600">
          <Plus className="w-4 h-4" /> Give Kudos
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2">
          <h2 className="text-sm font-semibold text-gray-700 mb-3 flex items-center gap-2"><Heart className="w-4 h-4 text-pink-500" /> Feed</h2>
          {loading ? (
            <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin" /></div>
          ) : feed.length === 0 ? (
            <div className="text-center py-8 text-gray-500 border-2 border-dashed border-gray-200 rounded-lg">
              No recognition yet. Be the first.
            </div>
          ) : (
            <div className="space-y-3">
              {feed.map((r) => (
                <div key={r.id} className="bg-white border border-gray-200 rounded-lg p-4">
                  <div className="flex justify-between items-start mb-2">
                    <div className="text-sm">
                      <span className="font-semibold">{r.from_name ?? 'System'}</span> → <span className="font-semibold">{r.to_name}</span>
                    </div>
                    <span className="text-xs text-gray-500">{new Date(r.created_at).toLocaleDateString()}</span>
                  </div>
                  {r.title && <div className="text-sm font-medium text-gray-900 mb-1">{r.title}</div>}
                  <p className="text-sm text-gray-700">{r.message}</p>
                  <div className="flex gap-2 mt-2 flex-wrap">
                    {r.value && <span className="text-xs px-2 py-0.5 bg-amber-100 text-amber-700 rounded-full">{r.value}</span>}
                    {r.recognition_type === 'streak' && <span className="text-xs px-2 py-0.5 bg-orange-100 text-orange-700 rounded-full flex items-center gap-1"><Flame className="w-3 h-3" /> streak</span>}
                    {r.ai_generated && <span className="text-xs px-2 py-0.5 bg-purple-100 text-purple-700 rounded-full">auto</span>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div>
          <h2 className="text-sm font-semibold text-gray-700 mb-3 flex items-center gap-2"><Flame className="w-4 h-4 text-orange-500" /> Streaks</h2>
          <select value={streakType} onChange={(e) => setStreakType(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm mb-3">
            {STREAK_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
          </select>
          {streaks.length === 0 ? (
            <div className="text-center py-8 text-gray-500 text-sm">No streaks yet.</div>
          ) : (
            <div className="space-y-2">
              {streaks.map((s, i) => (
                <div key={s.id} className="bg-white border border-gray-200 rounded-lg p-3 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-xl font-bold text-gray-400 w-6">{i + 1}</span>
                    <div>
                      <div className="text-sm font-medium">{s.employee_name}</div>
                      <div className="text-xs text-gray-500">Best: {s.longest_days}d</div>
                    </div>
                  </div>
                  <div className="text-xl font-bold text-orange-500 flex items-center gap-1">
                    <Flame className="w-4 h-4" /> {s.current_days}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {showGive && <GiveKudosModal employees={employees} onClose={() => setShowGive(false)} onSent={() => { setShowGive(false); refresh(); }} />}
    </div>
  );
}

function GiveKudosModal({ employees, onClose, onSent }: { employees: Employee[]; onClose: () => void; onSent: () => void }) {
  const [form, setForm] = useState({
    to_employee_id: employees[0]?.id ?? 0,
    title: '',
    message: '',
    value: '',
  });
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    await fetch('/api/workforce/recognition', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(form),
    });
    setSaving(false);
    onSent();
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg max-w-md w-full">
        <div className="flex justify-between items-center p-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold flex items-center gap-2"><Heart className="w-5 h-5 text-pink-500" /> Give Kudos</h2>
          <button onClick={onClose}><X className="w-5 h-5 text-gray-400" /></button>
        </div>
        <form onSubmit={submit} className="p-4 space-y-3">
          <label className="text-sm block">
            <span className="text-gray-600 block mb-1">To</span>
            <select value={form.to_employee_id} onChange={(e) => setForm({ ...form, to_employee_id: Number(e.target.value) })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" required>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.first_name} {e.last_name}</option>)}
            </select>
          </label>
          <label className="text-sm block">
            <span className="text-gray-600 block mb-1">Title (optional)</span>
            <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" />
          </label>
          <label className="text-sm block">
            <span className="text-gray-600 block mb-1">Message</span>
            <textarea value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} rows={3} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" required />
          </label>
          <label className="text-sm block">
            <span className="text-gray-600 block mb-1">Company value tag (optional)</span>
            <input value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} placeholder="safety_first, team_player..." className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" />
          </label>
          <div className="flex gap-2 justify-end pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-lg">Cancel</button>
            <button type="submit" disabled={saving} className="px-4 py-2 bg-pink-500 text-white text-sm rounded-lg hover:bg-pink-600 disabled:opacity-50">
              {saving ? 'Sending...' : 'Send'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
