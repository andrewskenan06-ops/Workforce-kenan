'use client';

// Logistics Bridge — trigger pulls from the legacy WEBSITE_DATABASE_URL
// and see recent run history.

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Play, CheckCircle, AlertCircle, Loader2, Truck, MapPin, Calendar, Map as MapIcon, Package } from 'lucide-react';

interface SyncRun {
  id: number;
  run_started_at: string;
  run_completed_at: string | null;
  entities_requested: string[];
  truck_types_pulled: number;
  truck_types_created: number;
  truck_types_updated: number;
  trucks_pulled: number;
  trucks_created: number;
  trucks_updated: number;
  zones_pulled: number;
  zones_created: number;
  zones_updated: number;
  shifts_pulled: number;
  shifts_created: number;
  shifts_updated: number;
  routes_pulled: number;
  routes_created: number;
  routes_updated: number;
  stops_pulled: number;
  stops_created: number;
  stops_updated: number;
  failed_count: number;
  status: string;
  error: string | null;
  triggered_by: string | null;
}

const ENTITIES = [
  { key: 'truck_types', label: 'Truck types', icon: Truck },
  { key: 'trucks',      label: 'Trucks',      icon: Truck },
  { key: 'zones',       label: 'Shipping zones', icon: MapPin },
  { key: 'shifts',      label: 'Truck shifts',   icon: Calendar },
  { key: 'routes',      label: 'Routes',         icon: MapIcon },
  { key: 'stops',       label: 'Delivery stops', icon: Package },
];

const STATUS_STYLES: Record<string, string> = {
  running:                 'bg-amber-100 text-amber-700',
  completed:               'bg-emerald-100 text-emerald-700',
  completed_with_errors:   'bg-yellow-100 text-yellow-800',
  failed:                  'bg-red-100 text-red-700',
};

const formatDate = (d: string | null) =>
  d ? new Date(d).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';

const durationMs = (r: SyncRun): string => {
  if (!r.run_completed_at) return '—';
  const ms = new Date(r.run_completed_at).getTime() - new Date(r.run_started_at).getTime();
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
};

export default function LogisticsBridgePage() {
  const [runs, setRuns] = useState<SyncRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);
  const [windowDays, setWindowDays] = useState(30);
  const [selectedEntities, setSelectedEntities] = useState<string[]>([]);

  const fetchRuns = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/erp/logistics/bridge?limit=20');
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to load runs');
      }
      const data = await res.json();
      setRuns(data.runs ?? []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load runs');
    }
    setLoading(false);
  }, []);

  useEffect(() => { fetchRuns(); }, [fetchRuns]);

  async function handleRun() {
    setRunning(true);
    setError('');
    try {
      const body: { entities?: string[]; stops_window_days: number } = {
        stops_window_days: windowDays,
      };
      if (selectedEntities.length > 0) body.entities = selectedEntities;
      const res = await fetch('/api/erp/logistics/bridge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Bridge pull failed');
      }
      await fetchRuns();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Bridge pull failed');
    }
    setRunning(false);
  }

  function toggleEntity(key: string) {
    setSelectedEntities((cur) =>
      cur.includes(key) ? cur.filter((x) => x !== key) : [...cur, key]
    );
  }

  const lastRun = runs[0];

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
          <RefreshCw className="w-6 h-6 text-cyan-600" />
          Logistics Bridge
        </h1>
        <p className="text-sm text-gray-500 mt-1">
          Pull trucks, zones, shifts, routes, and delivery stops from the legacy cumminlandscape.com database into the new ERP.
          Runs are idempotent — re-running updates existing rows in place.
        </p>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-700 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" /><span>{error}</span>
        </div>
      )}

      {/* Trigger card */}
      <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
        <h2 className="text-lg font-semibold text-gray-900 mb-4">Run bridge pull</h2>

        <div className="mb-4">
          <label className="block text-xs font-semibold text-gray-600 mb-2 uppercase tracking-wide">Entities (empty = all)</label>
          <div className="flex flex-wrap gap-2">
            {ENTITIES.map((e) => {
              const Icon = e.icon;
              const isOn = selectedEntities.includes(e.key);
              return (
                <button
                  key={e.key}
                  onClick={() => toggleEntity(e.key)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition ${
                    isOn
                      ? 'bg-cyan-50 text-cyan-700 border-cyan-300'
                      : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {e.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-end gap-4">
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">
              Delivery stops window (days)
            </label>
            <input
              type="number" min="1" max="365" value={windowDays}
              onChange={(e) => setWindowDays(parseInt(e.target.value, 10) || 30)}
              className="w-28 px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-cyan-500/20 focus:border-cyan-400"
            />
            <p className="text-[10px] text-gray-400 mt-1">How many days forward + back to mirror.</p>
          </div>
          <button
            onClick={handleRun}
            disabled={running}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-cyan-600 text-white text-sm font-semibold shadow-sm hover:bg-cyan-700 disabled:bg-cyan-300"
          >
            {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
            {running ? 'Pulling…' : 'Run bridge'}
          </button>
          <button
            onClick={fetchRuns}
            disabled={running}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm text-gray-600 hover:bg-gray-100 disabled:opacity-50"
          >
            <RefreshCw className="w-4 h-4" /> Refresh
          </button>
        </div>
      </div>

      {/* Last run summary */}
      {lastRun && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {ENTITIES.map((e) => {
            const key = e.key as 'truck_types' | 'trucks' | 'zones' | 'shifts' | 'routes' | 'stops';
            const pulled = lastRun[`${key}_pulled` as keyof SyncRun] as number;
            const created = lastRun[`${key}_created` as keyof SyncRun] as number;
            const updated = lastRun[`${key}_updated` as keyof SyncRun] as number;
            const Icon = e.icon;
            return (
              <div key={e.key} className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm">
                <div className="flex items-center gap-2 text-xs text-gray-500 uppercase tracking-wide">
                  <Icon className="w-3.5 h-3.5 text-cyan-600" />
                  {e.label}
                </div>
                <div className="text-xl font-bold text-gray-900 mt-1">{pulled}</div>
                <div className="text-[10px] text-gray-500 mt-0.5">
                  <span className="text-emerald-600">+{created}</span>
                  {' / '}
                  <span className="text-blue-600">~{updated}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Run history */}
      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-100">
          <h3 className="text-sm font-semibold text-gray-700">Run history</h3>
        </div>
        {loading ? (
          <div className="p-12 text-center text-gray-400 text-sm">Loading…</div>
        ) : runs.length === 0 ? (
          <div className="p-12 text-center text-gray-400 text-sm">No bridge runs yet.</div>
        ) : (
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Started</th>
                <th className="px-4 py-3 text-left font-semibold">Duration</th>
                <th className="px-4 py-3 text-left font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Stops</th>
                <th className="px-4 py-3 text-right font-semibold">Routes</th>
                <th className="px-4 py-3 text-right font-semibold">Shifts</th>
                <th className="px-4 py-3 text-right font-semibold">Trucks</th>
                <th className="px-4 py-3 text-right font-semibold">Zones</th>
                <th className="px-4 py-3 text-right font-semibold">Errors</th>
                <th className="px-4 py-3 text-left font-semibold">By</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {runs.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-3 text-xs text-gray-600">{formatDate(r.run_started_at)}</td>
                  <td className="px-4 py-3 text-xs font-mono text-gray-500">{durationMs(r)}</td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${STATUS_STYLES[r.status] ?? 'bg-gray-100 text-gray-700'}`}>
                      {r.status === 'completed' && <CheckCircle className="w-3 h-3" />}
                      {r.status === 'failed' && <AlertCircle className="w-3 h-3" />}
                      {r.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right text-xs font-mono">{r.stops_pulled}</td>
                  <td className="px-4 py-3 text-right text-xs font-mono">{r.routes_pulled}</td>
                  <td className="px-4 py-3 text-right text-xs font-mono">{r.shifts_pulled}</td>
                  <td className="px-4 py-3 text-right text-xs font-mono">{r.trucks_pulled}</td>
                  <td className="px-4 py-3 text-right text-xs font-mono">{r.zones_pulled}</td>
                  <td className={`px-4 py-3 text-right text-xs font-mono ${r.failed_count > 0 ? 'text-red-600 font-semibold' : 'text-gray-400'}`}>
                    {r.failed_count}
                  </td>
                  <td className="px-4 py-3 text-xs text-gray-500">{r.triggered_by ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
