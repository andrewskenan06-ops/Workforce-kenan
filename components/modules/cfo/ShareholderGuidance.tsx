'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { 
  AreaChart, Area, BarChart, Bar, LineChart, Line, XAxis, YAxis, 
  CartesianGrid, Tooltip, ResponsiveContainer, Legend, ReferenceLine 
} from 'recharts';
import { 
  FileText, TrendingUp, Target, AlertTriangle, CheckCircle, 
  Download, Edit2, Save, PieChart, DollarSign, Users, Truck,
  Calendar, ArrowUpRight, ArrowDownRight, Printer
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

const formatDate = (date: string) => new Date(date).toLocaleDateString('en-US', { 
  month: 'long', day: 'numeric', year: 'numeric' 
});

// Default guidance content
const DEFAULT_GUIDANCE = {
  executiveSummary: `Cummin Landscape Supply continues to execute on our growth strategy while maintaining focus on operational efficiency and margin improvement. Despite seasonal fluctuations and market headwinds, we remain confident in our ability to achieve our financial targets through disciplined pricing, cost management, and strategic investments in our delivery infrastructure.`,
  
  financialOutlook: `We expect full-year revenue to reach $6.5-7.0M with gross margins in the 48-52% range. Our target net margin of 10-15% reflects ongoing investments in fleet maintenance and employee development. Q1 typically represents our lowest revenue period due to seasonality, with peak performance expected in Q2-Q3.`,
  
  strategicInitiatives: `Key initiatives for the current period include:
• Implementing dynamic pricing across all product categories to improve margins
• Expanding delivery capacity to serve growing customer demand
• Reducing trucking costs through route optimization and fuel efficiency programs
• Investing in employee training to improve productivity and retention
• Developing bulk/wholesale relationships to stabilize revenue`,
  
  riskFactors: `Principal risks include:
• Weather-related demand fluctuations affecting seasonal revenue
• Fuel price volatility impacting delivery costs
• Labor market conditions affecting hiring and wages
• Raw material cost increases from suppliers
• Competitive pricing pressure from big-box retailers`,
  
  keyAssumptions: `Our projections assume:
• No significant weather disruptions during peak season
• Stable fuel prices within 10% of current levels
• Successful implementation of 5% average price increase
• Continued customer demand growth of 8-12% YoY
• Operating expense growth held to 3-5%`,
};

export default function ShareholderGuidance() {
  const [loading, setLoading] = useState(true);
  const [financialData, setFinancialData] = useState<any>(null);
  const [monthlyData, setMonthlyData] = useState<any[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [guidance, setGuidance] = useState(DEFAULT_GUIDANCE);
  const [savedGuidance, setSavedGuidance] = useState(DEFAULT_GUIDANCE);
  
  // Projection settings
  const [projectionMonths, setProjectionMonths] = useState(6);
  const [revenueGrowth, setRevenueGrowth] = useState(10);
  const [marginTarget, setMarginTarget] = useState(12);

  // Fetch financial data
  useEffect(() => {
    const fetchData = async () => {
      try {
        // Get YTD data
        const ytdParams = new URLSearchParams({
          startDate: `${new Date().getFullYear()}-01-01`,
          endDate: new Date().toISOString().split('T')[0],
          includeMonthly: 'true',
        });
        const response = await fetch(`/api/metrics/pnl?${ytdParams}`);
        const data = await response.json();
        setFinancialData(data);
        setMonthlyData(data.monthlyTrend || []);
      } catch (err) {
        console.error('Failed to fetch data:', err);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, []);

  // Calculate projections
  const projections = useMemo(() => {
    if (!monthlyData.length) return [];
    
    // Get average monthly revenue from last 3 months
    const recentMonths = monthlyData.slice(-3);
    const avgRevenue = recentMonths.reduce((sum, m) => sum + (m.revenue || 0), 0) / recentMonths.length;
    const avgMargin = recentMonths.reduce((sum, m) => sum + (m.grossMargin || 0), 0) / recentMonths.length;
    
    const projectedMonths = [];
    const lastMonth = monthlyData[monthlyData.length - 1];
    const lastDate = new Date(lastMonth?.month || new Date());
    
    for (let i = 1; i <= projectionMonths; i++) {
      const date = new Date(lastDate);
      date.setMonth(date.getMonth() + i);
      
      // Apply seasonality (simplified - peak in spring/summer)
      const monthNum = date.getMonth();
      const seasonalFactor = monthNum >= 2 && monthNum <= 7 ? 1.2 : 0.85;
      
      const projectedRevenue = avgRevenue * (1 + revenueGrowth / 100) * seasonalFactor;
      const projectedGrossProfit = projectedRevenue * (avgMargin / 100);
      const projectedNetIncome = projectedRevenue * (marginTarget / 100);
      
      projectedMonths.push({
        month: date.toISOString(),
        revenue: projectedRevenue,
        grossProfit: projectedGrossProfit,
        netIncome: projectedNetIncome,
        netMargin: marginTarget,
        isProjection: true,
      });
    }
    
    return projectedMonths;
  }, [monthlyData, projectionMonths, revenueGrowth, marginTarget]);

  // Combined actual + projected data
  const combinedData = useMemo(() => {
    const actual = monthlyData.map(m => ({
      ...m,
      month: new Date(m.month).toLocaleDateString('en-US', { month: 'short', year: '2-digit' }),
      isProjection: false,
    }));
    const projected = projections.map(m => ({
      ...m,
      month: new Date(m.month).toLocaleDateString('en-US', { month: 'short', year: '2-digit' }),
    }));
    return [...actual, ...projected];
  }, [monthlyData, projections]);

  // Calculate YTD metrics
  const ytdMetrics = useMemo(() => {
    if (!financialData?.summary) return null;
    const { summary } = financialData;
    
    // Calculate YoY comparison (simplified - would need prior year data)
    return {
      revenue: summary.revenue,
      grossProfit: summary.grossProfit,
      grossMargin: summary.grossMargin,
      netIncome: summary.netIncome,
      netMargin: summary.netMargin,
      operatingExpenses: summary.operatingExpenses,
    };
  }, [financialData]);

  // Full year projection
  const fullYearProjection = useMemo(() => {
    if (!ytdMetrics || !projections.length) return null;
    
    const projectedRevenue = projections.reduce((sum, m) => sum + m.revenue, 0);
    const projectedNetIncome = projections.reduce((sum, m) => sum + m.netIncome, 0);
    
    return {
      revenue: ytdMetrics.revenue + projectedRevenue,
      netIncome: ytdMetrics.netIncome + projectedNetIncome,
      netMargin: (ytdMetrics.netIncome + projectedNetIncome) / (ytdMetrics.revenue + projectedRevenue) * 100,
    };
  }, [ytdMetrics, projections]);

  // Save guidance
  const saveGuidance = (section: string) => {
    setSavedGuidance({ ...savedGuidance, [section]: guidance[section as keyof typeof guidance] });
    setEditing(null);
    // In production, save to database
  };

  // Print/Export
  const handlePrint = () => {
    window.print();
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600" />
      </div>
    );
  }

  return (
    <div className="space-y-8 pb-8 print:space-y-4">
      {/* Header */}
      <div className="flex justify-between items-start print:hidden">
        <div>
          <h1 className="text-3xl font-bold text-gray-900">Shareholder Guidance</h1>
          <p className="text-gray-500 mt-1">Financial outlook and strategic initiatives</p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={handlePrint}
            className="bg-gray-100 hover:bg-gray-200 text-gray-700 px-4 py-2 rounded-lg flex items-center gap-2"
          >
            <Printer size={18} /> Print Report
          </button>
          <button className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg flex items-center gap-2">
            <Download size={18} /> Export PDF
          </button>
        </div>
      </div>

      {/* Print Header */}
      <div className="hidden print:block text-center mb-8">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/images/logo-color.png" alt="Cummin Landscape Supply" className="h-12 mx-auto mb-2 object-contain" />
        <h2 className="text-xl text-gray-600">Shareholder Guidance Report</h2>
        <p className="text-sm text-gray-500">{formatDate(new Date().toISOString())}</p>
      </div>

      {/* Key Metrics Summary */}
      {ytdMetrics && (
        <div className="bg-gradient-to-r from-blue-600 to-indigo-700 rounded-xl p-6 text-white print:bg-gray-100 print:text-gray-900">
          <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
            <PieChart size={20} /> Year-to-Date Performance
          </h2>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
            <div>
              <p className="text-blue-100 print:text-gray-500 text-sm">Revenue</p>
              <p className="text-3xl font-bold">{formatCurrency(ytdMetrics.revenue)}</p>
            </div>
            <div>
              <p className="text-blue-100 print:text-gray-500 text-sm">Gross Margin</p>
              <p className="text-3xl font-bold">{formatPercent(ytdMetrics.grossMargin)}</p>
            </div>
            <div>
              <p className="text-blue-100 print:text-gray-500 text-sm">Net Income</p>
              <p className={`text-3xl font-bold ${ytdMetrics.netIncome < 0 ? 'text-red-300' : ''}`}>
                {formatCurrency(ytdMetrics.netIncome)}
              </p>
            </div>
            <div>
              <p className="text-blue-100 print:text-gray-500 text-sm">Net Margin</p>
              <p className={`text-3xl font-bold ${ytdMetrics.netMargin < 10 ? 'text-amber-300' : ''}`}>
                {formatPercent(ytdMetrics.netMargin)}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Full Year Projection Banner */}
      {fullYearProjection && (
        <div className="bg-green-50 border border-green-200 rounded-xl p-4 flex justify-between items-center print:bg-gray-50">
          <div>
            <h3 className="font-semibold text-green-800 flex items-center gap-2">
              <Target size={18} /> Full Year Projection
            </h3>
            <p className="text-sm text-green-600">Based on {projectionMonths}-month forward projection</p>
          </div>
          <div className="flex gap-8 text-right">
            <div>
              <p className="text-sm text-gray-500">Projected Revenue</p>
              <p className="text-xl font-bold text-gray-900">{formatCurrency(fullYearProjection.revenue)}</p>
            </div>
            <div>
              <p className="text-sm text-gray-500">Projected Net Income</p>
              <p className="text-xl font-bold text-green-600">{formatCurrency(fullYearProjection.netIncome)}</p>
            </div>
            <div>
              <p className="text-sm text-gray-500">Projected Net Margin</p>
              <p className="text-xl font-bold text-green-600">{formatPercent(fullYearProjection.netMargin)}</p>
            </div>
          </div>
        </div>
      )}

      {/* Executive Summary */}
      <section className="bg-white rounded-xl border border-gray-200 p-6 print:border-0 print:p-0">
        <div className="flex justify-between items-start mb-4">
          <h2 className="text-xl font-bold text-gray-900 flex items-center gap-2">
            <FileText size={20} className="text-blue-600" /> Executive Summary
          </h2>
          {editing !== 'executiveSummary' ? (
            <button 
              onClick={() => setEditing('executiveSummary')}
              className="text-gray-400 hover:text-blue-600 print:hidden"
            >
              <Edit2 size={18} />
            </button>
          ) : (
            <button 
              onClick={() => saveGuidance('executiveSummary')}
              className="text-green-600 hover:text-green-700 print:hidden"
            >
              <Save size={18} />
            </button>
          )}
        </div>
        {editing === 'executiveSummary' ? (
          <textarea
            value={guidance.executiveSummary}
            onChange={(e) => setGuidance({ ...guidance, executiveSummary: e.target.value })}
            className="w-full h-32 p-3 border rounded-lg text-gray-700"
          />
        ) : (
          <p className="text-gray-700 leading-relaxed">{savedGuidance.executiveSummary}</p>
        )}
      </section>

      {/* Financial Outlook with Chart */}
      <section className="bg-white rounded-xl border border-gray-200 p-6 print:border-0 print:p-0">
        <div className="flex justify-between items-start mb-4">
          <h2 className="text-xl font-bold text-gray-900 flex items-center gap-2">
            <TrendingUp size={20} className="text-green-600" /> Financial Outlook
          </h2>
          {editing !== 'financialOutlook' ? (
            <button 
              onClick={() => setEditing('financialOutlook')}
              className="text-gray-400 hover:text-blue-600 print:hidden"
            >
              <Edit2 size={18} />
            </button>
          ) : (
            <button 
              onClick={() => saveGuidance('financialOutlook')}
              className="text-green-600 hover:text-green-700 print:hidden"
            >
              <Save size={18} />
            </button>
          )}
        </div>
        
        {editing === 'financialOutlook' ? (
          <textarea
            value={guidance.financialOutlook}
            onChange={(e) => setGuidance({ ...guidance, financialOutlook: e.target.value })}
            className="w-full h-32 p-3 border rounded-lg text-gray-700 mb-4"
          />
        ) : (
          <p className="text-gray-700 leading-relaxed mb-6">{savedGuidance.financialOutlook}</p>
        )}

        {/* Projection Controls */}
        <div className="flex gap-6 mb-4 p-4 bg-gray-50 rounded-lg print:hidden">
          <div>
            <label className="text-sm text-gray-500">Projection Period</label>
            <select
              value={projectionMonths}
              onChange={(e) => setProjectionMonths(Number(e.target.value))}
              className="block mt-1 border rounded px-3 py-1"
            >
              <option value={3}>3 Months</option>
              <option value={6}>6 Months</option>
              <option value={12}>12 Months</option>
            </select>
          </div>
          <div>
            <label className="text-sm text-gray-500">Revenue Growth %</label>
            <input
              type="number"
              value={revenueGrowth}
              onChange={(e) => setRevenueGrowth(Number(e.target.value))}
              className="block mt-1 border rounded px-3 py-1 w-20"
            />
          </div>
          <div>
            <label className="text-sm text-gray-500">Target Net Margin %</label>
            <input
              type="number"
              value={marginTarget}
              onChange={(e) => setMarginTarget(Number(e.target.value))}
              className="block mt-1 border rounded px-3 py-1 w-20"
            />
          </div>
        </div>

        {/* Revenue & Projection Chart */}
        <div className="h-80">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={combinedData}>
              <defs>
                <linearGradient id="colorRevenue" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.3}/>
                  <stop offset="95%" stopColor="#3b82f6" stopOpacity={0}/>
                </linearGradient>
                <linearGradient id="colorProjection" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#10b981" stopOpacity={0.3}/>
                  <stop offset="95%" stopColor="#10b981" stopOpacity={0}/>
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
              <XAxis dataKey="month" tick={{ fontSize: 12 }} />
              <YAxis tickFormatter={formatCurrency} tick={{ fontSize: 12 }} />
              <Tooltip 
                formatter={(v: number) => formatCurrency(v)}
                labelFormatter={(label) => label}
              />
              <Legend />
              <Area 
                type="monotone" 
                dataKey="revenue" 
                stroke="#3b82f6" 
                fill="url(#colorRevenue)" 
                name="Revenue"
                strokeWidth={2}
              />
              <Area 
                type="monotone" 
                dataKey="netIncome" 
                stroke="#10b981" 
                fill="url(#colorProjection)" 
                name="Net Income"
                strokeWidth={2}
              />
              <ReferenceLine 
                y={0} 
                stroke="#ef4444" 
                strokeDasharray="3 3" 
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
        <p className="text-xs text-gray-400 mt-2 text-center">
          Shaded area after current month represents projected performance
        </p>
      </section>

      {/* Two Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 print:grid-cols-1">
        {/* Strategic Initiatives */}
        <section className="bg-white rounded-xl border border-gray-200 p-6 print:border-0 print:p-0">
          <div className="flex justify-between items-start mb-4">
            <h2 className="text-xl font-bold text-gray-900 flex items-center gap-2">
              <Target size={20} className="text-purple-600" /> Strategic Initiatives
            </h2>
            {editing !== 'strategicInitiatives' ? (
              <button 
                onClick={() => setEditing('strategicInitiatives')}
                className="text-gray-400 hover:text-blue-600 print:hidden"
              >
                <Edit2 size={18} />
              </button>
            ) : (
              <button 
                onClick={() => saveGuidance('strategicInitiatives')}
                className="text-green-600 hover:text-green-700 print:hidden"
              >
                <Save size={18} />
              </button>
            )}
          </div>
          {editing === 'strategicInitiatives' ? (
            <textarea
              value={guidance.strategicInitiatives}
              onChange={(e) => setGuidance({ ...guidance, strategicInitiatives: e.target.value })}
              className="w-full h-48 p-3 border rounded-lg text-gray-700"
            />
          ) : (
            <div className="text-gray-700 leading-relaxed whitespace-pre-line">
              {savedGuidance.strategicInitiatives}
            </div>
          )}
        </section>

        {/* Risk Factors */}
        <section className="bg-white rounded-xl border border-gray-200 p-6 print:border-0 print:p-0">
          <div className="flex justify-between items-start mb-4">
            <h2 className="text-xl font-bold text-gray-900 flex items-center gap-2">
              <AlertTriangle size={20} className="text-amber-600" /> Risk Factors
            </h2>
            {editing !== 'riskFactors' ? (
              <button 
                onClick={() => setEditing('riskFactors')}
                className="text-gray-400 hover:text-blue-600 print:hidden"
              >
                <Edit2 size={18} />
              </button>
            ) : (
              <button 
                onClick={() => saveGuidance('riskFactors')}
                className="text-green-600 hover:text-green-700 print:hidden"
              >
                <Save size={18} />
              </button>
            )}
          </div>
          {editing === 'riskFactors' ? (
            <textarea
              value={guidance.riskFactors}
              onChange={(e) => setGuidance({ ...guidance, riskFactors: e.target.value })}
              className="w-full h-48 p-3 border rounded-lg text-gray-700"
            />
          ) : (
            <div className="text-gray-700 leading-relaxed whitespace-pre-line">
              {savedGuidance.riskFactors}
            </div>
          )}
        </section>
      </div>

      {/* Key Assumptions */}
      <section className="bg-white rounded-xl border border-gray-200 p-6 print:border-0 print:p-0">
        <div className="flex justify-between items-start mb-4">
          <h2 className="text-xl font-bold text-gray-900 flex items-center gap-2">
            <CheckCircle size={20} className="text-green-600" /> Key Assumptions
          </h2>
          {editing !== 'keyAssumptions' ? (
            <button 
              onClick={() => setEditing('keyAssumptions')}
              className="text-gray-400 hover:text-blue-600 print:hidden"
            >
              <Edit2 size={18} />
            </button>
          ) : (
            <button 
              onClick={() => saveGuidance('keyAssumptions')}
              className="text-green-600 hover:text-green-700 print:hidden"
            >
              <Save size={18} />
            </button>
          )}
        </div>
        {editing === 'keyAssumptions' ? (
          <textarea
            value={guidance.keyAssumptions}
            onChange={(e) => setGuidance({ ...guidance, keyAssumptions: e.target.value })}
            className="w-full h-32 p-3 border rounded-lg text-gray-700"
          />
        ) : (
          <div className="text-gray-700 leading-relaxed whitespace-pre-line">
            {savedGuidance.keyAssumptions}
          </div>
        )}
      </section>

      {/* Bonus Target Progress */}
      {ytdMetrics && (
        <section className="bg-gradient-to-r from-amber-50 to-yellow-50 rounded-xl border border-amber-200 p-6 print:bg-gray-50">
          <h2 className="text-xl font-bold text-gray-900 mb-4 flex items-center gap-2">
            <DollarSign size={20} className="text-amber-600" /> Bonus Target Progress
          </h2>
          <div className="grid grid-cols-4 gap-4">
            {[
              { threshold: 10, label: 'Minimum', bonus: '5%' },
              { threshold: 12, label: 'Target', bonus: '10%' },
              { threshold: 14, label: 'Stretch', bonus: '15%' },
              { threshold: 16, label: 'Excellence', bonus: '20%' },
            ].map((tier, idx) => {
              const achieved = ytdMetrics.netMargin >= tier.threshold;
              const projected = fullYearProjection && fullYearProjection.netMargin >= tier.threshold;
              return (
                <div 
                  key={idx} 
                  className={`rounded-lg p-4 border-2 ${
                    achieved ? 'border-green-400 bg-green-50' : 
                    projected ? 'border-blue-300 bg-blue-50' :
                    'border-gray-200 bg-white opacity-60'
                  }`}
                >
                  <div className="flex justify-between items-start">
                    <div>
                      <p className="text-sm text-gray-500">{tier.label}</p>
                      <p className="text-lg font-bold">{tier.threshold}% NM</p>
                    </div>
                    {achieved && <span className="text-green-600 text-xl">✓</span>}
                    {!achieved && projected && <span className="text-blue-500 text-sm">Projected</span>}
                  </div>
                  <p className={`text-2xl font-bold mt-2 ${
                    achieved ? 'text-green-600' : 
                    projected ? 'text-blue-600' : 
                    'text-gray-400'
                  }`}>{tier.bonus} Bonus</p>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Footer */}
      <footer className="text-center text-sm text-gray-400 pt-4 border-t print:mt-8">
        <p>Cummin Landscape Supply • Confidential Shareholder Information</p>
        <p>Generated {formatDate(new Date().toISOString())}</p>
        <p className="mt-2 text-xs">
          Forward-looking statements contained herein are based on current expectations and assumptions. 
          Actual results may differ materially due to various factors including those identified in Risk Factors.
        </p>
      </footer>
    </div>
  );
}