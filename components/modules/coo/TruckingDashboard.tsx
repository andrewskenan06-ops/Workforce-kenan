'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  BarChart, Bar, ComposedChart, Line,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer
} from 'recharts';
import {
  DollarSign, Truck, Package, ArrowUp, ArrowDown,
  AlertCircle, RefreshCw, TrendingUp
} from 'lucide-react';

// Import from consolidated dates.ts
import { 
  type PeriodType, 
  type ComparisonPeriod,
  type ComparisonResult,
  PERIOD_OPTIONS,
  formatCurrencyCompact,
  formatCurrency,
  formatPercent,
  formatNumber 
} from '@/lib/dates';

// Import existing UI components
import { ComparisonSelector } from '@/components/ui/ComparisonSelector';

// ============================================
// TYPES
// ============================================

interface TruckData {
  truck: string;
  deliveries: number;
  productRevenue: number;
  shippingRevenue: number;
  totalRevenue: number;
  grossProfit: number;
  grossMarginPct: number;
}

interface ZoneData {
  zone: string;
  deliveries: number;
  productRevenue: number;
  shippingRevenue: number;
  totalRevenue: number;
}

interface MonthlyData {
  month: string;
  monthLabel: string;
  deliveries: number;
  productRevenue: number;
  shippingRevenue: number;
  totalRevenue: number;
}

interface ApiResponse {
  success: boolean;
  current: {
    deliveries: number;
    activeTrucks: number;
    productRevenue: number;
    shippingRevenue: number;
    totalRevenue: number;
    grossProfit: number;
    grossMarginPct: number;
    avgRevenuePerDelivery: number;
    avgShippingPerDelivery: number;
    diyDeliveries: number;
    proDeliveries: number;
  };
  previous: {
    deliveries: number;
    productRevenue: number;
    totalRevenue: number;
  } | null;
  changes: {
    deliveries: ComparisonResult;
    productRevenue: ComparisonResult;
    shippingRevenue: ComparisonResult;
    totalRevenue: ComparisonResult;
  } | null;
  byTruck: TruckData[];
  byZone: ZoneData[];
  monthlyTrend: MonthlyData[];
  period: {
    current: { startDate: string; endDate: string; label: string };
    comparison: { startDate: string; endDate: string; label: string } | null;
  };
  error?: string;
}

// ============================================
// METRIC CARD
// ============================================

interface MetricCardProps {
  title: string;
  value: string;
  subtitle?: string;
  icon: React.ElementType;
  change?: ComparisonResult | null;
  color?: 'primary' | 'success' | 'warning' | 'navy';
}

function MetricCard({ title, value, subtitle, icon: Icon, change, color = 'primary' }: MetricCardProps) {
  const colorMap = {
    primary: 'bg-blue-50 text-blue-600',
    success: 'bg-emerald-50 text-emerald-600',
    warning: 'bg-amber-50 text-amber-600',
    navy: 'bg-slate-100 text-slate-700',
  };

  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5 hover:shadow-md transition-all">
      <div className="flex items-start justify-between">
        <div className="flex-1">
          <p className="text-sm font-medium text-gray-500">{title}</p>
          <p className="text-2xl font-bold text-gray-900 mt-1">{value}</p>
          {subtitle && <p className="text-xs text-gray-500 mt-1">{subtitle}</p>}
        </div>
        <div className={`p-3 rounded-xl ${colorMap[color]}`}>
          <Icon className="w-5 h-5" />
        </div>
      </div>
      {change && (
        <div className="flex items-center mt-3 pt-3 border-t border-gray-100">
          {change.trend === 'up' ? (
            <ArrowUp className="w-4 h-4 text-emerald-500" />
          ) : change.trend === 'down' ? (
            <ArrowDown className="w-4 h-4 text-red-500" />
          ) : null}
          <span className={`text-sm font-medium ml-1 ${
            change.trend === 'up' ? 'text-emerald-600' : 
            change.trend === 'down' ? 'text-red-600' : 'text-gray-600'
          }`}>
            {change.trend !== 'flat' && (change.changePercent > 0 ? '+' : '')}
            {formatPercent(change.changePercent)}
          </span>
          <span className="text-xs text-gray-500 ml-2">vs prior</span>
        </div>
      )}
    </div>
  );
}

// ============================================
// MAIN DASHBOARD
// ============================================

export function TruckingDashboard() {
  // Date state
  const [period, setPeriod] = useState<PeriodType>('ytd');
  const [comparison, setComparison] = useState<ComparisonPeriod | null>('previousYear');
  
  // Data state
  const [data, setData] = useState<ApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Build API URL
  const buildApiUrl = useCallback(() => {
    const params = new URLSearchParams();
    params.set('period', period);
    params.set('comparison', comparison || 'none');
    return `/api/metrics/trucking?${params.toString()}`;
  }, [period, comparison]);

  // Fetch data
  useEffect(() => {
    const fetchData = async () => {
      setLoading(true);
      setError(null);
      
      try {
        const response = await fetch(buildApiUrl());
        if (!response.ok) throw new Error(`API error: ${response.status}`);
        
        const result: ApiResponse = await response.json();
        if (!result.success) throw new Error(result.error || 'Failed to load data');
        
        setData(result);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'An error occurred');
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [buildApiUrl]);

  // Loading
  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <RefreshCw className="w-8 h-8 text-blue-500 animate-spin" />
        <span className="ml-3 text-gray-600">Loading trucking data...</span>
      </div>
    );
  }

  // Error
  if (error || !data) {
    return (
      <div className="bg-red-50 border border-red-200 rounded-xl p-6 text-center">
        <AlertCircle className="w-12 h-12 text-red-500 mx-auto mb-3" />
        <h3 className="text-lg font-semibold text-red-800">Error Loading Data</h3>
        <p className="text-red-600 mt-1">{error || 'Unable to load data'}</p>
      </div>
    );
  }

  const { current, changes, byTruck, byZone, monthlyTrend } = data;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Trucking Analytics</h1>
          <p className="text-sm text-gray-500 mt-1">
            {data.period.current.label}
            {data.period.comparison && ` ${data.period.comparison.label}`}
          </p>
        </div>
        
        <div className="flex items-center gap-3">
          {/* Period Selector */}
          <select
            value={period}
            onChange={(e) => setPeriod(e.target.value as PeriodType)}
            className="px-3 py-2 border border-gray-300 rounded-lg bg-white shadow-sm focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
          >
            {PERIOD_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>
          
          {/* Comparison Selector */}
          <ComparisonSelector 
            value={comparison} 
            onChange={setComparison}
          />
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard
          title="Total Deliveries"
          value={formatNumber(current.deliveries)}
          subtitle={`${current.activeTrucks} active trucks`}
          icon={Package}
          change={changes?.deliveries}
          color="primary"
        />
        <MetricCard
          title="Product Revenue"
          value={formatCurrencyCompact(current.productRevenue)}
          subtitle={`${formatCurrency(current.avgRevenuePerDelivery)}/delivery`}
          icon={DollarSign}
          change={changes?.productRevenue}
          color="success"
        />
        <MetricCard
          title="Shipping Revenue"
          value={formatCurrencyCompact(current.shippingRevenue)}
          subtitle={`${formatCurrency(current.avgShippingPerDelivery)} avg`}
          icon={Truck}
          change={changes?.shippingRevenue}
          color="navy"
        />
        <MetricCard
          title="Total Revenue"
          value={formatCurrencyCompact(current.totalRevenue)}
          subtitle={`${formatPercent(current.grossMarginPct)} margin`}
          icon={TrendingUp}
          change={changes?.totalRevenue}
          color="warning"
        />
      </div>

      {/* Customer Mix */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4">
        <div className="flex items-center justify-between mb-2">
          <span className="text-sm font-medium text-gray-700">Customer Mix</span>
          <span className="text-xs text-gray-500">
            {formatNumber(current.proDeliveries)} Pro • {formatNumber(current.diyDeliveries)} DIY
          </span>
        </div>
        <div className="h-3 bg-gray-100 rounded-full overflow-hidden flex">
          <div 
            className="bg-blue-500 h-full"
            style={{ width: `${current.deliveries > 0 ? (current.proDeliveries / current.deliveries) * 100 : 0}%` }}
          />
          <div 
            className="bg-emerald-500 h-full"
            style={{ width: `${current.deliveries > 0 ? (current.diyDeliveries / current.deliveries) * 100 : 0}%` }}
          />
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Monthly Trend */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
          <h3 className="text-lg font-semibold text-gray-900 mb-4">Monthly Revenue Trend</h3>
          {monthlyTrend.length > 0 ? (
            <ResponsiveContainer width="100%" height={280}>
              <ComposedChart data={monthlyTrend}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis dataKey="monthLabel" stroke="#9CA3AF" fontSize={12} />
                <YAxis stroke="#9CA3AF" fontSize={12} tickFormatter={(v) => `$${v/1000}k`} />
                <Tooltip formatter={(value: number) => formatCurrency(value)} />
                <Legend />
                <Bar dataKey="productRevenue" name="Product" fill="#0082CA" radius={[4, 4, 0, 0]} />
                <Bar dataKey="shippingRevenue" name="Shipping" fill="#00CE7C" radius={[4, 4, 0, 0]} />
                <Line type="monotone" dataKey="totalRevenue" name="Total" stroke="#023F62" strokeWidth={2} />
              </ComposedChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-64 flex items-center justify-center text-gray-500">No data</div>
          )}
        </div>

        {/* By Truck */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
          <h3 className="text-lg font-semibold text-gray-900 mb-4">Revenue by Truck</h3>
          {byTruck.length > 0 ? (
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={byTruck.slice(0, 8)} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" horizontal vertical={false} />
                <XAxis type="number" stroke="#9CA3AF" fontSize={12} tickFormatter={(v) => `$${v/1000}k`} />
                <YAxis dataKey="truck" type="category" stroke="#9CA3AF" fontSize={11} width={80} />
                <Tooltip formatter={(value: number) => formatCurrency(value)} />
                <Bar dataKey="totalRevenue" name="Revenue" fill="#0082CA" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-64 flex items-center justify-center text-gray-500">No data</div>
          )}
        </div>
      </div>

      {/* Zone Analysis */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
        <h3 className="text-lg font-semibold text-gray-900 mb-4">Revenue by Zone</h3>
        {byZone.length > 0 ? (
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={byZone.filter(z => z.zone !== 'Unknown').slice(0, 10)}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
              <XAxis dataKey="zone" stroke="#9CA3AF" fontSize={10} angle={-20} textAnchor="end" height={60} />
              <YAxis yAxisId="left" stroke="#9CA3AF" fontSize={12} />
              <YAxis yAxisId="right" orientation="right" stroke="#9CA3AF" fontSize={12} tickFormatter={(v) => `$${v/1000}k`} />
              <Tooltip />
              <Legend />
              <Bar yAxisId="left" dataKey="deliveries" name="Deliveries" fill="#0082CA" radius={[4, 4, 0, 0]} />
              <Bar yAxisId="right" dataKey="totalRevenue" name="Revenue" fill="#00CE7C" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <div className="h-64 flex items-center justify-center text-gray-500">No data</div>
        )}
      </div>

      {/* Truck Table */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5 overflow-x-auto">
        <h3 className="text-lg font-semibold text-gray-900 mb-4">Truck Performance</h3>
        <table className="w-full min-w-[600px]">
          <thead>
            <tr className="border-b border-gray-200">
              <th className="text-left py-3 px-3 text-xs font-semibold text-gray-600">Truck</th>
              <th className="text-right py-3 px-3 text-xs font-semibold text-gray-600">Deliveries</th>
              <th className="text-right py-3 px-3 text-xs font-semibold text-gray-600">Product Rev</th>
              <th className="text-right py-3 px-3 text-xs font-semibold text-gray-600">Shipping</th>
              <th className="text-right py-3 px-3 text-xs font-semibold text-gray-600">Total</th>
              <th className="text-right py-3 px-3 text-xs font-semibold text-gray-600">Margin</th>
            </tr>
          </thead>
          <tbody>
            {byTruck.map((truck, idx) => (
              <tr key={truck.truck} className={idx % 2 === 0 ? 'bg-gray-50' : 'bg-white'}>
                <td className="py-2 px-3 text-sm font-medium text-gray-900">
                  <Truck className="w-4 h-4 text-blue-500 inline mr-2" />
                  {truck.truck}
                </td>
                <td className="py-2 px-3 text-sm text-right">{formatNumber(truck.deliveries)}</td>
                <td className="py-2 px-3 text-sm text-right text-blue-600">{formatCurrencyCompact(truck.productRevenue)}</td>
                <td className="py-2 px-3 text-sm text-right text-emerald-600">{formatCurrencyCompact(truck.shippingRevenue)}</td>
                <td className="py-2 px-3 text-sm text-right font-semibold">{formatCurrencyCompact(truck.totalRevenue)}</td>
                <td className={`py-2 px-3 text-sm text-right font-medium ${
                  truck.grossMarginPct >= 40 ? 'text-emerald-600' : 
                  truck.grossMarginPct >= 30 ? 'text-amber-600' : 'text-red-600'
                }`}>
                  {formatPercent(truck.grossMarginPct)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}