'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Legend, ReferenceLine
} from 'recharts';
import {
  Save, Download, Calendar, Award,
  ChevronDown, ArrowUpRight, ArrowDownRight
} from 'lucide-react';

// Formatters
const formatCurrency = (value: number) => {
  if (value === null || value === undefined || isNaN(value)) return '-';
  const absVal = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (absVal >= 1000000) return `${sign}$${(absVal / 1000000).toFixed(2)}M`;
  if (absVal >= 1000) return `${sign}$${(absVal / 1000).toFixed(0)}K`;
  return `${sign}$${absVal.toFixed(0)}`;
};

const formatPct = (value: number) => {
  if (value === null || value === undefined || isNaN(value)) return '-';
  return `${value.toFixed(1)}%`;
};

const formatVar = (value: number) => {
  if (value === null || value === undefined || isNaN(value)) return '-';
  return `${value >= 0 ? '+' : ''}${value.toFixed(1)}%`;
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Expense group mapping - maps GL account_grouping to our budget categories
const EXPENSE_GROUP_MAP: Record<string, string> = {
  'Payroll Excluding Truckers': 'payroll',
  'Payroll': 'payroll',
  'Trucking Expense': 'trucking',
  'Trucking': 'trucking',
  'Property & Facilities': 'facilities',
  'Facilities': 'facilities',
  'Loader & Equipment': 'loaders',
  'Loaders': 'loaders',
  'Equipment': 'loaders',
  'Sales & Marketing': 'marketing',
  'Marketing': 'marketing',
  'Advertising': 'marketing',
};

// Status indicator
const StatusDot = ({ status }: { status: 'good' | 'warning' | 'bad' | 'neutral' }) => (
  <span className={`inline-block w-2 h-2 rounded-full ${
    status === 'good' ? 'bg-green-500' :
    status === 'warning' ? 'bg-amber-500' :
    status === 'bad' ? 'bg-red-500' :
    'bg-gray-300'
  }`} />
);

// Helper to match month - handles both "2025-01" and "2025-01-01T00:00:00" formats
const matchMonthFormat = (monthValue: any, targetMonthStr: string): boolean => {
  if (!monthValue) return false;
  const mStr = monthValue.toString();
  if (mStr.length > 7) {
    return mStr.substring(0, 7) === targetMonthStr;
  }
  return mStr === targetMonthStr;
};

export default function BudgetPro() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [selectedYear, setSelectedYear] = useState(2025);
  const [viewMode, setViewMode] = useState<'annual' | 'quarterly' | 'monthly'>('monthly');
  const [selectedQuarter, setSelectedQuarter] = useState<1 | 2 | 3 | 4>(1);
  const [selectedMonth, setSelectedMonth] = useState<number>(new Date().getMonth() + 1);
  
  // Raw data from API
  const [currentYearData, setCurrentYearData] = useState<any>(null);
  const [priorYearData, setPriorYearData] = useState<any>(null);
  
  // Budget state - { category: { month: amount } }
  const [budgets, setBudgets] = useState<Record<string, Record<number, number>>>({
    revenue: {},
    cogs: {},
    payroll: {},
    trucking: {},
    facilities: {},
    loaders: {},
    marketing: {},
    other_opex: {},
    labor_hours: {},
  });
  
  // UI state
  const [showBudgetEntry, setShowBudgetEntry] = useState(false);
  const [activeBudgetTab, setActiveBudgetTab] = useState('revenue');
  const [pyAdjustPercent, setPyAdjustPercent] = useState(3);
  const [budgetNotes, setBudgetNotes] = useState<Array<{
    id: number;
    month: number;
    category: string;
    text: string;
    createdAt: string;
  }>>([]);
  const [newNote, setNewNote] = useState({ month: 0, category: 'general', text: '' });

  // Load data
  useEffect(() => {
    const fetchData = async () => {
      setLoading(true);
      try {
        // Current year P&L
        const cyRes = await fetch(
          `/api/metrics/pnl?startDate=${selectedYear}-01-01&endDate=${selectedYear}-12-31&includeMonthly=true&includePayroll=true`
        );
        const cyData = await cyRes.json();
        setCurrentYearData(cyData);

        // Prior year P&L
        const pyRes = await fetch(
          `/api/metrics/pnl?startDate=${selectedYear - 1}-01-01&endDate=${selectedYear - 1}-12-31&includeMonthly=true&includePayroll=true`
        );
        const pyData = await pyRes.json();
        setPriorYearData(pyData);

        // Load saved budgets using EXISTING API structure
        const budgetRes = await fetch(`/api/metrics/budgets?fiscalYear=${selectedYear}&periodType=monthly&includeActuals=true`);
        if (budgetRes.ok) {
          const budgetData = await budgetRes.json();
          if (budgetData.budgets && Array.isArray(budgetData.budgets)) {
            const transformed: Record<string, Record<number, number>> = {};
            budgetData.budgets.forEach((b: any) => {
              const cat = b.category;
              const month = b.period_number;
              const amount = parseFloat(b.budget_amount) || 0;
              if (!transformed[cat]) {
                transformed[cat] = {};
              }
              transformed[cat][month] = amount;
            });
            setBudgets(prev => ({ ...prev, ...transformed }));
          }
        }
      } catch (err) {
        console.error('Failed to fetch data:', err);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [selectedYear]);

  // Get actual value for a category and month from real data
  const getActualForMonth = useCallback((category: string, month: number): number => {
    if (!currentYearData) return 0;
    
    const monthStr = `${selectedYear}-${month.toString().padStart(2, '0')}`;
    
    if (category === 'revenue') {
      const monthData = currentYearData.monthlyTrend?.find((m: any) => matchMonthFormat(m.month, monthStr));
      return monthData?.revenue || 0;
    }
    
    if (category === 'cogs') {
      const monthData = currentYearData.monthlyTrend?.find((m: any) => matchMonthFormat(m.month, monthStr));
      return monthData?.cogs || 0;
    }
    
    // For expense categories, use monthlyExpensesByGroup
    const monthExpenses = currentYearData.monthlyExpensesByGroup?.[monthStr] || {};
    
    if (category === 'payroll' || category === 'trucking' || category === 'facilities' || 
        category === 'loaders' || category === 'marketing') {
      let total = 0;
      Object.entries(monthExpenses).forEach(([group, amount]) => {
        const mappedCategory = EXPENSE_GROUP_MAP[group];
        if (mappedCategory === category) {
          total += (amount as number) || 0;
        }
      });
      return total;
    }
    
    if (category === 'other_opex') {
      let total = 0;
      Object.entries(monthExpenses).forEach(([group, amount]) => {
        if (!EXPENSE_GROUP_MAP[group]) {
          total += (amount as number) || 0;
        }
      });
      return total;
    }
    
    if (category === 'labor_hours') {
      const monthPayroll = currentYearData.monthlyPayroll?.find((m: any) => matchMonthFormat(m.month, monthStr));
      return monthPayroll?.hours || 0;
    }
    
    return 0;
  }, [currentYearData, selectedYear]);

  // Get prior year actual for a category and month
  const getPriorYearForMonth = useCallback((category: string, month: number): number => {
    if (!priorYearData) return 0;
    
    const monthStr = `${selectedYear - 1}-${month.toString().padStart(2, '0')}`;
    
    if (category === 'revenue') {
      const monthData = priorYearData.monthlyTrend?.find((m: any) => matchMonthFormat(m.month, monthStr));
      return monthData?.revenue || 0;
    }
    
    if (category === 'cogs') {
      const monthData = priorYearData.monthlyTrend?.find((m: any) => matchMonthFormat(m.month, monthStr));
      return monthData?.cogs || 0;
    }
    
    const monthExpenses = priorYearData.monthlyExpensesByGroup?.[monthStr] || {};
    
    if (category === 'payroll' || category === 'trucking' || category === 'facilities' || 
        category === 'loaders' || category === 'marketing') {
      let total = 0;
      Object.entries(monthExpenses).forEach(([group, amount]) => {
        const mappedCategory = EXPENSE_GROUP_MAP[group];
        if (mappedCategory === category) {
          total += (amount as number) || 0;
        }
      });
      return total;
    }
    
    if (category === 'other_opex') {
      let total = 0;
      Object.entries(monthExpenses).forEach(([group, amount]) => {
        if (!EXPENSE_GROUP_MAP[group]) {
          total += (amount as number) || 0;
        }
      });
      return total;
    }
    
    if (category === 'labor_hours') {
      const monthPayroll = priorYearData.monthlyPayroll?.find((m: any) => matchMonthFormat(m.month, monthStr));
      return monthPayroll?.hours || 0;
    }
    
    return 0;
  }, [priorYearData, selectedYear]);

  // Get budget for current view period
  const getBudgetForPeriod = useCallback((category: string): number => {
    const monthlyBudgets = budgets[category] || {};
    
    if (viewMode === 'annual') {
      return Object.values(monthlyBudgets).reduce((sum, v) => sum + (v || 0), 0);
    }
    
    if (viewMode === 'quarterly') {
      const quarterMonths: Record<number, number[]> = {
        1: [1, 2, 3],
        2: [4, 5, 6],
        3: [7, 8, 9],
        4: [10, 11, 12],
      };
      return quarterMonths[selectedQuarter].reduce((sum, m) => sum + (monthlyBudgets[m] || 0), 0);
    }
    
    return monthlyBudgets[selectedMonth] || 0;
  }, [budgets, viewMode, selectedQuarter, selectedMonth]);

  // Get actual for current view period
  const getActualForPeriod = useCallback((category: string): number => {
    if (viewMode === 'annual') {
      let total = 0;
      for (let m = 1; m <= 12; m++) {
        total += getActualForMonth(category, m);
      }
      return total;
    }
    
    if (viewMode === 'quarterly') {
      const quarterMonths: Record<number, number[]> = {
        1: [1, 2, 3],
        2: [4, 5, 6],
        3: [7, 8, 9],
        4: [10, 11, 12],
      };
      return quarterMonths[selectedQuarter].reduce((sum, m) => sum + getActualForMonth(category, m), 0);
    }
    
    return getActualForMonth(category, selectedMonth);
  }, [viewMode, selectedQuarter, selectedMonth, getActualForMonth]);

  // Get prior year for current view period
  const getPriorYearForPeriod = useCallback((category: string): number => {
    if (viewMode === 'annual') {
      let total = 0;
      for (let m = 1; m <= 12; m++) {
        total += getPriorYearForMonth(category, m);
      }
      return total;
    }
    
    if (viewMode === 'quarterly') {
      const quarterMonths: Record<number, number[]> = {
        1: [1, 2, 3],
        2: [4, 5, 6],
        3: [7, 8, 9],
        4: [10, 11, 12],
      };
      return quarterMonths[selectedQuarter].reduce((sum, m) => sum + getPriorYearForMonth(category, m), 0);
    }
    
    return getPriorYearForMonth(category, selectedMonth);
  }, [viewMode, selectedQuarter, selectedMonth, getPriorYearForMonth]);

  // Calculate all metrics
  const metrics = useMemo(() => {
    const revenue = getActualForPeriod('revenue');
    const cogs = getActualForPeriod('cogs');
    const grossProfit = revenue - cogs;
    
    const payroll = getActualForPeriod('payroll');
    const trucking = getActualForPeriod('trucking');
    const facilities = getActualForPeriod('facilities');
    const loaders = getActualForPeriod('loaders');
    const marketing = getActualForPeriod('marketing');
    const otherOpex = getActualForPeriod('other_opex');
    const totalOpex = payroll + trucking + facilities + loaders + marketing + otherOpex;
    
    const operatingIncome = grossProfit - totalOpex;
    
    // Get Other Income and Other Expense from monthlyTrend - FIXED!
    let otherIncome = 0;
    let otherExpense = 0;
    
    if (currentYearData?.monthlyTrend) {
      if (viewMode === 'annual') {
        currentYearData.monthlyTrend.forEach((m: any) => {
          otherIncome += m.otherIncome || 0;
          otherExpense += m.otherExpense || 0;
        });
      } else if (viewMode === 'quarterly') {
        const quarterMonths: Record<number, number[]> = { 1: [1,2,3], 2: [4,5,6], 3: [7,8,9], 4: [10,11,12] };
        quarterMonths[selectedQuarter].forEach(month => {
          const monthStr = `${selectedYear}-${month.toString().padStart(2, '0')}`;
          const monthData = currentYearData.monthlyTrend.find((m: any) => matchMonthFormat(m.month, monthStr));
          if (monthData) {
            otherIncome += monthData.otherIncome || 0;
            otherExpense += monthData.otherExpense || 0;
          }
        });
      } else {
        const monthStr = `${selectedYear}-${selectedMonth.toString().padStart(2, '0')}`;
        const monthData = currentYearData.monthlyTrend.find((m: any) => matchMonthFormat(m.month, monthStr));
        if (monthData) {
          otherIncome = monthData.otherIncome || 0;
          otherExpense = monthData.otherExpense || 0;
        }
      }
    }
    
    // Net Income = Operating Income + Other Income - Other Expense (includes interest!)
    const netIncome = operatingIncome + otherIncome - otherExpense;
    
    // Prior year calculations
    const revenuePY = getPriorYearForPeriod('revenue');
    const cogsPY = getPriorYearForPeriod('cogs');
    const grossProfitPY = revenuePY - cogsPY;
    const totalOpexPY = getPriorYearForPeriod('payroll') + getPriorYearForPeriod('trucking') + 
                        getPriorYearForPeriod('facilities') + getPriorYearForPeriod('loaders') + 
                        getPriorYearForPeriod('marketing') + getPriorYearForPeriod('other_opex');
    const operatingIncomePY = grossProfitPY - totalOpexPY;
    
    // Get PY Other Income/Expense
    let otherIncomePY = 0;
    let otherExpensePY = 0;
    if (priorYearData?.monthlyTrend) {
      if (viewMode === 'annual') {
        priorYearData.monthlyTrend.forEach((m: any) => {
          otherIncomePY += m.otherIncome || 0;
          otherExpensePY += m.otherExpense || 0;
        });
      } else if (viewMode === 'quarterly') {
        const quarterMonths: Record<number, number[]> = { 1: [1,2,3], 2: [4,5,6], 3: [7,8,9], 4: [10,11,12] };
        quarterMonths[selectedQuarter].forEach(month => {
          const monthStr = `${selectedYear - 1}-${month.toString().padStart(2, '0')}`;
          const monthData = priorYearData.monthlyTrend.find((m: any) => matchMonthFormat(m.month, monthStr));
          if (monthData) {
            otherIncomePY += monthData.otherIncome || 0;
            otherExpensePY += monthData.otherExpense || 0;
          }
        });
      } else {
        const monthStr = `${selectedYear - 1}-${selectedMonth.toString().padStart(2, '0')}`;
        const monthData = priorYearData.monthlyTrend.find((m: any) => matchMonthFormat(m.month, monthStr));
        if (monthData) {
          otherIncomePY = monthData.otherIncome || 0;
          otherExpensePY = monthData.otherExpense || 0;
        }
      }
    }
    const netIncomePY = operatingIncomePY + otherIncomePY - otherExpensePY;
    
    // Get labor cost from payroll data for the period
    let laborCost = 0;
    let laborHours = 0;
    if (currentYearData?.monthlyPayroll) {
      if (viewMode === 'annual') {
        currentYearData.monthlyPayroll.forEach((m: any) => {
          laborCost += m.earnings || 0;
          laborHours += m.hours || 0;
        });
      } else if (viewMode === 'quarterly') {
        const quarterMonths: Record<number, number[]> = { 1: [1,2,3], 2: [4,5,6], 3: [7,8,9], 4: [10,11,12] };
        quarterMonths[selectedQuarter].forEach(month => {
          const monthStr = `${selectedYear}-${month.toString().padStart(2, '0')}`;
          const monthData = currentYearData.monthlyPayroll.find((m: any) => matchMonthFormat(m.month, monthStr));
          if (monthData) {
            laborCost += monthData.earnings || 0;
            laborHours += monthData.hours || 0;
          }
        });
      } else {
        const monthStr = `${selectedYear}-${selectedMonth.toString().padStart(2, '0')}`;
        const monthData = currentYearData.monthlyPayroll.find((m: any) => matchMonthFormat(m.month, monthStr));
        if (monthData) {
          laborCost = monthData.earnings || 0;
          laborHours = monthData.hours || 0;
        }
      }
    }

    const periodLabel = viewMode === 'annual' ? 'YTD' : 
                        viewMode === 'quarterly' ? `Q${selectedQuarter}` : 
                        MONTHS[selectedMonth - 1];

    return {
      periodLabel,
      revenue,
      revenuePY,
      revenueYoY: revenuePY > 0 ? ((revenue - revenuePY) / revenuePY) * 100 : 0,
      cogs,
      cogsPY,
      cogsPct: revenue > 0 ? (cogs / revenue) * 100 : 0,
      cogsPctPY: revenuePY > 0 ? (cogsPY / revenuePY) * 100 : 0,
      grossProfit,
      grossProfitPY,
      grossMargin: revenue > 0 ? (grossProfit / revenue) * 100 : 0,
      grossMarginPY: revenuePY > 0 ? (grossProfitPY / revenuePY) * 100 : 0,
      payroll,
      payrollPct: revenue > 0 ? (payroll / revenue) * 100 : 0,
      trucking,
      truckingPct: revenue > 0 ? (trucking / revenue) * 100 : 0,
      facilities,
      facilitiesPct: revenue > 0 ? (facilities / revenue) * 100 : 0,
      loaders,
      loadersPct: revenue > 0 ? (loaders / revenue) * 100 : 0,
      marketing,
      marketingPct: revenue > 0 ? (marketing / revenue) * 100 : 0,
      otherOpex,
      otherOpexPct: revenue > 0 ? (otherOpex / revenue) * 100 : 0,
      totalOpex,
      totalOpexPct: revenue > 0 ? (totalOpex / revenue) * 100 : 0,
      totalOpexPY,
      operatingIncome,
      operatingMargin: revenue > 0 ? (operatingIncome / revenue) * 100 : 0,
      otherIncome,
      otherExpense,
      netIncome,
      netIncomePY,
      netMargin: revenue > 0 ? (netIncome / revenue) * 100 : 0,
      netMarginPY: revenuePY > 0 ? (netIncomePY / revenuePY) * 100 : 0,
      laborCost,
      laborHours,
      laborPct: revenue > 0 ? (laborCost / revenue) * 100 : 0,
      avgHourlyRate: laborHours > 0 ? laborCost / laborHours : 0,
    };
  }, [currentYearData, priorYearData, getActualForPeriod, getPriorYearForPeriod, viewMode, selectedQuarter, selectedMonth, selectedYear]);

  // Chart data
  const chartData = useMemo(() => {
    return MONTHS.map((month, idx) => {
      const monthNum = idx + 1;
      const cyMonthStr = `${selectedYear}-${monthNum.toString().padStart(2, '0')}`;
      const pyMonthStr = `${selectedYear - 1}-${monthNum.toString().padStart(2, '0')}`;
      
      const cy = currentYearData?.monthlyTrend?.find((m: any) => matchMonthFormat(m.month, cyMonthStr));
      const py = priorYearData?.monthlyTrend?.find((m: any) => matchMonthFormat(m.month, pyMonthStr));
      
      const rev = cy?.revenue || 0;
      const revPY = py?.revenue || 0;
      const cogs = cy?.cogs || 0;
      const cogsPY = py?.cogs || 0;
      const gp = rev - cogs;
      const gpPY = revPY - cogsPY;
      
      return {
        month,
        revenue: rev,
        revenuePY: revPY,
        grossMargin: rev > 0 ? (gp / rev) * 100 : 0,
        grossMarginPY: revPY > 0 ? (gpPY / revPY) * 100 : 0,
      };
    });
  }, [currentYearData, priorYearData, selectedYear]);

  // Handle budget input
  const handleBudgetChange = (key: string, value: string, month?: number) => {
    let cleanValue = value.replace(/[$,\s]/g, '');
    let multiplier = 1;
    if (cleanValue.toLowerCase().endsWith('m')) {
      multiplier = 1000000;
      cleanValue = cleanValue.slice(0, -1);
    } else if (cleanValue.toLowerCase().endsWith('k')) {
      multiplier = 1000;
      cleanValue = cleanValue.slice(0, -1);
    }
    
    const num = (parseFloat(cleanValue) || 0) * multiplier;
    const targetMonth = month || selectedMonth;
    
    setBudgets(prev => ({
      ...prev,
      [key]: {
        ...(prev[key] || {}),
        [targetMonth]: num,
      }
    }));
  };

  const formatBudgetInput = (value: number): string => {
    if (!value || value === 0) return '';
    if (value >= 1000000) return `${(value / 1000000).toFixed(2)}M`;
    if (value >= 1000) return `${(value / 1000).toFixed(0)}K`;
    return value.toString();
  };

  // Save budgets to database using EXISTING API
  const saveBudgets = async () => {
    setSaving(true);
    try {
      const promises: Promise<Response>[] = [];
      
      Object.entries(budgets).forEach(([category, months]) => {
        Object.entries(months).forEach(([month, amount]) => {
          if (amount && amount > 0) {
            promises.push(
              fetch('/api/metrics/budgets', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  fiscalYear: selectedYear,
                  periodType: 'monthly',
                  periodNumber: parseInt(month),
                  category: category,
                  budgetAmount: amount,
                  notes: null,
                }),
              })
            );
          }
        });
      });
      
      await Promise.all(promises);
      alert('Budgets saved successfully!');
    } catch (err) {
      console.error(err);
      alert('Failed to save budgets');
    } finally {
      setSaving(false);
    }
  };

  // Auto-fill from prior year
  const autoFillFromPriorYear = (category: string) => {
    const newBudgets: Record<number, number> = {};
    for (let m = 1; m <= 12; m++) {
      const pyVal = getPriorYearForMonth(category, m);
      newBudgets[m] = Math.round(pyVal * (1 + pyAdjustPercent / 100));
    }
    setBudgets(prev => ({ ...prev, [category]: newBudgets }));
  };

  // P&L Row component
  const PLRow = ({ 
    label, 
    actual, 
    pctRev, 
    budget, 
    budgetKey,
    priorYear, 
    pctRevPY,
    isSubtotal = false,
    isTotal = false,
    indent = 0,
    target,
    targetLabel,
    inverse = false,
    editable = true,
  }: {
    label: string;
    actual: number;
    pctRev?: number;
    budget?: number;
    budgetKey?: string;
    priorYear?: number;
    pctRevPY?: number;
    isSubtotal?: boolean;
    isTotal?: boolean;
    indent?: number;
    target?: number;
    targetLabel?: string;
    inverse?: boolean;
    editable?: boolean;
  }) => {
    const bgClass = isTotal ? 'bg-gray-900 text-white' : isSubtotal ? 'bg-gray-100 font-semibold' : '';
    
    const getStatus = (): 'good' | 'warning' | 'bad' | 'neutral' => {
      if (!budget || budget === 0) return 'neutral';
      const pctVar = ((actual - budget) / budget) * 100;
      if (inverse) {
        return pctVar <= -5 ? 'good' : pctVar >= 5 ? 'bad' : 'warning';
      }
      return pctVar >= 5 ? 'good' : pctVar <= -5 ? 'bad' : 'warning';
    };

    const getTargetStatus = (): 'good' | 'warning' | 'bad' | 'neutral' => {
      if (target === undefined || pctRev === undefined) return 'neutral';
      if (inverse) {
        return pctRev <= target ? 'good' : pctRev <= target * 1.1 ? 'warning' : 'bad';
      }
      return pctRev >= target ? 'good' : pctRev >= target * 0.9 ? 'warning' : 'bad';
    };

    return (
      <tr className={`border-b ${bgClass} ${!isTotal ? 'hover:bg-gray-50' : ''}`}>
        <td className={`py-3 px-4 ${isSubtotal || isTotal ? 'font-semibold' : ''}`} 
            style={{ paddingLeft: `${16 + indent * 20}px` }}>
          {label}
        </td>
        <td className="py-3 px-4 text-right font-medium">{formatCurrency(actual)}</td>
        <td className="py-3 px-4 text-right">
          {pctRev !== undefined ? (
            <div className="flex items-center justify-end gap-2">
              {target !== undefined && <StatusDot status={getTargetStatus()} />}
              <span>{formatPct(pctRev)}</span>
            </div>
          ) : '-'}
        </td>
        <td className="py-3 px-2">
          {budgetKey && editable && !isTotal ? (
            <input
              type="text"
              value={budget ? formatBudgetInput(budget) : ''}
              onChange={(e) => handleBudgetChange(budgetKey, e.target.value)}
              onFocus={(e) => e.target.select()}
              placeholder="e.g. 500K or 2.5M"
              className="w-full text-right bg-white border border-gray-200 rounded px-2 py-1.5 text-sm focus:ring-2 focus:ring-blue-500"
            />
          ) : budget ? (
            <span className="text-right block">{formatCurrency(budget)}</span>
          ) : '-'}
        </td>
        <td className="py-3 px-4 text-right">
          {budget && budget > 0 ? (
            <div className="flex items-center justify-end gap-2">
              <StatusDot status={getStatus()} />
              <span className={`${
                (inverse ? actual < budget : actual > budget) ? 'text-green-600' : 
                (inverse ? actual > budget * 1.05 : actual < budget * 0.95) ? 'text-red-600' : 
                'text-amber-600'
              }`}>
                {formatVar(((actual - budget) / budget) * 100)}
              </span>
            </div>
          ) : '-'}
        </td>
        <td className="py-3 px-4 text-right text-gray-500">
          {priorYear !== undefined ? formatCurrency(priorYear) : '-'}
        </td>
        <td className="py-3 px-4 text-right text-gray-500">
          {pctRevPY !== undefined ? formatPct(pctRevPY) : '-'}
        </td>
        <td className="py-3 px-4 text-right">
          {priorYear && priorYear > 0 ? (
            <span className={`flex items-center justify-end gap-1 ${
              (inverse ? actual < priorYear : actual > priorYear) ? 'text-green-600' : 'text-red-600'
            }`}>
              {(inverse ? actual < priorYear : actual > priorYear) 
                ? <ArrowUpRight size={14} /> 
                : <ArrowDownRight size={14} />}
              {formatVar(((actual - priorYear) / priorYear) * 100)}
            </span>
          ) : '-'}
        </td>
        <td className="py-3 px-4 text-center">
          {target !== undefined && targetLabel ? (
            <span className={`text-xs px-2 py-1 rounded-full ${
              getTargetStatus() === 'good' ? 'bg-green-100 text-green-700' :
              getTargetStatus() === 'warning' ? 'bg-amber-100 text-amber-700' :
              getTargetStatus() === 'bad' ? 'bg-red-100 text-red-700' :
              'bg-gray-100 text-gray-600'
            }`}>
              {targetLabel}
            </span>
          ) : '-'}
        </td>
      </tr>
    );
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600" />
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-8">
      {/* Header */}
      <div className="flex flex-wrap justify-between items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Budget & P&L Analysis</h1>
          <p className="text-gray-500">Set budgets, track margins, compare to prior year</p>
        </div>
        <div className="flex items-center gap-3">
          <select
            value={selectedYear}
            onChange={(e) => setSelectedYear(Number(e.target.value))}
            className="border border-gray-300 rounded-lg px-4 py-2"
          >
            <option value={2024}>2024</option>
            <option value={2025}>2025</option>
            <option value={2026}>2026</option>
          </select>
          
          <div className="flex bg-gray-100 rounded-lg p-1">
            {(['annual', 'quarterly', 'monthly'] as const).map(mode => (
              <button
                key={mode}
                onClick={() => setViewMode(mode)}
                className={`px-4 py-1.5 rounded-md text-sm font-medium capitalize transition ${
                  viewMode === mode ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
          
          {viewMode === 'quarterly' && (
            <select
              value={selectedQuarter}
              onChange={(e) => setSelectedQuarter(Number(e.target.value) as 1|2|3|4)}
              className="border border-gray-300 rounded-lg px-3 py-2"
            >
              <option value={1}>Q1</option>
              <option value={2}>Q2</option>
              <option value={3}>Q3</option>
              <option value={4}>Q4</option>
            </select>
          )}
          
          {viewMode === 'monthly' && (
            <select
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(Number(e.target.value))}
              className="border border-gray-300 rounded-lg px-3 py-2"
            >
              {MONTHS.map((m, idx) => (
                <option key={m} value={idx + 1}>{m}</option>
              ))}
            </select>
          )}
          
          <button
            onClick={saveBudgets}
            disabled={saving}
            className="bg-blue-600 hover:bg-blue-700 text-white px-5 py-2 rounded-lg flex items-center gap-2 font-medium disabled:opacity-50"
          >
            <Save size={18} /> {saving ? 'Saving...' : 'Save Budgets'}
          </button>
          <button className="bg-gray-100 hover:bg-gray-200 text-gray-700 px-4 py-2 rounded-lg flex items-center gap-2">
            <Download size={18} /> Export
          </button>
        </div>
      </div>

      {/* Key Metrics Cards */}
      {metrics && (
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-4">
          <div className="bg-white rounded-xl border p-4">
            <p className="text-sm text-gray-500 mb-1">Revenue</p>
            <p className="text-2xl font-bold">{formatCurrency(metrics.revenue)}</p>
            <p className={`text-sm mt-1 flex items-center gap-1 ${metrics.revenueYoY >= 0 ? 'text-green-600' : 'text-red-600'}`}>
              {metrics.revenueYoY >= 0 ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />}
              {formatVar(metrics.revenueYoY)} vs PY
            </p>
          </div>
          
          <div className={`rounded-xl border p-4 ${metrics.grossMargin >= 50 ? 'bg-green-50 border-green-200' : 'bg-amber-50 border-amber-200'}`}>
            <p className="text-sm text-gray-500 mb-1">Gross Margin</p>
            <p className="text-2xl font-bold">{formatPct(metrics.grossMargin)}</p>
            <p className="text-sm text-gray-500 mt-1">Target: 50%</p>
          </div>
          
          <div className={`rounded-xl border p-4 ${metrics.netMargin >= 10 ? 'bg-green-50 border-green-200' : metrics.netMargin >= 0 ? 'bg-amber-50 border-amber-200' : 'bg-red-50 border-red-200'}`}>
            <p className="text-sm text-gray-500 mb-1">Net Margin</p>
            <p className="text-2xl font-bold">{formatPct(metrics.netMargin)}</p>
            <p className="text-sm text-gray-500 mt-1">Target: 10-15%</p>
          </div>
          
          <div className="bg-white rounded-xl border p-4">
            <p className="text-sm text-gray-500 mb-1">Net Income</p>
            <p className={`text-2xl font-bold ${metrics.netIncome >= 0 ? '' : 'text-red-600'}`}>
              {formatCurrency(metrics.netIncome)}
            </p>
            <p className="text-sm text-gray-500 mt-1">PY: {formatCurrency(metrics.netIncomePY)}</p>
          </div>
          
          <div className={`rounded-xl border p-4 ${metrics.laborPct <= 15 ? 'bg-green-50 border-green-200' : 'bg-red-50 border-red-200'}`}>
            <p className="text-sm text-gray-500 mb-1">Labor % of Rev</p>
            <p className="text-2xl font-bold">{formatPct(metrics.laborPct)}</p>
            <p className="text-sm text-gray-500 mt-1">Target: ≤15%</p>
          </div>
          
          <div className="bg-white rounded-xl border p-4">
            <p className="text-sm text-gray-500 mb-1">Labor Hours</p>
            <p className="text-2xl font-bold">{metrics.laborHours.toLocaleString()}</p>
            <p className="text-sm text-gray-500 mt-1">${metrics.avgHourlyRate.toFixed(2)}/hr</p>
          </div>
        </div>
      )}

      {/* Monthly Budget Entry */}
      <div className="bg-white rounded-xl border overflow-hidden">
        <button
          onClick={() => setShowBudgetEntry(!showBudgetEntry)}
          className="w-full px-6 py-4 flex justify-between items-center hover:bg-gray-50"
        >
          <div className="flex items-center gap-3">
            <Calendar size={20} className="text-blue-600" />
            <div className="text-left">
              <h3 className="font-semibold">Monthly Budget Entry</h3>
              <p className="text-sm text-gray-500">Enter budgets by month • See prior year • Add notes</p>
            </div>
          </div>
          <ChevronDown className={`transform transition ${showBudgetEntry ? 'rotate-180' : ''}`} size={20} />
        </button>
        
        {showBudgetEntry && (
          <div className="border-t">
            {/* Tabs */}
            <div className="flex border-b bg-gray-50 overflow-x-auto">
              {[
                { key: 'revenue', label: 'Revenue' },
                { key: 'cogs', label: 'COGS' },
                { key: 'payroll', label: 'Payroll' },
                { key: 'trucking', label: 'Trucking' },
                { key: 'facilities', label: 'Facilities' },
                { key: 'loaders', label: 'Loaders' },
                { key: 'marketing', label: 'Marketing' },
                { key: 'other_opex', label: 'Other OpEx' },
              ].map(({ key, label }) => (
                <button
                  key={key}
                  onClick={() => setActiveBudgetTab(key)}
                  className={`px-4 py-3 text-sm font-medium border-b-2 whitespace-nowrap transition ${
                    activeBudgetTab === key 
                      ? 'border-blue-600 text-blue-600 bg-white' 
                      : 'border-transparent text-gray-500 hover:text-gray-700'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            
            {/* Budget Grid */}
            <div className="p-4">
              <div className="mb-4 flex justify-between items-center">
                <h4 className="font-semibold text-lg capitalize">{activeBudgetTab.replace('_', ' ')} Budget</h4>
                <div className="flex items-center gap-3">
                  <label className="text-sm text-gray-600">Auto-fill from PY +</label>
                  <input
                    type="number"
                    value={pyAdjustPercent}
                    onChange={(e) => setPyAdjustPercent(Number(e.target.value))}
                    className="w-16 text-center border rounded px-2 py-1 text-sm"
                  />
                  <span className="text-sm text-gray-600">%</span>
                  <button
                    onClick={() => autoFillFromPriorYear(activeBudgetTab)}
                    className="bg-blue-600 text-white px-3 py-1 rounded text-sm hover:bg-blue-700"
                  >
                    Apply
                  </button>
                </div>
              </div>
              
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-gray-100">
                      <th className="text-left py-3 px-3 font-semibold w-24">Month</th>
                      <th className="text-right py-3 px-3 font-semibold text-gray-500">{selectedYear - 1} Actual</th>
                      <th className="text-right py-3 px-3 font-semibold text-blue-600">{selectedYear} Budget</th>
                      <th className="text-right py-3 px-3 font-semibold text-green-600">{selectedYear} Actual</th>
                      <th className="text-right py-3 px-3 font-semibold">Variance</th>
                      <th className="text-right py-3 px-3 font-semibold">vs PY</th>
                    </tr>
                  </thead>
                  <tbody>
                    {MONTHS.map((monthName, idx) => {
                      const month = idx + 1;
                      const pyActual = getPriorYearForMonth(activeBudgetTab, month);
                      const budgetVal = budgets[activeBudgetTab]?.[month] || 0;
                      const cyActual = getActualForMonth(activeBudgetTab, month);
                      const variance = budgetVal > 0 ? cyActual - budgetVal : 0;
                      const variancePct = budgetVal > 0 ? (variance / budgetVal) * 100 : 0;
                      const pyChange = pyActual > 0 ? ((budgetVal - pyActual) / pyActual) * 100 : 0;
                      
                      const isExpense = activeBudgetTab !== 'revenue';
                      const varianceColor = isExpense 
                        ? (variance <= 0 ? 'text-green-600' : 'text-red-600')
                        : (variance >= 0 ? 'text-green-600' : 'text-red-600');
                      
                      return (
                        <tr key={month} className="border-b hover:bg-gray-50">
                          <td className="py-2 px-3 font-medium">{monthName}</td>
                          <td className="py-2 px-3 text-right text-gray-500">{formatCurrency(pyActual)}</td>
                          <td className="py-2 px-1">
                            <input
                              type="text"
                              value={budgetVal ? formatBudgetInput(budgetVal) : ''}
                              onChange={(e) => handleBudgetChange(activeBudgetTab, e.target.value, month)}
                              onFocus={(e) => e.target.select()}
                              placeholder="-"
                              className="w-full text-right bg-blue-50 border border-blue-200 rounded px-2 py-1.5 text-sm focus:ring-2 focus:ring-blue-500"
                            />
                          </td>
                          <td className="py-2 px-3 text-right font-medium">{formatCurrency(cyActual)}</td>
                          <td className={`py-2 px-3 text-right font-medium ${varianceColor}`}>
                            {budgetVal > 0 ? (
                              <>
                                {variance >= 0 ? '+' : ''}{formatCurrency(variance)}
                                <span className="text-xs ml-1">({variancePct >= 0 ? '+' : ''}{variancePct.toFixed(1)}%)</span>
                              </>
                            ) : '-'}
                          </td>
                          <td className="py-2 px-3 text-right text-gray-600">
                            {pyActual > 0 && budgetVal > 0 ? (
                              <span className={pyChange >= 0 ? 'text-blue-600' : 'text-orange-600'}>
                                {pyChange >= 0 ? '+' : ''}{pyChange.toFixed(1)}%
                              </span>
                            ) : '-'}
                          </td>
                        </tr>
                      );
                    })}
                    {/* Totals */}
                    <tr className="bg-gray-100 font-semibold">
                      <td className="py-3 px-3">TOTAL</td>
                      <td className="py-3 px-3 text-right text-gray-600">
                        {formatCurrency(MONTHS.reduce((sum, _, idx) => sum + getPriorYearForMonth(activeBudgetTab, idx + 1), 0))}
                      </td>
                      <td className="py-3 px-3 text-right text-blue-600">
                        {formatCurrency(Object.values(budgets[activeBudgetTab] || {}).reduce((s, v) => s + (v || 0), 0))}
                      </td>
                      <td className="py-3 px-3 text-right">
                        {formatCurrency(MONTHS.reduce((sum, _, idx) => sum + getActualForMonth(activeBudgetTab, idx + 1), 0))}
                      </td>
                      <td className="py-3 px-3 text-right">-</td>
                      <td className="py-3 px-3 text-right">-</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
            
            {/* Notes */}
            <div className="border-t p-4 bg-gray-50">
              <h4 className="font-semibold mb-3 flex items-center gap-2">
                <Award size={18} className="text-amber-600" />
                Budget Notes
              </h4>
              <div className="flex gap-2 mb-3">
                <select
                  value={newNote.month}
                  onChange={(e) => setNewNote(prev => ({ ...prev, month: Number(e.target.value) }))}
                  className="border rounded px-3 py-2 text-sm"
                >
                  <option value={0}>All Year</option>
                  {MONTHS.map((m, idx) => (
                    <option key={m} value={idx + 1}>{m}</option>
                  ))}
                </select>
                <select
                  value={newNote.category}
                  onChange={(e) => setNewNote(prev => ({ ...prev, category: e.target.value }))}
                  className="border rounded px-3 py-2 text-sm"
                >
                  <option value="general">General</option>
                  <option value="revenue">Revenue</option>
                  <option value="cogs">COGS</option>
                  <option value="payroll">Payroll</option>
                  <option value="trucking">Trucking</option>
                </select>
                <input
                  type="text"
                  value={newNote.text}
                  onChange={(e) => setNewNote(prev => ({ ...prev, text: e.target.value }))}
                  placeholder="Add a note..."
                  className="flex-1 border rounded px-3 py-2 text-sm"
                />
                <button
                  onClick={() => {
                    if (newNote.text.trim()) {
                      setBudgetNotes(prev => [...prev, {
                        id: Date.now(),
                        month: newNote.month,
                        category: newNote.category,
                        text: newNote.text,
                        createdAt: new Date().toISOString()
                      }]);
                      setNewNote({ month: 0, category: 'general', text: '' });
                    }
                  }}
                  className="bg-amber-500 text-white px-4 py-2 rounded text-sm hover:bg-amber-600"
                >
                  Add
                </button>
              </div>
              {budgetNotes.length > 0 && (
                <div className="space-y-2">
                  {budgetNotes.map(note => (
                    <div key={note.id} className="flex items-start gap-3 bg-white p-3 rounded border">
                      <div className="flex-1">
                        <div className="flex items-center gap-2 text-xs text-gray-500 mb-1">
                          <span className="bg-gray-100 px-2 py-0.5 rounded">{note.month === 0 ? 'All Year' : MONTHS[note.month - 1]}</span>
                          <span className="bg-blue-100 text-blue-700 px-2 py-0.5 rounded capitalize">{note.category}</span>
                        </div>
                        <p className="text-sm">{note.text}</p>
                      </div>
                      <button
                        onClick={() => setBudgetNotes(prev => prev.filter(n => n.id !== note.id))}
                        className="text-gray-400 hover:text-red-500"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* P&L Table */}
      {metrics && (
        <div className="bg-white rounded-xl border overflow-hidden">
          <div className="px-6 py-4 border-b bg-gray-50 flex justify-between items-center">
            <h2 className="text-lg font-semibold">P&L Budget vs Actual</h2>
            <div className="text-sm text-gray-500">
              <span className="inline-flex items-center gap-1 mr-4"><StatusDot status="good" /> On/Under Budget</span>
              <span className="inline-flex items-center gap-1 mr-4"><StatusDot status="warning" /> Within 5%</span>
              <span className="inline-flex items-center gap-1"><StatusDot status="bad" /> Over Budget</span>
            </div>
          </div>
          
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-100 sticky top-0">
                <tr>
                  <th className="text-left py-3 px-4 font-semibold w-56">Account</th>
                  <th className="text-right py-3 px-4 font-semibold w-28">{selectedYear} {metrics.periodLabel}</th>
                  <th className="text-right py-3 px-4 font-semibold w-20">% Rev</th>
                  <th className="text-right py-3 px-4 font-semibold w-32">Budget</th>
                  <th className="text-right py-3 px-4 font-semibold w-24">Var %</th>
                  <th className="text-right py-3 px-4 font-semibold w-28 text-gray-500">{selectedYear - 1}</th>
                  <th className="text-right py-3 px-4 font-semibold w-20 text-gray-500">% Rev</th>
                  <th className="text-right py-3 px-4 font-semibold w-24">YoY</th>
                  <th className="text-center py-3 px-4 font-semibold w-24">Target</th>
                </tr>
              </thead>
              <tbody>
                <PLRow label="Revenue" actual={metrics.revenue} pctRev={100} 
                       budget={getBudgetForPeriod('revenue')} budgetKey="revenue"
                       priorYear={metrics.revenuePY} pctRevPY={100} />
                
                <PLRow label="Cost of Goods Sold" actual={metrics.cogs} pctRev={metrics.cogsPct}
                       budget={getBudgetForPeriod('cogs')} budgetKey="cogs"
                       priorYear={metrics.cogsPY} pctRevPY={metrics.cogsPctPY} inverse />
                
                <PLRow label="Gross Profit" actual={metrics.grossProfit} pctRev={metrics.grossMargin}
                       priorYear={metrics.grossProfitPY} pctRevPY={metrics.grossMarginPY}
                       isSubtotal editable={false} target={50} targetLabel="50%" />
                
                <tr className="bg-gray-200">
                  <td colSpan={9} className="py-2 px-4 font-semibold text-gray-700">Operating Expenses</td>
                </tr>
                
                <PLRow label="Payroll (excl. Truckers)" actual={metrics.payroll} pctRev={metrics.payrollPct}
                       budget={getBudgetForPeriod('payroll')} budgetKey="payroll" indent={1} inverse target={12} targetLabel="≤12%" />
                
                <PLRow label="Trucking & Delivery" actual={metrics.trucking} pctRev={metrics.truckingPct}
                       budget={getBudgetForPeriod('trucking')} budgetKey="trucking" indent={1} inverse target={10} targetLabel="≤10%" />
                
                <PLRow label="Property & Facilities" actual={metrics.facilities} pctRev={metrics.facilitiesPct}
                       budget={getBudgetForPeriod('facilities')} budgetKey="facilities" indent={1} inverse />
                
                <PLRow label="Loaders & Equipment" actual={metrics.loaders} pctRev={metrics.loadersPct}
                       budget={getBudgetForPeriod('loaders')} budgetKey="loaders" indent={1} inverse />
                
                <PLRow label="Sales & Marketing" actual={metrics.marketing} pctRev={metrics.marketingPct}
                       budget={getBudgetForPeriod('marketing')} budgetKey="marketing" indent={1} inverse target={3} targetLabel="≤3%" />
                
                <PLRow label="Other Operating" actual={metrics.otherOpex} pctRev={metrics.otherOpexPct}
                       budget={getBudgetForPeriod('other_opex')} budgetKey="other_opex" indent={1} inverse />
                
                <PLRow label="Total Operating Expenses" actual={metrics.totalOpex} pctRev={metrics.totalOpexPct}
                       priorYear={metrics.totalOpexPY} isSubtotal editable={false} inverse target={40} targetLabel="≤40%" />
                
                <PLRow label="Operating Income" actual={metrics.operatingIncome} pctRev={metrics.operatingMargin}
                       isSubtotal editable={false} target={10} targetLabel="≥10%" />
                
                {/* Other Income/Expense Section */}
                <tr className="bg-gray-200">
                  <td colSpan={9} className="py-2 px-4 font-semibold text-gray-700">Other Income / Expense</td>
                </tr>
                <tr className="border-b hover:bg-gray-50">
                  <td className="py-3 px-4" style={{ paddingLeft: '36px' }}>Other Income</td>
                  <td className="py-3 px-4 text-right font-medium">{formatCurrency(metrics.otherIncome)}</td>
                  <td className="py-3 px-4 text-right">{metrics.revenue > 0 ? formatPct((metrics.otherIncome / metrics.revenue) * 100) : '-'}</td>
                  <td colSpan={6} className="py-3 px-4"></td>
                </tr>
                <tr className="border-b hover:bg-gray-50">
                  <td className="py-3 px-4" style={{ paddingLeft: '36px' }}>Other Expense (Interest, etc.)</td>
                  <td className="py-3 px-4 text-right font-medium text-red-600">{formatCurrency(metrics.otherExpense)}</td>
                  <td className="py-3 px-4 text-right">{metrics.revenue > 0 ? formatPct((metrics.otherExpense / metrics.revenue) * 100) : '-'}</td>
                  <td colSpan={6} className="py-3 px-4"></td>
                </tr>
                
                {/* Net Income */}
                <tr className="bg-gray-900 text-white">
                  <td className="py-4 px-4 font-bold">Net Income</td>
                  <td className="py-4 px-4 text-right font-bold text-lg">{formatCurrency(metrics.netIncome)}</td>
                  <td className="py-4 px-4 text-right font-bold">{formatPct(metrics.netMargin)}</td>
                  <td className="py-4 px-4 text-right">-</td>
                  <td className="py-4 px-4 text-right">-</td>
                  <td className="py-4 px-4 text-right text-gray-400">{formatCurrency(metrics.netIncomePY)}</td>
                  <td className="py-4 px-4 text-right text-gray-400">{formatPct(metrics.netMarginPY)}</td>
                  <td className="py-4 px-4 text-right">
                    <span className={metrics.netIncome > metrics.netIncomePY ? 'text-green-400' : 'text-red-400'}>
                      {formatVar(metrics.netIncomePY !== 0 ? ((metrics.netIncome - metrics.netIncomePY) / Math.abs(metrics.netIncomePY)) * 100 : 0)}
                    </span>
                  </td>
                  <td className="py-4 px-4 text-center">
                    <span className={`text-xs px-2 py-1 rounded-full ${
                      metrics.netMargin >= 10 ? 'bg-green-600 text-white' : 'bg-red-600 text-white'
                    }`}>
                      10-15%
                    </span>
                  </td>
                </tr>
                
                {/* Labor Section */}
                <tr className="bg-cyan-600 text-white">
                  <td colSpan={9} className="py-2 px-4 font-semibold">Labor Metrics</td>
                </tr>
                <tr className="border-b hover:bg-gray-50">
                  <td className="py-3 px-4">Total Labor Cost</td>
                  <td className="py-3 px-4 text-right font-medium">{formatCurrency(metrics.laborCost)}</td>
                  <td className="py-3 px-4 text-right">
                    <div className="flex items-center justify-end gap-2">
                      <StatusDot status={metrics.laborPct <= 15 ? 'good' : 'bad'} />
                      {formatPct(metrics.laborPct)}
                    </div>
                  </td>
                  <td colSpan={6} className="py-3 px-4 text-center">
                    <span className={`text-xs px-2 py-1 rounded-full ${
                      metrics.laborPct <= 15 ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
                    }`}>Target: ≤15%</span>
                  </td>
                </tr>
                <tr className="border-b hover:bg-gray-50">
                  <td className="py-3 px-4">Labor Hours</td>
                  <td className="py-3 px-4 text-right font-medium">{metrics.laborHours.toLocaleString()} hrs</td>
                  <td className="py-3 px-4 text-right">-</td>
                  <td colSpan={6} className="py-3 px-4 text-right text-gray-500">
                    Avg Rate: ${metrics.avgHourlyRate.toFixed(2)}/hr
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl border p-6">
          <h3 className="text-lg font-semibold mb-4">Monthly Revenue: {selectedYear} vs {selectedYear - 1}</h3>
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
              <XAxis dataKey="month" tick={{ fontSize: 12 }} />
              <YAxis tickFormatter={formatCurrency} tick={{ fontSize: 12 }} />
              <Tooltip formatter={(v: number) => formatCurrency(v)} />
              <Legend />
              <Bar dataKey="revenue" fill="#3b82f6" name={`${selectedYear}`} />
              <Bar dataKey="revenuePY" fill="#d1d5db" name={`${selectedYear - 1}`} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="bg-white rounded-xl border p-6">
          <h3 className="text-lg font-semibold mb-4">Gross Margin Trend</h3>
          <ResponsiveContainer width="100%" height={300}>
            <LineChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
              <XAxis dataKey="month" tick={{ fontSize: 12 }} />
              <YAxis domain={[0, 60]} tickFormatter={(v) => `${v}%`} tick={{ fontSize: 12 }} />
              <Tooltip formatter={(v: number) => `${v.toFixed(1)}%`} />
              <Legend />
              <ReferenceLine y={50} stroke="#10b981" strokeDasharray="5 5" label="Target" />
              <Line type="monotone" dataKey="grossMargin" stroke="#10b981" strokeWidth={2} name={`${selectedYear}`} dot={false} />
              <Line type="monotone" dataKey="grossMarginPY" stroke="#9ca3af" strokeWidth={2} name={`${selectedYear - 1}`} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
      
      {/* Footer */}
      <div className="text-center text-xs text-gray-400 pt-4">
        Target: $650K - $1M EBITDA | 10-15% Net Margin
      </div>
    </div>
  );
}