'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { AreaChart, Area, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend, Cell } from 'recharts';
import { ArrowUpRight, ArrowDownRight, ChevronDown, ChevronRight, Target, Sliders, Package, Users, Save, RefreshCw, DollarSign } from 'lucide-react';

// Types
interface ExpenseGroup {
  group: string;
  total: number;
  adjustable: boolean;
  percentOfRevenue: number;
  accounts: { account: string; amount: number }[];
}

interface ProductMargin {
  item: string;
  itemClass: string;
  revenue: number;
  cogs: number;
  grossProfit: number;
  marginPercent: number;
}

interface PayrollItem {
  type: string;
  item: string;
  total: number;
  hours: number;
  employeeCount: number;
}

interface PnLData {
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
  expensesByGroup: ExpenseGroup[];
  productMargins: ProductMargin[] | null;
  payrollBreakdown: PayrollItem[] | null;
  monthlyTrend: any[];
}

// Formatters
const formatCurrency = (value: number) => {
  if (Math.abs(value) >= 1000000) return `$${(value / 1000000).toFixed(1)}M`;
  if (Math.abs(value) >= 1000) return `$${(value / 1000).toFixed(0)}K`;
  return `$${value.toFixed(0)}`;
};

const formatPercent = (value: number) => `${value.toFixed(1)}%`;

// Colors for charts
const COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4', '#ec4899', '#84cc16', '#f97316', '#6366f1'];

// Expandable Expense Group Component
const ExpenseGroupRow = ({ 
  group, 
  adjustment, 
  onAdjustmentChange,
  isExpanded,
  onToggle 
}: { 
  group: ExpenseGroup;
  adjustment: number;
  onAdjustmentChange: (value: number) => void;
  isExpanded: boolean;
  onToggle: () => void;
}) => {
  const adjustedTotal = group.total * (1 - adjustment / 100);
  const savings = group.total - adjustedTotal;

  return (
    <>
      <tr className="hover:bg-gray-50 cursor-pointer" onClick={onToggle}>
        <td className="py-3 pl-4">
          <div className="flex items-center gap-2">
            {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            <span className="font-medium">{group.group}</span>
          </div>
        </td>
        <td className="py-3 text-right">{formatCurrency(group.total)}</td>
        <td className="py-3 text-right text-gray-500">{formatPercent(group.percentOfRevenue)}</td>
        <td className="py-3 px-4">
          {group.adjustable ? (
            <div className="flex items-center gap-2">
              <input
                type="range"
                min="0"
                max="30"
                value={adjustment}
                onChange={(e) => {
                  e.stopPropagation();
                  onAdjustmentChange(Number(e.target.value));
                }}
                onClick={(e) => e.stopPropagation()}
                className="w-20 h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer"
              />
              <span className={`text-sm w-12 ${adjustment > 0 ? 'text-green-600 font-medium' : 'text-gray-400'}`}>
                -{adjustment}%
              </span>
            </div>
          ) : (
            <span className="text-xs text-gray-400">Fixed</span>
          )}
        </td>
        <td className="py-3 text-right">
          {adjustment > 0 ? (
            <span className="text-green-600 font-medium">{formatCurrency(savings)}</span>
          ) : (
            <span className="text-gray-400">-</span>
          )}
        </td>
      </tr>
      {isExpanded && group.accounts.slice(0, 10).map((acc, idx) => (
        <tr key={idx} className="bg-gray-50 text-sm">
          <td className="py-2 pl-12 text-gray-600">{acc.account}</td>
          <td className="py-2 text-right text-gray-600">{formatCurrency(acc.amount)}</td>
          <td className="py-2 text-right text-gray-400">{group.total > 0 ? formatPercent((acc.amount / group.total) * 100) : '-'}</td>
          <td className="py-2"></td>
          <td className="py-2"></td>
        </tr>
      ))}
      {isExpanded && group.accounts.length > 10 && (
        <tr className="bg-gray-50 text-sm">
          <td className="py-2 pl-12 text-gray-400 italic">...and {group.accounts.length - 10} more accounts</td>
          <td colSpan={4}></td>
        </tr>
      )}
    </>
  );
};

// Product Margin Row with adjustment
const ProductMarginRow = ({
  product,
  priceAdjustment,
  costAdjustment,
  onPriceChange,
  onCostChange,
}: {
  product: ProductMargin;
  priceAdjustment: number;
  costAdjustment: number;
  onPriceChange: (value: number) => void;
  onCostChange: (value: number) => void;
}) => {
  const adjustedRevenue = product.revenue * (1 + priceAdjustment / 100);
  const adjustedCogs = product.cogs * (1 - costAdjustment / 100);
  const adjustedProfit = adjustedRevenue - adjustedCogs;
  const adjustedMargin = adjustedRevenue > 0 ? (adjustedProfit / adjustedRevenue) * 100 : 0;
  const marginChange = adjustedMargin - product.marginPercent;

  return (
    <tr className="hover:bg-gray-50 border-b border-gray-100">
      <td className="py-2 text-sm">
        <div className="font-medium truncate max-w-[200px]" title={product.item}>{product.item}</div>
        <div className="text-xs text-gray-400">{product.itemClass || 'Uncategorized'}</div>
      </td>
      <td className="py-2 text-right text-sm">{formatCurrency(product.revenue)}</td>
      <td className="py-2 text-right text-sm">{formatCurrency(product.cogs)}</td>
      <td className="py-2 text-right text-sm">
        <span className={product.marginPercent < 30 ? 'text-red-600' : product.marginPercent > 50 ? 'text-green-600' : ''}>
          {formatPercent(product.marginPercent)}
        </span>
      </td>
      <td className="py-2 px-2">
        <div className="flex items-center gap-1">
          <input
            type="range"
            min="0"
            max="20"
            value={priceAdjustment}
            onChange={(e) => onPriceChange(Number(e.target.value))}
            className="w-14 h-1.5 bg-gray-200 rounded-lg appearance-none cursor-pointer"
          />
          <span className="text-xs w-8 text-blue-600">+{priceAdjustment}%</span>
        </div>
      </td>
      <td className="py-2 px-2">
        <div className="flex items-center gap-1">
          <input
            type="range"
            min="0"
            max="15"
            value={costAdjustment}
            onChange={(e) => onCostChange(Number(e.target.value))}
            className="w-14 h-1.5 bg-gray-200 rounded-lg appearance-none cursor-pointer"
          />
          <span className="text-xs w-8 text-green-600">-{costAdjustment}%</span>
        </div>
      </td>
      <td className="py-2 text-right text-sm">
        <span className={marginChange > 0 ? 'text-green-600 font-medium' : marginChange < 0 ? 'text-red-600' : 'text-gray-400'}>
          {formatPercent(adjustedMargin)}
          {marginChange !== 0 && (
            <span className="text-xs ml-1">({marginChange > 0 ? '+' : ''}{marginChange.toFixed(1)})</span>
          )}
        </span>
      </td>
    </tr>
  );
};

// Main Dashboard Component
export default function PnLDashboardFull() {
  const [data, setData] = useState<PnLData | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'overview' | 'expenses' | 'products' | 'payroll'>('overview');
  
  // Date controls
  const [inputDates, setInputDates] = useState({
    startDate: '2024-01-01',
    endDate: new Date().toISOString().split('T')[0],
  });
  const [appliedDates, setAppliedDates] = useState({ ...inputDates });

  // Targets
  const [targetNetMargin, setTargetNetMargin] = useState(16);

  // Expense adjustments
  const [expenseAdjustments, setExpenseAdjustments] = useState<Record<string, number>>({});
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());

  // Product adjustments
  const [productAdjustments, setProductAdjustments] = useState<Record<string, { price: number; cost: number }>>({});

  // Fetch data
  useEffect(() => {
    const fetchData = async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams({
          startDate: appliedDates.startDate,
          endDate: appliedDates.endDate,
          includeProducts: 'true',
          includePayroll: 'true',
        });
        const response = await fetch(`/api/metrics/pnl?${params}`);
        if (!response.ok) throw new Error('Failed to fetch');
        const result = await response.json();
        setData(result);
        
        // Initialize expense adjustments
        const adjustments: Record<string, number> = {};
        result.expensesByGroup?.forEach((g: ExpenseGroup) => {
          adjustments[g.group] = 0;
        });
        setExpenseAdjustments(adjustments);
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [appliedDates]);

  // Calculate scenario impact
  const scenarioResults = useMemo(() => {
    if (!data) return null;
    
    const { summary, expensesByGroup, productMargins } = data;
    
    // Calculate expense savings
    let totalExpenseSavings = 0;
    expensesByGroup?.forEach(group => {
      const adj = expenseAdjustments[group.group] || 0;
      totalExpenseSavings += group.total * (adj / 100);
    });

    // Calculate product margin improvements
    let revenueImpact = 0;
    let cogsImpact = 0;
    productMargins?.forEach(product => {
      const adj = productAdjustments[product.item];
      if (adj) {
        revenueImpact += product.revenue * (adj.price / 100);
        cogsImpact += product.cogs * (adj.cost / 100);
      }
    });

    const projectedRevenue = summary.revenue + revenueImpact;
    const projectedCogs = summary.cogs - cogsImpact;
    const projectedExpenses = summary.operatingExpenses - totalExpenseSavings;
    const projectedGrossProfit = projectedRevenue - projectedCogs;
    const projectedNetIncome = projectedGrossProfit - projectedExpenses + summary.otherIncome - summary.otherExpense;
    const projectedNetMargin = projectedRevenue > 0 ? (projectedNetIncome / projectedRevenue) * 100 : 0;

    return {
      currentNetIncome: summary.netIncome,
      currentNetMargin: summary.netMargin,
      projectedNetIncome,
      projectedNetMargin,
      improvement: projectedNetIncome - summary.netIncome,
      expenseSavings: totalExpenseSavings,
      revenueImpact,
      cogsImpact,
      hitsTarget: projectedNetMargin >= targetNetMargin,
    };
  }, [data, expenseAdjustments, productAdjustments, targetNetMargin]);

  // Reset all adjustments
  const resetAdjustments = () => {
    const reset: Record<string, number> = {};
    data?.expensesByGroup?.forEach(g => { reset[g.group] = 0; });
    setExpenseAdjustments(reset);
    setProductAdjustments({});
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600" />
      </div>
    );
  }

  if (!data) return <div className="p-4 text-red-600">Failed to load data</div>;

  const { summary, expensesByGroup, productMargins, payrollBreakdown, monthlyTrend } = data;

  return (
    <div className="space-y-6 pb-8">
      {/* Header */}
      <div className="flex flex-wrap justify-between items-center gap-4">
        <h1 className="text-2xl font-bold text-gray-900">P&L Analysis & Scenario Planning</h1>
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
            onClick={() => setAppliedDates({ ...inputDates })}
            className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-medium"
          >
            Apply
          </button>
        </div>
      </div>

      {/* Scenario Impact Banner */}
      {scenarioResults && (scenarioResults.improvement !== 0) && (
        <div className={`rounded-lg p-4 ${scenarioResults.hitsTarget ? 'bg-green-50 border border-green-200' : 'bg-blue-50 border border-blue-200'}`}>
          <div className="flex justify-between items-center">
            <div>
              <h3 className="font-semibold text-gray-900 flex items-center gap-2">
                <Sliders size={18} />
                Scenario Impact
              </h3>
              <p className="text-sm text-gray-600 mt-1">
                Adjustments would improve net income by <span className="font-semibold text-green-600">{formatCurrency(scenarioResults.improvement)}</span>
              </p>
            </div>
            <div className="text-right">
              <div className="text-sm text-gray-500">Net Margin</div>
              <div className="flex items-center gap-2">
                <span className="text-gray-400">{formatPercent(scenarioResults.currentNetMargin)}</span>
                <ArrowUpRight size={16} className="text-green-600" />
                <span className={`text-lg font-bold ${scenarioResults.hitsTarget ? 'text-green-600' : 'text-blue-600'}`}>
                  {formatPercent(scenarioResults.projectedNetMargin)}
                </span>
              </div>
              {scenarioResults.hitsTarget && (
                <span className="text-xs text-green-600 font-medium">✓ Hits {targetNetMargin}% target!</span>
              )}
            </div>
            <button onClick={resetAdjustments} className="text-sm text-gray-500 hover:text-gray-700 flex items-center gap-1">
              <RefreshCw size={14} /> Reset
            </button>
          </div>
        </div>
      )}

      {/* Tab Navigation */}
      <div className="flex gap-1 bg-gray-100 p-1 rounded-lg w-fit">
        {[
          { id: 'overview', label: 'Overview', icon: DollarSign },
          { id: 'expenses', label: 'Expenses', icon: Sliders },
          { id: 'products', label: 'Products', icon: Package },
          { id: 'payroll', label: 'Payroll', icon: Users },
        ].map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id as any)}
            className={`px-4 py-2 rounded-md text-sm font-medium transition-colors flex items-center gap-2 ${
              activeTab === tab.id ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            <tab.icon size={16} /> {tab.label}
          </button>
        ))}
      </div>

      {/* Overview Tab */}
      {activeTab === 'overview' && (
        <>
          {/* KPI Cards */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
            {[
              { label: 'Revenue', value: summary.revenue },
              { label: 'COGS', value: summary.cogs },
              { label: 'Gross Margin', value: summary.grossMargin, isPercent: true },
              { label: 'Operating Expenses', value: summary.operatingExpenses },
              { label: 'Net Income', value: summary.netIncome },
              { label: 'Net Margin', value: summary.netMargin, isPercent: true, highlight: true },
            ].map((kpi, idx) => (
              <div key={idx} className={`rounded-lg border p-4 ${kpi.highlight ? 'bg-blue-50 border-blue-200' : 'bg-white border-gray-200'}`}>
                <p className="text-sm text-gray-500">{kpi.label}</p>
                <p className="text-2xl font-semibold">{kpi.isPercent ? formatPercent(kpi.value) : formatCurrency(kpi.value)}</p>
              </div>
            ))}
          </div>

          {/* P&L Table + Target */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 bg-white rounded-lg border border-gray-200 p-4">
              <h3 className="text-lg font-semibold mb-4">P&L Summary</h3>
              <table className="w-full">
                <tbody className="divide-y divide-gray-100">
                  <tr><td className="py-2 font-medium">Revenue</td><td className="py-2 text-right font-semibold">{formatCurrency(summary.revenue)}</td><td className="py-2 text-right text-gray-500">100%</td></tr>
                  <tr><td className="py-2 pl-4 text-gray-600">Cost of Goods Sold</td><td className="py-2 text-right text-red-600">({formatCurrency(summary.cogs)})</td><td className="py-2 text-right text-gray-500">{formatPercent((summary.cogs/summary.revenue)*100)}</td></tr>
                  <tr className="bg-blue-50"><td className="py-2 font-semibold">Gross Profit</td><td className="py-2 text-right font-semibold">{formatCurrency(summary.grossProfit)}</td><td className="py-2 text-right text-blue-600 font-medium">{formatPercent(summary.grossMargin)}</td></tr>
                  <tr><td className="py-2 pl-4 text-gray-600">Operating Expenses</td><td className="py-2 text-right text-red-600">({formatCurrency(summary.operatingExpenses)})</td><td className="py-2 text-right text-gray-500">{formatPercent((summary.operatingExpenses/summary.revenue)*100)}</td></tr>
                  <tr className="bg-gray-900 text-white"><td className="py-2 px-2 font-bold rounded-l-lg">Net Income</td><td className="py-2 text-right font-bold">{formatCurrency(summary.netIncome)}</td><td className="py-2 text-right font-bold rounded-r-lg">{formatPercent(summary.netMargin)}</td></tr>
                </tbody>
              </table>
            </div>

            {/* Target Setting */}
            <div className="bg-gradient-to-br from-blue-50 to-indigo-50 rounded-lg border border-blue-200 p-4">
              <h3 className="text-lg font-semibold mb-4 flex items-center gap-2"><Target size={18} /> Target</h3>
              <div className="space-y-4">
                <div>
                  <label className="text-sm text-gray-600">Target Net Margin</label>
                  <div className="flex items-center gap-2 mt-1">
                    <input
                      type="number"
                      value={targetNetMargin}
                      onChange={(e) => setTargetNetMargin(Number(e.target.value))}
                      className="w-20 border rounded px-2 py-1 text-lg font-semibold"
                    />
                    <span className="text-lg">%</span>
                  </div>
                </div>
                <div className="pt-4 border-t">
                  <div className="flex justify-between text-sm mb-2">
                    <span>Current</span>
                    <span>Target</span>
                  </div>
                  <div className="w-full bg-gray-200 rounded-full h-4 relative">
                    <div 
                      className={`h-4 rounded-full ${summary.netMargin >= targetNetMargin ? 'bg-green-500' : 'bg-blue-500'}`}
                      style={{ width: `${Math.min((summary.netMargin / targetNetMargin) * 100, 100)}%` }}
                    />
                  </div>
                  <div className="flex justify-between text-sm mt-1">
                    <span className="font-medium">{formatPercent(summary.netMargin)}</span>
                    <span className="font-medium text-gray-500">{formatPercent(targetNetMargin)}</span>
                  </div>
                  {summary.netMargin < targetNetMargin && (
                    <p className="text-sm text-amber-600 mt-2">
                      Gap: {formatCurrency((targetNetMargin/100 - summary.netMargin/100) * summary.revenue)} needed
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Monthly Trend */}
          <div className="bg-white rounded-lg border border-gray-200 p-4">
            <h3 className="text-lg font-semibold mb-4">Monthly Trend</h3>
            <ResponsiveContainer width="100%" height={300}>
              <AreaChart data={monthlyTrend.map(m => ({ ...m, month: new Date(m.month).toLocaleDateString('en-US', { month: 'short', year: '2-digit' }) }))}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                <XAxis dataKey="month" tick={{ fontSize: 12 }} />
                <YAxis tickFormatter={formatCurrency} tick={{ fontSize: 12 }} />
                <Tooltip formatter={(v: number) => formatCurrency(v)} />
                <Legend />
                <Area type="monotone" dataKey="revenue" stroke="#3b82f6" fill="#93c5fd" name="Revenue" />
                <Area type="monotone" dataKey="grossProfit" stroke="#10b981" fill="#6ee7b7" name="Gross Profit" />
                <Area type="monotone" dataKey="netIncome" stroke="#8b5cf6" fill="#c4b5fd" name="Net Income" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </>
      )}

      {/* Expenses Tab */}
      {activeTab === 'expenses' && (
        <div className="bg-white rounded-lg border border-gray-200 p-4">
          <div className="flex justify-between items-center mb-4">
            <h3 className="text-lg font-semibold">Operating Expenses by Category</h3>
            <div className="text-sm text-gray-500">
              Click row to expand • Drag sliders to model reductions
            </div>
          </div>
          <table className="w-full">
            <thead>
              <tr className="text-sm text-gray-500 border-b">
                <th className="text-left py-2 pl-4">Category</th>
                <th className="text-right py-2">Amount</th>
                <th className="text-right py-2">% Revenue</th>
                <th className="text-center py-2">Reduction</th>
                <th className="text-right py-2">Savings</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {expensesByGroup?.map((group) => (
                <ExpenseGroupRow
                  key={group.group}
                  group={group}
                  adjustment={expenseAdjustments[group.group] || 0}
                  onAdjustmentChange={(v) => setExpenseAdjustments(prev => ({ ...prev, [group.group]: v }))}
                  isExpanded={expandedGroups.has(group.group)}
                  onToggle={() => {
                    const newExpanded = new Set(expandedGroups);
                    if (newExpanded.has(group.group)) {
                      newExpanded.delete(group.group);
                    } else {
                      newExpanded.add(group.group);
                    }
                    setExpandedGroups(newExpanded);
                  }}
                />
              ))}
            </tbody>
            <tfoot>
              <tr className="font-semibold bg-gray-50">
                <td className="py-3 pl-4">Total Operating Expenses</td>
                <td className="py-3 text-right">{formatCurrency(summary.operatingExpenses)}</td>
                <td className="py-3 text-right">{formatPercent((summary.operatingExpenses / summary.revenue) * 100)}</td>
                <td></td>
                <td className="py-3 text-right text-green-600">
                  {scenarioResults && scenarioResults.expenseSavings > 0 ? formatCurrency(scenarioResults.expenseSavings) : '-'}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {/* Products Tab */}
      {activeTab === 'products' && productMargins && (
        <div className="bg-white rounded-lg border border-gray-200 p-4">
          <div className="flex justify-between items-center mb-4">
            <h3 className="text-lg font-semibold">Product Margins (Top 100 by Revenue)</h3>
            <div className="text-sm text-gray-500">
              Adjust price ↑ or cost ↓ to see margin impact
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="text-sm text-gray-500 border-b">
                  <th className="text-left py-2">Product</th>
                  <th className="text-right py-2">Revenue</th>
                  <th className="text-right py-2">COGS</th>
                  <th className="text-right py-2">Margin</th>
                  <th className="text-center py-2">Price +</th>
                  <th className="text-center py-2">Cost -</th>
                  <th className="text-right py-2">New Margin</th>
                </tr>
              </thead>
              <tbody>
                {productMargins.slice(0, 50).map((product) => (
                  <ProductMarginRow
                    key={product.item}
                    product={product}
                    priceAdjustment={productAdjustments[product.item]?.price || 0}
                    costAdjustment={productAdjustments[product.item]?.cost || 0}
                    onPriceChange={(v) => setProductAdjustments(prev => ({
                      ...prev,
                      [product.item]: { price: v, cost: prev[product.item]?.cost || 0 }
                    }))}
                    onCostChange={(v) => setProductAdjustments(prev => ({
                      ...prev,
                      [product.item]: { price: prev[product.item]?.price || 0, cost: v }
                    }))}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Payroll Tab */}
      {activeTab === 'payroll' && payrollBreakdown && (
        <div className="bg-white rounded-lg border border-gray-200 p-4">
          <h3 className="text-lg font-semibold mb-4">Payroll Breakdown</h3>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div>
              <h4 className="font-medium text-gray-700 mb-3">By Payroll Item</h4>
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-gray-500 border-b">
                    <th className="text-left py-2">Item</th>
                    <th className="text-right py-2">Amount</th>
                    <th className="text-right py-2">Hours</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {payrollBreakdown.slice(0, 20).map((item, idx) => (
                    <tr key={idx}>
                      <td className="py-2">{item.item || item.type}</td>
                      <td className="py-2 text-right">{formatCurrency(item.total)}</td>
                      <td className="py-2 text-right text-gray-500">{item.hours > 0 ? item.hours.toFixed(0) : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div>
              <h4 className="font-medium text-gray-700 mb-3">Payroll Distribution</h4>
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={payrollBreakdown.slice(0, 10)} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis type="number" tickFormatter={formatCurrency} />
                  <YAxis type="category" dataKey="item" width={150} tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v: number) => formatCurrency(v)} />
                  <Bar dataKey="total" fill="#3b82f6">
                    {payrollBreakdown.slice(0, 10).map((_, idx) => (
                      <Cell key={idx} fill={COLORS[idx % COLORS.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}