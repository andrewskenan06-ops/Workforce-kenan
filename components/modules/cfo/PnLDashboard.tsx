'use client';

import React, { useState, useEffect } from 'react';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { ArrowUpRight, ArrowDownRight } from 'lucide-react';

interface PnLData {
  period: { startDate: string; endDate: string };
  summary: {
    revenue: number;
    cogs: number;
    grossProfit: number;
    grossMargin: number;
    operatingExpenses: number;
    operatingIncome: number;
    operatingMargin: number;
    otherIncome: number;
    otherExpense: number;
    netIncome: number;
    netMargin: number;
  };
  breakdown: {
    revenue: Record<string, number>;
    cogs: Record<string, number>;
    expenses: Record<string, number>;
  };
  comparison: {
    revenue: number;
    cogs: number;
    grossProfit: number;
    operatingExpenses: number;
    operatingIncome: number;
    netIncome: number;
  } | null;
  monthlyTrend: Array<{
    month: string;
    revenue: number;
    cogs: number;
    grossProfit: number;
    expenses: number;
    netIncome: number;
  }>;
}

const formatCurrency = (value: number) => {
  if (Math.abs(value) >= 1000000) {
    return `$${(value / 1000000).toFixed(1)}M`;
  }
  if (Math.abs(value) >= 1000) {
    return `$${(value / 1000).toFixed(0)}K`;
  }
  return `$${value.toFixed(0)}`;
};

const formatPercent = (value: number) => `${value.toFixed(1)}%`;

const MetricCard = ({ 
  label, 
  value, 
  comparison, 
  isPercentage = false,
  invertColors = false 
}: { 
  label: string; 
  value: number; 
  comparison?: number;
  isPercentage?: boolean;
  invertColors?: boolean;
}) => {
  const change = comparison ? ((value - comparison) / Math.abs(comparison)) * 100 : null;
  const isPositive = invertColors ? (change && change < 0) : (change && change > 0);
  
  return (
    <div className="bg-white rounded-lg border border-gray-200 p-4">
      <p className="text-sm text-gray-500 mb-1">{label}</p>
      <p className="text-2xl font-semibold text-gray-900">
        {isPercentage ? formatPercent(value) : formatCurrency(value)}
      </p>
      {change !== null && (
        <div className={`flex items-center mt-1 text-sm ${isPositive ? 'text-green-600' : 'text-red-600'}`}>
          {isPositive ? <ArrowUpRight size={16} /> : <ArrowDownRight size={16} />}
          <span>{Math.abs(change).toFixed(1)}% vs prior</span>
        </div>
      )}
    </div>
  );
};

const ExpenseBreakdown = ({ expenses }: { expenses: Record<string, number> }) => {
  const sorted = Object.entries(expenses)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 10);
  
  const total = sorted.reduce((sum, [, val]) => sum + val, 0);
  
  const colors = [
    '#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6',
    '#06b6d4', '#ec4899', '#84cc16', '#f97316', '#6366f1'
  ];

  if (sorted.length === 0) {
    return (
      <div className="bg-white rounded-lg border border-gray-200 p-4">
        <h3 className="text-lg font-semibold text-gray-900 mb-4">Operating Expenses by Category</h3>
        <p className="text-gray-500 text-sm">No expense data available</p>
      </div>
    );
  }

  return (
    <div className="bg-white rounded-lg border border-gray-200 p-4">
      <h3 className="text-lg font-semibold text-gray-900 mb-4">Operating Expenses by Category</h3>
      <div className="space-y-3">
        {sorted.map(([category, amount], index) => {
          const percent = (amount / total) * 100;
          return (
            <div key={category}>
              <div className="flex justify-between text-sm mb-1">
                <span className="text-gray-700">{category || 'Uncategorized'}</span>
                <span className="font-medium">{formatCurrency(amount)}</span>
              </div>
              <div className="w-full bg-gray-100 rounded-full h-2">
                <div 
                  className="h-2 rounded-full transition-all" 
                  style={{ width: `${percent}%`, backgroundColor: colors[index % colors.length] }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default function PnLDashboard() {
  const [data, setData] = useState<PnLData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  
  // Separate state for inputs vs applied filters
  const [inputDates, setInputDates] = useState({
    startDate: '2024-01-01',
    endDate: new Date().toISOString().split('T')[0],
  });
  const [appliedDates, setAppliedDates] = useState({
    startDate: '2024-01-01',
    endDate: new Date().toISOString().split('T')[0],
  });

  const handleApply = () => {
    setAppliedDates({ ...inputDates });
  };

  useEffect(() => {
    const fetchData = async () => {
      setLoading(true);
      try {
        const start = new Date(appliedDates.startDate);
        const end = new Date(appliedDates.endDate);
        const compareStart = new Date(start);
        compareStart.setFullYear(compareStart.getFullYear() - 1);
        const compareEnd = new Date(end);
        compareEnd.setFullYear(compareEnd.getFullYear() - 1);

        const params = new URLSearchParams({
          startDate: appliedDates.startDate,
          endDate: appliedDates.endDate,
          compareStartDate: compareStart.toISOString().split('T')[0],
          compareEndDate: compareEnd.toISOString().split('T')[0],
        });

        const response = await fetch(`/api/metrics/pnl?${params}`);
        if (!response.ok) throw new Error('Failed to fetch');
        const result = await response.json();
        setData(result);
      } catch (err) {
        setError(String(err));
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [appliedDates]);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="bg-red-50 border border-red-200 rounded-lg p-4 text-red-700">
        Error loading P&L data: {error}
      </div>
    );
  }

  const { summary, breakdown, comparison, monthlyTrend } = data;

  const chartData = monthlyTrend.map(m => ({
    ...m,
    month: new Date(m.month).toLocaleDateString('en-US', { month: 'short', year: '2-digit' }),
  }));

  return (
    <div className="space-y-6">
      {/* Header with Apply Button */}
      <div className="flex flex-wrap justify-between items-center gap-4">
        <h1 className="text-2xl font-bold text-gray-900">Profit & Loss Statement</h1>
        <div className="flex items-center gap-2">
          <input
            type="date"
            value={inputDates.startDate}
            onChange={(e) => setInputDates(prev => ({ ...prev, startDate: e.target.value }))}
            className="border border-gray-300 rounded-lg px-3 py-2 text-sm"
          />
          <span className="text-gray-500">to</span>
          <input
            type="date"
            value={inputDates.endDate}
            onChange={(e) => setInputDates(prev => ({ ...prev, endDate: e.target.value }))}
            className="border border-gray-300 rounded-lg px-3 py-2 text-sm"
          />
          <button
            onClick={handleApply}
            className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-medium transition-colors"
          >
            Apply
          </button>
        </div>
      </div>

      {/* Warning if COGS is 0 */}
      {summary.cogs === 0 && (
        <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-3 text-sm text-yellow-800">
          <strong>Note:</strong> COGS is $0. Your database may use "Cost of Goods Sold" instead of "COGS" as the account_type.
        </div>
      )}

      {/* Key Metrics */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        <MetricCard label="Revenue" value={summary.revenue} comparison={comparison?.revenue} />
        <MetricCard label="COGS" value={summary.cogs} comparison={comparison?.cogs} invertColors />
        <MetricCard label="Gross Profit" value={summary.grossProfit} comparison={comparison?.grossProfit} />
        <MetricCard label="Gross Margin" value={summary.grossMargin} isPercentage />
        <MetricCard label="Net Income" value={summary.netIncome} comparison={comparison?.netIncome} />
        <MetricCard label="Net Margin" value={summary.netMargin} isPercentage />
      </div>

      {/* P&L Table */}
      <div className="bg-white rounded-lg border border-gray-200 p-4">
        <h3 className="text-lg font-semibold text-gray-900 mb-4">P&L Summary</h3>
        <table className="w-full">
          <tbody className="divide-y divide-gray-100">
            <tr>
              <td className="py-3 font-medium">Revenue</td>
              <td className="py-3 text-right font-semibold">{formatCurrency(summary.revenue)}</td>
              <td className="py-3 text-right text-gray-500">100%</td>
            </tr>
            <tr>
              <td className="py-3 text-gray-600 pl-4">Cost of Goods Sold</td>
              <td className="py-3 text-right text-red-600">({formatCurrency(summary.cogs)})</td>
              <td className="py-3 text-right text-gray-500">{summary.revenue ? ((summary.cogs / summary.revenue) * 100).toFixed(1) : 0}%</td>
            </tr>
            <tr className="bg-blue-50">
              <td className="py-3 font-semibold">Gross Profit</td>
              <td className="py-3 text-right font-semibold">{formatCurrency(summary.grossProfit)}</td>
              <td className="py-3 text-right text-blue-600 font-medium">{formatPercent(summary.grossMargin)}</td>
            </tr>
            <tr>
              <td className="py-3 text-gray-600 pl-4">Operating Expenses</td>
              <td className="py-3 text-right text-red-600">({formatCurrency(summary.operatingExpenses)})</td>
              <td className="py-3 text-right text-gray-500">{summary.revenue ? ((summary.operatingExpenses / summary.revenue) * 100).toFixed(1) : 0}%</td>
            </tr>
            <tr className="bg-blue-50">
              <td className="py-3 font-semibold">Operating Income</td>
              <td className="py-3 text-right font-semibold">{formatCurrency(summary.operatingIncome)}</td>
              <td className="py-3 text-right text-blue-600 font-medium">{formatPercent(summary.operatingMargin)}</td>
            </tr>
            <tr className="bg-gray-900 text-white">
              <td className="py-3 px-2 font-bold rounded-l-lg">Net Income</td>
              <td className="py-3 text-right font-bold">{formatCurrency(summary.netIncome)}</td>
              <td className="py-3 text-right font-bold rounded-r-lg">{formatPercent(summary.netMargin)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-lg border border-gray-200 p-4">
          <h3 className="text-lg font-semibold text-gray-900 mb-4">Monthly Trend</h3>
          <ResponsiveContainer width="100%" height={300}>
            <AreaChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
              <XAxis dataKey="month" tick={{ fontSize: 12 }} />
              <YAxis tickFormatter={(v) => formatCurrency(v)} tick={{ fontSize: 12 }} />
              <Tooltip formatter={(value: number) => formatCurrency(value)} />
              <Area type="monotone" dataKey="revenue" stroke="#3b82f6" fill="#93c5fd" name="Revenue" />
              <Area type="monotone" dataKey="grossProfit" stroke="#10b981" fill="#6ee7b7" name="Gross Profit" />
              <Area type="monotone" dataKey="netIncome" stroke="#8b5cf6" fill="#c4b5fd" name="Net Income" />
            </AreaChart>
          </ResponsiveContainer>
        </div>
        <ExpenseBreakdown expenses={breakdown.expenses} />
      </div>
    </div>
  );
}