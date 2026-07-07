'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend, LineChart, Line, Cell } from 'recharts';
import { 
  Target, TrendingUp, AlertTriangle, AlertCircle, Info, CheckCircle, 
  Save, Download, Upload, Plus, Trash2, Edit2, ChevronRight, 
  DollarSign, FileText, Settings, Lightbulb, Calendar, ArrowRight
} from 'lucide-react';

// Formatters
const formatCurrency = (value: number) => {
  const absVal = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (absVal >= 1000000) return `${sign}$${(absVal / 1000000).toFixed(2)}M`;
  if (absVal >= 1000) return `${sign}$${(absVal / 1000).toFixed(0)}K`;
  return `${sign}$${absVal.toFixed(0)}`;
};

const formatPercent = (value: number) => `${value.toFixed(1)}%`;

const SEVERITY_COLORS = {
  critical: { bg: 'bg-red-50', border: 'border-red-200', text: 'text-red-700', icon: AlertCircle },
  warning: { bg: 'bg-amber-50', border: 'border-amber-200', text: 'text-amber-700', icon: AlertTriangle },
  info: { bg: 'bg-blue-50', border: 'border-blue-200', text: 'text-blue-700', icon: Info },
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const BUDGET_CATEGORIES = ['revenue', 'cogs', 'operating_expenses', 'payroll', 'trucking'];

export default function PlanningDashboard() {
  const [activeTab, setActiveTab] = useState<'guidance' | 'budgets' | 'scenarios' | 'prices'>('guidance');
  const [loading, setLoading] = useState(true);
  
  // Guidance state
  const [guidance, setGuidance] = useState<any>(null);
  
  // Budget state
  const [budgets, setBudgets] = useState<any[]>([]);
  const [actuals, setActuals] = useState<any[]>([]);
  const [selectedYear, setSelectedYear] = useState(2025);
  const [editingBudget, setEditingBudget] = useState<any>(null);
  
  // Scenarios state
  const [scenarios, setScenarios] = useState<any[]>([]);
  const [selectedScenario, setSelectedScenario] = useState<any>(null);
  
  // Price changes state
  const [priceChanges, setPriceChanges] = useState<any[]>([]);
  const [priceStats, setPriceStats] = useState<any>(null);

  // Date range
  const [dateRange, setDateRange] = useState({
    startDate: '2025-01-01',
    endDate: new Date().toISOString().split('T')[0],
  });

  // Fetch guidance data
  useEffect(() => {
    const fetchGuidance = async () => {
      try {
        const res = await fetch(`/api/metrics/guidance?startDate=${dateRange.startDate}&endDate=${dateRange.endDate}`);
        const data = await res.json();
        setGuidance(data);
      } catch (err) {
        console.error('Failed to fetch guidance:', err);
      }
    };
    fetchGuidance();
  }, [dateRange]);

  // Fetch budgets
  useEffect(() => {
    const fetchBudgets = async () => {
      try {
        const res = await fetch(`/api/metrics/budgets?fiscalYear=${selectedYear}&periodType=monthly&includeActuals=true`);
        const data = await res.json();
        setBudgets(data.budgets || []);
        setActuals(data.actuals || []);
      } catch (err) {
        console.error('Failed to fetch budgets:', err);
      }
    };
    if (activeTab === 'budgets') fetchBudgets();
  }, [activeTab, selectedYear]);

  // Fetch scenarios
  useEffect(() => {
    const fetchScenarios = async () => {
      try {
        const res = await fetch('/api/metrics/scenarios');
        const data = await res.json();
        setScenarios(data.scenarios || []);
      } catch (err) {
        console.error('Failed to fetch scenarios:', err);
      }
    };
    if (activeTab === 'scenarios') fetchScenarios();
  }, [activeTab]);

  // Fetch price changes
  useEffect(() => {
    const fetchPriceChanges = async () => {
      try {
        const res = await fetch('/api/metrics/price-changes');
        const data = await res.json();
        setPriceChanges(data.priceChanges || []);
        setPriceStats(data.stats || {});
      } catch (err) {
        console.error('Failed to fetch price changes:', err);
      } finally {
        setLoading(false);
      }
    };
    if (activeTab === 'prices') fetchPriceChanges();
  }, [activeTab]);

  // Budget helpers
  const getBudgetValue = (month: number, category: string) => {
    const budget = budgets.find(b => b.period_number === month && b.category === category);
    return budget?.budget_amount || 0;
  };

  const getActualValue = (month: number, category: string) => {
    const actual = actuals.find(a => parseInt(a.period_number) === month && a.category === category);
    return parseFloat(actual?.actual_amount) || 0;
  };

  const saveBudget = async (month: number, category: string, amount: number) => {
    try {
      await fetch('/api/metrics/budgets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fiscalYear: selectedYear,
          periodType: 'monthly',
          periodNumber: month,
          category,
          budgetAmount: amount,
        }),
      });
      // Refresh budgets
      const res = await fetch(`/api/metrics/budgets?fiscalYear=${selectedYear}&periodType=monthly&includeActuals=true`);
      const data = await res.json();
      setBudgets(data.budgets || []);
    } catch (err) {
      console.error('Failed to save budget:', err);
    }
  };

  // Export price changes to CSV
  const exportPriceChanges = () => {
    window.open('/api/metrics/price-changes?format=csv&status=approved', '_blank');
  };

  // Approve price changes
  const approvePriceChanges = async (ids: number[]) => {
    try {
      await fetch('/api/metrics/price-changes', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, action: 'approve', approvedBy: 'Admin' }),
      });
      // Refresh
      const res = await fetch('/api/metrics/price-changes');
      const data = await res.json();
      setPriceChanges(data.priceChanges || []);
      setPriceStats(data.stats || {});
    } catch (err) {
      console.error('Failed to approve:', err);
    }
  };

  return (
    <div className="space-y-6 pb-8">
      {/* Header */}
      <div className="flex justify-between items-center">
        <h1 className="text-2xl font-bold text-gray-900">Planning & Guidance</h1>
        <div className="flex items-center gap-2">
          <input
            type="date"
            value={dateRange.startDate}
            onChange={(e) => setDateRange(prev => ({ ...prev, startDate: e.target.value }))}
            className="border rounded-lg px-3 py-2 text-sm"
          />
          <span className="text-gray-500">to</span>
          <input
            type="date"
            value={dateRange.endDate}
            onChange={(e) => setDateRange(prev => ({ ...prev, endDate: e.target.value }))}
            className="border rounded-lg px-3 py-2 text-sm"
          />
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 bg-gray-100 p-1 rounded-lg w-fit">
        {[
          { id: 'guidance', label: 'Guidance', icon: Lightbulb },
          { id: 'budgets', label: 'Budgets', icon: Target },
          { id: 'scenarios', label: 'Scenarios', icon: TrendingUp },
          { id: 'prices', label: 'Price Changes', icon: DollarSign },
        ].map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id as any)}
            className={`px-4 py-2 rounded-md text-sm font-medium flex items-center gap-2 ${
              activeTab === tab.id ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            <tab.icon size={16} /> {tab.label}
          </button>
        ))}
      </div>

      {/* Guidance Tab */}
      {activeTab === 'guidance' && guidance && (
        <div className="space-y-6">
          {/* Summary Cards */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="bg-white rounded-lg border p-4">
              <p className="text-sm text-gray-500">Net Margin</p>
              <p className={`text-2xl font-bold ${guidance.summary.netMargin >= 10 ? 'text-green-600' : 'text-red-600'}`}>
                {formatPercent(guidance.summary.netMargin)}
              </p>
            </div>
            <div className="bg-white rounded-lg border p-4">
              <p className="text-sm text-gray-500">Current Bonus Tier</p>
              <p className="text-2xl font-bold text-blue-600">{guidance.bonusStatus.currentTier}</p>
              <p className="text-sm text-gray-500">{guidance.bonusStatus.currentBonus}% bonus</p>
            </div>
            <div className="bg-white rounded-lg border p-4">
              <p className="text-sm text-gray-500">Gap to Next Tier</p>
              {guidance.bonusStatus.gapToNext ? (
                <>
                  <p className="text-2xl font-bold text-amber-600">
                    {formatPercent(guidance.bonusStatus.gapToNext)}
                  </p>
                  <p className="text-sm text-gray-500">
                    ~{formatCurrency(guidance.bonusStatus.revenueNeededForNext)} needed
                  </p>
                </>
              ) : (
                <p className="text-xl font-bold text-green-600">Top Tier! 🎉</p>
              )}
            </div>
            <div className="bg-white rounded-lg border p-4">
              <p className="text-sm text-gray-500">Action Items</p>
              <div className="flex gap-3 mt-1">
                <span className="text-red-600 font-bold">{guidance.stats.critical} Critical</span>
                <span className="text-amber-600 font-bold">{guidance.stats.warning} Warning</span>
              </div>
            </div>
          </div>

          {/* Guidance Items */}
          <div className="bg-white rounded-lg border p-4">
            <h3 className="text-lg font-semibold mb-4">Recommendations & Alerts</h3>
            <div className="space-y-3">
              {guidance.guidance.length === 0 ? (
                <div className="text-center py-8 text-gray-500">
                  <CheckCircle size={48} className="mx-auto mb-2 text-green-500" />
                  <p>All metrics are within acceptable ranges!</p>
                </div>
              ) : (
                guidance.guidance.map((item: any, idx: number) => {
                  const config = SEVERITY_COLORS[item.severity as keyof typeof SEVERITY_COLORS];
                  const Icon = config.icon;
                  return (
                    <div key={idx} className={`p-4 rounded-lg border ${config.bg} ${config.border}`}>
                      <div className="flex items-start gap-3">
                        <Icon className={config.text} size={20} />
                        <div className="flex-1">
                          <div className="flex justify-between">
                            <h4 className={`font-medium ${config.text}`}>{item.title}</h4>
                            <span className={`text-xs px-2 py-1 rounded ${config.bg} ${config.text}`}>
                              {item.severity.toUpperCase()}
                            </span>
                          </div>
                          <p className="text-sm text-gray-700 mt-1">{item.message}</p>
                          {item.action && (
                            <p className="text-sm text-gray-600 mt-2 flex items-center gap-1">
                              <ArrowRight size={14} /> {item.action}
                            </p>
                          )}
                          {item.item && (
                            <div className="mt-2 text-xs text-gray-500">
                              Revenue: {formatCurrency(item.revenue)} | COGS: {formatCurrency(item.cogs)} | 
                              Margin: {formatPercent(item.currentValue)}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Budgets Tab */}
      {activeTab === 'budgets' && (
        <div className="space-y-6">
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-4">
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                className="border rounded-lg px-3 py-2"
              >
                <option value={2024}>2024</option>
                <option value={2025}>2025</option>
                <option value={2026}>2026</option>
              </select>
              <span className="text-sm text-gray-500">Monthly Budget vs Actual</span>
            </div>
            <button className="bg-blue-600 text-white px-4 py-2 rounded-lg flex items-center gap-2 text-sm">
              <Download size={16} /> Export
            </button>
          </div>

          {/* Budget Grid */}
          <div className="bg-white rounded-lg border overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 border-b">
                  <th className="text-left py-3 px-4 font-medium">Category</th>
                  {MONTHS.map(m => (
                    <th key={m} className="text-right py-3 px-2 font-medium">{m}</th>
                  ))}
                  <th className="text-right py-3 px-4 font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                {BUDGET_CATEGORIES.map(category => {
                  const total = MONTHS.reduce((sum, _, idx) => sum + getBudgetValue(idx + 1, category), 0);
                  return (
                    <React.Fragment key={category}>
                      {/* Budget Row */}
                      <tr className="border-b hover:bg-gray-50">
                        <td className="py-2 px-4 font-medium capitalize">{category.replace('_', ' ')} Budget</td>
                        {MONTHS.map((_, idx) => {
                          const value = getBudgetValue(idx + 1, category);
                          return (
                            <td key={idx} className="py-2 px-2 text-right">
                              <input
                                type="number"
                                value={value || ''}
                                onChange={(e) => saveBudget(idx + 1, category, Number(e.target.value))}
                                placeholder="-"
                                className="w-16 text-right border rounded px-1 py-0.5 text-xs"
                              />
                            </td>
                          );
                        })}
                        <td className="py-2 px-4 text-right font-medium">{formatCurrency(total)}</td>
                      </tr>
                      {/* Actual Row */}
                      <tr className="border-b bg-gray-50">
                        <td className="py-2 px-4 text-gray-500 pl-8">Actual</td>
                        {MONTHS.map((_, idx) => {
                          const actual = getActualValue(idx + 1, category);
                          const budget = getBudgetValue(idx + 1, category);
                          const isOver = budget > 0 && actual > budget;
                          return (
                            <td key={idx} className={`py-2 px-2 text-right text-xs ${isOver ? 'text-red-600' : 'text-gray-600'}`}>
                              {actual > 0 ? formatCurrency(actual) : '-'}
                            </td>
                          );
                        })}
                        <td className="py-2 px-4 text-right text-gray-600">
                          {formatCurrency(MONTHS.reduce((sum, _, idx) => sum + getActualValue(idx + 1, category), 0))}
                        </td>
                      </tr>
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Budget vs Actual Chart */}
          <div className="bg-white rounded-lg border p-4">
            <h3 className="text-lg font-semibold mb-4">Revenue: Budget vs Actual</h3>
            <ResponsiveContainer width="100%" height={300}>
              <BarChart data={MONTHS.map((m, idx) => ({
                month: m,
                budget: getBudgetValue(idx + 1, 'revenue'),
                actual: getActualValue(idx + 1, 'revenue'),
              }))}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="month" />
                <YAxis tickFormatter={formatCurrency} />
                <Tooltip formatter={(v: number) => formatCurrency(v)} />
                <Legend />
                <Bar dataKey="budget" fill="#93c5fd" name="Budget" />
                <Bar dataKey="actual" fill="#3b82f6" name="Actual" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Scenarios Tab */}
      {activeTab === 'scenarios' && (
        <div className="space-y-6">
          <div className="flex justify-between items-center">
            <h3 className="text-lg font-semibold">Saved Scenarios</h3>
            <button className="bg-blue-600 text-white px-4 py-2 rounded-lg flex items-center gap-2 text-sm">
              <Plus size={16} /> New Scenario
            </button>
          </div>

          {scenarios.length === 0 ? (
            <div className="bg-white rounded-lg border p-8 text-center text-gray-500">
              <FileText size={48} className="mx-auto mb-2" />
              <p>No scenarios saved yet.</p>
              <p className="text-sm mt-1">Create scenarios from the P&L Analysis page to save them here.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {scenarios.map((scenario: any) => (
                <div key={scenario.id} className="bg-white rounded-lg border p-4 hover:shadow-md transition-shadow">
                  <div className="flex justify-between items-start">
                    <h4 className="font-semibold">{scenario.scenario_name}</h4>
                    <span className={`text-xs px-2 py-1 rounded ${
                      scenario.projected_net_margin >= 16 ? 'bg-green-100 text-green-700' :
                      scenario.projected_net_margin >= 10 ? 'bg-amber-100 text-amber-700' :
                      'bg-red-100 text-red-700'
                    }`}>
                      {formatPercent(scenario.projected_net_margin || 0)} NM
                    </span>
                  </div>
                  {scenario.description && (
                    <p className="text-sm text-gray-500 mt-1">{scenario.description}</p>
                  )}
                  <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
                    <div>
                      <span className="text-gray-500">Revenue:</span>
                      <span className="ml-1 font-medium">{formatCurrency(scenario.projected_revenue || 0)}</span>
                    </div>
                    <div>
                      <span className="text-gray-500">Net Income:</span>
                      <span className="ml-1 font-medium">{formatCurrency(scenario.projected_net_income || 0)}</span>
                    </div>
                  </div>
                  <div className="mt-3 flex gap-2">
                    <button className="text-xs text-blue-600 hover:underline">Load</button>
                    <button className="text-xs text-gray-500 hover:underline">Compare</button>
                    <button className="text-xs text-red-500 hover:underline">Delete</button>
                  </div>
                  <p className="text-xs text-gray-400 mt-2">
                    Created {new Date(scenario.created_at).toLocaleDateString()}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Price Changes Tab */}
      {activeTab === 'prices' && (
        <div className="space-y-6">
          {/* Stats */}
          {priceStats && (
            <div className="grid grid-cols-4 gap-4">
              {[
                { label: 'Pending', value: priceStats.pending, color: 'amber' },
                { label: 'Approved', value: priceStats.approved, color: 'blue' },
                { label: 'Exported', value: priceStats.exported, color: 'purple' },
                { label: 'Applied', value: priceStats.applied, color: 'green' },
              ].map(stat => (
                <div key={stat.label} className={`bg-${stat.color}-50 rounded-lg border border-${stat.color}-200 p-4`}>
                  <p className="text-sm text-gray-600">{stat.label}</p>
                  <p className={`text-2xl font-bold text-${stat.color}-600`}>{stat.value || 0}</p>
                </div>
              ))}
            </div>
          )}

          {/* Actions */}
          <div className="flex gap-2">
            <button
              onClick={() => approvePriceChanges(priceChanges.filter(p => p.status === 'pending').map(p => p.id))}
              disabled={!priceChanges.some(p => p.status === 'pending')}
              className="bg-blue-600 text-white px-4 py-2 rounded-lg flex items-center gap-2 text-sm disabled:opacity-50"
            >
              <CheckCircle size={16} /> Approve All Pending
            </button>
            <button
              onClick={exportPriceChanges}
              disabled={!priceChanges.some(p => p.status === 'approved')}
              className="bg-green-600 text-white px-4 py-2 rounded-lg flex items-center gap-2 text-sm disabled:opacity-50"
            >
              <Download size={16} /> Export for NetSuite
            </button>
          </div>

          {/* Price Changes Table */}
          <div className="bg-white rounded-lg border overflow-hidden">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 border-b">
                  <th className="text-left py-3 px-4">Item</th>
                  <th className="text-right py-3 px-4">Current Price</th>
                  <th className="text-right py-3 px-4">New Price</th>
                  <th className="text-right py-3 px-4">Change %</th>
                  <th className="text-left py-3 px-4">Effective Date</th>
                  <th className="text-left py-3 px-4">Status</th>
                  <th className="text-left py-3 px-4">Actions</th>
                </tr>
              </thead>
              <tbody>
                {priceChanges.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="text-center py-8 text-gray-500">
                      No price changes recorded. Adjust prices in the P&L Analysis page and save to create records.
                    </td>
                  </tr>
                ) : (
                  priceChanges.map((pc: any) => (
                    <tr key={pc.id} className="border-b hover:bg-gray-50">
                      <td className="py-3 px-4">
                        <div className="font-medium">{pc.item}</div>
                        <div className="text-xs text-gray-500">{pc.item_class}</div>
                      </td>
                      <td className="py-3 px-4 text-right">${parseFloat(pc.current_price).toFixed(2)}</td>
                      <td className="py-3 px-4 text-right font-medium text-blue-600">${parseFloat(pc.new_price).toFixed(2)}</td>
                      <td className={`py-3 px-4 text-right ${parseFloat(pc.change_percent) > 0 ? 'text-green-600' : 'text-red-600'}`}>
                        {parseFloat(pc.change_percent) > 0 ? '+' : ''}{parseFloat(pc.change_percent).toFixed(1)}%
                      </td>
                      <td className="py-3 px-4">{new Date(pc.effective_date).toLocaleDateString()}</td>
                      <td className="py-3 px-4">
                        <span className={`text-xs px-2 py-1 rounded ${
                          pc.status === 'pending' ? 'bg-amber-100 text-amber-700' :
                          pc.status === 'approved' ? 'bg-blue-100 text-blue-700' :
                          pc.status === 'exported' ? 'bg-purple-100 text-purple-700' :
                          pc.status === 'applied' ? 'bg-green-100 text-green-700' :
                          'bg-red-100 text-red-700'
                        }`}>
                          {pc.status}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        {pc.status === 'pending' && (
                          <div className="flex gap-2">
                            <button 
                              onClick={() => approvePriceChanges([pc.id])}
                              className="text-blue-600 hover:underline text-xs"
                            >
                              Approve
                            </button>
                            <button className="text-red-600 hover:underline text-xs">Reject</button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}