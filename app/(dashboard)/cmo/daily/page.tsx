'use client';

import { useEffect, useState } from 'react';
import {
  RefreshCw, Search, MousePointer, DollarSign, TrendingUp,
  TrendingDown, Globe, Target, Megaphone, ArrowUp, ArrowDown,
} from 'lucide-react';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, Legend,
} from 'recharts';

// ============ HELPERS ============
function fmtCurrency(n: number) {
  if (n >= 1000000) return `$${(n / 1000000).toFixed(2)}M`;
  if (n >= 1000)    return `$${(n / 1000).toFixed(1)}k`;
  return `$${(n ?? 0).toFixed(2)}`;
}
function fmtNum(n: number) {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return (n ?? 0).toFixed(0);
}
function fmtDate(d: string) {
  return new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

const DAYS_OPTIONS = [
  { label: '7d',  value: 7  },
  { label: '30d', value: 30 },
  { label: '90d', value: 90 },
];

const CATEGORY_LABELS: Record<number, { label: string; color: string; bg: string }> = {
  1: { label: 'Brand',         color: 'text-blue-700',    bg: 'bg-blue-100'   },
  2: { label: 'Transactional', color: 'text-emerald-700', bg: 'bg-emerald-100' },
  3: { label: 'Informational', color: 'text-purple-700',  bg: 'bg-purple-100'  },
};

// ============ STAT CARD ============
function pctDiff(current: number, previous: number) {
  if (!previous) return null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

function StatCard({ label, value, rawValue, previousValue, sub, icon: Icon, color = 'text-cls-navy' }: {
  label: string; value: string; rawValue?: number; previousValue?: number;
  sub?: string; icon?: any; color?: string;
}) {
  const diff = rawValue !== undefined && previousValue !== undefined ? pctDiff(rawValue, previousValue) : null;
  const positive = diff !== null && diff >= 0;

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4 hover:shadow-sm transition-shadow">
      <p className="text-gray-500 text-xs font-medium uppercase tracking-wide flex items-center gap-1.5">
        {Icon && <Icon className="w-3.5 h-3.5" />}{label}
      </p>
      <p className={`text-2xl font-bold mt-1 ${color}`}>{value}</p>
      {diff !== null && (
        <div className={`flex items-center gap-0.5 text-xs font-medium mt-0.5 ${positive ? 'text-emerald-600' : 'text-red-500'}`}>
          {positive ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
          {Math.abs(diff).toFixed(1)}% vs prior period
        </div>
      )}
      {sub && <p className="text-gray-400 text-xs mt-0.5">{sub}</p>}
    </div>
  );
}

// ============ TRAFFIC CHART ============
function TrafficChart({ daily }: { daily: any[] }) {
  const data = daily.map(d => ({
    date: fmtDate(d.date),
    Organic:  d.organicClicks,
    'Google Ads': d.paidSearchClicks,
    'Meta Ads':   d.paidSocialClicks,
  }));

  return (
    <ResponsiveContainer width="100%" height={220}>
      <BarChart data={data} margin={{ left: 0, right: 8, top: 4, bottom: 4 }}
        barCategoryGap="20%">
        <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" vertical={false} />
        <XAxis dataKey="date" tick={{ fill: '#6b7280', fontSize: 10 }} tickLine={false} axisLine={false}
          interval={Math.max(0, Math.floor(data.length / 8) - 1)} />
        <YAxis tick={{ fill: '#6b7280', fontSize: 10 }} tickLine={false} axisLine={false} width={32}
          tickFormatter={v => fmtNum(v)} />
        <Tooltip contentStyle={{ backgroundColor: '#fff', border: '1px solid #e5e7eb', borderRadius: '8px', fontSize: '12px' }} />
        <Legend wrapperStyle={{ fontSize: 11, paddingTop: 8 }} />
        <Bar dataKey="Organic"    stackId="a" fill="#1e3a5f" radius={[0,0,0,0]} />
        <Bar dataKey="Google Ads" stackId="a" fill="#3b82f6" radius={[0,0,0,0]} />
        <Bar dataKey="Meta Ads"   stackId="a" fill="#8b5cf6" radius={[4,4,0,0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

// ============ SEARCH QUERIES TABLE ============
function QueriesTable({ queries }: { queries: any[] }) {
  const [filter, setFilter] = useState<0 | 1 | 2 | 3>(0);
  const [sort, setSort] = useState<'clicks' | 'impressions' | 'position' | 'ctr'>('clicks');

  const filtered = queries
    .filter(q => filter === 0 || q.category === filter)
    .sort((a, b) => {
      if (sort === 'position') return a.avgPosition - b.avgPosition;
      return (b[sort === 'clicks' ? 'clicks' : sort === 'impressions' ? 'impressions' : 'ctr'] ?? 0)
           - (a[sort === 'clicks' ? 'clicks' : sort === 'impressions' ? 'impressions' : 'ctr'] ?? 0);
    });

  function SortBtn({ field, label }: { field: typeof sort; label: string }) {
    return (
      <button onClick={() => setSort(field)}
        className={`text-xs ${sort === field ? 'text-cls-navy font-semibold underline' : 'text-gray-400 hover:text-gray-600'}`}>
        {label}
      </button>
    );
  }

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4">
      <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
        <h3 className="text-gray-700 font-semibold flex items-center gap-2">
          <Search className="w-4 h-4 text-gray-400" />
          Search Terms People Use to Find You
        </h3>
        <div className="flex items-center gap-1">
          {([0,1,2,3] as const).map(f => (
            <button key={f} onClick={() => setFilter(f)}
              className={`px-2.5 py-1 text-xs rounded-md transition-colors ${filter === f ? 'bg-cls-navy text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
              {f === 0 ? 'All' : CATEGORY_LABELS[f]?.label}
            </button>
          ))}
        </div>
      </div>
      <div className="text-xs text-gray-400 mb-3 flex gap-3">
        Sort by: <SortBtn field="clicks" label="Clicks" /> <SortBtn field="impressions" label="Impressions" /> <SortBtn field="ctr" label="CTR" /> <SortBtn field="position" label="Position" />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200">
              <th className="text-left py-2 px-2 text-gray-400 font-medium text-xs">Search Term</th>
              <th className="text-left py-2 px-2 text-gray-400 font-medium text-xs">Type</th>
              <th className="text-left py-2 px-2 text-gray-400 font-medium text-xs hidden md:table-cell">Category</th>
              <th className="text-right py-2 px-2 text-gray-400 font-medium text-xs">Clicks</th>
              <th className="text-right py-2 px-2 text-gray-400 font-medium text-xs hidden sm:table-cell">Impress.</th>
              <th className="text-right py-2 px-2 text-gray-400 font-medium text-xs">CTR</th>
              <th className="text-right py-2 px-2 text-gray-400 font-medium text-xs">Rank</th>
            </tr>
          </thead>
          <tbody>
            {filtered.slice(0, 40).map((row, i) => {
              const cat = CATEGORY_LABELS[row.category];
              const posColor = row.avgPosition <= 3 ? 'text-emerald-600' : row.avgPosition <= 10 ? 'text-yellow-600' : 'text-red-500';
              return (
                <tr key={i} className="border-b border-gray-100 hover:bg-gray-50">
                  <td className="py-2 px-2 text-gray-900 font-medium max-w-[200px] truncate">{row.query}</td>
                  <td className="py-2 px-2">
                    {cat && (
                      <span className={`px-1.5 py-0.5 rounded text-xs font-medium ${cat.bg} ${cat.color}`}>
                        {cat.label}
                      </span>
                    )}
                  </td>
                  <td className="py-2 px-2 text-gray-400 text-xs hidden md:table-cell truncate max-w-[120px]">
                    {row.productCategory || '—'}
                  </td>
                  <td className="text-right py-2 px-2 text-gray-900 font-medium">{row.clicks}</td>
                  <td className="text-right py-2 px-2 text-gray-500 hidden sm:table-cell">{fmtNum(row.impressions)}</td>
                  <td className="text-right py-2 px-2 text-gray-600">{row.ctr.toFixed(1)}%</td>
                  <td className={`text-right py-2 px-2 font-medium tabular-nums ${posColor}`}>
                    {row.avgPosition.toFixed(1)}
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr><td colSpan={7} className="py-6 text-center text-gray-400 text-sm">No data yet for this period</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ============ ADS PANEL ============
function AdsPanel({ summary }: { summary: any }) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {/* Google Ads */}
      <div className="bg-white border border-gray-200 rounded-lg p-4">
        <h3 className="font-semibold text-gray-700 mb-4 flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full bg-blue-500 inline-block" />
          Google Ads
        </h3>
        <div className="grid grid-cols-3 gap-4">
          {[
            { label: 'Spend',       value: fmtCurrency(summary.paidSearchSpend)         },
            { label: 'ROAS',        value: `${summary.googleRoas.toFixed(2)}x`           },
            { label: 'CPC',         value: fmtCurrency(summary.googleCpc)               },
            { label: 'Clicks',      value: fmtNum(summary.paidSearchClicks)             },
            { label: 'Conversions', value: summary.paidSearchConversions.toFixed(0)      },
            { label: 'Conv. Rev',   value: fmtCurrency(summary.paidSearchRevenue)       },
          ].map(({ label, value }) => (
            <div key={label}>
              <p className="text-gray-400 text-xs mb-0.5">{label}</p>
              <p className="font-bold text-gray-800">{value}</p>
            </div>
          ))}
        </div>
      </div>
      {/* Meta / Facebook */}
      <div className="bg-white border border-gray-200 rounded-lg p-4">
        <h3 className="font-semibold text-gray-700 mb-4 flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full bg-purple-500 inline-block" />
          Meta / Facebook Ads
        </h3>
        <div className="grid grid-cols-3 gap-4">
          {[
            { label: 'Spend',       value: fmtCurrency(summary.paidSocialSpend)         },
            { label: 'ROAS',        value: `${summary.fbRoas.toFixed(2)}x`              },
            { label: 'CPC',         value: fmtCurrency(summary.fbCpc)                  },
            { label: 'Clicks',      value: fmtNum(summary.paidSocialClicks)            },
            { label: 'Conversions', value: summary.paidSocialConversions.toFixed(0)     },
            { label: 'Conv. Rev',   value: fmtCurrency(summary.paidSocialRevenue)      },
          ].map(({ label, value }) => (
            <div key={label}>
              <p className="text-gray-400 text-xs mb-0.5">{label}</p>
              <p className="font-bold text-gray-800">{value}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ============ TOP PAGES ============
function PagesTable({ pages }: { pages: any[] }) {
  function pageLabel(url: string) {
    try {
      const u = new URL(url);
      const p = u.pathname === '/' ? '(home)' : u.pathname;
      return p.length > 55 ? '…' + p.slice(-52) : p;
    } catch {
      return url.length > 55 ? url.substring(0, 53) + '…' : url;
    }
  }

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4">
      <h3 className="text-gray-700 font-semibold mb-4 flex items-center gap-2">
        <Globe className="w-4 h-4 text-gray-400" />
        Top Landing Pages (Organic)
      </h3>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200">
              <th className="text-left py-2 px-2 text-gray-400 font-medium text-xs">Page</th>
              <th className="text-right py-2 px-2 text-gray-400 font-medium text-xs">Clicks</th>
              <th className="text-right py-2 px-2 text-gray-400 font-medium text-xs hidden sm:table-cell">Impressions</th>
              <th className="text-right py-2 px-2 text-gray-400 font-medium text-xs">CTR</th>
              <th className="text-right py-2 px-2 text-gray-400 font-medium text-xs">Avg Pos.</th>
            </tr>
          </thead>
          <tbody>
            {pages.map((row, i) => {
              const posColor = row.avgPosition <= 3 ? 'text-emerald-600' : row.avgPosition <= 10 ? 'text-yellow-600' : 'text-red-500';
              return (
                <tr key={i} className="border-b border-gray-100 hover:bg-gray-50">
                  <td className="py-2 px-2 text-gray-700 font-mono text-xs max-w-[300px] truncate">
                    {pageLabel(row.page)}
                  </td>
                  <td className="text-right py-2 px-2 text-gray-900 font-medium">{row.clicks}</td>
                  <td className="text-right py-2 px-2 text-gray-500 hidden sm:table-cell">{fmtNum(row.impressions)}</td>
                  <td className="text-right py-2 px-2 text-gray-600">{row.ctr.toFixed(1)}%</td>
                  <td className={`text-right py-2 px-2 font-medium ${posColor}`}>
                    {row.avgPosition.toFixed(1)}
                  </td>
                </tr>
              );
            })}
            {pages.length === 0 && (
              <tr><td colSpan={5} className="py-6 text-center text-gray-400 text-sm">No organic page data yet</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ============ MAIN PAGE ============
export default function DailyBriefPage() {
  const [days, setDays] = useState(30);
  const [loading, setLoading] = useState(true);
  const [traffic, setTraffic] = useState<any>(null);
  const [lastUpdated, setLastUpdated] = useState<string>('');

  const fetchAll = async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/metrics/traffic?days=${days}`);
      const data = await res.json();
      if (!data.error) {
        setTraffic(data);
        setLastUpdated(new Date().toLocaleTimeString());
      }
    } catch {
      // leave stale data
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchAll(); }, [days]);

  if (loading && !traffic) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="flex items-center gap-3 text-gray-500">
          <RefreshCw className="w-5 h-5 animate-spin" />
          <span>Loading daily brief...</span>
        </div>
      </div>
    );
  }

  const s  = traffic?.summary ?? {};
  const ps = traffic?.previousSummary ?? {};
  const totalClicks = s.totalClicks || 1;
  const paidClicks  = (s.paidSearchClicks ?? 0) + (s.paidSocialClicks ?? 0);
  const prevPaidClicks = (ps.paidSearchClicks ?? 0) + (ps.paidSocialClicks ?? 0);
  const adConversions  = (s.paidSearchConversions ?? 0) + (s.paidSocialConversions ?? 0);
  const prevAdConversions = (ps.paidSearchConversions ?? 0) + (ps.paidSocialConversions ?? 0);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-cls-navy">Daily Brief</h1>
          <p className="text-gray-500 text-sm">
            How people are finding you — SEO &amp; Ads
            {lastUpdated && <span className="ml-2 text-gray-400">· Updated {lastUpdated}</span>}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1 bg-gray-100 rounded-lg p-1">
            {DAYS_OPTIONS.map(opt => (
              <button key={opt.value} onClick={() => setDays(opt.value)}
                className={`px-3 py-1.5 text-sm rounded-md transition-colors ${days === opt.value ? 'bg-cls-navy text-white' : 'text-gray-600 hover:text-gray-900'}`}>
                {opt.label}
              </button>
            ))}
          </div>
          <button onClick={fetchAll} disabled={loading} className="p-2 text-gray-400 hover:text-gray-700">
            <RefreshCw className={`w-5 h-5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Top KPIs */}
      {traffic && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <StatCard label="Organic Clicks" value={fmtNum(s.organicClicks)}
            rawValue={s.organicClicks} previousValue={ps.organicClicks}
            sub={`${s.organicShare?.toFixed(0) ?? 0}% of total traffic`} icon={Search} />
          <StatCard label="Paid Clicks" value={fmtNum(paidClicks)}
            rawValue={paidClicks} previousValue={prevPaidClicks}
            sub="Google + Meta" icon={MousePointer} />
          <StatCard label="Total Ad Spend" value={fmtCurrency(s.totalSpend)}
            rawValue={s.totalSpend} previousValue={ps.totalSpend}
            sub={`~$${s.totalClicks > 0 ? ((s.totalSpend / s.totalClicks) * 100).toFixed(0) : 0}¢ per click`} icon={DollarSign} />
          <StatCard label="Ad Conversions" value={adConversions.toFixed(0)}
            rawValue={adConversions} previousValue={prevAdConversions}
            sub={`${fmtCurrency((s.paidSearchRevenue ?? 0) + (s.paidSocialRevenue ?? 0))} conv. revenue`} icon={Target} />
        </div>
      )}

      {/* Traffic mix + chart */}
      {traffic && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Stacked chart */}
          <div className="lg:col-span-2 bg-white border border-gray-200 rounded-lg p-4">
            <h3 className="text-gray-700 font-semibold mb-1 text-sm">Daily Traffic — Organic vs Paid</h3>
            <p className="text-gray-400 text-xs mb-4">Organic = Google Search Console (2-day lag) · Paid = Google Ads + Meta Ads</p>
            <TrafficChart daily={traffic.daily} />
          </div>

          {/* Traffic mix breakdown */}
          <div className="bg-white border border-gray-200 rounded-lg p-4">
            <h3 className="text-gray-700 font-semibold mb-4 text-sm">Traffic Mix</h3>
            <div className="space-y-4">
              {[
                { label: 'Organic Search',  value: s.organicClicks,     color: '#1e3a5f', share: s.organicShare    },
                { label: 'Google Ads',      value: s.paidSearchClicks,  color: '#3b82f6', share: s.paidSearchShare },
                { label: 'Meta / Facebook', value: s.paidSocialClicks,  color: '#8b5cf6', share: s.paidSocialShare },
              ].map(ch => (
                <div key={ch.label}>
                  <div className="flex items-center justify-between mb-1 text-sm">
                    <span className="flex items-center gap-2 text-gray-700">
                      <span className="w-2.5 h-2.5 rounded-full inline-block flex-shrink-0" style={{ backgroundColor: ch.color }} />
                      {ch.label}
                    </span>
                    <span className="font-bold text-gray-800">{fmtNum(ch.value)}</span>
                  </div>
                  <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                    <div className="h-full rounded-full transition-all" style={{ width: `${ch.share ?? 0}%`, backgroundColor: ch.color }} />
                  </div>
                  <p className="text-xs text-gray-400 mt-0.5 text-right">{(ch.share ?? 0).toFixed(0)}% of clicks</p>
                </div>
              ))}
              <div className="pt-3 border-t border-gray-100">
                <div className="flex justify-between text-xs text-gray-500">
                  <span>Total clicks</span>
                  <span className="font-semibold text-gray-800">{fmtNum(s.totalClicks)}</span>
                </div>
                <div className="flex justify-between text-xs text-gray-500 mt-1">
                  <span>Paid spend</span>
                  <span className="font-semibold text-gray-800">{fmtCurrency(s.totalSpend)}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Search Terms */}
      {traffic?.queries && <QueriesTable queries={traffic.queries} />}

      {/* Ads performance */}
      {traffic?.summary && <AdsPanel summary={traffic.summary} />}

      {/* Top landing pages */}
      {traffic?.pages && <PagesTable pages={traffic.pages} />}

      {/* Note */}
      <p className="text-xs text-gray-400 pb-2">
        Note: GSC data has a ~2 day lag. Google &amp; Meta conversion revenue is platform-attributed (based on click/view tracking) and may differ from NetSuite sales.
      </p>
    </div>
  );
}
