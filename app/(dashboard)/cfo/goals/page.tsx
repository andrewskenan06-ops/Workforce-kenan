'use client';

import { useEffect, useState } from 'react';
import {
  RefreshCw, CheckCircle2, AlertTriangle, XCircle,
  TrendingUp, TrendingDown, Globe, Percent,
} from 'lucide-react';

// ============================================================
// TARGETS — edit these to change your goals
// ============================================================
const TARGETS = {
  grossMarginPercent:  50,   // %  — "get margin to over 50%"
  onlineSalesPercent:  30,   // %  — "sell more online"
  revenueGrowthPercent: 15,  // %  — YoY growth
  avgOrderValue:       600,  // $
};

// ============================================================
// HELPERS
// ============================================================
function fmtCurrency(n: number) {
  if (n >= 1000000) return `$${(n / 1000000).toFixed(2)}M`;
  if (n >= 1000)    return `$${(n / 1000).toFixed(1)}k`;
  return `$${(n ?? 0).toFixed(0)}`;
}
function fmtPct(n: number) { return `${(n ?? 0).toFixed(1)}%`; }
function pctOf(a: number, b: number) { return b > 0 ? (a / b) * 100 : 0; }
function growth(curr: number, prev: number) {
  if (!prev) return 0;
  return ((curr - prev) / prev) * 100;
}

// How close are we? 0–100 (can exceed 100 = goal beat)
function progress(current: number, target: number, higherIsBetter = true) {
  if (!target) return 100;
  return higherIsBetter ? Math.min((current / target) * 100, 120) : Math.min((target / current) * 100, 120);
}

type Status = 'met' | 'close' | 'behind';
function status(pct: number): Status {
  if (pct >= 100) return 'met';
  if (pct >= 80)  return 'close';
  return 'behind';
}

const STATUS_CONFIG: Record<Status, {
  label: string; Icon: any; barColor: string; badgeClass: string; textClass: string;
}> = {
  met:    { label: 'On Track',  Icon: CheckCircle2,   barColor: '#10b981', badgeClass: 'bg-emerald-100 text-emerald-700', textClass: 'text-emerald-700' },
  close:  { label: 'Getting Close', Icon: AlertTriangle, barColor: '#f59e0b', badgeClass: 'bg-yellow-100 text-yellow-700',  textClass: 'text-yellow-700'  },
  behind: { label: 'Off Track', Icon: XCircle,        barColor: '#ef4444', badgeClass: 'bg-red-100 text-red-700',          textClass: 'text-red-700'    },
};

const PERIOD_OPTIONS = [
  { label: 'MTD',     value: 'mtd'    },
  { label: 'QTD',     value: 'qtd'    },
  { label: 'YTD',     value: 'ytd'    },
  { label: 'Last 30d', value: 'last30' },
  { label: 'Last 90d', value: 'last90' },
];

// ============================================================
// GOAL CARD
// ============================================================
function GoalCard({
  label, subLabel, current, target, unit = '%', higherIsBetter = true,
  trendCurrent, trendPrev, detail,
}: {
  label: string; subLabel: string;
  current: number; target: number;
  unit?: string;
  higherIsBetter?: boolean;
  trendCurrent?: number; trendPrev?: number;
  detail?: string;
}) {
  const prog  = progress(current, target, higherIsBetter);
  const st    = status(prog);
  const cfg   = STATUS_CONFIG[st];
  const Icon  = cfg.Icon;
  const trendVal = (trendCurrent !== undefined && trendPrev !== undefined)
    ? growth(trendCurrent, trendPrev) : null;
  const displayVal = unit === '$' ? fmtCurrency(current) : `${current.toFixed(1)}${unit}`;
  const displayTgt = unit === '$' ? fmtCurrency(target)  : `${target}${unit}`;

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-5 hover:shadow-md transition-shadow">
      {/* Header */}
      <div className="flex items-start justify-between mb-4">
        <div>
          <p className="text-gray-500 text-xs font-medium uppercase tracking-wide">{label}</p>
          <p className="text-gray-400 text-xs mt-0.5">{subLabel}</p>
        </div>
        <span className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${cfg.badgeClass}`}>
          <Icon className="w-3 h-3" />{cfg.label}
        </span>
      </div>

      {/* Value */}
      <div className="flex items-baseline gap-3 mb-3">
        <span className="text-3xl font-bold text-cls-navy">{displayVal}</span>
        <span className="text-gray-400 text-sm">target: {displayTgt}</span>
      </div>

      {/* Progress bar */}
      <div className="h-3 bg-gray-100 rounded-full overflow-hidden mb-2">
        <div
          className="h-full rounded-full transition-all duration-700"
          style={{ width: `${Math.min(prog, 100)}%`, backgroundColor: cfg.barColor }}
        />
      </div>
      <div className="flex items-center justify-between text-xs">
        <span className={`font-medium ${cfg.textClass}`}>
          {prog >= 100
            ? `Goal exceeded by ${(prog - 100).toFixed(1)}%`
            : `${prog.toFixed(0)}% of goal`}
        </span>
        {trendVal !== null && (
          <span className={`flex items-center gap-0.5 font-medium ${trendVal >= 0 ? 'text-emerald-600' : 'text-red-500'}`}>
            {trendVal >= 0 ? <TrendingUp className="w-3.5 h-3.5" /> : <TrendingDown className="w-3.5 h-3.5" />}
            {Math.abs(trendVal).toFixed(1)}% vs prior year
          </span>
        )}
      </div>

      {/* Extra detail */}
      {detail && <p className="text-xs text-gray-400 mt-3 pt-3 border-t border-gray-100">{detail}</p>}
    </div>
  );
}

// ============================================================
// MARGIN BY CATEGORY
// ============================================================
function MarginByCategory({ categories }: { categories: any[] }) {
  const sorted = [...categories].sort((a, b) => b.marginPercent - a.marginPercent);
  const target = TARGETS.grossMarginPercent;

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-5">
      <h3 className="font-semibold text-gray-700 mb-1 flex items-center gap-2">
        <Percent className="w-4 h-4 text-gray-400" />
        Margin by Category
      </h3>
      <p className="text-xs text-gray-400 mb-4">
        Categories below {target}% target — opportunities to improve pricing or mix
      </p>
      <div className="space-y-3">
        {sorted.map((cat, i) => {
          const m = cat.marginPercent;
          const isAbove = m >= target;
          const barColor = m >= target ? '#10b981' : m >= 35 ? '#f59e0b' : '#ef4444';
          return (
            <div key={i}>
              <div className="flex items-center justify-between mb-1 text-sm">
                <span className="text-gray-700 truncate max-w-[200px]">{cat.category}</span>
                <div className="flex items-center gap-3 flex-shrink-0">
                  <span className="text-gray-400 text-xs">{fmtCurrency(cat.revenue)}</span>
                  <span className={`font-bold tabular-nums ${isAbove ? 'text-emerald-600' : m >= 35 ? 'text-yellow-600' : 'text-red-500'}`}>
                    {m.toFixed(1)}%
                  </span>
                  {!isAbove && (
                    <span className="text-red-400 text-xs">
                      {(target - m).toFixed(1)}% gap
                    </span>
                  )}
                </div>
              </div>
              <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                <div className="h-full rounded-full" style={{ width: `${Math.min((m / 60) * 100, 100)}%`, backgroundColor: barColor }} />
              </div>
            </div>
          );
        })}
      </div>
      <div className="mt-4 pt-3 border-t border-gray-100 flex items-center gap-3 text-xs">
        <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 bg-emerald-500 rounded-full inline-block"/>&ge;50% target</span>
        <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 bg-yellow-400 rounded-full inline-block"/>35–50% improving</span>
        <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 bg-red-400 rounded-full inline-block"/>&lt;35% priority</span>
      </div>
    </div>
  );
}

// ============================================================
// ONLINE VS OFFLINE
// ============================================================
function ChannelBreakdown({ channels }: { channels: any[] }) {
  const total = channels.reduce((s, c) => s + c.revenue, 0);
  const online = channels.find(c => c.channel === 'Online');
  const offline = channels.find(c => c.channel === 'Offline');
  const onlinePct = total > 0 ? pctOf(online?.revenue ?? 0, total) : 0;
  const target = TARGETS.onlineSalesPercent;

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-5">
      <h3 className="font-semibold text-gray-700 mb-1 flex items-center gap-2">
        <Globe className="w-4 h-4 text-gray-400" />
        Online vs In-Store / Phone
      </h3>
      <p className="text-xs text-gray-400 mb-5">Goal: {target}%+ of revenue from online channels</p>

      {channels.length === 0 || total === 0 ? (
        <p className="text-gray-400 text-sm text-center py-4">
          No channel data yet. Ensure NetSuite orders are tagged with a source field.
        </p>
      ) : (
        <div className="space-y-4">
          {channels.map((ch, i) => {
            const share = pctOf(ch.revenue, total);
            const isOnline = ch.channel === 'Online';
            return (
              <div key={i}>
                <div className="flex items-center justify-between mb-1 text-sm">
                  <span className="font-medium text-gray-700">{ch.channel}</span>
                  <div className="flex items-center gap-3">
                    <span className="text-gray-400 text-xs">{ch.transactions.toLocaleString()} orders</span>
                    <span className="font-bold text-gray-800">{fmtCurrency(ch.revenue)}</span>
                    <span className="font-bold text-gray-600 w-10 text-right">{share.toFixed(0)}%</span>
                  </div>
                </div>
                <div className="h-3 bg-gray-100 rounded-full overflow-hidden">
                  <div className="h-full rounded-full"
                    style={{ width: `${share}%`, backgroundColor: isOnline ? '#3b82f6' : '#94a3b8' }} />
                </div>
                <div className="flex justify-between text-xs text-gray-400 mt-0.5">
                  <span>Avg order: {fmtCurrency(ch.avgOrderValue)} · Margin: {ch.marginPercent.toFixed(1)}%</span>
                </div>
              </div>
            );
          })}

          {/* Online gap analysis */}
          <div className="mt-2 pt-4 border-t border-gray-100">
            {onlinePct >= target ? (
              <p className="text-xs text-emerald-600 font-medium">
                Online goal met — {onlinePct.toFixed(1)}% of revenue is online, above the {target}% target.
              </p>
            ) : (
              <p className="text-xs text-gray-500">
                To hit the {target}% online goal, you need{' '}
                <strong>{fmtCurrency(((target / 100) * total) - (online?.revenue ?? 0))}</strong> more in online revenue this period.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================
// MAIN PAGE
// ============================================================
export default function GoalsPage() {
  const [period, setPeriod] = useState('ytd');
  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState<any>(null);
  const [prevSummary, setPrevSummary] = useState<any>(null);
  const [categories, setCategories] = useState<any[]>([]);
  const [channels, setChannels] = useState<any[]>([]);

  const fetchAll = async () => {
    setLoading(true);
    try {
      const compareYear = new Date().getFullYear() - 1;
      const [sumRes, catRes, chRes] = await Promise.all([
        fetch(`/api/metrics/sales?view=summary&period=${period}&compareYear=${compareYear}`),
        fetch(`/api/metrics/sales?view=categories&period=${period}`),
        fetch(`/api/metrics/sales?view=channels&period=${period}`),
      ]);
      const [sumData, catData, chData] = await Promise.all([
        sumRes.json(), catRes.json(), chRes.json(),
      ]);
      if (sumData.success) {
        setSummary(sumData.data);
        setPrevSummary(sumData.comparison);
      }
      if (catData.success) setCategories(catData.data);
      if (chData.success)  setChannels(chData.data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchAll(); }, [period]);

  if (loading && !summary) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="flex items-center gap-3 text-gray-500">
          <RefreshCw className="w-5 h-5 animate-spin" />
          <span>Loading goals...</span>
        </div>
      </div>
    );
  }

  const onlineRevenue  = channels.find(c => c.channel === 'Online')?.revenue ?? 0;
  const totalRevenue   = channels.reduce((s, c) => s + c.revenue, 0) || summary?.totalRevenue || 1;
  const onlinePct      = pctOf(onlineRevenue, totalRevenue);
  const marginPct      = summary?.grossMarginPercent ?? 0;
  const revenueGrowth  = growth(summary?.totalRevenue ?? 0, prevSummary?.totalRevenue ?? 0);
  const aov            = summary?.avgOrderValue ?? 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-cls-navy">Goals & Benchmarks</h1>
          <p className="text-gray-500 text-sm">Track progress toward your key business targets</p>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1 bg-gray-100 rounded-lg p-1">
            {PERIOD_OPTIONS.map(opt => (
              <button key={opt.value} onClick={() => setPeriod(opt.value)}
                className={`px-3 py-1.5 text-sm rounded-md transition-colors ${period === opt.value ? 'bg-cls-navy text-white' : 'text-gray-600 hover:text-gray-900'}`}>
                {opt.label}
              </button>
            ))}
          </div>
          <button onClick={fetchAll} disabled={loading} className="p-2 text-gray-400 hover:text-gray-700">
            <RefreshCw className={`w-5 h-5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Goal Cards */}
      {summary && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <GoalCard
            label="Gross Margin"
            subLabel="Target ≥ 50% — pricing & product mix"
            current={marginPct}
            target={TARGETS.grossMarginPercent}
            unit="%"
            trendCurrent={summary.totalProfit}
            trendPrev={prevSummary?.totalProfit}
            detail={
              marginPct < TARGETS.grossMarginPercent
                ? `Need ${(TARGETS.grossMarginPercent - marginPct).toFixed(1)} more margin points. See category breakdown below.`
                : `Margin target achieved — keep pricing discipline.`
            }
          />

          <GoalCard
            label="Online Sales"
            subLabel="Target ≥ 30% of revenue from online channels"
            current={onlinePct}
            target={TARGETS.onlineSalesPercent}
            unit="%"
            detail={
              onlinePct < TARGETS.onlineSalesPercent
                ? `Online is ${onlinePct.toFixed(1)}% of revenue. Need +${(TARGETS.onlineSalesPercent - onlinePct).toFixed(1)}% to hit goal.`
                : `Online goal met at ${onlinePct.toFixed(1)}%.`
            }
          />

          <GoalCard
            label="Revenue Growth"
            subLabel="vs same period prior year"
            current={revenueGrowth}
            target={TARGETS.revenueGrowthPercent}
            unit="%"
            trendCurrent={summary.totalRevenue}
            trendPrev={prevSummary?.totalRevenue}
            detail={
              prevSummary?.totalRevenue
                ? `${fmtCurrency(summary.totalRevenue)} this period vs ${fmtCurrency(prevSummary.totalRevenue)} prior year.`
                : `No prior year data available for this period yet.`
            }
          />

          <GoalCard
            label="Avg Order Value"
            subLabel="Revenue per transaction"
            current={aov}
            target={TARGETS.avgOrderValue}
            unit="$"
            trendCurrent={summary.avgOrderValue}
            trendPrev={prevSummary?.avgOrderValue}
            detail={
              `${summary.transactionCount?.toLocaleString()} orders · `
              + (aov < TARGETS.avgOrderValue
                ? `Need $${(TARGETS.avgOrderValue - aov).toFixed(0)} more per order to hit target.`
                : `AOV goal exceeded.`)
            }
          />
        </div>
      )}

      {/* Breakdown panels */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {categories.length > 0 && <MarginByCategory categories={categories} />}
        {<ChannelBreakdown channels={channels} />}
      </div>

      {/* Edit targets note */}
      <p className="text-xs text-gray-400 border border-gray-200 rounded-lg px-4 py-3 bg-gray-50">
        <strong>Targets:</strong> Margin {TARGETS.grossMarginPercent}% · Online {TARGETS.onlineSalesPercent}% · Revenue growth {TARGETS.revenueGrowthPercent}% · AOV ${TARGETS.avgOrderValue}.
        To update targets, edit the <code className="bg-white border px-1 rounded">TARGETS</code> constant in <code className="bg-white border px-1 rounded">app/(dashboard)/cfo/goals/page.tsx</code>.
      </p>
    </div>
  );
}
