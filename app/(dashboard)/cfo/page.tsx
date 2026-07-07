'use client';

import { useEffect, useState } from 'react';
import { MetricCard } from '@/components/ui/MetricCard';
import { LineChartComponent, ProgressBar } from '@/components/charts/Charts';
import { DashboardMetrics } from '@/types';
import {
  DollarSign,
  TrendingUp,
  Target,
  Users,
  ArrowUpRight,
  ArrowDownRight,
  AlertTriangle,
} from 'lucide-react';
import Link from 'next/link';

// Format currency
const formatCurrency = (value: number) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  }).format(value);

const formatPercent = (value: number) => `${value.toFixed(1)}%`;

const PERIOD_OPTIONS = [
  { value: 'today',       label: 'Today' },
  { value: 'yesterday',   label: 'Yesterday' },
  { value: 'wtd',         label: 'Week to Date' },
  { value: 'mtd',         label: 'Month to Date' },
  { value: 'qtd',         label: 'Quarter to Date' },
  { value: 'ytd',         label: 'Year to Date' },
  { value: 'last7',       label: 'Last 7 Days' },
  { value: 'last30',      label: 'Last 30 Days' },
  { value: 'last90',      label: 'Last 90 Days' },
  { value: 'last12months', label: 'Last 12 Months' },
  { value: 'lastYear',    label: 'Full Last Year' },
];

const currentYear = new Date().getFullYear();
const COMPARE_OPTIONS = [
  { value: '',                      label: 'No Comparison' },
  { value: String(currentYear - 1), label: `vs ${currentYear - 1}` },
  { value: String(currentYear - 2), label: `vs ${currentYear - 2}` },
  { value: String(currentYear - 3), label: `vs ${currentYear - 3}` },
  { value: String(currentYear - 4), label: `vs ${currentYear - 4}` },
];

const PERIOD_LABELS: Record<string, string> = {
  today: 'Today', yesterday: 'Yesterday', wtd: 'Week to Date',
  mtd: 'Month to Date', qtd: 'Quarter to Date', ytd: 'Year to Date',
  last7: 'Last 7 Days', last30: 'Last 30 Days', last90: 'Last 90 Days',
  last12months: 'Last 12 Months', lastYear: 'Full Last Year',
};

// Inline delta badge shown below a metric value
function Delta({ current, previous, isPercent = false }: { current: number; previous: number; isPercent?: boolean }) {
  if (!previous) return null;
  const pct = ((current - previous) / Math.abs(previous)) * 100;
  const positive = pct >= 0;
  return (
    <span className={`inline-flex items-center gap-0.5 text-xs font-medium mt-0.5 ${positive ? 'text-cls-green' : 'text-red-500'}`}>
      {positive ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
      {Math.abs(pct).toFixed(1)}%
      {' '}<span className="text-gray-400 font-normal">
        ({isPercent ? formatPercent(previous) : formatCurrency(previous)})
      </span>
    </span>
  );
}

export default function CFODashboard() {
  const [data, setData] = useState<DashboardMetrics | null>(null);
  const [comparison, setComparison] = useState<DashboardMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [period, setPeriod] = useState('ytd');
  const [compareYear, setCompareYear] = useState('');

  // Targets
  const GROSS_MARGIN_TARGET = 35;
  const NET_MARGIN_TARGET_MIN = 10;
  const NET_MARGIN_TARGET_MAX = 15;
  const EBITDA_TARGET = 650000;

  useEffect(() => {
    async function fetchData() {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ period });
        if (compareYear) params.set('compareYear', compareYear);
        const res = await fetch(`/api/metrics/summary?${params}`);
        const json = await res.json();
        if (json.success) {
          setData(json.data);
          setComparison(json.comparison ?? null);
        } else {
          setError(json.error);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to fetch data');
      } finally {
        setLoading(false);
      }
    }
    fetchData();
  }, [period, compareYear]);

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-8 bg-gray-200 rounded w-64"></div>
        <div className="grid grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="h-32 bg-gray-200 rounded-lg"></div>
          ))}
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-6 bg-red-50 rounded-lg border border-red-200">
        <h3 className="text-red-800 font-medium">Error loading dashboard</h3>
        <p className="text-red-600 text-sm mt-1">{error || 'No data available'}</p>
      </div>
    );
  }

  const { pl, grossMargin, sales, labor } = data;
  const comp = comparison;

  // Calculate EBITDA (simplified - operating income)
  const estimatedEBITDA = pl.operatingIncome;
  const ebitdaProgress = (estimatedEBITDA / EBITDA_TARGET) * 100;

  return (
    <div className="space-y-6">
      {/* Header with Targets */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-cls-navy">Executive Summary</h1>
          <p className="text-gray-600">{PERIOD_LABELS[period] || 'Year to Date'} Performance</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Period Selector */}
          <select
            value={period}
            onChange={e => setPeriod(e.target.value)}
            className="px-3 py-1.5 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-cls-blue focus:border-cls-blue"
          >
            {PERIOD_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>

          {/* Comparison Selector */}
          <select
            value={compareYear}
            onChange={e => setCompareYear(e.target.value)}
            className="px-3 py-1.5 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-cls-blue focus:border-cls-blue"
          >
            {COMPARE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>

          {/* Target Progress */}
          <div className="flex gap-6 bg-white px-4 py-3 rounded-lg border border-gray-200">
            <div className="w-40">
              <ProgressBar
                value={grossMargin.grossMarginPercent}
                target={GROSS_MARGIN_TARGET}
                label="Gross Margin"
                size="sm"
              />
            </div>
            <div className="w-40">
              <ProgressBar
                value={pl.netMarginPercent}
                target={NET_MARGIN_TARGET_MIN}
                label="Net Margin"
                size="sm"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Key Metrics */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-lg border border-gray-200 p-4 shadow-sm">
          <MetricCard
            title="Revenue"
            value={formatCurrency(pl.revenue)}
            subtitle={`Total Income — ${PERIOD_LABELS[period] || period}`}
            icon={<DollarSign className="w-5 h-5" />}
          />
          {comp && <Delta current={pl.revenue} previous={comp.pl.revenue} />}
        </div>
        <div className="bg-white rounded-lg border border-gray-200 p-4 shadow-sm">
          <MetricCard
            title="Gross Profit"
            value={formatCurrency(pl.grossProfit)}
            subtitle={`${formatPercent(grossMargin.grossMarginPercent)} margin`}
            icon={<TrendingUp className="w-5 h-5" />}
            variant={grossMargin.grossMarginPercent >= GROSS_MARGIN_TARGET ? 'success' : 'warning'}
          />
          {comp && <Delta current={pl.grossProfit} previous={comp.pl.grossProfit} />}
        </div>
        <div className="bg-white rounded-lg border border-gray-200 p-4 shadow-sm">
          <MetricCard
            title="Net Income"
            value={formatCurrency(pl.netIncome)}
            subtitle={`${formatPercent(pl.netMarginPercent)} margin`}
            icon={<Target className="w-5 h-5" />}
            variant={
              pl.netMarginPercent >= NET_MARGIN_TARGET_MIN
                ? 'success'
                : pl.netMarginPercent >= NET_MARGIN_TARGET_MIN * 0.7
                ? 'warning'
                : 'danger'
            }
          />
          {comp && <Delta current={pl.netIncome} previous={comp.pl.netIncome} />}
        </div>
        <div className="bg-white rounded-lg border border-gray-200 p-4 shadow-sm">
          <MetricCard
            title="Labor Cost"
            value={formatCurrency(labor.totalLaborCost)}
            subtitle={`${formatPercent(labor.laborAsPercentOfRevenue)} of revenue`}
            icon={<Users className="w-5 h-5" />}
          />
          {comp && <Delta current={labor.totalLaborCost} previous={comp.labor.totalLaborCost} />}
        </div>
      </div>

      {/* EBITDA Target Progress */}
      <div className="bg-white rounded-lg border border-gray-200 p-6 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-lg font-semibold text-cls-navy">EBITDA Progress</h3>
            <p className="text-sm text-gray-600">Target: {formatCurrency(EBITDA_TARGET)} - $1M</p>
          </div>
          <div className="text-right">
            <div className="text-2xl font-bold text-cls-navy">{formatCurrency(estimatedEBITDA)}</div>
            <div className={`text-sm ${ebitdaProgress >= 100 ? 'text-cls-green' : 'text-amber-500'}`}>
              {ebitdaProgress.toFixed(0)}% of target
            </div>
          </div>
        </div>
        <div className="w-full bg-gray-200 rounded-full h-4">
          <div 
            className={`h-4 rounded-full transition-all ${
              ebitdaProgress >= 100 ? 'bg-cls-green' : ebitdaProgress >= 70 ? 'bg-amber-400' : 'bg-red-400'
            }`}
            style={{ width: `${Math.min(ebitdaProgress, 100)}%` }}
          />
        </div>
      </div>

      {/* P&L Summary */}
      <div className="bg-white rounded-lg border border-gray-200 p-6 shadow-sm">
        <h3 className="text-lg font-semibold text-cls-navy mb-4">Profit & Loss Summary</h3>
        <div className="space-y-3">
          {/* Revenue */}
          <div className="flex justify-between items-center py-2 border-b border-gray-100">
            <span className="font-medium">Total Revenue</span>
            <span className="text-lg font-semibold text-cls-navy">{formatCurrency(pl.revenue)}</span>
          </div>
          <div className="flex justify-between items-center py-1 pl-4 text-sm">
            <span className="text-gray-600">Product Revenue</span>
            <span>{formatCurrency(pl.productRevenue)}</span>
          </div>
          <div className="flex justify-between items-center py-1 pl-4 text-sm">
            <span className="text-gray-600">Delivery Revenue</span>
            <span>{formatCurrency(pl.deliveryRevenue)}</span>
          </div>

          {/* COGS */}
          <div className="flex justify-between items-center py-2 border-b border-gray-100">
            <span className="font-medium">Cost of Goods Sold</span>
            <span className="text-red-600">({formatCurrency(pl.cogs)})</span>
          </div>

          {/* Gross Profit */}
          <div className="flex justify-between items-center py-2 border-b border-gray-100 bg-gray-50 -mx-6 px-6">
            <span className="font-semibold">Gross Profit</span>
            <div className="text-right">
              <span className="text-lg font-semibold text-cls-green">{formatCurrency(pl.grossProfit)}</span>
              <span className="text-sm text-gray-500 ml-2">{formatPercent(grossMargin.grossMarginPercent)}</span>
            </div>
          </div>

          {/* Operating Expenses */}
          <div className="flex justify-between items-center py-2 border-b border-gray-100">
            <span className="font-medium">Operating Expenses</span>
            <span className="text-red-600">({formatCurrency(pl.operatingExpenses)})</span>
          </div>

          {/* Operating Income */}
          <div className="flex justify-between items-center py-2 border-b border-gray-100 bg-gray-50 -mx-6 px-6">
            <span className="font-semibold">Operating Income</span>
            <div className="text-right">
              <span className={`text-lg font-semibold ${pl.operatingIncome >= 0 ? 'text-cls-green' : 'text-red-500'}`}>
                {formatCurrency(pl.operatingIncome)}
              </span>
              <span className="text-sm text-gray-500 ml-2">{formatPercent(pl.operatingMarginPercent)}</span>
            </div>
          </div>

          {/* Net Income */}
          <div className="flex justify-between items-center py-3 bg-cls-navy-light -mx-6 px-6 rounded-b-lg">
            <span className="font-bold text-cls-navy">Net Income</span>
            <div className="text-right">
              <span className={`text-xl font-bold ${pl.netIncome >= 0 ? 'text-cls-green' : 'text-red-500'}`}>
                {formatCurrency(pl.netIncome)}
              </span>
              <span className="text-sm text-gray-600 ml-2">{formatPercent(pl.netMarginPercent)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Quick Actions */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Link 
          href="/cfo/gross-margin"
          className="bg-white p-4 rounded-lg border border-gray-200 hover:border-cls-blue hover:shadow-md transition-all group"
        >
          <div className="flex items-center justify-between">
            <div>
              <h4 className="font-semibold text-cls-navy">Gross Margin Analysis</h4>
              <p className="text-sm text-gray-600 mt-1">View by product & category</p>
            </div>
            <ArrowUpRight className="w-5 h-5 text-gray-400 group-hover:text-cls-blue transition-colors" />
          </div>
        </Link>
        
        <Link 
          href="/cfo/sales"
          className="bg-white p-4 rounded-lg border border-gray-200 hover:border-cls-blue hover:shadow-md transition-all group"
        >
          <div className="flex items-center justify-between">
            <div>
              <h4 className="font-semibold text-cls-navy">Sales Analytics</h4>
              <p className="text-sm text-gray-600 mt-1">Customers & products</p>
            </div>
            <ArrowUpRight className="w-5 h-5 text-gray-400 group-hover:text-cls-blue transition-colors" />
          </div>
        </Link>
        
        <Link 
          href="/cfo/labor"
          className="bg-white p-4 rounded-lg border border-gray-200 hover:border-cls-blue hover:shadow-md transition-all group"
        >
          <div className="flex items-center justify-between">
            <div>
              <h4 className="font-semibold text-cls-navy">Labor Costs</h4>
              <p className="text-sm text-gray-600 mt-1">Hours & payroll analysis</p>
            </div>
            <ArrowUpRight className="w-5 h-5 text-gray-400 group-hover:text-cls-blue transition-colors" />
          </div>
        </Link>
      </div>

      {/* Alerts */}
      {(grossMargin.grossMarginPercent < GROSS_MARGIN_TARGET * 0.9 || pl.netMarginPercent < NET_MARGIN_TARGET_MIN * 0.7) && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-500 flex-shrink-0 mt-0.5" />
          <div>
            <h4 className="font-semibold text-amber-800">Attention Required</h4>
            <ul className="text-sm text-amber-700 mt-1 space-y-1">
              {grossMargin.grossMarginPercent < GROSS_MARGIN_TARGET * 0.9 && (
                <li>• Gross margin ({formatPercent(grossMargin.grossMarginPercent)}) is below the {GROSS_MARGIN_TARGET}% target</li>
              )}
              {pl.netMarginPercent < NET_MARGIN_TARGET_MIN * 0.7 && (
                <li>• Net margin ({formatPercent(pl.netMarginPercent)}) is significantly below the {NET_MARGIN_TARGET_MIN}% minimum target</li>
              )}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
