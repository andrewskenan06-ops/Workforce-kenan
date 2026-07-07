'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { AreaChart, Area, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend, Cell } from 'recharts';
import { ArrowUpRight, ChevronDown, ChevronRight, Target, Sliders, Package, Users, RefreshCw, DollarSign, Calendar, Award, TrendingUp, Save, Download, Filter } from 'lucide-react';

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
  qtySalesUnits: number;
  qtyStandardUnits: number;
  pricePerSaleUnit: number;
  costPerSaleUnit: number;
  grossProfit: number;
  marginPercent: number;
}

interface PayrollEmployee {
  employee: string;
  earnings: number;
  deductions: number;
  taxes: number;
  netPay: number;
  hours: number;
  payPeriods: number;
  avgHourlyRate: number;
}

interface MonthlyData {
  month: string;
  revenue: number;
  cogs: number;
  grossProfit: number;
  grossMargin: number;
  expenses: number;
  netIncome: number;
  netMargin: number;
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
  payrollBreakdown: PayrollEmployee[] | null;
  monthlyData: MonthlyData[] | null;
  monthlyTrend: any[];
}

// Formatters
const formatCurrency = (value: number) => {
  const absVal = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (absVal >= 1000000) return `${sign}$${(absVal / 1000000).toFixed(2)}M`;
  if (absVal >= 1000) return `${sign}$${(absVal / 1000).toFixed(0)}K`;
  return `${sign}$${absVal.toFixed(0)}`;
};

const formatCurrencyExact = (value: number) => {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value);
};

const formatPercent = (value: number) => `${value.toFixed(1)}%`;

const COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4', '#ec4899', '#84cc16', '#f97316', '#6366f1'];

// Expense Group Row
const ExpenseGroupRow = ({ 
  group, adjustment, onAdjustmentChange, isExpanded, onToggle 
}: { 
  group: ExpenseGroup;
  adjustment: number;
  onAdjustmentChange: (value: number) => void;
  isExpanded: boolean;
  onToggle: () => void;
}) => {
  const savings = group.total * (adjustment / 100);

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
                type="range" min="0" max="30" value={adjustment}
                onChange={(e) => { e.stopPropagation(); onAdjustmentChange(Number(e.target.value)); }}
                onClick={(e) => e.stopPropagation()}
                className="w-16 h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer accent-green-600"
              />
              <input
                type="number" min="0" max="30" value={adjustment}
                onChange={(e) => { e.stopPropagation(); onAdjustmentChange(Math.min(30, Math.max(0, Number(e.target.value)))); }}
                onClick={(e) => e.stopPropagation()}
                className="w-12 text-sm border rounded px-1 py-0.5 text-center"
              />
              <span className="text-sm text-gray-500">%</span>
            </div>
          ) : (
            <span className="text-xs text-gray-400">Fixed</span>
          )}
        </td>
        <td className="py-3 text-right">
          {adjustment > 0 ? (
            <span className="text-green-600 font-medium">{formatCurrency(savings)}</span>
          ) : '-'}
        </td>
      </tr>
      {isExpanded && group.accounts.slice(0, 10).map((acc, idx) => (
        <tr key={idx} className="bg-gray-50 text-sm">
          <td className="py-2 pl-12 text-gray-600">{acc.account}</td>
          <td className="py-2 text-right text-gray-600">{formatCurrency(acc.amount)}</td>
          <td className="py-2 text-right text-gray-400">{formatPercent((acc.amount / group.total) * 100)}</td>
          <td></td><td></td>
        </tr>
      ))}
    </>
  );
};

// Product Row with sales unit pricing
const ProductRow = ({
  product, priceAdjustment, costAdjustment, onPriceChange, onCostChange, isClassAdjusted
}: {
  product: ProductMargin;
  priceAdjustment: number;
  costAdjustment: number;
  onPriceChange: (value: number) => void;
  onCostChange: (value: number) => void;
  isClassAdjusted?: boolean;
}) => {
  const newPrice = product.pricePerSaleUnit * (1 + priceAdjustment / 100);
  const newRevenue = product.revenue * (1 + priceAdjustment / 100);
  const newCogs = product.cogs * (1 - costAdjustment / 100);
  const newProfit = newRevenue - newCogs;
  const newMargin = newRevenue > 0 ? (newProfit / newRevenue) * 100 : 0;
  const profitIncrease = newProfit - product.grossProfit;

  return (
    <tr className={`hover:bg-gray-50 border-b border-gray-100 text-sm ${isClassAdjusted ? 'bg-blue-50' : ''}`}>
      <td className="py-2">
        <div className="font-medium truncate max-w-[160px]" title={product.item}>{product.item}</div>
        <div className="text-xs text-gray-400">{product.itemClass || 'Uncategorized'}</div>
      </td>
      <td className="py-2 text-right">{formatCurrency(product.revenue)}</td>
      <td className="py-2 text-right text-gray-500">{product.qtySalesUnits.toFixed(1)}</td>
      <td className="py-2 text-right text-gray-500">{product.qtyStandardUnits.toFixed(2)}</td>
      <td className="py-2 text-right font-medium">{formatCurrencyExact(product.pricePerSaleUnit)}</td>
      <td className="py-2 px-1">
        <div className="flex items-center gap-1">
          <input
            type="range" min="0" max="25" value={priceAdjustment}
            onChange={(e) => onPriceChange(Number(e.target.value))}
            className="w-10 h-1.5 bg-gray-200 rounded-lg appearance-none cursor-pointer accent-blue-600"
          />
          <input
            type="number" min="0" max="25" value={priceAdjustment}
            onChange={(e) => onPriceChange(Math.min(25, Math.max(0, Number(e.target.value))))}
            className="w-10 text-xs border rounded px-1 py-0.5 text-center"
          />
          <span className="text-xs text-gray-400">%</span>
        </div>
      </td>
      <td className="py-2 text-right">
        {priceAdjustment > 0 ? (
          <span className="text-blue-600 font-medium">{formatCurrencyExact(newPrice)}</span>
        ) : '-'}
      </td>
      <td className="py-2 text-right">
        <span className={product.marginPercent < 30 ? 'text-red-600' : product.marginPercent > 50 ? 'text-green-600' : ''}>
          {formatPercent(product.marginPercent)}
        </span>
      </td>
      <td className="py-2 px-1">
        <div className="flex items-center gap-1">
          <input
            type="range" min="0" max="20" value={costAdjustment}
            onChange={(e) => onCostChange(Number(e.target.value))}
            className="w-10 h-1.5 bg-gray-200 rounded-lg appearance-none cursor-pointer accent-green-600"
          />
          <input
            type="number" min="0" max="20" value={costAdjustment}
            onChange={(e) => onCostChange(Math.min(20, Math.max(0, Number(e.target.value))))}
            className="w-10 text-xs border rounded px-1 py-0.5 text-center"
          />
          <span className="text-xs text-gray-400">%</span>
        </div>
      </td>
      <td className="py-2 text-right">
        {(priceAdjustment > 0 || costAdjustment > 0) ? (
          <span className={`font-medium ${newMargin > product.marginPercent ? 'text-green-600' : ''}`}>
            {formatPercent(newMargin)}
          </span>
        ) : '-'}
      </td>
      <td className="py-2 text-right">
        {profitIncrease > 0 ? (
          <span className="text-green-600 font-medium">+{formatCurrency(profitIncrease)}</span>
        ) : '-'}
      </td>
    </tr>
  );
};

// Main Dashboard
export default function PnLDashboardV4() {
  const [data, setData] = useState<PnLData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState<'overview' | 'expenses' | 'products' | 'payroll' | 'reports'>('overview');

  const [inputDates, setInputDates] = useState({
    startDate: `${new Date().getFullYear()}-01-01`,
    endDate: new Date().toISOString().split('T')[0],
  });
  const [appliedDates, setAppliedDates] = useState({ ...inputDates });
  const [compareYear, setCompareYear] = useState('');
  const [comparisonData, setComparisonData] = useState<any>(null);
  const [targetNetMargin, setTargetNetMargin] = useState(16);
  const [expenseAdjustments, setExpenseAdjustments] = useState<Record<string, number>>({});
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [productAdjustments, setProductAdjustments] = useState<Record<string, { price: number; cost: number }>>({});
  
  // Class-based adjustments
  const [selectedClass, setSelectedClass] = useState<string>('');
  const [classAdjustType, setClassAdjustType] = useState<'percent' | 'dollar'>('percent');
  const [classAdjustValue, setClassAdjustValue] = useState<number>(0);
  const [classAdjustments, setClassAdjustments] = useState<Record<string, { type: 'percent' | 'dollar'; value: number }>>({});

  // Scenario save modal
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [scenarioName, setScenarioName] = useState('');
  const [scenarioDescription, setScenarioDescription] = useState('');

  // Get unique classes
  const productClasses = useMemo(() => {
    if (!data?.productMargins) return [];
    const classes = new Set<string>();
    data.productMargins.forEach(p => {
      if (p.itemClass) classes.add(p.itemClass);
    });
    return Array.from(classes).sort();
  }, [data]);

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
          includeMonthly: 'true',
        });
        const response = await fetch(`/api/metrics/pnl?${params}`);
        if (!response.ok) throw new Error('Failed to fetch');
        const result = await response.json();
        setData(result);

        const adjustments: Record<string, number> = {};
        result.expensesByGroup?.forEach((g: ExpenseGroup) => { adjustments[g.group] = 0; });
        setExpenseAdjustments(adjustments);
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [appliedDates]);

  // Fetch comparison year data
  useEffect(() => {
    if (!compareYear) { setComparisonData(null); return; }
    const currentYear = new Date(appliedDates.startDate + 'T00:00:00').getFullYear();
    const delta = currentYear - parseInt(compareYear);
    function shiftY(d: string) {
      const dt = new Date(d + 'T00:00:00');
      dt.setFullYear(dt.getFullYear() - delta);
      return dt.toISOString().split('T')[0];
    }
    const params = new URLSearchParams({
      startDate: shiftY(appliedDates.startDate),
      endDate:   shiftY(appliedDates.endDate),
    });
    fetch(`/api/metrics/pnl?${params}`)
      .then(r => r.json())
      .then(result => setComparisonData(result))
      .catch(() => setComparisonData(null));
  }, [appliedDates, compareYear]);

  // Apply class adjustment to all products in class
  const applyClassAdjustment = () => {
    if (!selectedClass || classAdjustValue === 0) return;
    
    setClassAdjustments(prev => ({
      ...prev,
      [selectedClass]: { type: classAdjustType, value: classAdjustValue }
    }));

    // Apply to individual products
    data?.productMargins?.forEach(product => {
      if (product.itemClass === selectedClass) {
        let priceIncrease = 0;
        if (classAdjustType === 'percent') {
          priceIncrease = classAdjustValue;
        } else {
          // Dollar amount - convert to percent
          priceIncrease = product.pricePerSaleUnit > 0 
            ? (classAdjustValue / product.pricePerSaleUnit) * 100 
            : 0;
        }
        setProductAdjustments(prev => ({
          ...prev,
          [product.item]: { 
            price: Math.min(25, Math.max(0, priceIncrease)), 
            cost: prev[product.item]?.cost || 0 
          }
        }));
      }
    });

    // Reset inputs
    setClassAdjustValue(0);
  };

  // Clear class adjustment
  const clearClassAdjustment = (className: string) => {
    setClassAdjustments(prev => {
      const copy = { ...prev };
      delete copy[className];
      return copy;
    });
    
    // Clear individual product adjustments for this class
    data?.productMargins?.forEach(product => {
      if (product.itemClass === className) {
        setProductAdjustments(prev => {
          const copy = { ...prev };
          delete copy[product.item];
          return copy;
        });
      }
    });
  };

  // Get effective price adjustment for a product (individual or class-based)
  const getEffectivePriceAdjustment = (product: ProductMargin) => {
    return productAdjustments[product.item]?.price || 0;
  };

  const getEffectiveCostAdjustment = (product: ProductMargin) => {
    return productAdjustments[product.item]?.cost || 0;
  };

  // Scenario calculations
  const scenarioResults = useMemo(() => {
    if (!data) return null;
    const { summary, expensesByGroup, productMargins } = data;

    let totalExpenseSavings = 0;
    expensesByGroup?.forEach(group => {
      totalExpenseSavings += group.total * ((expenseAdjustments[group.group] || 0) / 100);
    });

    let revenueImpact = 0;
    let cogsImpact = 0;
    productMargins?.forEach(product => {
      const priceAdj = getEffectivePriceAdjustment(product);
      const costAdj = getEffectiveCostAdjustment(product);
      if (priceAdj > 0) revenueImpact += product.revenue * (priceAdj / 100);
      if (costAdj > 0) cogsImpact += product.cogs * (costAdj / 100);
    });

    const projectedRevenue = summary.revenue + revenueImpact;
    const projectedCogs = summary.cogs - cogsImpact;
    const projectedExpenses = summary.operatingExpenses - totalExpenseSavings;
    const projectedGrossProfit = projectedRevenue - projectedCogs;
    const projectedOperatingIncome = projectedGrossProfit - projectedExpenses;
    const projectedNetIncome = projectedOperatingIncome + summary.otherIncome - summary.otherExpense;
    const projectedNetMargin = projectedRevenue > 0 ? (projectedNetIncome / projectedRevenue) * 100 : 0;

    return {
      currentNetIncome: summary.netIncome,
      currentNetMargin: summary.netMargin,
      projectedRevenue,
      projectedCogs,
      projectedExpenses,
      projectedNetIncome,
      projectedNetMargin,
      improvement: projectedNetIncome - summary.netIncome,
      expenseSavings: totalExpenseSavings,
      revenueImpact,
      cogsImpact,
      hitsTarget: projectedNetMargin >= targetNetMargin,
    };
  }, [data, expenseAdjustments, productAdjustments, targetNetMargin]);

  // Product totals
  const productTotals = useMemo(() => {
    if (!data?.productMargins) return null;
    let totalRevenueImpact = 0, totalCogsImpact = 0, totalProfitImpact = 0;
    data.productMargins.forEach(product => {
      const priceAdj = getEffectivePriceAdjustment(product);
      const costAdj = getEffectiveCostAdjustment(product);
      const revImpact = product.revenue * (priceAdj / 100);
      const cogsImpact = product.cogs * (costAdj / 100);
      totalRevenueImpact += revImpact;
      totalCogsImpact += cogsImpact;
      totalProfitImpact += revImpact + cogsImpact;
    });
    return { totalRevenueImpact, totalCogsImpact, totalProfitImpact };
  }, [data, productAdjustments]);

  // Quarterly data
  const quarterlyData = useMemo(() => {
    if (!data?.monthlyData) return null;
    const quarters: Record<string, { revenue: number; cogs: number; expenses: number; netIncome: number; months: number }> = {};
    data.monthlyData.forEach(month => {
      const date = new Date(month.month);
      const q = `Q${Math.floor(date.getMonth() / 3) + 1} ${date.getFullYear()}`;
      if (!quarters[q]) quarters[q] = { revenue: 0, cogs: 0, expenses: 0, netIncome: 0, months: 0 };
      quarters[q].revenue += month.revenue;
      quarters[q].cogs += month.cogs;
      quarters[q].expenses += month.expenses;
      quarters[q].netIncome += month.netIncome;
      quarters[q].months += 1;
    });
    return Object.entries(quarters).map(([quarter, d]) => ({
      quarter, ...d,
      grossProfit: d.revenue - d.cogs,
      grossMargin: d.revenue > 0 ? ((d.revenue - d.cogs) / d.revenue) * 100 : 0,
      netMargin: d.revenue > 0 ? (d.netIncome / d.revenue) * 100 : 0,
    }));
  }, [data]);

  // Payroll totals
  const payrollTotals = useMemo(() => {
    if (!data?.payrollBreakdown) return null;
    return data.payrollBreakdown.reduce((acc, emp) => ({
      earnings: acc.earnings + emp.earnings,
      deductions: acc.deductions + emp.deductions,
      taxes: acc.taxes + emp.taxes,
      hours: acc.hours + emp.hours,
    }), { earnings: 0, deductions: 0, taxes: 0, hours: 0 });
  }, [data]);

  const resetAdjustments = () => {
    const reset: Record<string, number> = {};
    data?.expensesByGroup?.forEach(g => { reset[g.group] = 0; });
    setExpenseAdjustments(reset);
    setProductAdjustments({});
    setClassAdjustments({});
  };

  // Save scenario
  const saveScenario = async () => {
    if (!scenarioName.trim() || !scenarioResults) return;
    
    setSaving(true);
    try {
      const response = await fetch('/api/metrics/scenarios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scenarioName: scenarioName.trim(),
          description: scenarioDescription.trim(),
          basePeriodStart: appliedDates.startDate,
          basePeriodEnd: appliedDates.endDate,
          expenseAdjustments,
          productAdjustments,
          projectedRevenue: scenarioResults.projectedRevenue,
          projectedCogs: scenarioResults.projectedCogs,
          projectedExpenses: scenarioResults.projectedExpenses,
          projectedNetIncome: scenarioResults.projectedNetIncome,
          projectedNetMargin: scenarioResults.projectedNetMargin,
        }),
      });
      
      if (response.ok) {
        setShowSaveModal(false);
        setScenarioName('');
        setScenarioDescription('');
        alert('Scenario saved successfully!');
      } else {
        throw new Error('Failed to save');
      }
    } catch (err) {
      console.error(err);
      alert('Failed to save scenario');
    } finally {
      setSaving(false);
    }
  };

  // Create price change records
  const createPriceChangeRecords = async () => {
    const changes: any[] = [];
    
    data?.productMargins?.forEach(product => {
      const priceAdj = getEffectivePriceAdjustment(product);
      if (priceAdj > 0) {
        const newPrice = product.pricePerSaleUnit * (1 + priceAdj / 100);
        changes.push({
          item: product.item,
          itemClass: product.itemClass,
          currentPrice: product.pricePerSaleUnit,
          newPrice,
          changePercent: priceAdj,
          changeReason: `Scenario adjustment`,
          effectiveDate: new Date().toISOString().split('T')[0],
        });
      }
    });

    if (changes.length === 0) {
      alert('No price adjustments to save');
      return;
    }

    try {
      const response = await fetch('/api/metrics/price-changes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ changes }),
      });
      
      if (response.ok) {
        const result = await response.json();
        alert(`${result.count} price changes created successfully!`);
      }
    } catch (err) {
      console.error(err);
      alert('Failed to create price changes');
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600" />
      </div>
    );
  }

  if (!data) return <div className="p-4 text-red-600">Failed to load data</div>;

  const { summary, expensesByGroup, productMargins, payrollBreakdown, monthlyData, monthlyTrend } = data;
  const hasAdjustments = scenarioResults && scenarioResults.improvement !== 0;

  // Comparison delta helper
  const compDelta = (current: number, previous: number | undefined) => {
    if (!previous || previous === 0) return null;
    return ((current - previous) / Math.abs(previous)) * 100;
  };

  return (
    <div className="space-y-6 pb-8">
      {/* Header */}
      <div className="flex flex-wrap justify-between items-center gap-4">
        <h1 className="text-2xl font-bold text-gray-900">P&L Analysis & Planning</h1>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date" value={inputDates.startDate}
            onChange={(e) => setInputDates(prev => ({ ...prev, startDate: e.target.value }))}
            className="border border-gray-300 rounded-lg px-3 py-2 text-sm"
          />
          <span className="text-gray-500">to</span>
          <input
            type="date" value={inputDates.endDate}
            onChange={(e) => setInputDates(prev => ({ ...prev, endDate: e.target.value }))}
            className="border border-gray-300 rounded-lg px-3 py-2 text-sm"
          />
          <button
            onClick={() => setAppliedDates({ ...inputDates })}
            className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-medium"
          >
            Apply
          </button>
          <select
            value={compareYear}
            onChange={e => setCompareYear(e.target.value)}
            className="border border-gray-300 rounded-lg px-3 py-2 text-sm"
          >
            <option value="">No Comparison</option>
            <option value="2024">vs 2024</option>
            <option value="2023">vs 2023</option>
            <option value="2022">vs 2022</option>
          </select>
        </div>
      </div>

      {/* Year-over-Year Comparison Bar */}
      {compareYear && comparisonData?.summary && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            { label: 'Revenue',        cur: summary.revenue,          prev: comparisonData.summary.revenue },
            { label: 'Gross Profit',   cur: summary.grossProfit,      prev: comparisonData.summary.grossProfit },
            { label: 'Operating Inc.', cur: summary.operatingIncome,  prev: comparisonData.summary.operatingIncome },
            { label: 'Net Income',     cur: summary.netIncome,        prev: comparisonData.summary.netIncome },
          ].map(({ label, cur, prev }) => {
            const pct = compDelta(cur, prev);
            const positive = pct !== null && pct >= 0;
            return (
              <div key={label} className="bg-white border border-gray-200 rounded-lg p-3">
                <p className="text-xs text-gray-500 mb-1">{label}</p>
                <p className="text-lg font-bold text-gray-900">{formatCurrency(cur)}</p>
                <p className="text-xs text-gray-400">{formatCurrency(prev)} in {compareYear}</p>
                {pct !== null && (
                  <p className={`text-xs font-medium mt-1 ${positive ? 'text-emerald-600' : 'text-red-500'}`}>
                    {positive ? '▲' : '▼'} {Math.abs(pct).toFixed(1)}% vs {compareYear}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Scenario Banner */}
      {hasAdjustments && (
        <div className={`rounded-lg p-4 ${scenarioResults.hitsTarget ? 'bg-green-50 border border-green-200' : 'bg-blue-50 border border-blue-200'}`}>
          <div className="flex justify-between items-center">
            <div>
              <h3 className="font-semibold text-gray-900 flex items-center gap-2">
                <Sliders size={18} /> Scenario Impact
              </h3>
              <p className="text-sm text-gray-600 mt-1">
                Adjustments would improve net income by <span className="font-bold text-green-600">{formatCurrency(scenarioResults.improvement)}</span>
              </p>
            </div>
            <div className="text-right">
              <div className="text-sm text-gray-500">Net Margin</div>
              <div className="flex items-center gap-2">
                <span className="text-gray-500">{formatPercent(scenarioResults.currentNetMargin)}</span>
                <ArrowUpRight size={16} className="text-green-600" />
                <span className={`text-xl font-bold ${scenarioResults.hitsTarget ? 'text-green-600' : 'text-blue-600'}`}>
                  {formatPercent(scenarioResults.projectedNetMargin)}
                </span>
              </div>
              {scenarioResults.hitsTarget && <span className="text-xs text-green-600 font-medium">✓ Target achieved!</span>}
            </div>
            <div className="flex gap-2">
              <button 
                onClick={() => setShowSaveModal(true)} 
                className="bg-blue-600 text-white px-3 py-1.5 rounded-lg flex items-center gap-1 text-sm hover:bg-blue-700"
              >
                <Save size={14} /> Save Scenario
              </button>
              <button 
                onClick={createPriceChangeRecords} 
                className="bg-green-600 text-white px-3 py-1.5 rounded-lg flex items-center gap-1 text-sm hover:bg-green-700"
              >
                <Download size={14} /> Export Prices
              </button>
              <button onClick={resetAdjustments} className="text-sm text-gray-500 hover:text-gray-700 flex items-center gap-1 px-3">
                <RefreshCw size={14} /> Reset
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Save Scenario Modal */}
      {showSaveModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg p-6 max-w-md w-full mx-4">
            <h3 className="text-lg font-semibold mb-4">Save Scenario</h3>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Scenario Name *</label>
                <input
                  type="text"
                  value={scenarioName}
                  onChange={(e) => setScenarioName(e.target.value)}
                  placeholder="e.g., Q1 Price Increase 5%"
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Description</label>
                <textarea
                  value={scenarioDescription}
                  onChange={(e) => setScenarioDescription(e.target.value)}
                  placeholder="Optional notes about this scenario..."
                  rows={3}
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>
              <div className="bg-gray-50 rounded-lg p-3 text-sm">
                <p><strong>Projected Results:</strong></p>
                <p>Revenue: {formatCurrency(scenarioResults?.projectedRevenue || 0)}</p>
                <p>Net Income: {formatCurrency(scenarioResults?.projectedNetIncome || 0)}</p>
                <p>Net Margin: {formatPercent(scenarioResults?.projectedNetMargin || 0)}</p>
              </div>
              <div className="flex gap-2 justify-end">
                <button 
                  onClick={() => setShowSaveModal(false)} 
                  className="px-4 py-2 text-gray-600 hover:text-gray-800"
                >
                  Cancel
                </button>
                <button 
                  onClick={saveScenario}
                  disabled={!scenarioName.trim() || saving}
                  className="bg-blue-600 text-white px-4 py-2 rounded-lg disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Save Scenario'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-1 bg-gray-100 p-1 rounded-lg w-fit">
        {[
          { id: 'overview', label: 'Overview', icon: DollarSign },
          { id: 'expenses', label: 'Expenses', icon: Sliders },
          { id: 'products', label: 'Products', icon: Package },
          { id: 'payroll', label: 'Payroll', icon: Users },
          { id: 'reports', label: 'Reports', icon: Calendar },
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

      {/* Overview Tab */}
      {activeTab === 'overview' && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
            {[
              { label: 'Revenue', value: summary.revenue },
              { label: 'COGS', value: summary.cogs },
              { label: 'Gross Margin', value: summary.grossMargin, isPercent: true },
              { label: 'Operating Exp', value: summary.operatingExpenses },
              { label: 'Net Income', value: summary.netIncome, highlight: summary.netIncome > 0 },
              { label: 'Net Margin', value: summary.netMargin, isPercent: true },
            ].map((kpi, idx) => (
              <div key={idx} className={`rounded-lg border p-4 ${kpi.highlight ? 'bg-green-50 border-green-200' : 'bg-white border-gray-200'}`}>
                <p className="text-sm text-gray-500">{kpi.label}</p>
                <p className={`text-2xl font-semibold ${kpi.label === 'Net Income' && summary.netIncome < 0 ? 'text-red-600' : ''}`}>
                  {kpi.isPercent ? formatPercent(kpi.value) : formatCurrency(kpi.value)}
                </p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 bg-white rounded-lg border border-gray-200 p-4">
              <h3 className="text-lg font-semibold mb-4">P&L Summary</h3>
              <table className="w-full">
                <tbody className="divide-y divide-gray-100">
                  <tr><td className="py-2 font-medium">Revenue</td><td className="py-2 text-right font-semibold">{formatCurrency(summary.revenue)}</td><td className="py-2 text-right text-gray-500">100%</td></tr>
                  <tr><td className="py-2 pl-4 text-gray-600">Cost of Goods Sold</td><td className="py-2 text-right text-red-600">({formatCurrency(summary.cogs)})</td><td className="py-2 text-right text-gray-500">{formatPercent((summary.cogs/summary.revenue)*100)}</td></tr>
                  <tr className="bg-blue-50"><td className="py-2 font-semibold">Gross Profit</td><td className="py-2 text-right font-semibold">{formatCurrency(summary.grossProfit)}</td><td className="py-2 text-right text-blue-600 font-medium">{formatPercent(summary.grossMargin)}</td></tr>
                  <tr><td className="py-2 pl-4 text-gray-600">Operating Expenses</td><td className="py-2 text-right text-red-600">({formatCurrency(summary.operatingExpenses)})</td><td className="py-2 text-right text-gray-500">{formatPercent((summary.operatingExpenses/summary.revenue)*100)}</td></tr>
                  <tr className="bg-blue-50"><td className="py-2 font-semibold">Operating Income</td><td className="py-2 text-right font-semibold">{formatCurrency(summary.operatingIncome)}</td><td className="py-2 text-right text-blue-600">{formatPercent(summary.operatingMargin)}</td></tr>
                  {(summary.otherIncome !== 0 || summary.otherExpense !== 0) && (
                    <>
                      <tr><td className="py-2 pl-4 text-gray-600">Other Income</td><td className="py-2 text-right text-green-600">{formatCurrency(summary.otherIncome)}</td><td></td></tr>
                      <tr><td className="py-2 pl-4 text-gray-600">Other Expense</td><td className="py-2 text-right text-red-600">({formatCurrency(summary.otherExpense)})</td><td></td></tr>
                    </>
                  )}
                  <tr className="bg-gray-900 text-white"><td className="py-3 px-2 font-bold rounded-l-lg">Net Income</td><td className="py-3 text-right font-bold">{formatCurrency(summary.netIncome)}</td><td className="py-3 text-right font-bold rounded-r-lg">{formatPercent(summary.netMargin)}</td></tr>
                </tbody>
              </table>
            </div>

            <div className="bg-gradient-to-br from-blue-50 to-indigo-50 rounded-lg border border-blue-200 p-4">
              <h3 className="text-lg font-semibold mb-4 flex items-center gap-2"><Target size={18} /> Target</h3>
              <div className="space-y-4">
                <div>
                  <label className="text-sm text-gray-600">Target Net Margin</label>
                  <div className="flex items-center gap-2 mt-1">
                    <input type="number" value={targetNetMargin} onChange={(e) => setTargetNetMargin(Number(e.target.value))} className="w-20 border rounded px-2 py-1 text-lg font-semibold" />
                    <span className="text-lg">%</span>
                  </div>
                </div>
                <div className="pt-4 border-t">
                  <div className="flex justify-between text-sm mb-2">
                    <span>Current: {formatPercent(summary.netMargin)}</span>
                    <span>Target: {formatPercent(targetNetMargin)}</span>
                  </div>
                  <div className="w-full bg-gray-200 rounded-full h-4">
                    <div 
                      className={`h-4 rounded-full ${summary.netMargin >= targetNetMargin ? 'bg-green-500' : 'bg-blue-500'}`}
                      style={{ width: `${Math.min(Math.max((summary.netMargin / targetNetMargin) * 100, 0), 100)}%` }}
                    />
                  </div>
                  {summary.netMargin < targetNetMargin && (
                    <p className="text-sm text-amber-600 mt-2">
                      Gap: {formatCurrency((targetNetMargin/100 - summary.netMargin/100) * summary.revenue)}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>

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
            <span className="text-sm text-gray-500">Click to expand • Use slider or type %</span>
          </div>
          <table className="w-full">
            <thead>
              <tr className="text-sm text-gray-500 border-b">
                <th className="text-left py-2 pl-4">Category</th>
                <th className="text-right py-2">Amount</th>
                <th className="text-right py-2">% Rev</th>
                <th className="text-center py-2">Reduction</th>
                <th className="text-right py-2">Savings</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {expensesByGroup?.map(group => (
                <ExpenseGroupRow
                  key={group.group}
                  group={group}
                  adjustment={expenseAdjustments[group.group] || 0}
                  onAdjustmentChange={(v) => setExpenseAdjustments(prev => ({ ...prev, [group.group]: v }))}
                  isExpanded={expandedGroups.has(group.group)}
                  onToggle={() => {
                    const s = new Set(expandedGroups);
                    s.has(group.group) ? s.delete(group.group) : s.add(group.group);
                    setExpandedGroups(s);
                  }}
                />
              ))}
            </tbody>
            <tfoot>
              <tr className="font-semibold bg-gray-50">
                <td className="py-3 pl-4">Total</td>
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
        <div className="space-y-4">
          {/* Class-based adjustment panel */}
          <div className="bg-white rounded-lg border border-gray-200 p-4">
            <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
              <Filter size={18} /> Filter & Adjust by Product Class
            </h3>
            <div className="flex flex-wrap gap-4 items-end">
              <div>
                <label className="block text-sm text-gray-600 mb-1">Select Class (filters list below)</label>
                <select
                  value={selectedClass}
                  onChange={(e) => setSelectedClass(e.target.value)}
                  className="border rounded-lg px-3 py-2 min-w-[200px]"
                >
                  <option value="">-- All Products --</option>
                  {productClasses.map(c => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm text-gray-600 mb-1">Adjustment Type</label>
                <div className="flex border rounded-lg overflow-hidden">
                  <button
                    onClick={() => setClassAdjustType('percent')}
                    className={`px-4 py-2 text-sm ${classAdjustType === 'percent' ? 'bg-blue-600 text-white' : 'bg-gray-100'}`}
                  >
                    Percentage %
                  </button>
                  <button
                    onClick={() => setClassAdjustType('dollar')}
                    className={`px-4 py-2 text-sm ${classAdjustType === 'dollar' ? 'bg-blue-600 text-white' : 'bg-gray-100'}`}
                  >
                    Dollar $
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-sm text-gray-600 mb-1">
                  {classAdjustType === 'percent' ? 'Increase %' : 'Increase $'}
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    value={classAdjustValue}
                    onChange={(e) => setClassAdjustValue(Number(e.target.value))}
                    min="0"
                    step={classAdjustType === 'percent' ? '1' : '0.01'}
                    className="border rounded-lg px-3 py-2 w-24"
                  />
                  <span className="text-gray-500">{classAdjustType === 'percent' ? '%' : '$'}</span>
                </div>
              </div>
              <button
                onClick={applyClassAdjustment}
                disabled={!selectedClass || classAdjustValue <= 0}
                className="bg-blue-600 text-white px-4 py-2 rounded-lg disabled:opacity-50"
              >
                Apply to Class
              </button>
            </div>

            {/* Active class adjustments */}
            {Object.keys(classAdjustments).length > 0 && (
              <div className="mt-4 flex flex-wrap gap-2">
                <span className="text-sm text-gray-500">Active Adjustments:</span>
                {Object.entries(classAdjustments).map(([className, adj]) => (
                  <span key={className} className="bg-blue-100 text-blue-800 px-3 py-1 rounded-full text-sm flex items-center gap-2">
                    {className}: +{adj.value}{adj.type === 'percent' ? '%' : '$'}
                    <button onClick={() => clearClassAdjustment(className)} className="text-blue-600 hover:text-blue-800">&times;</button>
                  </span>
                ))}
              </div>
            )}

            {/* Class Summary when filtered */}
            {selectedClass && (
              <div className="mt-4 p-4 bg-blue-50 border border-blue-200 rounded-lg">
                <h4 className="font-semibold text-blue-900 mb-2">Class Summary: {selectedClass}</h4>
                <div className="grid grid-cols-5 gap-4 text-sm">
                  {(() => {
                    const classProducts = productMargins.filter(p => p.itemClass === selectedClass);
                    const totalRev = classProducts.reduce((sum, p) => sum + p.revenue, 0);
                    const totalCogs = classProducts.reduce((sum, p) => sum + p.cogs, 0);
                    const totalQty = classProducts.reduce((sum, p) => sum + p.qtySalesUnits, 0);
                    const avgMargin = totalRev > 0 ? ((totalRev - totalCogs) / totalRev) * 100 : 0;
                    return (
                      <>
                        <div>
                          <span className="text-gray-500">Products:</span>
                          <span className="ml-2 font-semibold">{classProducts.length}</span>
                        </div>
                        <div>
                          <span className="text-gray-500">Revenue:</span>
                          <span className="ml-2 font-semibold">{formatCurrency(totalRev)}</span>
                        </div>
                        <div>
                          <span className="text-gray-500">COGS:</span>
                          <span className="ml-2 font-semibold">{formatCurrency(totalCogs)}</span>
                        </div>
                        <div>
                          <span className="text-gray-500">Qty (Sales):</span>
                          <span className="ml-2 font-semibold">{totalQty.toFixed(0)}</span>
                        </div>
                        <div>
                          <span className="text-gray-500">Avg Margin:</span>
                          <span className={`ml-2 font-semibold ${avgMargin < 30 ? 'text-red-600' : 'text-green-600'}`}>
                            {formatPercent(avgMargin)}
                          </span>
                        </div>
                      </>
                    );
                  })()}
                </div>
              </div>
            )}
          </div>

          {/* Product Impact Banner */}
          {productTotals && productTotals.totalProfitImpact > 0 && (
            <div className="bg-green-50 border border-green-200 rounded-lg p-4">
              <h3 className="font-semibold text-gray-900 mb-2">Product Adjustment Impact</h3>
              <div className="grid grid-cols-3 gap-4 text-sm">
                <div><span className="text-gray-500">Revenue Increase:</span><span className="ml-2 font-semibold text-blue-600">+{formatCurrency(productTotals.totalRevenueImpact)}</span></div>
                <div><span className="text-gray-500">COGS Savings:</span><span className="ml-2 font-semibold text-green-600">+{formatCurrency(productTotals.totalCogsImpact)}</span></div>
                <div><span className="text-gray-500">Total Profit Impact:</span><span className="ml-2 font-bold text-green-600">+{formatCurrency(productTotals.totalProfitImpact)}</span></div>
              </div>
            </div>
          )}

          {/* Products Table */}
          <div className="bg-white rounded-lg border border-gray-200 p-4">
            <div className="flex justify-between items-center mb-4">
              <div className="flex items-center gap-3">
                <h3 className="text-lg font-semibold">Product Margins</h3>
                {selectedClass ? (
                  <span className="bg-blue-100 text-blue-800 px-3 py-1 rounded-full text-sm flex items-center gap-2">
                    Filtered: {selectedClass} ({productMargins.filter(p => p.itemClass === selectedClass).length} products)
                    <button onClick={() => setSelectedClass('')} className="text-blue-600 hover:text-blue-800 font-bold">&times;</button>
                  </span>
                ) : (
                  <span className="text-sm text-gray-500">Showing top 50 of {productMargins.length}</span>
                )}
              </div>
              <span className="text-sm text-gray-500">Prices shown per Sales Unit • Blue rows = class adjustment</span>
            </div>
            <div className="overflow-x-auto max-h-[600px]">
              <table className="w-full">
                <thead className="sticky top-0 bg-white">
                  <tr className="text-xs text-gray-500 border-b">
                    <th className="text-left py-2">Product</th>
                    <th className="text-right py-2">Revenue</th>
                    <th className="text-right py-2">Qty (Sales)</th>
                    <th className="text-right py-2">Qty (Std)</th>
                    <th className="text-right py-2">Price/Unit</th>
                    <th className="text-center py-2">Price +%</th>
                    <th className="text-right py-2">New Price</th>
                    <th className="text-right py-2">Margin</th>
                    <th className="text-center py-2">Cost -%</th>
                    <th className="text-right py-2">New Margin</th>
                    <th className="text-right py-2">Profit +</th>
                  </tr>
                </thead>
                <tbody>
                  {(selectedClass 
                    ? productMargins.filter(p => p.itemClass === selectedClass)
                    : productMargins.slice(0, 50)
                  ).map(product => (
                    <ProductRow
                      key={product.item}
                      product={product}
                      priceAdjustment={getEffectivePriceAdjustment(product)}
                      costAdjustment={getEffectiveCostAdjustment(product)}
                      isClassAdjusted={!!classAdjustments[product.itemClass]}
                      onPriceChange={(v) => setProductAdjustments(prev => ({
                        ...prev, [product.item]: { price: v, cost: prev[product.item]?.cost || 0 }
                      }))}
                      onCostChange={(v) => setProductAdjustments(prev => ({
                        ...prev, [product.item]: { price: prev[product.item]?.price || 0, cost: v }
                      }))}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Payroll Tab */}
      {activeTab === 'payroll' && payrollBreakdown && (
        <div className="bg-white rounded-lg border border-gray-200 p-4">
          <h3 className="text-lg font-semibold mb-4">Payroll by Employee</h3>
          
          {payrollTotals && (
            <div className="grid grid-cols-4 gap-4 mb-6 p-4 bg-gray-50 rounded-lg">
              <div><span className="text-sm text-gray-500">Total Earnings</span><p className="text-xl font-bold text-green-600">{formatCurrency(payrollTotals.earnings)}</p></div>
              <div><span className="text-sm text-gray-500">Total Deductions</span><p className="text-xl font-bold text-orange-600">{formatCurrency(payrollTotals.deductions)}</p></div>
              <div><span className="text-sm text-gray-500">Total Taxes</span><p className="text-xl font-bold text-red-600">{formatCurrency(payrollTotals.taxes)}</p></div>
              <div><span className="text-sm text-gray-500">Total Hours</span><p className="text-xl font-bold">{payrollTotals.hours.toFixed(0)}</p></div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="overflow-auto max-h-[500px]">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-white">
                  <tr className="text-gray-500 border-b">
                    <th className="text-left py-2">Employee</th>
                    <th className="text-right py-2">Earnings</th>
                    <th className="text-right py-2">Deductions</th>
                    <th className="text-right py-2">Taxes</th>
                    <th className="text-right py-2">Hours</th>
                    <th className="text-right py-2">$/Hr</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {payrollBreakdown.map((emp, idx) => (
                    <tr key={idx} className="hover:bg-gray-50">
                      <td className="py-2 font-medium">{emp.employee}</td>
                      <td className="py-2 text-right text-green-600">{formatCurrency(emp.earnings)}</td>
                      <td className="py-2 text-right text-orange-600">{emp.deductions !== 0 ? formatCurrency(emp.deductions) : '-'}</td>
                      <td className="py-2 text-right text-red-600">{formatCurrency(emp.taxes)}</td>
                      <td className="py-2 text-right text-gray-500">{emp.hours > 0 ? emp.hours.toFixed(0) : '-'}</td>
                      <td className="py-2 text-right text-gray-500">{emp.avgHourlyRate > 0 ? `$${emp.avgHourlyRate.toFixed(2)}` : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div>
              <h4 className="font-medium text-gray-700 mb-3">Earnings Distribution</h4>
              <ResponsiveContainer width="100%" height={400}>
                <BarChart data={payrollBreakdown.slice(0, 15)} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis type="number" tickFormatter={formatCurrency} />
                  <YAxis type="category" dataKey="employee" width={120} tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v: number) => formatCurrency(v)} />
                  <Bar dataKey="earnings" fill="#10b981" name="Earnings" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* Reports Tab */}
      {activeTab === 'reports' && monthlyData && (
        <div className="space-y-6">
          <div className="bg-white rounded-lg border border-gray-200 p-4">
            <h3 className="text-lg font-semibold mb-4 flex items-center gap-2"><Calendar size={18} /> Monthly Report</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-gray-500 border-b">
                    <th className="text-left py-2">Month</th>
                    <th className="text-right py-2">Revenue</th>
                    <th className="text-right py-2">COGS</th>
                    <th className="text-right py-2">Gross Profit</th>
                    <th className="text-right py-2">GM %</th>
                    <th className="text-right py-2">Expenses</th>
                    <th className="text-right py-2">Net Income</th>
                    <th className="text-right py-2">NM %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {monthlyData.map((month, idx) => (
                    <tr key={idx} className="hover:bg-gray-50">
                      <td className="py-2 font-medium">{new Date(month.month).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}</td>
                      <td className="py-2 text-right">{formatCurrency(month.revenue)}</td>
                      <td className="py-2 text-right text-gray-500">{formatCurrency(month.cogs)}</td>
                      <td className="py-2 text-right">{formatCurrency(month.grossProfit)}</td>
                      <td className="py-2 text-right text-blue-600">{formatPercent(month.grossMargin)}</td>
                      <td className="py-2 text-right text-gray-500">{formatCurrency(month.expenses)}</td>
                      <td className={`py-2 text-right font-medium ${month.netIncome >= 0 ? 'text-green-600' : 'text-red-600'}`}>{formatCurrency(month.netIncome)}</td>
                      <td className={`py-2 text-right ${month.netMargin >= targetNetMargin ? 'text-green-600' : month.netMargin >= 0 ? 'text-amber-600' : 'text-red-600'}`}>{formatPercent(month.netMargin)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {quarterlyData && (
            <div className="bg-white rounded-lg border border-gray-200 p-4">
              <h3 className="text-lg font-semibold mb-4 flex items-center gap-2"><TrendingUp size={18} /> Quarterly Summary</h3>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-gray-500 border-b">
                      <th className="text-left py-2">Quarter</th>
                      <th className="text-right py-2">Revenue</th>
                      <th className="text-right py-2">Gross Profit</th>
                      <th className="text-right py-2">Net Income</th>
                      <th className="text-right py-2">NM %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {quarterlyData.map((q, idx) => (
                      <tr key={idx} className="hover:bg-gray-50">
                        <td className="py-2 font-medium">{q.quarter}</td>
                        <td className="py-2 text-right">{formatCurrency(q.revenue)}</td>
                        <td className="py-2 text-right">{formatCurrency(q.grossProfit)}</td>
                        <td className={`py-2 text-right font-medium ${q.netIncome >= 0 ? 'text-green-600' : 'text-red-600'}`}>{formatCurrency(q.netIncome)}</td>
                        <td className={`py-2 text-right ${q.netMargin >= targetNetMargin ? 'text-green-600' : 'text-amber-600'}`}>{formatPercent(q.netMargin)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <ResponsiveContainer width="100%" height={250}>
                  <BarChart data={quarterlyData}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="quarter" tick={{ fontSize: 12 }} />
                    <YAxis tickFormatter={formatCurrency} tick={{ fontSize: 12 }} />
                    <Tooltip formatter={(v: number) => formatCurrency(v)} />
                    <Legend />
                    <Bar dataKey="revenue" fill="#3b82f6" name="Revenue" />
                    <Bar dataKey="netIncome" fill="#10b981" name="Net Income" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {/* Bonus Structure */}
          <div className="bg-gradient-to-r from-amber-50 to-yellow-50 rounded-lg border border-amber-200 p-4">
            <h3 className="text-lg font-semibold mb-4 flex items-center gap-2"><Award size={18} /> Bonus Structure (Net Margin)</h3>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              {[
                { threshold: 10, label: 'Minimum', bonus: '5%' },
                { threshold: 12, label: 'Target', bonus: '10%' },
                { threshold: 14, label: 'Stretch', bonus: '15%' },
                { threshold: 16, label: 'Excellence', bonus: '20%' },
              ].map((tier, idx) => {
                const achieved = summary.netMargin >= tier.threshold;
                return (
                  <div key={idx} className={`rounded-lg p-4 border-2 ${achieved ? 'border-green-400 bg-green-50' : 'border-gray-200 bg-white opacity-60'}`}>
                    <div className="flex justify-between items-start">
                      <div>
                        <p className="text-sm text-gray-500">{tier.label}</p>
                        <p className="text-lg font-bold">{tier.threshold}% NM</p>
                      </div>
                      {achieved && <span className="text-green-600 text-xl">✓</span>}
                    </div>
                    <p className={`text-2xl font-bold mt-2 ${achieved ? 'text-green-600' : 'text-gray-400'}`}>{tier.bonus} Bonus</p>
                  </div>
                );
              })}
            </div>
            <div className="mt-4 p-3 bg-white rounded-lg">
              <p className="text-sm text-gray-600">
                <strong>Current Status:</strong> Net Margin at <span className="font-semibold">{formatPercent(summary.netMargin)}</span> — 
                {summary.netMargin >= 16 ? ' Achieved Excellence! 🎉' :
                 summary.netMargin >= 14 ? ' Achieved Stretch tier!' :
                 summary.netMargin >= 12 ? ' Achieved Target tier.' :
                 summary.netMargin >= 10 ? ' Achieved Minimum tier.' :
                 ` Need ${formatPercent(10 - summary.netMargin)} more to reach Minimum.`}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}