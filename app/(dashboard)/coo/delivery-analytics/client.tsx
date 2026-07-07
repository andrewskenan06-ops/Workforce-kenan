'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import {
  Send, Loader2, Pin, PinOff, LayoutDashboard, MessageSquare,
  Table2, BarChart3, TrendingUp, TrendingDown, PieChart, Hash, AlertCircle,
  Sparkles, Code, Truck, Package, Users, MapPin, ArrowUpRight, ArrowDownRight, Minus,
} from 'lucide-react';
import { BarChartComponent, LineChartComponent, PieChartComponent } from '@/components/charts/Charts';
import { ComparisonSelector } from '@/components/ui/ComparisonSelector';
import { PERIOD_OPTIONS, type PeriodType, type ComparisonPeriod } from '@/lib/dates';

// ═══════════════════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════════════════
interface Insight {
  id: string;
  question: string;
  title: string;
  explanation: string;
  chartType: 'bar' | 'line' | 'pie' | 'table' | 'metric';
  xKey: string;
  yKeys: string[];
  sql: string;
  data: Record<string, any>[];
  rowCount: number;
  pinnedAt?: string;
  error?: string;
}

// ═══════════════════════════════════════════════════════════════
// HELPERS
// ═══════════════════════════════════════════════════════════════
function fmt(v: any): string {
  if (v === null || v === undefined) return '—';
  const n = Number(v);
  if (isNaN(n)) return String(v);
  if (Number.isInteger(n)) return n.toLocaleString();
  return n.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function pctChange(curr: number, prev: number): { value: number; trend: 'up' | 'down' | 'flat' } {
  if (!prev) return { value: 0, trend: 'flat' };
  const change = ((curr - prev) / prev) * 100;
  return { value: Math.round(change * 10) / 10, trend: change > 0.5 ? 'up' : change < -0.5 ? 'down' : 'flat' };
}

const STORAGE_KEY = 'delivery-analytics-pins';
const EXAMPLE_QUESTIONS = [
  'How many deliveries per truck this month?',
  'Average turnaround time by zone?',
  'Top 10 products delivered this year',
  'Weekly delivery volume trend',
  'Which zip codes get the most deliveries?',
  'Compare homeowner vs contractor delivery sizes',
  'What is average distance per delivery by truck?',
  'Show items on SA orders under 5 qty',
];

// ═══════════════════════════════════════════════════════════════
// KPI CARD
// ═══════════════════════════════════════════════════════════════
function KpiCard({ label, value, prevValue, icon: Icon, suffix, invertTrend }: {
  label: string; value: number; prevValue?: number | null;
  icon: React.ComponentType<{ className?: string }>; suffix?: string; invertTrend?: boolean;
}) {
  const showComp = prevValue !== null && prevValue !== undefined;
  const change = showComp ? pctChange(value, prevValue!) : null;
  const trendColor = change
    ? (change.trend === 'up' ? (invertTrend ? 'text-red-600' : 'text-green-600')
      : change.trend === 'down' ? (invertTrend ? 'text-green-600' : 'text-red-600')
        : 'text-gray-400')
    : '';

  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-medium text-gray-500 uppercase tracking-wide">{label}</span>
        <Icon className="w-4 h-4 text-gray-400" />
      </div>
      <div className="flex items-end gap-2">
        <span className="text-2xl font-bold text-cls-navy">{fmt(value)}{suffix || ''}</span>
        {change && change.trend !== 'flat' && (
          <span className={`flex items-center text-xs font-medium ${trendColor} mb-1`}>
            {change.trend === 'up' ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
            {Math.abs(change.value)}%
          </span>
        )}
      </div>
      {showComp && <div className="text-xs text-gray-400 mt-1">vs {fmt(prevValue!)} prior</div>}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// REPORT PANEL (chart wrapper)
// ═══════════════════════════════════════════════════════════════
function Panel({ title, children, className }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`bg-white rounded-xl shadow-sm border border-gray-100 p-5 ${className || ''}`}>
      <h3 className="text-sm font-semibold text-gray-700 mb-4">{title}</h3>
      {children}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// SIMPLE TABLE
// ═══════════════════════════════════════════════════════════════
function DataTable({ data }: { data: Record<string, any>[] }) {
  if (!data.length) return <div className="text-gray-400 text-sm">No results</div>;
  const columns = Object.keys(data[0]);
  return (
    <div className="overflow-x-auto max-h-[400px] overflow-y-auto">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-gray-50">
          <tr>
            {columns.map(col => (
              <th key={col} className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider border-b">
                {col.replace(/_/g, ' ')}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {data.map((row, i) => (
            <tr key={i} className="hover:bg-gray-50">
              {columns.map(col => (
                <td key={col} className="px-3 py-2 text-gray-700 whitespace-nowrap">{fmt(row[col])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// NLP INSIGHT CARD
// ═══════════════════════════════════════════════════════════════
function InsightCard({ insight, onPin, onUnpin, isPinned }: {
  insight: Insight; onPin: () => void; onUnpin: () => void; isPinned: boolean;
}) {
  const [showSql, setShowSql] = useState(false);
  return (
    <div className="bg-white border border-gray-200 rounded-xl shadow-sm overflow-hidden">
      <div className="px-5 py-4 border-b border-gray-100 flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <h3 className="font-semibold text-gray-900 text-sm">{insight.title}</h3>
          <p className="text-xs text-gray-500">{insight.explanation}</p>
        </div>
        <div className="flex items-center gap-1 flex-shrink-0">
          <button onClick={() => setShowSql(!showSql)} className="p-1.5 rounded-md hover:bg-gray-100 text-gray-400" title="SQL">
            <Code className="w-3.5 h-3.5" />
          </button>
          <button onClick={isPinned ? onUnpin : onPin}
            className={`p-1.5 rounded-md hover:bg-gray-100 ${isPinned ? 'text-cls-blue' : 'text-gray-400'}`}>
            {isPinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>
      {showSql && (
        <div className="px-5 py-3 bg-gray-50 border-b border-gray-100">
          <pre className="text-xs text-gray-600 whitespace-pre-wrap font-mono">{insight.sql}</pre>
        </div>
      )}
      <div className="p-5">
        {insight.error ? (
          <div className="flex items-center gap-2 text-red-600 text-sm"><AlertCircle className="w-4 h-4" />{insight.error}</div>
        ) : insight.chartType === 'metric' ? (
          <div className="text-center py-4">
            <div className="text-4xl font-bold text-cls-navy">{insight.data[0] ? fmt(Object.values(insight.data[0])[1] ?? Object.values(insight.data[0])[0]) : '—'}</div>
          </div>
        ) : insight.chartType === 'bar' ? (
          <BarChartComponent data={insight.data} xKey={insight.xKey} bars={insight.yKeys.map(k => ({ key: k, name: k.replace(/_/g, ' ') }))} height={280} />
        ) : insight.chartType === 'line' ? (
          <LineChartComponent data={insight.data} xKey={insight.xKey} lines={insight.yKeys.map(k => ({ key: k, name: k.replace(/_/g, ' ') }))} height={280} />
        ) : insight.chartType === 'pie' ? (
          <PieChartComponent data={insight.data} dataKey={insight.yKeys[0] || 'value'} nameKey={insight.xKey} height={280} />
        ) : (
          <DataTable data={insight.data} />
        )}
        <div className="mt-2 text-xs text-gray-400 text-right">{insight.rowCount} rows</div>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// MAIN COMPONENT
// ═══════════════════════════════════════════════════════════════
export default function DeliveryAnalyticsClient() {
  // ─── State ──────────────────────────────────────────────────
  const [view, setView] = useState<'reports' | 'ask' | 'dashboard'>('reports');
  const [period, setPeriod] = useState<PeriodType>('ytd');
  const [comparison, setComparison] = useState<ComparisonPeriod | null>('previousYear');
  const [reportData, setReportData] = useState<any>(null);
  const [reportLoading, setReportLoading] = useState(true);

  // NLP state
  const [question, setQuestion] = useState('');
  const [insights, setInsights] = useState<Insight[]>([]);
  const [pinnedIds, setPinnedIds] = useState<Set<string>>(new Set());
  const [pinnedInsights, setPinnedInsights] = useState<Insight[]>([]);
  const [nlpLoading, setNlpLoading] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  // ─── Load pins from localStorage ───────────────────────────
  useEffect(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        const pins: Insight[] = JSON.parse(stored);
        setPinnedInsights(pins);
        setPinnedIds(new Set(pins.map(p => p.id)));
      }
    } catch {}
  }, []);

  function savePins(pins: Insight[]) {
    setPinnedInsights(pins);
    setPinnedIds(new Set(pins.map(p => p.id)));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(pins));
  }

  // ─── Fetch report data ─────────────────────────────────────
  const fetchReports = useCallback(async () => {
    setReportLoading(true);
    try {
      const params = new URLSearchParams({ period, comparison: comparison || 'none' });
      const res = await fetch(`/api/metrics/deliveries?${params}`);
      const data = await res.json();
      if (data.success) setReportData(data);
    } catch {} finally { setReportLoading(false); }
  }, [period, comparison]);

  useEffect(() => { fetchReports(); }, [fetchReports]);

  // ─── NLP ask ───────────────────────────────────────────────
  async function askQuestion(q: string) {
    if (!q.trim() || nlpLoading) return;
    setNlpLoading(true);
    setQuestion('');
    try {
      const res = await fetch('/api/delivery-analytics/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q, history: insights.slice(-4).map(i => ({ question: i.question, sql: i.sql, title: i.title, chartType: i.chartType, xKey: i.xKey, yKeys: i.yKeys, explanation: i.explanation })) }),
      });
      const data = await res.json();
      setInsights(prev => [...prev, {
        id: crypto.randomUUID(), question: q, title: data.title || 'Result', explanation: data.explanation || '',
        chartType: data.chartType || 'table', xKey: data.xKey || '', yKeys: data.yKeys || [],
        sql: data.sql || '', data: data.data || [], rowCount: data.rowCount || 0,
        error: data.success ? undefined : data.error,
      }]);
      setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 100);
    } catch (err: any) {
      setInsights(prev => [...prev, { id: crypto.randomUUID(), question: q, title: 'Error', explanation: '', chartType: 'table', xKey: '', yKeys: [], sql: '', data: [], rowCount: 0, error: err.message }]);
    } finally { setNlpLoading(false); }
  }

  // ─── Shorthand ─────────────────────────────────────────────
  const d = reportData;
  const kpi = d?.kpi?.current;
  const kpiP = d?.kpi?.previous;
  const hasComp = !!d?.comparison;

  return (
    <div className="max-w-7xl mx-auto px-4 py-6 flex flex-col" style={{ height: 'calc(100vh - 64px)' }}>
      {/* ═══ HEADER ═══ */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5 flex-shrink-0">
        <div>
          <h1 className="text-2xl font-bold text-cls-navy">Delivery Analytics</h1>
          <p className="text-sm text-gray-500">Reports, comparisons, and AI-powered questions</p>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          {/* View toggle */}
          <div className="flex items-center gap-1 bg-gray-100 rounded-lg p-1">
            {[
              { key: 'reports', label: 'Reports', icon: BarChart3 },
              { key: 'ask', label: 'Ask AI', icon: MessageSquare },
              { key: 'dashboard', label: 'Pinned', icon: LayoutDashboard, badge: pinnedInsights.length },
            ].map(v => (
              <button key={v.key} onClick={() => setView(v.key as any)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
                  view === v.key ? 'bg-white text-cls-navy shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>
                <v.icon className="w-4 h-4" />{v.label}
                {v.badge ? <span className="ml-1 bg-cls-blue text-white text-xs rounded-full w-5 h-5 flex items-center justify-center">{v.badge}</span> : null}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ═══ REPORTS VIEW ═══ */}
      {view === 'reports' && (
        <div className="flex-1 overflow-y-auto space-y-5">
          {/* Period + comparison selectors */}
          <div className="flex flex-wrap items-center gap-3">
            <select value={period} onChange={e => setPeriod(e.target.value as PeriodType)}
              className="px-3 py-2 border border-gray-300 rounded-lg bg-white shadow-sm text-sm focus:outline-none focus:ring-2 focus:ring-cls-blue">
              {PERIOD_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <ComparisonSelector value={comparison} onChange={setComparison} />
            {d?.period && <span className="text-xs text-gray-400">{d.period.startDate} to {d.period.endDate}</span>}
          </div>

          {reportLoading ? (
            <div className="flex items-center justify-center py-20 text-gray-400"><Loader2 className="w-6 h-6 animate-spin mr-2" />Loading reports...</div>
          ) : !kpi ? (
            <div className="text-red-500 text-sm">Failed to load report data</div>
          ) : (
            <>
              {/* ─── KPI CARDS ─── */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <KpiCard label="Total Deliveries" value={Number(kpi.total_deliveries)} prevValue={hasComp ? Number(kpiP?.total_deliveries) : null} icon={Truck} />
                <KpiCard label="Supersack Deliveries" value={Number(kpi.supersack_deliveries)} prevValue={hasComp ? Number(kpiP?.supersack_deliveries) : null} icon={Package} />
                <KpiCard label="Bulk Deliveries" value={Number(kpi.bulk_deliveries)} prevValue={hasComp ? Number(kpiP?.bulk_deliveries) : null} icon={Truck} />
                <KpiCard label="Unique Customers" value={Number(kpi.unique_customers)} prevValue={hasComp ? Number(kpiP?.unique_customers) : null} icon={Users} />
              </div>

              {/* ─── MINIMUM IMPACT ANALYSIS ─── */}
              {d.impact?.current && (
                <Panel title="SA Truck Minimum Order Impact Analysis">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-4">
                    <div className="text-center p-3 bg-gray-50 rounded-lg">
                      <div className="text-2xl font-bold text-cls-navy">{fmt(d.impact.current.total_sa_deliveries)}</div>
                      <div className="text-xs text-gray-500">Total SA Deliveries</div>
                      {hasComp && d.impact.previous && <div className="text-xs text-gray-400 mt-1">vs {fmt(d.impact.previous.total_sa_deliveries)}</div>}
                    </div>
                    <div className="text-center p-3 bg-amber-50 rounded-lg border border-amber-200">
                      <div className="text-2xl font-bold text-amber-700">{fmt(d.impact.current.under_5)}</div>
                      <div className="text-xs text-amber-600">Would shift at min 5 ({d.impact.current.pct_under_5}%)</div>
                      {hasComp && d.impact.previous && <div className="text-xs text-gray-400 mt-1">vs {fmt(d.impact.previous.under_5)} ({d.impact.previous.pct_under_5}%)</div>}
                    </div>
                    <div className="text-center p-3 bg-red-50 rounded-lg border border-red-200">
                      <div className="text-2xl font-bold text-red-700">{fmt(d.impact.current.under_6)}</div>
                      <div className="text-xs text-red-600">Would shift at min 6 ({d.impact.current.pct_under_6}%)</div>
                      {hasComp && d.impact.previous && <div className="text-xs text-gray-400 mt-1">vs {fmt(d.impact.previous.under_6)} ({d.impact.previous.pct_under_6}%)</div>}
                    </div>
                    <div className="text-center p-3 bg-blue-50 rounded-lg border border-blue-200">
                      <div className="text-2xl font-bold text-cls-blue">{d.impact.current.avg_qty_under_5 || '—'}</div>
                      <div className="text-xs text-blue-600">Avg qty on sub-5 orders</div>
                      {hasComp && d.impact.previous && <div className="text-xs text-gray-400 mt-1">vs {d.impact.previous.avg_qty_under_5 || '—'}</div>}
                    </div>
                  </div>
                </Panel>
              )}

              {/* ─── CHARTS ROW 1: Weekly trend + SA distribution ─── */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <Panel title="Weekly Delivery Volume">
                  {d.weeklyTrend?.length > 0 && (
                    <LineChartComponent
                      data={d.weeklyTrend.map((r: any) => ({ ...r, week: r.week?.substring(5) || r.week }))}
                      xKey="week"
                      lines={[
                        { key: 'deliveries', name: 'Total' },
                        { key: 'sa_deliveries', name: 'Single Axle' },
                        { key: 'supersack_deliveries', name: 'Supersack' },
                      ]}
                      height={280}
                    />
                  )}
                </Panel>

                <Panel title="SA Truck Order Size Distribution">
                  {d.saDist?.current?.length > 0 && (
                    <BarChartComponent
                      data={hasComp && d.saDist.previous?.length
                        ? d.saDist.current.map((r: any) => {
                            const prev = d.saDist.previous.find((p: any) => p.qty_range === r.qty_range);
                            return { ...r, current: Number(r.deliveries), previous: Number(prev?.deliveries || 0) };
                          })
                        : d.saDist.current.map((r: any) => ({ ...r, current: Number(r.deliveries) }))
                      }
                      xKey="qty_range"
                      bars={hasComp ? [{ key: 'current', name: 'Current' }, { key: 'previous', name: 'Prior' }] : [{ key: 'current', name: 'Deliveries' }]}
                      height={280}
                    />
                  )}
                </Panel>
              </div>

              {/* ─── CHARTS ROW 2: Supersack vs Bulk trend + By Truck ─── */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <Panel title="Supersack vs Bulk Trend (Monthly)">
                  {d.trend?.current?.length > 0 && (
                    <BarChartComponent
                      data={d.trend.current.map((r: any) => ({
                        month: r.month?.substring(5) || r.month,
                        supersack: Number(r.supersack),
                        bulk: Number(r.bulk),
                      }))}
                      xKey="month"
                      bars={[{ key: 'supersack', name: 'Supersack' }, { key: 'bulk', name: 'Bulk' }]}
                      stacked
                      height={280}
                    />
                  )}
                </Panel>

                <Panel title="Deliveries by Truck">
                  {d.byTruck?.current?.length > 0 && (
                    <BarChartComponent
                      data={d.byTruck.current.slice(0, 12).map((r: any) => {
                        const prev = hasComp ? d.byTruck.previous.find((p: any) => p.truck === r.truck) : null;
                        return { truck: r.truck, current: Number(r.deliveries), ...(prev ? { previous: Number(prev.deliveries) } : {}) };
                      })}
                      xKey="truck"
                      bars={hasComp ? [{ key: 'current', name: 'Current' }, { key: 'previous', name: 'Prior' }] : [{ key: 'current', name: 'Deliveries' }]}
                      height={280}
                    />
                  )}
                </Panel>
              </div>

              {/* ─── CHARTS ROW 3: Customer type + Zone ─── */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <Panel title="Homeowner vs Contractor">
                  {d.custType?.current?.length > 0 && (
                    <div className="flex items-center gap-6">
                      <PieChartComponent
                        data={d.custType.current.map((r: any) => ({ ...r, deliveries: Number(r.deliveries) }))}
                        dataKey="deliveries"
                        nameKey="customer_type"
                        height={220}
                        innerRadius={50}
                      />
                      {hasComp && d.custType.previous?.length > 0 && (
                        <div className="text-xs text-gray-500 space-y-2">
                          <div className="font-medium text-gray-700">vs Prior:</div>
                          {d.custType.previous.map((r: any) => (
                            <div key={r.customer_type}>{r.customer_type}: {fmt(r.deliveries)}</div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </Panel>

                <Panel title="Top Zones by Deliveries">
                  {d.byZone?.length > 0 && (
                    <BarChartComponent
                      data={d.byZone.slice(0, 10).map((r: any) => ({ zone: r.zone, deliveries: Number(r.deliveries), avg_distance: Number(r.avg_distance) }))}
                      xKey="zone"
                      bars={[{ key: 'deliveries', name: 'Deliveries' }]}
                      height={280}
                    />
                  )}
                </Panel>
              </div>

              {/* ─── TABLES ROW: Products ─── */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <Panel title="Top Supersack Products">
                  <DataTable data={(d.ssProducts?.current || []).map((r: any) => ({
                    item: r.item, deliveries: Number(r.deliveries), total_qty: Number(r.total_qty),
                  }))} />
                </Panel>

                <Panel title="Products on Small SA Orders (under 5)">
                  <DataTable data={(d.smallSaProducts || []).map((r: any) => ({
                    item: r.item, class: r.item_class, deliveries: Number(r.deliveries), total_qty: Number(r.total_qty),
                  }))} />
                </Panel>
              </div>

              {/* ─── FULL TRUCK TABLE ─── */}
              <Panel title="All Trucks Detail">
                <DataTable data={(d.byTruck?.current || []).map((r: any) => {
                  const prev = hasComp ? d.byTruck.previous.find((p: any) => p.truck === r.truck) : null;
                  return {
                    truck: r.truck,
                    type: r.truck_type,
                    deliveries: Number(r.deliveries),
                    ...(prev ? { prior: Number(prev.deliveries) } : {}),
                    ...(prev ? { change_pct: `${pctChange(Number(r.deliveries), Number(prev.deliveries)).value}%` } : {}),
                    total_qty: Number(r.total_qty),
                    avg_qty: Number(r.avg_qty),
                  };
                })} />
              </Panel>
            </>
          )}
        </div>
      )}

      {/* ═══ ASK AI VIEW ═══ */}
      {view === 'ask' && (
        <>
          <div className="flex-1 overflow-y-auto space-y-4 pb-4">
            {insights.length === 0 && (
              <div className="flex flex-col items-center justify-center h-full text-center">
                <Sparkles className="w-12 h-12 text-cls-blue/30 mb-4" />
                <h2 className="text-lg font-semibold text-gray-700 mb-2">Ask anything about your deliveries</h2>
                <p className="text-sm text-gray-400 mb-6 max-w-md">
                  I'll query your data and show results as charts or tables. Pin insights to your dashboard.
                </p>
                <div className="flex flex-wrap gap-2 max-w-xl justify-center">
                  {EXAMPLE_QUESTIONS.map((eq, i) => (
                    <button key={i} onClick={() => { setQuestion(eq); askQuestion(eq); }}
                      className="px-3 py-1.5 text-xs bg-gray-50 border border-gray-200 rounded-full text-gray-600 hover:bg-cls-blue hover:text-white hover:border-cls-blue transition-colors">
                      {eq}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {insights.map(insight => (
              <div key={insight.id}>
                <div className="flex justify-end mb-3">
                  <div className="bg-cls-navy text-white px-4 py-2 rounded-2xl rounded-br-md text-sm max-w-md">{insight.question}</div>
                </div>
                <InsightCard insight={insight} isPinned={pinnedIds.has(insight.id)}
                  onPin={() => savePins([...pinnedInsights, { ...insight, pinnedAt: new Date().toISOString() }])}
                  onUnpin={() => savePins(pinnedInsights.filter(p => p.id !== insight.id))} />
              </div>
            ))}
            {nlpLoading && <div className="flex items-center gap-2 text-gray-400 text-sm py-4"><Loader2 className="w-4 h-4 animate-spin" />Analyzing...</div>}
            <div ref={bottomRef} />
          </div>
          <div className="flex-shrink-0 pt-3 border-t border-gray-200">
            <form onSubmit={e => { e.preventDefault(); askQuestion(question); }} className="flex items-center gap-2">
              <input type="text" value={question} onChange={e => setQuestion(e.target.value)}
                placeholder="Ask about deliveries..."
                className="flex-1 px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-cls-blue" disabled={nlpLoading} />
              <button type="submit" disabled={!question.trim() || nlpLoading}
                className="p-3 bg-cls-blue text-white rounded-xl hover:bg-cls-navy disabled:opacity-40 transition-colors">
                {nlpLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : <Send className="w-5 h-5" />}
              </button>
            </form>
          </div>
        </>
      )}

      {/* ═══ DASHBOARD (PINNED) VIEW ═══ */}
      {view === 'dashboard' && (
        <div className="flex-1 overflow-y-auto">
          {pinnedInsights.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-center">
              <LayoutDashboard className="w-12 h-12 text-gray-300 mb-4" />
              <h2 className="text-lg font-semibold text-gray-600 mb-2">No pinned insights yet</h2>
              <p className="text-sm text-gray-400 mb-4">Ask questions in the AI tab and pin results here.</p>
              <button onClick={() => setView('ask')} className="px-4 py-2 bg-cls-blue text-white text-sm rounded-lg hover:bg-cls-navy transition-colors">
                Start asking
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {pinnedInsights.map(insight => (
                <InsightCard key={insight.id} insight={insight} isPinned={true} onPin={() => {}}
                  onUnpin={() => savePins(pinnedInsights.filter(p => p.id !== insight.id))} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
