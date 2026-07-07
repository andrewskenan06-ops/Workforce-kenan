'use client';

import { useEffect, useState } from 'react';
import { RefreshCw, TrendingUp, TrendingDown, Search, MousePointerClick, Eye, Target, Monitor, Smartphone, Tablet } from 'lucide-react';
import {
  AreaChart, Area, LineChart, Line,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend
} from 'recharts';
import { format, parseISO } from 'date-fns';

// ============ HELPERS ============
function pctChange(current: number, previous: number) {
  if (!previous || previous === 0) return 0;
  return ((current - previous) / previous) * 100;
}

function fmtNum(n: number) {
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return (n ?? 0).toFixed(0);
}

const CATEGORY_LABELS: Record<number, { label: string; color: string; bar: string }> = {
  1: { label: 'Brand', color: 'bg-purple-100 text-purple-700', bar: '#8b5cf6' },
  2: { label: 'Transactional', color: 'bg-emerald-100 text-emerald-700', bar: '#10b981' },
  3: { label: 'Informational', color: 'bg-blue-100 text-blue-700', bar: '#3b82f6' },
};

const PRODUCT_LABELS: Record<number, string> = {
  1: 'Sand & Gravel', 2: 'Mulch & Pine Straw', 3: 'Soil',
  4: 'Stone', 5: 'Pavers & Retaining Wall', 6: 'Mortar, Drainage & Other',
};

// ============ KPI CARD ============
function KPICard({ title, value, previous, isPercent = false, invertColors = false, icon: Icon, suffix = '' }: {
  title: string; value: number; previous?: number; isPercent?: boolean;
  invertColors?: boolean; icon?: any; suffix?: string;
}) {
  const change = previous !== undefined ? pctChange(value, previous) : 0;
  const isPositive = invertColors ? change < 0 : change > 0;
  const isNegative = invertColors ? change > 0 : change < 0;
  const display = isPercent ? `${Number(value).toFixed(2)}%` : fmtNum(Number(value));
  const prevDisplay = isPercent ? `${Number(previous).toFixed(2)}%` : fmtNum(Number(previous ?? 0));

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4 hover:shadow-sm transition-shadow">
      <div className="flex items-start justify-between">
        <div className="flex-1">
          <p className="text-gray-500 text-xs font-medium uppercase tracking-wide flex items-center gap-1.5">
            {Icon && <Icon className="w-3.5 h-3.5" />}{title}
          </p>
          <p className="text-2xl font-bold text-cls-navy mt-1">{display}{suffix}</p>
        </div>
        {previous !== undefined && change !== 0 && (
          <div className={`flex items-center gap-1 text-sm font-medium ${isPositive ? 'text-emerald-600' : isNegative ? 'text-red-600' : 'text-gray-400'}`}>
            {change > 0 ? <TrendingUp className="w-4 h-4" /> : <TrendingDown className="w-4 h-4" />}
            {Math.abs(change).toFixed(1)}%
          </div>
        )}
      </div>
      {previous !== undefined && (
        <p className="text-gray-400 text-xs mt-1">vs {prevDisplay} prior period</p>
      )}
    </div>
  );
}

// ============ CHARTS ============
function ClicksTrendChart({ data }: { data: any[] }) {
  const chartData = data.map(d => ({
    date: format(parseISO(d.date), 'MMM d'),
    clicks: Number(d.clicks) || 0,
    impressions: Number(d.impressions) || 0,
  }));

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4">
      <h3 className="text-gray-600 text-sm font-medium mb-4">Daily Clicks & Impressions</h3>
      <ResponsiveContainer width="100%" height={280}>
        <AreaChart data={chartData}>
          <defs>
            <linearGradient id="clicksGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#10b981" stopOpacity={0.3} /><stop offset="95%" stopColor="#10b981" stopOpacity={0} />
            </linearGradient>
            <linearGradient id="imprGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.2} /><stop offset="95%" stopColor="#3b82f6" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
          <XAxis dataKey="date" tick={{ fill: '#6b7280', fontSize: 11 }} tickLine={false} axisLine={false} />
          <YAxis yAxisId="left" tick={{ fill: '#6b7280', fontSize: 11 }} tickLine={false} axisLine={false} />
          <YAxis yAxisId="right" orientation="right" tick={{ fill: '#6b7280', fontSize: 11 }} tickLine={false} axisLine={false} tickFormatter={v => fmtNum(v)} />
          <Tooltip contentStyle={{ backgroundColor: '#fff', border: '1px solid #e5e7eb', borderRadius: '8px', fontSize: '12px' }} />
          <Legend wrapperStyle={{ fontSize: '12px' }} />
          <Area yAxisId="right" type="monotone" dataKey="impressions" name="Impressions" stroke="#3b82f6" fill="url(#imprGrad)" strokeWidth={1.5} />
          <Area yAxisId="left" type="monotone" dataKey="clicks" name="Clicks" stroke="#10b981" fill="url(#clicksGrad)" strokeWidth={2} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

function PositionChart({ data }: { data: any[] }) {
  const chartData = data.map(d => ({
    date: format(parseISO(d.date), 'MMM d'),
    position: Number(d.position) || 0,
  }));

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4">
      <h3 className="text-gray-600 text-sm font-medium mb-1">Avg. Position Trend</h3>
      <p className="text-xs text-gray-400 mb-4">lower = better</p>
      <ResponsiveContainer width="100%" height={200}>
        <LineChart data={chartData}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
          <XAxis dataKey="date" tick={{ fill: '#6b7280', fontSize: 11 }} tickLine={false} axisLine={false} />
          <YAxis reversed tick={{ fill: '#6b7280', fontSize: 11 }} tickLine={false} axisLine={false} domain={['dataMin - 2', 'dataMax + 2']} />
          <Tooltip contentStyle={{ backgroundColor: '#fff', border: '1px solid #e5e7eb', borderRadius: '8px', fontSize: '12px' }}
            formatter={(v: number) => [`${Number(v).toFixed(1)}`, 'Position']} />
          <Line type="monotone" dataKey="position" name="Avg Position" stroke="#f59e0b" strokeWidth={2} dot={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

// ============ DEVICE BREAKDOWN ============
function DeviceBreakdown({ devices }: { devices: any }) {
  const d = devices || {};
  const desktop = Number(d.desktop) || 0;
  const mobile = Number(d.mobile) || 0;
  const tablet = Number(d.tablet) || 0;
  const total = desktop + mobile + tablet;

  const items = [
    { label: 'Desktop', value: desktop, icon: Monitor, color: '#4285f4' },
    { label: 'Mobile', value: mobile, icon: Smartphone, color: '#10b981' },
    { label: 'Tablet', value: tablet, icon: Tablet, color: '#f59e0b' },
  ];

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4">
      <h3 className="text-gray-700 font-semibold mb-4">Clicks by Device</h3>
      <div className="space-y-3">
        {items.map((item) => {
          const DevIcon = item.icon;
          const share = total > 0 ? (item.value / total) * 100 : 0;
          return (
            <div key={item.label}>
              <div className="flex items-center justify-between text-sm mb-1">
                <span className="flex items-center gap-2 text-gray-600">
                  <DevIcon className="w-4 h-4" style={{ color: item.color }} />{item.label}
                </span>
                <span className="font-medium text-gray-800">
                  {fmtNum(item.value)} <span className="text-gray-400 font-normal">({share.toFixed(0)}%)</span>
                </span>
              </div>
              <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                <div className="h-full rounded-full transition-all" style={{ width: `${share}%`, backgroundColor: item.color }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ============ INTENT BREAKDOWN ============
function IntentBreakdown({ categories }: { categories: any[] }) {
  const total = categories.reduce((sum: number, c: any) => sum + Number(c.total_clicks), 0);

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4">
      <h3 className="text-gray-700 font-semibold mb-4">Clicks by Query Intent</h3>
      <div className="space-y-3">
        {categories.map((cat: any) => {
          const meta = CATEGORY_LABELS[cat.query_category] || { label: 'Other', color: 'bg-gray-100 text-gray-600', bar: '#9ca3af' };
          const share = total > 0 ? (Number(cat.total_clicks) / total) * 100 : 0;
          return (
            <div key={cat.query_category}>
              <div className="flex items-center justify-between text-sm mb-1">
                <span className={`px-2 py-0.5 rounded text-xs font-medium ${meta.color}`}>{meta.label}</span>
                <span className="font-medium text-gray-800">
                  {fmtNum(Number(cat.total_clicks))} <span className="text-gray-400 font-normal">({share.toFixed(0)}%)</span>
                </span>
              </div>
              <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                <div className="h-full rounded-full transition-all" style={{ width: `${share}%`, backgroundColor: meta.bar }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ============ QUERIES TABLE ============
function QueriesTable({ queries, loading }: { queries: any[]; loading: boolean }) {
  const [filter, setFilter] = useState<number | null>(null);
  const filtered = filter !== null ? queries.filter(q => q.query_category === filter) : queries;

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4">
      <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
        <h3 className="text-gray-700 font-semibold">Top Search Queries</h3>
        <div className="flex gap-1">
          <button onClick={() => setFilter(null)}
            className={`px-2.5 py-1 text-xs rounded-md transition-colors ${filter === null ? 'bg-cls-navy text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
            All
          </button>
          {Object.entries(CATEGORY_LABELS).map(([key, meta]) => (
            <button key={key} onClick={() => setFilter(Number(key))}
              className={`px-2.5 py-1 text-xs rounded-md transition-colors ${filter === Number(key) ? 'bg-cls-navy text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
              {meta.label}
            </button>
          ))}
        </div>
      </div>
      {loading ? (
        <div className="flex items-center gap-2 text-gray-500 text-sm py-8 justify-center">
          <RefreshCw className="w-4 h-4 animate-spin" /> Loading queries...
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200">
                <th className="text-left py-2 px-2 text-gray-500 font-medium text-xs">#</th>
                <th className="text-left py-2 px-2 text-gray-500 font-medium text-xs">Query</th>
                <th className="text-left py-2 px-2 text-gray-500 font-medium text-xs">Intent</th>
                <th className="text-left py-2 px-2 text-gray-500 font-medium text-xs">Product</th>
                <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Clicks</th>
                <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Impressions</th>
                <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">CTR</th>
              </tr>
            </thead>
            <tbody>
              {filtered.slice(0, 100).map((row: any, i: number) => {
                const catMeta = CATEGORY_LABELS[row.query_category];
                const prodLabel = PRODUCT_LABELS[row.product_category];
                return (
                  <tr key={i} className="border-b border-gray-100 hover:bg-gray-50">
                    <td className="py-2 px-2 text-gray-400 text-xs">{i + 1}</td>
                    <td className="py-2 px-2 text-gray-900 max-w-[220px] truncate">{row.query_text}</td>
                    <td className="py-2 px-2">
                      {catMeta
                        ? <span className={`px-1.5 py-0.5 rounded text-xs ${catMeta.color}`}>{catMeta.label}</span>
                        : <span className="text-gray-400 text-xs">—</span>}
                    </td>
                    <td className="py-2 px-2 text-gray-500 text-xs">{prodLabel || '—'}</td>
                    <td className="text-right py-2 px-2 text-emerald-600 font-medium">{Number(row.total_clicks).toLocaleString()}</td>
                    <td className="text-right py-2 px-2 text-gray-600">{Number(row.total_impressions).toLocaleString()}</td>
                    <td className="text-right py-2 px-2 text-gray-600">{Number(row.ctr).toFixed(1)}%</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {filtered.length === 0 && <p className="text-center text-gray-400 text-sm py-6">No queries found.</p>}
        </div>
      )}
    </div>
  );
}

// ============ PAGES TABLE ============
function PagesTable({ pages, loading }: { pages: any[]; loading: boolean }) {
  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4">
      <h3 className="text-gray-700 font-semibold mb-4">Top Landing Pages</h3>
      {loading ? (
        <div className="flex items-center gap-2 text-gray-500 text-sm py-8 justify-center">
          <RefreshCw className="w-4 h-4 animate-spin" /> Loading pages...
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200">
                <th className="text-left py-2 px-2 text-gray-500 font-medium text-xs">#</th>
                <th className="text-left py-2 px-2 text-gray-500 font-medium text-xs">Page</th>
                <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Clicks</th>
                <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Impressions</th>
                <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">CTR</th>
                <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Position</th>
              </tr>
            </thead>
            <tbody>
              {pages.map((row: any, i: number) => {
                const urlPath = (row.landing_page || '').replace('https://cumminlandscapesupply.com', '') || '/';
                const pos = Number(row.avg_position);
                return (
                  <tr key={i} className="border-b border-gray-100 hover:bg-gray-50">
                    <td className="py-2 px-2 text-gray-400 text-xs">{i + 1}</td>
                    <td className="py-2 px-2 text-gray-900 text-xs max-w-[300px] truncate" title={row.landing_page}>{urlPath}</td>
                    <td className="text-right py-2 px-2 text-emerald-600 font-medium">{Number(row.total_clicks).toLocaleString()}</td>
                    <td className="text-right py-2 px-2 text-gray-600">{Number(row.total_impressions).toLocaleString()}</td>
                    <td className="text-right py-2 px-2 text-gray-600">{Number(row.ctr).toFixed(1)}%</td>
                    <td className={`text-right py-2 px-2 font-medium ${pos <= 10 ? 'text-emerald-600' : pos <= 20 ? 'text-yellow-600' : 'text-gray-500'}`}>
                      #{pos.toFixed(0)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ============ MAIN PAGE ============
export default function SEOPage() {
  const [summary, setSummary] = useState<any>(null);
  const [queries, setQueries] = useState<any[]>([]);
  const [pages, setPages] = useState<any[]>([]);
  const [days, setDays] = useState(30);
  const [activeTab, setActiveTab] = useState<'overview' | 'queries' | 'pages'>('overview');
  const [loading, setLoading] = useState(true);
  const [tabLoading, setTabLoading] = useState(false);

  const fetchSummary = async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/metrics/seo?days=${days}&type=summary`);
      const data = await res.json();
      if (data.success) setSummary(data);
    } finally {
      setLoading(false);
    }
  };

  const fetchQueries = async () => {
    setTabLoading(true);
    try {
      const res = await fetch(`/api/metrics/seo?days=${days}&type=queries`);
      const data = await res.json();
      if (data.success) setQueries(data.queries);
    } finally {
      setTabLoading(false);
    }
  };

  const fetchPages = async () => {
    setTabLoading(true);
    try {
      const res = await fetch(`/api/metrics/seo?days=${days}&type=pages`);
      const data = await res.json();
      if (data.success) setPages(data.pages);
    } finally {
      setTabLoading(false);
    }
  };

  useEffect(() => {
    fetchSummary();
    setQueries([]);
    setPages([]);
  }, [days]);

  useEffect(() => {
    if (activeTab === 'queries' && queries.length === 0) fetchQueries();
    if (activeTab === 'pages' && pages.length === 0) fetchPages();
  }, [activeTab]);

  const cur = summary?.current || {};
  const prev = summary?.previous || {};

  if (loading && !summary) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="flex items-center gap-3 text-gray-500">
          <RefreshCw className="w-5 h-5 animate-spin" />
          <span>Loading SEO data...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-cls-navy">SEO Intelligence</h1>
          <p className="text-gray-600">Google Search Console — organic search performance</p>
        </div>
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-1 bg-gray-100 rounded-lg p-1">
            {[7, 14, 30, 90].map((d) => (
              <button key={d} onClick={() => setDays(d)}
                className={`px-3 py-1.5 text-sm rounded-md transition-colors ${days === d ? 'bg-cls-navy text-white' : 'text-gray-600 hover:text-gray-900'}`}>
                {d}d
              </button>
            ))}
          </div>
          <button onClick={fetchSummary} className="p-2 text-gray-500 hover:text-gray-700" disabled={loading}>
            <RefreshCw className={`w-5 h-5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <KPICard title="Organic Clicks" value={Number(cur.clicks)} previous={Number(prev.clicks)} icon={MousePointerClick} />
        <KPICard title="Impressions" value={Number(cur.impressions)} previous={Number(prev.impressions)} icon={Eye} />
        <KPICard title="Click-Through Rate" value={Number(cur.ctr)} previous={Number(prev.ctr)} isPercent icon={Target} />
        <KPICard title="Avg. Position" value={Number(cur.avg_position)} previous={Number(prev.avg_position)} icon={Search} invertColors />
      </div>

      {/* Tabs */}
      <div className="flex gap-1 border-b border-gray-200">
        {(['overview', 'queries', 'pages'] as const).map((tab) => (
          <button key={tab} onClick={() => setActiveTab(tab)}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${activeTab === tab ? 'border-cls-navy text-cls-navy' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>
            {tab === 'overview' ? '📊 Overview' : tab === 'queries' ? '🔍 Queries' : '📄 Pages'}
          </button>
        ))}
      </div>

      {/* Overview */}
      {activeTab === 'overview' && summary && (
        <div className="space-y-6">
          <ClicksTrendChart data={summary.daily || []} />
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2">
              <PositionChart data={summary.daily || []} />
            </div>
            <div className="space-y-4">
              <DeviceBreakdown devices={summary.devices} />
              {summary.categories?.length > 0 && <IntentBreakdown categories={summary.categories} />}
            </div>
          </div>
        </div>
      )}

      {/* Queries */}
      {activeTab === 'queries' && (
        <QueriesTable queries={queries} loading={tabLoading && queries.length === 0} />
      )}

      {/* Pages */}
      {activeTab === 'pages' && (
        <PagesTable pages={pages} loading={tabLoading && pages.length === 0} />
      )}
    </div>
  );
}
