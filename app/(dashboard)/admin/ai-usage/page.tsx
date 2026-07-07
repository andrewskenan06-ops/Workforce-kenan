'use client';

// AI Usage — per-tenant Anthropic spend dashboard.
// Pulls from /api/admin/ai-usage and renders summary tiles, by-feature and
// by-model breakdowns, a daily timeline, and the most recent calls.

import { useEffect, useState, useCallback } from 'react';
import { Sparkles, RefreshCw, AlertCircle, Clock, Zap } from 'lucide-react';

interface Summary {
  calls: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  cost_usd: number;
  errors: number;
}

interface DayRow {
  day: string;
  calls: number;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
}

interface BucketRow {
  bucket: string;
  calls: number;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
}

interface RecentRow {
  id: number;
  created_at: string;
  feature: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  duration_ms: number | null;
  status: string;
  error: string | null;
}

interface ApiPayload {
  tenant: { id: string; name: string };
  window: { days: number; since: string };
  summary: Summary;
  monthToDate: { cost_usd: number; calls: number };
  byDay: DayRow[];
  byFeature: BucketRow[];
  byModel: BucketRow[];
  recent: RecentRow[];
}

const fmtMoney = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(n);

const fmtMoneyShort = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);

const fmtInt = (n: number) => new Intl.NumberFormat('en-US').format(n);

const fmtCompact = (n: number) => {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(1) + 'K';
  return String(n);
};

export default function AiUsagePage() {
  const [data, setData] = useState<ApiPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [days, setDays] = useState(30);

  const load = useCallback(async (windowDays: number) => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/admin/ai-usage?days=${windowDays}`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        if (res.status === 401) setError('You need to sign in.');
        else if (res.status === 403) setError('Owners only.');
        else setError(body.error || 'Failed to load usage data');
        setData(null);
      } else {
        setData(await res.json());
      }
    } catch {
      setError('Network error loading usage data');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load(days);
  }, [load, days]);

  const maxDayCost = data ? Math.max(1, ...data.byDay.map((d) => d.cost_usd)) : 1;
  const maxFeatureCost = data ? Math.max(1, ...data.byFeature.map((f) => f.cost_usd)) : 1;
  const maxModelCost = data ? Math.max(1, ...data.byModel.map((m) => m.cost_usd)) : 1;

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
            <div className="w-10 h-10 bg-indigo-100 rounded-xl flex items-center justify-center">
              <Sparkles className="w-5 h-5 text-indigo-600" />
            </div>
            AI Usage
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            Anthropic API spend for {data?.tenant.name ?? 'this tenant'} — token counts and computed cost per feature.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={days}
            onChange={(e) => setDays(parseInt(e.target.value, 10))}
            className="px-3 py-2 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400"
          >
            <option value={1}>Last 24 hours</option>
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
            <option value={365}>Last 12 months</option>
          </select>
          <button
            onClick={() => load(days)}
            className="p-2 text-gray-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-xl transition-colors"
            title="Refresh"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Errors */}
      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          {error}
        </div>
      )}

      {loading && !data && (
        <div className="bg-white border border-gray-200 rounded-2xl p-16 text-center text-gray-400 flex flex-col items-center gap-3">
          <RefreshCw className="w-6 h-6 animate-spin" />
          <span className="text-sm">Loading usage…</span>
        </div>
      )}

      {data && (
        <>
          {/* Summary tiles */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Tile
              label={`Cost · last ${days}d`}
              value={fmtMoneyShort(data.summary.cost_usd)}
              sub={`${fmtInt(data.summary.calls)} calls`}
              accent="indigo"
            />
            <Tile
              label="Cost · month to date"
              value={fmtMoneyShort(data.monthToDate.cost_usd)}
              sub={`${fmtInt(data.monthToDate.calls)} calls`}
              accent="emerald"
            />
            <Tile
              label="Tokens in"
              value={fmtCompact(data.summary.input_tokens)}
              sub={`${fmtCompact(data.summary.cache_read_tokens)} cached read`}
              accent="sky"
            />
            <Tile
              label="Tokens out"
              value={fmtCompact(data.summary.output_tokens)}
              sub={data.summary.errors > 0 ? `${data.summary.errors} errors` : 'no errors'}
              accent={data.summary.errors > 0 ? 'rose' : 'gray'}
            />
          </div>

          {/* Daily timeline */}
          <Section title="Daily spend" subtitle={`${data.byDay.length} days with activity`}>
            {data.byDay.length === 0 ? (
              <Empty message="No calls in this window yet." />
            ) : (
              <div className="space-y-1.5">
                {data.byDay.map((d) => (
                  <div key={d.day} className="flex items-center gap-3 text-sm">
                    <span className="w-24 text-xs text-gray-500 font-mono">{d.day}</span>
                    <div className="flex-1 h-6 bg-gray-100 rounded-md overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-indigo-400 to-indigo-600 rounded-md"
                        style={{ width: `${(d.cost_usd / maxDayCost) * 100}%` }}
                      />
                    </div>
                    <span className="w-24 text-right font-mono text-gray-700">{fmtMoney(d.cost_usd)}</span>
                    <span className="w-16 text-right text-xs text-gray-400">{fmtInt(d.calls)} calls</span>
                  </div>
                ))}
              </div>
            )}
          </Section>

          {/* By feature + by model side by side */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Section title="By feature" subtitle="Where the spend is going">
              {data.byFeature.length === 0 ? (
                <Empty message="No features have logged usage yet." />
              ) : (
                <BucketList rows={data.byFeature} max={maxFeatureCost} />
              )}
            </Section>
            <Section title="By model" subtitle="Which Claude is doing the work">
              {data.byModel.length === 0 ? (
                <Empty message="No models have logged usage yet." />
              ) : (
                <BucketList rows={data.byModel} max={maxModelCost} />
              )}
            </Section>
          </div>

          {/* Recent calls */}
          <Section title="Recent calls" subtitle="Last 50">
            {data.recent.length === 0 ? (
              <Empty message="No calls yet." />
            ) : (
              <div className="overflow-x-auto -mx-6">
                <table className="min-w-full text-sm">
                  <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
                    <tr>
                      <th className="px-4 py-2 text-left font-semibold">When</th>
                      <th className="px-4 py-2 text-left font-semibold">Feature</th>
                      <th className="px-4 py-2 text-left font-semibold">Model</th>
                      <th className="px-4 py-2 text-right font-semibold">In</th>
                      <th className="px-4 py-2 text-right font-semibold">Out</th>
                      <th className="px-4 py-2 text-right font-semibold">Cost</th>
                      <th className="px-4 py-2 text-right font-semibold">ms</th>
                      <th className="px-4 py-2 text-left font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {data.recent.map((r) => (
                      <tr key={r.id} className={r.status === 'error' ? 'bg-red-50/40' : ''}>
                        <td className="px-4 py-2 text-xs text-gray-500 whitespace-nowrap">
                          {new Date(r.created_at).toLocaleString()}
                        </td>
                        <td className="px-4 py-2 font-medium text-gray-900">{r.feature}</td>
                        <td className="px-4 py-2 font-mono text-xs text-gray-600">{r.model}</td>
                        <td className="px-4 py-2 text-right font-mono text-xs text-gray-700">
                          {fmtInt(r.input_tokens)}
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-xs text-gray-700">
                          {fmtInt(r.output_tokens)}
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-xs text-gray-900">
                          {fmtMoney(r.cost_usd)}
                        </td>
                        <td className="px-4 py-2 text-right text-xs text-gray-500">
                          {r.duration_ms ?? '—'}
                        </td>
                        <td className="px-4 py-2">
                          {r.status === 'success' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-semibold">
                              <Zap className="w-3 h-3" /> ok
                            </span>
                          ) : (
                            <span
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-50 text-red-700 text-[10px] font-semibold"
                              title={r.error ?? ''}
                            >
                              <AlertCircle className="w-3 h-3" /> error
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </>
      )}
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────────
// Subcomponents
// ────────────────────────────────────────────────────────────────────────

const ACCENTS: Record<string, string> = {
  indigo: 'from-indigo-50 to-indigo-100/50 text-indigo-700',
  emerald: 'from-emerald-50 to-emerald-100/50 text-emerald-700',
  sky: 'from-sky-50 to-sky-100/50 text-sky-700',
  rose: 'from-rose-50 to-rose-100/50 text-rose-700',
  gray: 'from-gray-50 to-gray-100/50 text-gray-700',
};

function Tile({ label, value, sub, accent }: { label: string; value: string; sub: string; accent: string }) {
  return (
    <div className={`bg-gradient-to-br ${ACCENTS[accent] ?? ACCENTS.gray} border border-gray-200 rounded-2xl p-4 shadow-sm`}>
      <div className="text-[11px] uppercase tracking-wider font-semibold opacity-70">{label}</div>
      <div className="text-2xl font-bold mt-1.5">{value}</div>
      <div className="text-xs opacity-70 mt-1">{sub}</div>
    </div>
  );
}

function Section({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
      <div className="mb-4">
        <h2 className="text-sm font-semibold text-gray-900">{title}</h2>
        {subtitle && <p className="text-xs text-gray-500 mt-0.5">{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}

function Empty({ message }: { message: string }) {
  return (
    <div className="text-center text-sm text-gray-400 py-8 flex flex-col items-center gap-2">
      <Clock className="w-5 h-5 opacity-40" />
      {message}
    </div>
  );
}

function BucketList({ rows, max }: { rows: BucketRow[]; max: number }) {
  return (
    <div className="space-y-2">
      {rows.map((r) => (
        <div key={r.bucket} className="text-sm">
          <div className="flex items-center justify-between mb-1">
            <span className="font-medium text-gray-900 truncate pr-2">{r.bucket}</span>
            <span className="font-mono text-xs text-gray-700">{fmtMoney(r.cost_usd)}</span>
          </div>
          <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-indigo-400 to-indigo-600 rounded-full"
              style={{ width: `${(r.cost_usd / max) * 100}%` }}
            />
          </div>
          <div className="flex justify-between text-[11px] text-gray-400 mt-0.5 font-mono">
            <span>{fmtInt(r.calls)} calls</span>
            <span>
              in {fmtCompact(r.input_tokens)} · out {fmtCompact(r.output_tokens)}
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}
