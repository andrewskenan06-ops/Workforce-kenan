'use client';

// Ecommerce Bridge — run manual pulls, see recent run history.

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Globe, RefreshCw, Play, X, CheckCircle2, AlertTriangle, Loader2, ShoppingCart } from 'lucide-react';

interface RunRow {
  id: number;
  run_started_at: string;
  run_completed_at: string | null;
  since_timestamp: string | null;
  pulled_count: number;
  created_count: number;
  updated_count: number;
  skipped_count: number;
  failed_count: number;
  unresolved_items: number;
  status: string;
  error: string | null;
  triggered_by: string | null;
}

interface Summary {
  total_sos: number;
  from_ecommerce: number;
  last_synced: string | null;
}

const formatDateTime = (d: string | null) =>
  d ? new Date(d).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';

const formatDuration = (start: string, end: string | null) => {
  if (!end) return 'running…';
  const ms = new Date(end).getTime() - new Date(start).getTime();
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
};

export default function EcommerceBridgePage() {
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [running, setRunning] = useState(false);
  const [since, setSince] = useState('');
  const [limit, setLimit] = useState('100');

  const fetchRuns = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/erp/bridge/ecommerce/runs');
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) setError('You need to sign in.');
        else if (res.status === 403) setError('AR module is not enabled for your tenant.');
        else setError(data.error || 'Failed to load runs');
        setRuns([]);
      } else {
        const data = await res.json();
        setRuns(data.runs ?? []);
        setSummary(data.summary ?? null);
      }
    } catch {
      setError('Network error');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchRuns();
  }, [fetchRuns]);

  async function handleRunPull() {
    setError('');
    setSuccess('');
    setRunning(true);
    try {
      const body: { since?: string; limit?: number } = {};
      if (since.trim()) body.since = since.trim();
      const parsedLimit = parseInt(limit, 10);
      if (Number.isFinite(parsedLimit) && parsedLimit > 0) body.limit = parsedLimit;
      const res = await fetch('/api/erp/bridge/ecommerce/pull', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Pull failed');
      setSuccess(
        `Pull complete: ${data.pulled} pulled • ${data.created} created • ${data.updated} updated • ${data.failed} failed`
      );
      fetchRuns();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Pull failed');
    }
    setRunning(false);
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
            <div className="w-10 h-10 bg-blue-100 rounded-xl flex items-center justify-center">
              <Globe className="w-5 h-5 text-blue-600" />
            </div>
            Ecommerce Bridge
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            Pulls orders from the ecommerce Neon DB (<code className="text-xs bg-gray-100 px-1 py-0.5 rounded">WEBSITE_DATABASE_URL</code>)
            into the new ERP's sales_orders table. Idempotent: re-runs update in place.
          </p>
        </div>
        <Link href="/admin/sales-orders" className="px-3 py-2 text-sm text-violet-700 bg-violet-50 rounded-xl hover:bg-violet-100 flex items-center gap-2">
          <ShoppingCart className="w-4 h-4" /> View sales orders
        </Link>
      </div>

      {/* Summary cards */}
      {summary && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <SummaryCard label="Total SOs in ERP" value={String(summary.total_sos)} />
          <SummaryCard label="From ecommerce" value={String(summary.from_ecommerce)} highlight />
          <SummaryCard label="Last synced" value={formatDateTime(summary.last_synced)} />
        </div>
      )}

      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2"><AlertTriangle className="w-4 h-4" /> {error}</div>
          <button onClick={() => setError('')}><X className="w-4 h-4" /></button>
        </div>
      )}
      {success && (
        <div className="text-sm text-green-600 bg-green-50 border border-green-200 rounded-xl px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2"><CheckCircle2 className="w-4 h-4" /> {success}</div>
          <button onClick={() => setSuccess('')}><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* Pull controls */}
      <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
        <h3 className="text-sm font-semibold text-gray-700 mb-4">Trigger a pull</h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-4">
          <Field label="Since (ISO timestamp)">
            <input
              type="datetime-local" value={since}
              onChange={(e) => setSince(e.target.value)}
              placeholder="Leave blank for latest"
              className="w-full px-3 py-2 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
            />
            <p className="text-xs text-gray-400 mt-1">Only orders created after this time.</p>
          </Field>
          <Field label="Limit">
            <input
              type="number" value={limit}
              onChange={(e) => setLimit(e.target.value)}
              min="1" max="1000"
              className="w-full px-3 py-2 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
            />
            <p className="text-xs text-gray-400 mt-1">Max orders to pull this run (1–1000).</p>
          </Field>
          <div className="flex items-end pb-6">
            <button
              onClick={handleRunPull}
              disabled={running}
              className="px-5 py-2.5 text-sm text-white bg-blue-600 rounded-xl hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2 shadow-sm w-full justify-center"
            >
              {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
              {running ? 'Pulling…' : 'Run pull'}
            </button>
          </div>
        </div>
      </div>

      {/* Recent runs */}
      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-gray-700">Recent runs</h3>
          <button onClick={fetchRuns} className="p-1 text-gray-400 hover:text-gray-600" title="Refresh">
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
        {loading ? (
          <div className="p-12 text-center text-gray-400 flex flex-col items-center gap-2">
            <Loader2 className="w-6 h-6 animate-spin" />
            <span className="text-sm">Loading runs…</span>
          </div>
        ) : runs.length === 0 ? (
          <div className="p-12 text-center text-gray-400 text-sm">
            No runs yet. Click "Run pull" to pull the latest ecommerce orders.
          </div>
        ) : (
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
              <tr>
                <th className="px-4 py-2 text-left font-semibold">Started</th>
                <th className="px-4 py-2 text-left font-semibold">Duration</th>
                <th className="px-4 py-2 text-left font-semibold">Since</th>
                <th className="px-4 py-2 text-right font-semibold">Pulled</th>
                <th className="px-4 py-2 text-right font-semibold">Created</th>
                <th className="px-4 py-2 text-right font-semibold">Updated</th>
                <th className="px-4 py-2 text-right font-semibold">Skipped</th>
                <th className="px-4 py-2 text-right font-semibold">Failed</th>
                <th className="px-4 py-2 text-left font-semibold">Status</th>
                <th className="px-4 py-2 text-left font-semibold">By</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {runs.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-2 text-xs text-gray-500 whitespace-nowrap">{formatDateTime(r.run_started_at)}</td>
                  <td className="px-4 py-2 text-xs text-gray-500">{formatDuration(r.run_started_at, r.run_completed_at)}</td>
                  <td className="px-4 py-2 text-xs text-gray-400">{formatDateTime(r.since_timestamp)}</td>
                  <td className="px-4 py-2 text-right text-xs font-mono">{r.pulled_count}</td>
                  <td className="px-4 py-2 text-right text-xs font-mono text-emerald-700">{r.created_count}</td>
                  <td className="px-4 py-2 text-right text-xs font-mono text-blue-700">{r.updated_count}</td>
                  <td className="px-4 py-2 text-right text-xs font-mono text-gray-400">{r.skipped_count}</td>
                  <td className={`px-4 py-2 text-right text-xs font-mono ${r.failed_count > 0 ? 'text-red-600 font-semibold' : 'text-gray-400'}`}>
                    {r.failed_count}
                  </td>
                  <td className="px-4 py-2">
                    <StatusPill status={r.status} />
                    {r.error && <div className="text-[10px] text-red-500 mt-0.5 truncate max-w-[200px]" title={r.error}>{r.error}</div>}
                  </td>
                  <td className="px-4 py-2 text-xs text-gray-500">{r.triggered_by ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function SummaryCard({ label, value, highlight = false }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className={`bg-white border rounded-2xl p-4 ${highlight ? 'border-blue-300 shadow-sm' : 'border-gray-200'}`}>
      <div className="text-xs text-gray-500 uppercase tracking-wide">{label}</div>
      <div className={`text-xl font-bold mt-1 ${highlight ? 'text-blue-700' : 'text-gray-900'}`}>{value}</div>
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const styles: Record<string, string> = {
    success:                'bg-emerald-100 text-emerald-700',
    running:                'bg-blue-100 text-blue-700',
    completed_with_errors:  'bg-amber-100 text-amber-700',
    failed:                 'bg-red-100 text-red-700',
  };
  const cls = styles[status] ?? 'bg-gray-100 text-gray-700';
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold ${cls}`}>
      {status}
    </span>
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
