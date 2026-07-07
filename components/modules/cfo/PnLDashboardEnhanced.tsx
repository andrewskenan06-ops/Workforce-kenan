'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { AreaChart, Area, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell, Legend } from 'recharts';
import { ArrowUpRight, ArrowDownRight, Target, Sliders, TrendingUp, Save, RefreshCw } from 'lucide-react';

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
  breakdown: {
    revenue: Record<string, number>;
    cogs: Record<string, number>;
    expenses: Record<string, number>;
  };
  comparison: any;
  monthlyTrend: Array<{
    month: string;
    revenue: number;
    cogs: number;
    grossProfit: number;
    expenses: number;
    netIncome: number;
  }>;
}

interface BudgetTargets {
  fiscal_year: number;
  target_revenue: number | null;
  target_gross_margin: number;
  target_net_margin: number;
  target_cogs_percent: number;
  target_opex_percent: number;
}

interface ScenarioLevers {
  revenueGrowth: number;
  cogsReduction: number;
  laborEfficiency: number;
  truckingEfficiency: number;
  overheadReduction: number;
}

const formatCurrency = (value: number) => {
  if (Math.abs(value) >= 1000000) return `$${(value / 1000000).toFixed(1)}M`;
  if (Math.abs(value) >= 1000) return `$${(value / 1000).toFixed(0)}K`;
  return `$${value.toFixed(0)}`;
};

const formatPercent = (value: number) => `${value.toFixed(1)}%`;

// Slider component
const LeverSlider = ({ 
  label, 
  value, 
  onChange, 
  min = 0, 
  max = 30,
  color = 'blue'
}: { 
  label: string; 
  value: number; 
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  color?: string;
}) => (
  <div className="space-y-1">
    <div className="flex justify-between text-sm">
      <span className="text-gray-700">{label}</span>
      <span className={`font-medium text-${color}-600`}>{value > 0 ? '+' : ''}{value}%</span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className={`w-full h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer accent-${color}-600`}
    />
  </div>
);

// Metric card with budget comparison
const MetricCard = ({ 
  label, 
  actual, 
  budget,
  isPercentage = false,
  invertVariance = false
}: { 
  label: string; 
  actual: number; 
  budget?: number;
  isPercentage?: boolean;
  invertVariance?: boolean;
}) => {
  const variance = budget ? ((actual - budget) / Math.abs(budget)) * 100 : null;
  const isPositive = invertVariance ? (variance && variance < 0) : (variance && variance > 0);
  
  return (
    <div className="bg-white rounded-lg border border-gray-200 p-4">
      <p className="text-sm text-gray-500 mb-1">{label}</p>
      <p className="text-2xl font-semibold text-gray-900">
        {isPercentage ? formatPercent(actual) : formatCurrency(actual)}
      </p>
      {budget !== undefined && (
        <div className="mt-2 pt-2 border-t border-gray-100">
          <div className="flex justify-between text-xs text-gray-500">
            <span>Budget</span>
            <span>{isPercentage ? formatPercent(budget) : formatCurrency(budget)}</span>
          </div>
          {variance !== null && (
            <div className={`flex items-center mt-1 text-sm ${isPositive ? 'text-green-600' : 'text-red-600'}`}>
              {isPositive ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />}
              <span>{Math.abs(variance).toFixed(1)}% {isPositive ? 'ahead' : 'behind'}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default function PnLDashboardEnhanced() {
  const [data, setData] = useState<PnLData | null>(null);
  const [loading, setLoading] = useState(true);
  const [targets, setTargets] = useState<BudgetTargets>({
    fiscal_year: new Date().getFullYear(),
    target_revenue: null,
    target_gross_margin: 45.0,
    target_net_margin: 16.0,
    target_cogs_percent: 55.0,
    target_opex_percent: 29.0,
  });
  const [savingTargets, setSavingTargets] = useState(false);
  
  const [inputDates, setInputDates] = useState({
    startDate: '2024-01-01',
    endDate: new Date().toISOString().split('T')[0],
  });
  const [appliedDates, setAppliedDates] = useState({
    startDate: '2024-01-01',
    endDate: new Date().toISOString().split('T')[0],
  });

  // Scenario levers
  const [levers, setLevers] = useState<ScenarioLevers>({
    revenueGrowth: 0,
    cogsReduction: 0,
    laborEfficiency: 0,
    truckingEfficiency: 0,
    overheadReduction: 0,
  });

  const [activeTab, setActiveTab] = useState<'actual' | 'scenario' | 'budget'>('actual');

  // Fetch P&L data
  useEffect(() => {
    const fetchData = async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams({
          startDate: appliedDates.startDate,
          endDate: appliedDates.endDate,
        });
        const response = await fetch(`/api/metrics/pnl?${params}`);
        if (!response.ok) throw new Error('Failed to fetch');
        setData(await response.json());
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [appliedDates]);

  // Fetch budget targets
  useEffect(() => {
    const fetchTargets = async () => {
      try {
        const response = await fetch(`/api/budget/targets?year=${new Date().getFullYear()}`);
        if (response.ok) {
          const result = await response.json();
          setTargets(result);
        }
      } catch (err) {
        console.error('Failed to fetch targets:', err);
      }
    };
    fetchTargets();
  }, []);

  // Save targets
  const saveTargets = async () => {
    setSavingTargets(true);
    try {
      await fetch('/api/budget/targets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(targets),
      });
    } catch (err) {
      console.error('Failed to save targets:', err);
    } finally {
      setSavingTargets(false);
    }
  };

  // Calculate scenario projections
  const calculateScenario = useCallback(() => {
    if (!data) return null;
    
    const { summary, breakdown } = data;
    
    // Apply levers
    const projectedRevenue = summary.revenue * (1 + levers.revenueGrowth / 100);
    const projectedCogs = summary.cogs * (1 - levers.cogsReduction / 100);
    
    // Break down expenses and apply specific levers
    const laborExpenses = breakdown.expenses['Payroll Excluding Truckers'] || 0;
    const truckingExpenses = breakdown.expenses['Trucking Expense'] || 0;
    const otherExpenses = summary.operatingExpenses - laborExpenses - truckingExpenses;
    
    const projectedLabor = laborExpenses * (1 - levers.laborEfficiency / 100);
    const projectedTrucking = truckingExpenses * (1 - levers.truckingEfficiency / 100);
    const projectedOther = otherExpenses * (1 - levers.overheadReduction / 100);
    const projectedOpex = projectedLabor + projectedTrucking + projectedOther;
    
    const projectedGrossProfit = projectedRevenue - projectedCogs;
    const projectedNetIncome = projectedGrossProfit - projectedOpex + summary.otherIncome - summary.otherExpense;
    
    return {
      revenue: projectedRevenue,
      cogs: projectedCogs,
      grossProfit: projectedGrossProfit,
      grossMargin: projectedRevenue > 0 ? (projectedGrossProfit / projectedRevenue) * 100 : 0,
      operatingExpenses: projectedOpex,
      netIncome: projectedNetIncome,
      netMargin: projectedRevenue > 0 ? (projectedNetIncome / projectedRevenue) * 100 : 0,
      laborExpenses: projectedLabor,
      truckingExpenses: projectedTrucking,
      savings: {
        cogs: summary.cogs - projectedCogs,
        labor: laborExpenses - projectedLabor,
        trucking: truckingExpenses - projectedTrucking,
        overhead: otherExpenses - projectedOther,
        total: summary.netIncome - projectedNetIncome,
      }
    };
  }, [data, levers]);

  const scenario = calculateScenario();

  // Calculate what's needed to hit target
  const calculateGapToTarget = useCallback(() => {
    if (!data) return null;
    
    const { summary } = data;
    const targetNetMargin = targets.target_net_margin / 100;
    const targetNetIncome = summary.revenue * targetNetMargin;
    const gap = targetNetIncome - summary.netIncome;
    
    // Calculate different paths to close the gap
    const revenueNeeded = gap > 0 ? gap / (summary.netMargin / 100) : 0;
    const cogsReductionNeeded = gap > 0 ? (gap / summary.cogs) * 100 : 0;
    const expenseReductionNeeded = gap > 0 ? (gap / summary.operatingExpenses) * 100 : 0;
    
    return {
      targetNetIncome,
      currentNetIncome: summary.netIncome,
      gap,
      gapPercent: summary.revenue > 0 ? (gap / summary.revenue) * 100 : 0,
      paths: {
        additionalRevenue: revenueNeeded,
        cogsReduction: Math.min(cogsReductionNeeded, 100),
        expenseReduction: Math.min(expenseReductionNeeded, 100),
      }
    };
  }, [data, targets]);

  const gapAnalysis = calculateGapToTarget();

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600" />
      </div>
    );
  }

  if (!data) return <div className="p-4 text-red-600">Failed to load data</div>;

  const { summary, breakdown, monthlyTrend } = data;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap justify-between items-center gap-4">
        <h1 className="text-2xl font-bold text-gray-900">P&L Analysis & Planning</h1>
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

      {/* Tab Navigation */}
      <div className="flex gap-1 bg-gray-100 p-1 rounded-lg w-fit">
        <button
          onClick={() => setActiveTab('actual')}
          className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${
            activeTab === 'actual' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
          }`}
        >
          Actual Results
        </button>
        <button
          onClick={() => setActiveTab('scenario')}
          className={`px-4 py-2 rounded-md text-sm font-medium transition-colors flex items-center gap-2 ${
            activeTab === 'scenario' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
          }`}
        >
          <Sliders size={16} /> Scenario Modeling
        </button>
        <button
          onClick={() => setActiveTab('budget')}
          className={`px-4 py-2 rounded-md text-sm font-medium transition-colors flex items-center gap-2 ${
            activeTab === 'budget' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
          }`}
        >
          <Target size={16} /> Budget & Goals
        </button>
      </div>

      {/* Actual Results Tab */}
      {activeTab === 'actual' && (
        <>
          {/* Key Metrics */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
            <MetricCard label="Revenue" actual={summary.revenue} budget={targets.target_revenue || undefined} />
            <MetricCard label="COGS" actual={summary.cogs} invertVariance />
            <MetricCard label="Gross Profit" actual={summary.grossProfit} />
            <MetricCard label="Gross Margin" actual={summary.grossMargin} budget={targets.target_gross_margin} isPercentage />
            <MetricCard label="Net Income" actual={summary.netIncome} />
            <MetricCard label="Net Margin" actual={summary.netMargin} budget={targets.target_net_margin} isPercentage />
          </div>

          {/* P&L Summary Table */}
          <div className="bg-white rounded-lg border border-gray-200 p-4">
            <h3 className="text-lg font-semibold text-gray-900 mb-4">P&L Summary</h3>
            <table className="w-full">
              <thead>
                <tr className="text-sm text-gray-500 border-b">
                  <th className="text-left py-2">Line Item</th>
                  <th className="text-right py-2">Actual</th>
                  <th className="text-right py-2">% of Revenue</th>
                  <th className="text-right py-2">Target %</th>
                  <th className="text-right py-2">Variance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                <tr>
                  <td className="py-3 font-medium">Revenue</td>
                  <td className="py-3 text-right font-semibold">{formatCurrency(summary.revenue)}</td>
                  <td className="py-3 text-right text-gray-500">100%</td>
                  <td className="py-3 text-right text-gray-400">-</td>
                  <td className="py-3 text-right">-</td>
                </tr>
                <tr>
                  <td className="py-3 text-gray-600 pl-4">Cost of Goods Sold</td>
                  <td className="py-3 text-right text-red-600">({formatCurrency(summary.cogs)})</td>
                  <td className="py-3 text-right text-gray-500">{((summary.cogs / summary.revenue) * 100).toFixed(1)}%</td>
                  <td className="py-3 text-right text-gray-400">{targets.target_cogs_percent}%</td>
                  <td className={`py-3 text-right ${(summary.cogs / summary.revenue * 100) <= targets.target_cogs_percent ? 'text-green-600' : 'text-red-600'}`}>
                    {((summary.cogs / summary.revenue * 100) - targets.target_cogs_percent).toFixed(1)}%
                  </td>
                </tr>
                <tr className="bg-blue-50">
                  <td className="py-3 font-semibold">Gross Profit</td>
                  <td className="py-3 text-right font-semibold">{formatCurrency(summary.grossProfit)}</td>
                  <td className="py-3 text-right text-blue-600 font-medium">{formatPercent(summary.grossMargin)}</td>
                  <td className="py-3 text-right text-blue-400">{targets.target_gross_margin}%</td>
                  <td className={`py-3 text-right font-medium ${summary.grossMargin >= targets.target_gross_margin ? 'text-green-600' : 'text-red-600'}`}>
                    {(summary.grossMargin - targets.target_gross_margin).toFixed(1)}%
                  </td>
                </tr>
                <tr>
                  <td className="py-3 text-gray-600 pl-4">Operating Expenses</td>
                  <td className="py-3 text-right text-red-600">({formatCurrency(summary.operatingExpenses)})</td>
                  <td className="py-3 text-right text-gray-500">{((summary.operatingExpenses / summary.revenue) * 100).toFixed(1)}%</td>
                  <td className="py-3 text-right text-gray-400">{targets.target_opex_percent}%</td>
                  <td className={`py-3 text-right ${(summary.operatingExpenses / summary.revenue * 100) <= targets.target_opex_percent ? 'text-green-600' : 'text-red-600'}`}>
                    {((summary.operatingExpenses / summary.revenue * 100) - targets.target_opex_percent).toFixed(1)}%
                  </td>
                </tr>
                <tr className="bg-gray-900 text-white">
                  <td className="py-3 px-2 font-bold rounded-l-lg">Net Income</td>
                  <td className="py-3 text-right font-bold">{formatCurrency(summary.netIncome)}</td>
                  <td className="py-3 text-right font-bold">{formatPercent(summary.netMargin)}</td>
                  <td className="py-3 text-right">{targets.target_net_margin}%</td>
                  <td className={`py-3 text-right font-bold rounded-r-lg ${summary.netMargin >= targets.target_net_margin ? 'text-green-400' : 'text-red-400'}`}>
                    {(summary.netMargin - targets.target_net_margin).toFixed(1)}%
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Path to Target */}
          {gapAnalysis && gapAnalysis.gap > 0 && (
            <div className="bg-gradient-to-r from-blue-50 to-indigo-50 rounded-lg border border-blue-200 p-6">
              <h3 className="text-lg font-semibold text-gray-900 mb-4 flex items-center gap-2">
                <Target size={20} className="text-blue-600" />
                Path to {targets.target_net_margin}% Net Margin
              </h3>
              
              <div className="mb-4">
                <div className="flex justify-between text-sm mb-2">
                  <span>Current: {formatPercent(summary.netMargin)}</span>
                  <span>Target: {formatPercent(targets.target_net_margin)}</span>
                </div>
                <div className="w-full bg-gray-200 rounded-full h-4 relative">
                  <div 
                    className={`h-4 rounded-full ${summary.netMargin >= targets.target_net_margin ? 'bg-green-500' : 'bg-blue-500'}`}
                    style={{ width: `${Math.min((summary.netMargin / targets.target_net_margin) * 100, 100)}%` }}
                  />
                  <div 
                    className="absolute top-0 h-4 border-r-2 border-green-600"
                    style={{ left: '100%' }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-4">
                <div className="bg-white rounded-lg p-4">
                  <p className="text-sm text-gray-500 mb-1">Gap to Close</p>
                  <p className="text-xl font-bold text-red-600">{formatCurrency(gapAnalysis.gap)}</p>
                  <p className="text-xs text-gray-400">{formatPercent(gapAnalysis.gapPercent)} of revenue</p>
                </div>
                <div className="bg-white rounded-lg p-4">
                  <p className="text-sm text-gray-500 mb-1">Via Revenue Growth</p>
                  <p className="text-xl font-bold text-blue-600">{formatCurrency(gapAnalysis.paths.additionalRevenue)}</p>
                  <p className="text-xs text-gray-400">additional revenue needed</p>
                </div>
                <div className="bg-white rounded-lg p-4">
                  <p className="text-sm text-gray-500 mb-1">Via Cost Reduction</p>
                  <p className="text-xl font-bold text-green-600">{formatPercent(gapAnalysis.paths.expenseReduction)}</p>
                  <p className="text-xs text-gray-400">expense cut needed</p>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* Scenario Modeling Tab */}
      {activeTab === 'scenario' && scenario && (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Levers Panel */}
            <div className="bg-white rounded-lg border border-gray-200 p-6">
              <div className="flex justify-between items-center mb-6">
                <h3 className="text-lg font-semibold text-gray-900">Adjust Levers</h3>
                <button
                  onClick={() => setLevers({ revenueGrowth: 0, cogsReduction: 0, laborEfficiency: 0, truckingEfficiency: 0, overheadReduction: 0 })}
                  className="text-sm text-gray-500 hover:text-gray-700 flex items-center gap-1"
                >
                  <RefreshCw size={14} /> Reset
                </button>
              </div>
              
              <div className="space-y-6">
                <LeverSlider 
                  label="Revenue Growth" 
                  value={levers.revenueGrowth} 
                  onChange={(v) => setLevers(prev => ({ ...prev, revenueGrowth: v }))}
                  color="blue"
                />
                <LeverSlider 
                  label="COGS Reduction" 
                  value={levers.cogsReduction} 
                  onChange={(v) => setLevers(prev => ({ ...prev, cogsReduction: v }))}
                  max={20}
                  color="green"
                />
                <LeverSlider 
                  label="Labor Efficiency" 
                  value={levers.laborEfficiency} 
                  onChange={(v) => setLevers(prev => ({ ...prev, laborEfficiency: v }))}
                  max={20}
                  color="purple"
                />
                <LeverSlider 
                  label="Trucking Efficiency" 
                  value={levers.truckingEfficiency} 
                  onChange={(v) => setLevers(prev => ({ ...prev, truckingEfficiency: v }))}
                  max={25}
                  color="orange"
                />
                <LeverSlider 
                  label="Overhead Reduction" 
                  value={levers.overheadReduction} 
                  onChange={(v) => setLevers(prev => ({ ...prev, overheadReduction: v }))}
                  max={15}
                  color="red"
                />
              </div>
            </div>

            {/* Projected Results */}
            <div className="lg:col-span-2 space-y-4">
              {/* Before/After Comparison */}
              <div className="bg-white rounded-lg border border-gray-200 p-6">
                <h3 className="text-lg font-semibold text-gray-900 mb-4">Projected Impact</h3>
                
                <div className="grid grid-cols-2 gap-6">
                  <div>
                    <p className="text-sm text-gray-500 mb-2">Current</p>
                    <div className="space-y-2">
                      <div className="flex justify-between">
                        <span className="text-gray-600">Net Income</span>
                        <span className="font-semibold">{formatCurrency(summary.netIncome)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-gray-600">Net Margin</span>
                        <span className="font-semibold">{formatPercent(summary.netMargin)}</span>
                      </div>
                    </div>
                  </div>
                  
                  <div className="border-l pl-6">
                    <p className="text-sm text-gray-500 mb-2">Projected</p>
                    <div className="space-y-2">
                      <div className="flex justify-between">
                        <span className="text-gray-600">Net Income</span>
                        <span className={`font-semibold ${scenario.netIncome > summary.netIncome ? 'text-green-600' : 'text-red-600'}`}>
                          {formatCurrency(scenario.netIncome)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-gray-600">Net Margin</span>
                        <span className={`font-semibold ${scenario.netMargin > summary.netMargin ? 'text-green-600' : 'text-red-600'}`}>
                          {formatPercent(scenario.netMargin)}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Target indicator */}
                <div className="mt-6 pt-4 border-t">
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-gray-600">Target: {targets.target_net_margin}%</span>
                    {scenario.netMargin >= targets.target_net_margin ? (
                      <span className="text-green-600 font-medium flex items-center gap-1">
                        <ArrowUpRight size={16} /> Target Achieved!
                      </span>
                    ) : (
                      <span className="text-amber-600 font-medium">
                        {formatPercent(targets.target_net_margin - scenario.netMargin)} gap remaining
                      </span>
                    )}
                  </div>
                  <div className="w-full bg-gray-200 rounded-full h-3 mt-2">
                    <div 
                      className={`h-3 rounded-full transition-all duration-300 ${scenario.netMargin >= targets.target_net_margin ? 'bg-green-500' : 'bg-blue-500'}`}
                      style={{ width: `${Math.min((scenario.netMargin / targets.target_net_margin) * 100, 100)}%` }}
                    />
                  </div>
                </div>
              </div>

              {/* Savings Breakdown */}
              <div className="bg-white rounded-lg border border-gray-200 p-6">
                <h3 className="text-lg font-semibold text-gray-900 mb-4">Improvement Breakdown</h3>
                <div className="space-y-3">
                  {[
                    { label: 'Revenue Impact', value: scenario.revenue - summary.revenue, color: 'blue' },
                    { label: 'COGS Savings', value: scenario.savings.cogs, color: 'green' },
                    { label: 'Labor Savings', value: scenario.savings.labor, color: 'purple' },
                    { label: 'Trucking Savings', value: scenario.savings.trucking, color: 'orange' },
                    { label: 'Overhead Savings', value: scenario.savings.overhead, color: 'red' },
                  ].filter(item => item.value !== 0).map(item => (
                    <div key={item.label} className="flex justify-between items-center">
                      <span className="text-gray-600">{item.label}</span>
                      <span className={`font-semibold text-${item.color}-600`}>
                        +{formatCurrency(item.value)}
                      </span>
                    </div>
                  ))}
                  <div className="pt-3 border-t flex justify-between items-center">
                    <span className="font-semibold text-gray-900">Total Improvement</span>
                    <span className="font-bold text-green-600 text-lg">
                      +{formatCurrency(scenario.netIncome - summary.netIncome)}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Budget & Goals Tab */}
      {activeTab === 'budget' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Target Entry */}
          <div className="bg-white rounded-lg border border-gray-200 p-6">
            <h3 className="text-lg font-semibold text-gray-900 mb-6">Set Annual Targets</h3>
            
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Fiscal Year</label>
                <select
                  value={targets.fiscal_year}
                  onChange={(e) => setTargets(prev => ({ ...prev, fiscal_year: Number(e.target.value) }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2"
                >
                  <option value={2024}>2024</option>
                  <option value={2025}>2025</option>
                  <option value={2026}>2026</option>
                </select>
              </div>
              
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Target Revenue</label>
                <input
                  type="number"
                  value={targets.target_revenue || ''}
                  onChange={(e) => setTargets(prev => ({ ...prev, target_revenue: e.target.value ? Number(e.target.value) : null }))}
                  placeholder="e.g., 50000000"
                  className="w-full border border-gray-300 rounded-lg px-3 py-2"
                />
              </div>
              
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Target Gross Margin %</label>
                <input
                  type="number"
                  step="0.1"
                  value={targets.target_gross_margin}
                  onChange={(e) => setTargets(prev => ({ ...prev, target_gross_margin: Number(e.target.value) }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2"
                />
              </div>
              
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Target Net Margin %</label>
                <input
                  type="number"
                  step="0.1"
                  value={targets.target_net_margin}
                  onChange={(e) => setTargets(prev => ({ ...prev, target_net_margin: Number(e.target.value) }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2"
                />
              </div>
              
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Target COGS % of Revenue</label>
                <input
                  type="number"
                  step="0.1"
                  value={targets.target_cogs_percent}
                  onChange={(e) => setTargets(prev => ({ ...prev, target_cogs_percent: Number(e.target.value) }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2"
                />
              </div>
              
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Target OpEx % of Revenue</label>
                <input
                  type="number"
                  step="0.1"
                  value={targets.target_opex_percent}
                  onChange={(e) => setTargets(prev => ({ ...prev, target_opex_percent: Number(e.target.value) }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2"
                />
              </div>
              
              <button
                onClick={saveTargets}
                disabled={savingTargets}
                className="w-full bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white px-4 py-2 rounded-lg font-medium flex items-center justify-center gap-2"
              >
                <Save size={16} />
                {savingTargets ? 'Saving...' : 'Save Targets'}
              </button>
            </div>
          </div>

          {/* Current vs Target Summary */}
          <div className="space-y-4">
            <div className="bg-white rounded-lg border border-gray-200 p-6">
              <h3 className="text-lg font-semibold text-gray-900 mb-4">Current vs Target</h3>
              
              <div className="space-y-4">
                {[
                  { label: 'Gross Margin', current: summary.grossMargin, target: targets.target_gross_margin },
                  { label: 'Net Margin', current: summary.netMargin, target: targets.target_net_margin },
                  { label: 'COGS %', current: (summary.cogs / summary.revenue) * 100, target: targets.target_cogs_percent, invert: true },
                  { label: 'OpEx %', current: (summary.operatingExpenses / summary.revenue) * 100, target: targets.target_opex_percent, invert: true },
                ].map(item => {
                  const onTarget = item.invert 
                    ? item.current <= item.target 
                    : item.current >= item.target;
                  return (
                    <div key={item.label}>
                      <div className="flex justify-between text-sm mb-1">
                        <span className="text-gray-600">{item.label}</span>
                        <span className={onTarget ? 'text-green-600' : 'text-amber-600'}>
                          {item.current.toFixed(1)}% / {item.target}%
                        </span>
                      </div>
                      <div className="w-full bg-gray-200 rounded-full h-2">
                        <div 
                          className={`h-2 rounded-full ${onTarget ? 'bg-green-500' : 'bg-amber-500'}`}
                          style={{ width: `${Math.min((item.current / item.target) * 100, 100)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Quick Actions */}
            <div className="bg-gradient-to-r from-indigo-50 to-purple-50 rounded-lg border border-indigo-200 p-6">
              <h3 className="text-lg font-semibold text-gray-900 mb-2">Quick Actions</h3>
              <p className="text-sm text-gray-600 mb-4">Use the Scenario Modeling tab to test different strategies to hit your targets.</p>
              <button
                onClick={() => setActiveTab('scenario')}
                className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-lg text-sm font-medium flex items-center gap-2"
              >
                <Sliders size={16} /> Open Scenario Modeler
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Monthly Trend (always visible) */}
      <div className="bg-white rounded-lg border border-gray-200 p-4">
        <h3 className="text-lg font-semibold text-gray-900 mb-4">Monthly Trend</h3>
        <ResponsiveContainer width="100%" height={300}>
          <AreaChart data={monthlyTrend.map(m => ({
            ...m,
            month: new Date(m.month).toLocaleDateString('en-US', { month: 'short', year: '2-digit' }),
          }))}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
            <XAxis dataKey="month" tick={{ fontSize: 12 }} />
            <YAxis tickFormatter={(v) => formatCurrency(v)} tick={{ fontSize: 12 }} />
            <Tooltip formatter={(value: number) => formatCurrency(value)} />
            <Legend />
            <Area type="monotone" dataKey="revenue" stroke="#3b82f6" fill="#93c5fd" name="Revenue" />
            <Area type="monotone" dataKey="grossProfit" stroke="#10b981" fill="#6ee7b7" name="Gross Profit" />
            <Area type="monotone" dataKey="netIncome" stroke="#8b5cf6" fill="#c4b5fd" name="Net Income" />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}