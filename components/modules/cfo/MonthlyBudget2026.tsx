'use client';

import React, { useState, useEffect } from 'react';
import {
  BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Legend, ReferenceLine, ComposedChart, Area,
} from 'recharts';
import {
  TrendingUp, TrendingDown, DollarSign, Target, Users, BarChart2,
  ChevronDown, ChevronRight, Download,
} from 'lucide-react';

// ─── Formatters ───────────────────────────────────────────────────────────────
const fmt$ = (v: number | null | undefined) => {
  if (v === null || v === undefined || isNaN(v)) return '–';
  const abs  = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000)     return `${sign}$${(abs / 1_000).toFixed(0)}K`;
  return `${sign}$${abs.toFixed(0)}`;
};

const fmt$K = (v: number) => {
  const abs  = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  return `${sign}$${(abs / 1_000).toFixed(0)}K`;
};

const fmtPct  = (v: number) => `${(v * 100).toFixed(1)}%`;
const fmtVar  = (v: number) => `${v >= 0 ? '+' : ''}${fmt$(v)}`;

const MONTHS     = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const NAVY       = '#023F62';
const CLS_GREEN  = '#00CE7C';
const CLS_BLUE   = '#0082CA';

// ─── Types ────────────────────────────────────────────────────────────────────
interface MonthData {
  month:           string;
  monthNum:        number;
  revenue:         number;
  retailSales:     number;
  delivery:        number;
  dirtReceiving:   number;
  cogs:            number;
  grossProfit:     number;
  grossMarginPct:  number;
  totalExpenses:   number;
  operatingIncome: number;
  interestExpense: number;
  netIncome:       number;
  netMarginPct:    number;
  laborTotal:      number;
  laborGross:      number;
  laborPct:        number;
  expenseLines:    { label: string; budget: number }[];
  actual: {
    revenue:         number;
    cogs:            number;
    grossProfit:     number;
    grossMarginPct:  number;
    totalExpenses:   number;
    operatingIncome: number;
    netIncome:       number;
    netMarginPct:    number;
  } | null;
  variance: { revenue: number; grossProfit: number; operatingIncome: number } | null;
}

interface AnnualTotals {
  revenue:         number;
  retailSales:     number;
  delivery:        number;
  dirtReceiving:   number;
  grossProfit:     number;
  grossMarginPct:  number;
  totalExpenses:   number;
  operatingIncome: number;
  netIncome:       number;
  netMarginPct:    number;
  laborTotal:      number;
  laborPct:        number;
  expenseLines:    { label: string; budget: number }[];
}

// ─── KPI Card ─────────────────────────────────────────────────────────────────
function KpiCard({ label, value, sub, icon: Icon, good }: {
  label: string; value: string; sub?: string; icon: React.ElementType; good?: boolean;
}) {
  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-xs text-gray-500 font-medium uppercase tracking-wide">{label}</p>
          <p className={`text-2xl font-bold mt-1 ${good === false ? 'text-red-600' : 'text-gray-900'}`}>{value}</p>
          {sub && <p className="text-xs text-gray-500 mt-0.5">{sub}</p>}
        </div>
        <div className="p-2 rounded-lg bg-blue-50">
          <Icon className="w-5 h-5 text-blue-600" />
        </div>
      </div>
    </div>
  );
}

// ─── Variance badge ───────────────────────────────────────────────────────────
function Var({ v, isExpense = false }: { v: number | null; isExpense?: boolean }) {
  if (v === null || v === undefined) return <span className="text-gray-400 text-xs">–</span>;
  const positive = v > 0;
  const good     = isExpense ? !positive : positive; // under budget for expenses is good
  return (
    <span className={`text-xs font-medium ${good ? 'text-emerald-600' : 'text-red-600'}`}>
      {positive ? '▲' : '▼'} {fmtVar(Math.abs(v))}
    </span>
  );
}

// ─── Custom tooltip ───────────────────────────────────────────────────────────
const ChartTooltip = ({ active, payload, label }: any) => {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-white border border-gray-200 rounded-lg p-3 shadow-lg text-xs">
      <p className="font-semibold text-gray-700 mb-1">{label}</p>
      {payload.map((p: any) => (
        <div key={p.name} className="flex justify-between gap-4">
          <span style={{ color: p.color }}>{p.name}</span>
          <span className="font-medium">{fmt$K(p.value)}</span>
        </div>
      ))}
    </div>
  );
};

// ─── Main Component ───────────────────────────────────────────────────────────
export default function MonthlyBudget2026() {
  const [loading, setLoading]   = useState(true);
  const [monthly, setMonthly]   = useState<MonthData[]>([]);
  const [annual, setAnnual]     = useState<AnnualTotals | null>(null);
  const [tab, setTab]           = useState<'overview' | 'pnl' | 'labor' | 'expenses'>('overview');
  const [expandedMonth, setExpandedMonth] = useState<number | null>(null);

  useEffect(() => {
    fetch('/api/metrics/budget/monthly')
      .then(r => r.json())
      .then(data => {
        if (data.success) {
          setMonthly(data.budget.monthly);
          setAnnual(data.budget.annualTotals);
        }
      })
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-2 border-blue-600 border-t-transparent" />
      </div>
    );
  }

  if (!annual) return <div className="text-center text-gray-500 py-12">Budget data unavailable</div>;

  // Chart data
  const chartData = monthly.map(m => ({
    month:          m.month,
    'Revenue (B)':  Math.round(m.revenue),
    'Gross Profit (B)': Math.round(m.grossProfit),
    'Net Income (B)':   Math.round(m.netIncome),
    'Labor (B)':    Math.round(m.laborTotal),
    ...(m.actual ? {
      'Revenue (A)':      Math.round(m.actual.revenue),
      'Gross Profit (A)': Math.round(m.actual.grossProfit),
    } : {}),
  }));

  const completedMonths = monthly.filter(m => m.actual !== null);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">2026 Monthly Budget</h1>
          <p className="text-sm text-gray-500 mt-0.5">
            Annual plan spread by seasonal revenue pattern · {completedMonths.length} month{completedMonths.length !== 1 ? 's' : ''} with actuals
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs text-gray-500 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
          <Target className="w-3.5 h-3.5 text-amber-600" />
          Net Income target: {fmtPct(annual.netMarginPct)} margin · {fmt$(annual.netIncome)}
        </div>
      </div>

      {/* KPI bar */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <KpiCard label="Annual Revenue"      value={fmt$(annual.revenue)}       sub="2026 budget" icon={DollarSign} />
        <KpiCard label="Gross Profit"        value={fmt$(annual.grossProfit)}   sub={fmtPct(annual.grossMarginPct) + ' margin'} icon={TrendingUp} />
        <KpiCard label="Net Income"          value={fmt$(annual.netIncome)}     sub={fmtPct(annual.netMarginPct) + ' margin'} icon={BarChart2} />
        <KpiCard label="Total Labor Budget"  value={fmt$(annual.laborTotal)}    sub={fmtPct(annual.laborPct) + ' of revenue'} icon={Users} />
      </div>

      {/* Tabs */}
      <div className="flex gap-1 border-b border-gray-200">
        {(['overview', 'pnl', 'labor', 'expenses'] as const).map(t => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-4 py-2 text-sm font-medium capitalize border-b-2 transition-colors ${
              tab === t
                ? 'border-blue-600 text-blue-700'
                : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            {t === 'pnl' ? 'P&L by Month' : t.charAt(0).toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>

      {/* ── OVERVIEW TAB ── */}
      {tab === 'overview' && (
        <div className="space-y-6">
          {/* Revenue + Gross Profit chart */}
          <div className="bg-white border border-gray-200 rounded-lg p-5">
            <h3 className="text-sm font-semibold text-gray-700 mb-4">Revenue & Gross Profit — 2026 Budget by Month</h3>
            <ResponsiveContainer width="100%" height={280}>
              <ComposedChart data={chartData} barGap={4}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tickFormatter={v => `$${(v/1000).toFixed(0)}K`} tick={{ fontSize: 11 }} />
                <Tooltip content={<ChartTooltip />} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="Revenue (B)"      fill={CLS_BLUE}  radius={[3,3,0,0]} />
                <Bar dataKey="Gross Profit (B)" fill={CLS_GREEN} radius={[3,3,0,0]} />
                {completedMonths.length > 0 && (
                  <Line dataKey="Revenue (A)" stroke={NAVY} strokeWidth={2} dot={{ r: 4, fill: NAVY }} strokeDasharray="5 3" />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>

          {/* Net Income chart */}
          <div className="bg-white border border-gray-200 rounded-lg p-5">
            <h3 className="text-sm font-semibold text-gray-700 mb-4">Net Income & Labor — 2026 Budget by Month</h3>
            <ResponsiveContainer width="100%" height={220}>
              <ComposedChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tickFormatter={v => `$${(v/1000).toFixed(0)}K`} tick={{ fontSize: 11 }} />
                <Tooltip content={<ChartTooltip />} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <ReferenceLine y={0} stroke="#dc2626" strokeDasharray="4 2" />
                <Bar   dataKey="Labor (B)"      fill="#f59e0b"  radius={[3,3,0,0]} />
                <Line  dataKey="Net Income (B)" stroke={CLS_GREEN} strokeWidth={2.5} dot={{ r: 4, fill: CLS_GREEN }} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>

          {/* Seasonal table */}
          <div className="bg-white border border-gray-200 rounded-lg p-5">
            <h3 className="text-sm font-semibold text-gray-700 mb-4">Monthly Summary Table</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-gray-200">
                    <th className="text-left py-2 px-2 font-semibold text-gray-600">Month</th>
                    <th className="text-right py-2 px-2 font-semibold text-gray-600">Revenue</th>
                    <th className="text-right py-2 px-2 font-semibold text-gray-600">Gross Profit</th>
                    <th className="text-right py-2 px-2 font-semibold text-gray-600">GM%</th>
                    <th className="text-right py-2 px-2 font-semibold text-gray-600">Expenses</th>
                    <th className="text-right py-2 px-2 font-semibold text-gray-600">Net Income</th>
                    <th className="text-right py-2 px-2 font-semibold text-gray-600">NM%</th>
                    <th className="text-right py-2 px-2 font-semibold text-gray-600">Labor</th>
                    <th className="text-right py-2 px-2 font-semibold text-gray-600">Labor%</th>
                    {completedMonths.length > 0 && <th className="text-right py-2 px-2 font-semibold text-gray-600">Act. Rev</th>}
                    {completedMonths.length > 0 && <th className="text-right py-2 px-2 font-semibold text-gray-600">Rev Var</th>}
                  </tr>
                </thead>
                <tbody>
                  {monthly.map((m, i) => (
                    <tr key={m.month} className={`border-b border-gray-100 ${i % 2 === 0 ? 'bg-gray-50/50' : ''} ${m.actual ? 'bg-blue-50/30' : ''}`}>
                      <td className="py-2 px-2 font-medium text-gray-700">{m.month}</td>
                      <td className="py-2 px-2 text-right text-gray-700">{fmt$K(m.revenue)}</td>
                      <td className="py-2 px-2 text-right text-emerald-700 font-medium">{fmt$K(m.grossProfit)}</td>
                      <td className="py-2 px-2 text-right text-gray-600">{fmtPct(m.grossMarginPct)}</td>
                      <td className="py-2 px-2 text-right text-gray-700">{fmt$K(m.totalExpenses)}</td>
                      <td className={`py-2 px-2 text-right font-semibold ${m.netIncome >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                        {fmt$K(m.netIncome)}
                      </td>
                      <td className="py-2 px-2 text-right text-gray-600">{fmtPct(m.netMarginPct)}</td>
                      <td className="py-2 px-2 text-right text-amber-700">{fmt$K(m.laborTotal)}</td>
                      <td className="py-2 px-2 text-right text-gray-600">{fmtPct(m.laborPct)}</td>
                      {completedMonths.length > 0 && (
                        <td className="py-2 px-2 text-right text-blue-700 font-medium">
                          {m.actual ? fmt$K(m.actual.revenue) : '–'}
                        </td>
                      )}
                      {completedMonths.length > 0 && (
                        <td className="py-2 px-2 text-right">
                          {m.variance ? <Var v={m.variance.revenue} /> : '–'}
                        </td>
                      )}
                    </tr>
                  ))}
                  {/* Totals row */}
                  <tr className="border-t-2 border-gray-300 font-semibold bg-gray-100">
                    <td className="py-2 px-2">ANNUAL</td>
                    <td className="py-2 px-2 text-right">{fmt$K(annual.revenue)}</td>
                    <td className="py-2 px-2 text-right text-emerald-700">{fmt$K(annual.grossProfit)}</td>
                    <td className="py-2 px-2 text-right">{fmtPct(annual.grossMarginPct)}</td>
                    <td className="py-2 px-2 text-right">{fmt$K(annual.totalExpenses)}</td>
                    <td className="py-2 px-2 text-right text-emerald-700">{fmt$K(annual.netIncome)}</td>
                    <td className="py-2 px-2 text-right">{fmtPct(annual.netMarginPct)}</td>
                    <td className="py-2 px-2 text-right text-amber-700">{fmt$K(annual.laborTotal)}</td>
                    <td className="py-2 px-2 text-right">{fmtPct(annual.laborPct)}</td>
                    {completedMonths.length > 0 && <td className="py-2 px-2 text-right text-blue-700">{fmt$K(completedMonths.reduce((a,m)=>a+(m.actual?.revenue??0),0))}</td>}
                    {completedMonths.length > 0 && <td className="py-2 px-2 text-right"><Var v={completedMonths.reduce((a,m)=>a+(m.variance?.revenue??0),0)} /></td>}
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ── P&L BY MONTH TAB ── */}
      {tab === 'pnl' && (
        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr style={{ backgroundColor: NAVY }}>
                  <th className="text-left py-3 px-3 text-white font-semibold w-44">Account</th>
                  {MONTHS.map(m => (
                    <th key={m} className="text-right py-3 px-2 text-white font-semibold min-w-[80px]">{m}</th>
                  ))}
                  <th className="text-right py-3 px-3 text-white font-semibold min-w-[90px]">Annual</th>
                </tr>
              </thead>
              <tbody>
                {/* Income */}
                <PLSectionHeader label="INCOME" colSpan={14} />
                <PLRow label="Retail Sales"    values={monthly.map(m=>m.retailSales)}   annual={annual.revenue - annual.delivery - annual.dirtReceiving} indent />
                <PLRow label="Delivery"         values={monthly.map(m=>m.delivery)}      annual={annual.delivery} indent />
                <PLRow label="Dirt Receiving"   values={monthly.map(m=>m.dirtReceiving)} annual={annual.dirtReceiving} indent />
                <PLTotalRow label="TOTAL REVENUE" values={monthly.map(m=>m.revenue)} annual={annual.revenue} />

                {/* COGS */}
                <PLSectionHeader label="COST OF GOODS SOLD" colSpan={14} />
                <PLRow label="Cost of Goods Sold" values={monthly.map(m=>m.cogs)} annual={annual.grossProfit > 0 ? annual.revenue - annual.grossProfit : 0} indent />
                <PLTotalRow label="GROSS PROFIT" values={monthly.map(m=>m.grossProfit)} annual={annual.grossProfit} green />
                <PLPctRow   label="Gross Margin %" values={monthly.map(m=>m.grossMarginPct)} annual={annual.grossMarginPct} />

                {/* Expenses */}
                <PLSectionHeader label="OPERATING EXPENSES" colSpan={14} />
                {annual.expenseLines.map(line => (
                  <PLRow
                    key={line.label}
                    label={line.label}
                    values={monthly.map(m => m.expenseLines.find(e => e.label === line.label)?.budget ?? 0)}
                    annual={line.budget}
                    indent
                  />
                ))}
                <PLTotalRow label="TOTAL EXPENSES" values={monthly.map(m=>m.totalExpenses)} annual={annual.totalExpenses} red />

                {/* Operating Income */}
                <PLTotalRow label="NET OPERATING INCOME" values={monthly.map(m=>m.operatingIncome)} annual={annual.operatingIncome} bold />

                {/* Interest */}
                <PLSectionHeader label="OTHER EXPENSE" colSpan={14} />
                <PLRow label="Interest Expense" values={monthly.map(m=>m.interestExpense)} annual={annual.operatingIncome - annual.netIncome} indent />

                {/* Net Income */}
                <PLTotalRow label="NET INCOME" values={monthly.map(m=>m.netIncome)} annual={annual.netIncome} green bold />
                <PLPctRow   label="Net Margin %" values={monthly.map(m=>m.netMarginPct)} annual={annual.netMarginPct} />
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── LABOR TAB ── */}
      {tab === 'labor' && (
        <div className="space-y-6">
          {/* Labor vs Revenue chart */}
          <div className="bg-white border border-gray-200 rounded-lg p-5">
            <h3 className="text-sm font-semibold text-gray-700 mb-4">Monthly Labor Cost vs Revenue</h3>
            <ResponsiveContainer width="100%" height={260}>
              <ComposedChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tickFormatter={v => `$${(v/1000).toFixed(0)}K`} tick={{ fontSize: 11 }} />
                <Tooltip content={<ChartTooltip />} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="Revenue (B)" fill={CLS_BLUE}  radius={[3,3,0,0]} opacity={0.4} />
                <Bar dataKey="Labor (B)"   fill="#f59e0b"   radius={[3,3,0,0]} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>

          {/* Labor detail table */}
          <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3 border-b border-gray-200" style={{ backgroundColor: NAVY }}>
              <h3 className="text-sm font-semibold text-white">Monthly Labor Budget Detail</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-200">
                    <th className="text-left py-2 px-3 font-semibold text-gray-600">Category</th>
                    {MONTHS.map(m => <th key={m} className="text-right py-2 px-2 font-semibold text-gray-600">{m}</th>)}
                    <th className="text-right py-2 px-3 font-semibold text-gray-600">Annual</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-b border-gray-100">
                    <td className="py-2 px-3 text-gray-600 pl-6">Gross Payroll</td>
                    {monthly.map(m => <td key={m.month} className="py-2 px-2 text-right text-gray-700">{fmt$K(m.laborGross)}</td>)}
                    <td className="py-2 px-3 text-right font-medium text-gray-700">{fmt$K(annual.laborTotal - annual.laborTotal * 0.1279)}</td>
                  </tr>
                  <tr className="border-b border-gray-100">
                    <td className="py-2 px-3 text-gray-600 pl-6">Employer Taxes & Burden (14.45%)</td>
                    {monthly.map(m => <td key={m.month} className="py-2 px-2 text-right text-amber-700">{fmt$K(m.laborTotal - m.laborGross)}</td>)}
                    <td className="py-2 px-3 text-right font-medium text-amber-700">{fmt$K(annual.laborTotal - monthly.reduce((a,m)=>a+m.laborGross,0))}</td>
                  </tr>
                  <tr className="border-b-2 border-gray-300 font-semibold bg-gray-50">
                    <td className="py-2 px-3">TOTAL LABOR COST</td>
                    {monthly.map(m => <td key={m.month} className="py-2 px-2 text-right text-amber-700">{fmt$K(m.laborTotal)}</td>)}
                    <td className="py-2 px-3 text-right text-amber-700">{fmt$K(annual.laborTotal)}</td>
                  </tr>
                  <tr className="border-b border-gray-100">
                    <td className="py-2 px-3 text-gray-500 italic pl-6">Labor % of Revenue</td>
                    {monthly.map(m => <td key={m.month} className={`py-2 px-2 text-right italic ${m.laborPct > 0.16 ? 'text-red-600' : 'text-emerald-600'}`}>{fmtPct(m.laborPct)}</td>)}
                    <td className="py-2 px-3 text-right italic text-gray-600">{fmtPct(annual.laborPct)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div className="px-5 py-3 border-t border-gray-100 bg-amber-50 text-xs text-amber-800">
              Target: labor cost below 16% of revenue each month · Red = over target
            </div>
          </div>

          {/* Dept breakdown */}
          <div className="bg-white border border-gray-200 rounded-lg p-5">
            <h3 className="text-sm font-semibold text-gray-700 mb-4">Department Breakdown (Annual)</h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              {[
                { dept: 'Loaders',    hc: 4, total: 206_298.41, pct: 0.2173 },
                { dept: 'Office',     hc: 3, total: 143_812.62, pct: 0.1515 },
                { dept: 'Drivers',    hc: 5, total: 363_802.50, pct: 0.3833 },
                { dept: 'Management', hc: 2, total: 235_148.97, pct: 0.2479 },
              ].map(d => (
                <div key={d.dept} className="border border-gray-200 rounded-lg p-3">
                  <p className="text-xs font-semibold text-gray-500 uppercase">{d.dept}</p>
                  <p className="text-lg font-bold text-gray-900 mt-1">{fmt$(d.total)}</p>
                  <p className="text-xs text-gray-500">{d.hc} headcount · {fmtPct(d.pct)} of labor</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ── EXPENSES TAB ── */}
      {tab === 'expenses' && (
        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3 border-b border-gray-200" style={{ backgroundColor: NAVY }}>
            <h3 className="text-sm font-semibold text-white">Operating Expense Detail — 2026 Annual Budget</h3>
          </div>
          <div className="divide-y divide-gray-100">
            {annual.expenseLines.map((line, i) => {
              const pct = line.budget / annual.revenue;
              const barWidth = Math.max(0, Math.min(100, (Math.abs(line.budget) / annual.totalExpenses) * 100));
              return (
                <div key={i} className="px-5 py-2.5 hover:bg-gray-50 flex items-center gap-3">
                  <div className="w-48 text-xs text-gray-700 font-medium">{line.label}</div>
                  <div className="flex-1 h-2 bg-gray-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${line.budget < 0 ? 'bg-emerald-400' : 'bg-blue-400'}`}
                      style={{ width: `${barWidth}%` }}
                    />
                  </div>
                  <div className="w-24 text-right text-xs font-medium text-gray-900">{fmt$(line.budget)}</div>
                  <div className="w-16 text-right text-xs text-gray-500">{fmtPct(Math.abs(pct))}</div>
                  <div className="w-20 text-right text-xs text-gray-500">{fmt$K(line.budget / 12)}/mo</div>
                </div>
              );
            })}
            <div className="px-5 py-3 bg-gray-50 flex items-center gap-3 font-semibold">
              <div className="w-48 text-sm text-gray-700">TOTAL EXPENSES</div>
              <div className="flex-1" />
              <div className="w-24 text-right text-sm text-red-600">{fmt$(annual.totalExpenses)}</div>
              <div className="w-16 text-right text-sm text-gray-600">{fmtPct(annual.totalExpenses / annual.revenue)}</div>
              <div className="w-20 text-right text-sm text-gray-600">{fmt$K(annual.totalExpenses / 12)}/mo</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── P&L Table Sub-components ─────────────────────────────────────────────────
function PLSectionHeader({ label, colSpan }: { label: string; colSpan: number }) {
  return (
    <tr style={{ backgroundColor: CLS_BLUE }}>
      <td colSpan={colSpan} className="py-1.5 px-3 text-white text-xs font-semibold">{label}</td>
    </tr>
  );
}

function PLRow({ label, values, annual, indent = false }: {
  label: string; values: number[]; annual: number; indent?: boolean;
}) {
  return (
    <tr className="border-b border-gray-100 hover:bg-gray-50">
      <td className={`py-1.5 px-3 text-xs text-gray-600 ${indent ? 'pl-6' : ''}`}>{label}</td>
      {values.map((v, i) => (
        <td key={i} className="py-1.5 px-2 text-right text-xs text-gray-700 tabular-nums">{fmt$K(v)}</td>
      ))}
      <td className="py-1.5 px-3 text-right text-xs font-medium text-gray-800 tabular-nums">{fmt$(annual)}</td>
    </tr>
  );
}

function PLTotalRow({ label, values, annual, green, red, bold }: {
  label: string; values: number[]; annual: number; green?: boolean; red?: boolean; bold?: boolean;
}) {
  const textCls = green ? 'text-emerald-700' : red ? 'text-red-700' : 'text-gray-900';
  return (
    <tr className="border-t-2 border-gray-200 bg-gray-50">
      <td className={`py-2 px-3 text-xs font-bold ${textCls}`}>{label}</td>
      {values.map((v, i) => (
        <td key={i} className={`py-2 px-2 text-right text-xs font-semibold tabular-nums ${v < 0 ? 'text-red-600' : textCls}`}>
          {fmt$K(v)}
        </td>
      ))}
      <td className={`py-2 px-3 text-right text-xs font-bold tabular-nums ${annual < 0 ? 'text-red-600' : textCls}`}>{fmt$(annual)}</td>
    </tr>
  );
}

function PLPctRow({ label, values, annual }: { label: string; values: number[]; annual: number }) {
  return (
    <tr className="border-b border-gray-100">
      <td className="py-1 px-3 text-xs text-gray-400 italic pl-6">{label}</td>
      {values.map((v, i) => (
        <td key={i} className="py-1 px-2 text-right text-xs text-gray-500 italic tabular-nums">{fmtPct(v)}</td>
      ))}
      <td className="py-1 px-3 text-right text-xs text-gray-500 italic tabular-nums">{fmtPct(annual)}</td>
    </tr>
  );
}
