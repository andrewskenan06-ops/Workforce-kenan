'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  BarChart, Bar, LineChart, Line, PieChart, Pie, Cell,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer
} from 'recharts';
import {
  TrendingUp, TrendingDown, Users, ShoppingCart, Package,
  DollarSign, Percent, Truck, Store, Globe, UserCheck,
  ArrowUpRight, ArrowDownRight, Minus, RefreshCw
} from 'lucide-react';

// Brand colors
const COLORS = {
  primary: '#0082CA',    // Crisp Blue
  success: '#00CE7C',    // Vivid Green
  navy: '#023F62',       // Navy
  warning: '#F59E0B',
  danger: '#EF4444',
  gray: '#6B7280',
  lightGray: '#E5E7EB'
};

const CHART_COLORS = [COLORS.primary, COLORS.success, COLORS.navy, COLORS.warning, '#8B5CF6', '#EC4899'];

// Types
interface SummaryData {
  totalRevenue: number;
  totalProfit: number;
  totalCost: number;
  grossMarginPercent: number;
  transactionCount: number;
  customerCount: number;
  totalUnits: number;
  avgOrderValue: number;
  avgUnitsPerOrder: number;
}

interface ComparisonData {
  current: any;
  previous: any;
  change: number;
  changePercent: number;
}

// Utility functions
const formatCurrency = (value: number) => 
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(value);

const formatNumber = (value: number) => 
  new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(value);

const formatPercent = (value: number) => 
  `${value.toFixed(1)}%`;

const formatMonth = (dateStr: string) => {
  if (!dateStr) return '';
  const date = new Date(dateStr);
  // Use UTC to prevent timezone-based day-shift that moves Jan 1 → Dec 31
  return date.toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' });
};

// Period options
const PERIODS = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'wtd', label: 'Week to Date' },
  { value: 'mtd', label: 'Month to Date' },
  { value: 'qtd', label: 'Quarter to Date' },
  { value: 'ytd', label: 'Year to Date' },
  { value: 'last7', label: 'Last 7 Days' },
  { value: 'last30', label: 'Last 30 Days' },
  { value: 'last90', label: 'Last 90 Days' },
  { value: 'last12months', label: 'Last 12 Months' },
  { value: 'lastYear', label: 'Last Year' },
  { value: 'full', label: 'Full Year' }
];

const currentYear = new Date().getFullYear();
const COMPARE_YEARS = [
  { value: '', label: 'No Comparison' },
  { value: String(currentYear - 1), label: `vs ${currentYear - 1}` },
  { value: String(currentYear - 2), label: `vs ${currentYear - 2}` },
  { value: String(currentYear - 3), label: `vs ${currentYear - 3}` },
  { value: String(currentYear - 4), label: `vs ${currentYear - 4}` },
];

// Tab definitions
const TABS = [
  { id: 'summary', label: 'Summary', icon: DollarSign },
  { id: 'trends', label: 'Trends', icon: TrendingUp },
  { id: 'products', label: 'Products', icon: Package },
  { id: 'customers', label: 'Customers', icon: Users },
  { id: 'channels', label: 'Channels', icon: Globe }
];

// ============ COMPONENTS ============

function MetricCard({ 
  title, 
  value, 
  format = 'currency', 
  comparison,
  icon: Icon,
  color = COLORS.primary 
}: {
  title: string;
  value: number;
  format?: 'currency' | 'number' | 'percent';
  comparison?: ComparisonData;
  icon?: any;
  color?: string;
}) {
  const formattedValue = format === 'currency' ? formatCurrency(value) 
    : format === 'percent' ? formatPercent(value) 
    : formatNumber(value);
  
  const changeColor = comparison 
    ? comparison.changePercent > 0 ? COLORS.success 
    : comparison.changePercent < 0 ? COLORS.danger 
    : COLORS.gray
    : COLORS.gray;

  return (
    <div className="bg-white rounded-xl p-6 shadow-sm border border-gray-100 hover:shadow-md transition-shadow">
      <div className="flex justify-between items-start mb-2">
        <span className="text-sm font-medium text-gray-500">{title}</span>
        {Icon && <Icon className="w-5 h-5" style={{ color }} />}
      </div>
      <div className="text-2xl font-bold text-gray-900 mb-1">{formattedValue}</div>
      {comparison && (
        <div className="flex items-center gap-1 text-sm" style={{ color: changeColor }}>
          {comparison.changePercent > 0 ? <ArrowUpRight className="w-4 h-4" /> 
           : comparison.changePercent < 0 ? <ArrowDownRight className="w-4 h-4" /> 
           : <Minus className="w-4 h-4" />}
          <span>{Math.abs(comparison.changePercent).toFixed(1)}%</span>
          <span className="text-gray-400 ml-1">
            ({format === 'currency' ? formatCurrency(comparison.previous) : formatNumber(comparison.previous)})
          </span>
        </div>
      )}
    </div>
  );
}

function DataTable({ 
  data, 
  columns, 
  comparison 
}: { 
  data: any[]; 
  columns: { key: string; label: string; format?: 'currency' | 'number' | 'percent' }[];
  comparison?: any[];
}) {
  const getComparisonValue = (key: string, currentVal: number, rowIndex: number) => {
    if (!comparison || !comparison[rowIndex]) return null;
    const prevVal = comparison[rowIndex][key];
    if (typeof prevVal !== 'number') return null;
    const change = currentVal - prevVal;
    const changePercent = prevVal > 0 ? (change / prevVal) * 100 : 0;
    return { change, changePercent };
  };

  const formatValue = (value: any, format?: string) => {
    if (typeof value !== 'number') return value;
    if (format === 'currency') return formatCurrency(value);
    if (format === 'percent') return formatPercent(value);
    return formatNumber(value);
  };

  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead>
          <tr className="border-b border-gray-200">
            {columns.map(col => (
              <th key={col.key} className="text-left py-3 px-4 text-sm font-semibold text-gray-600">
                {col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.map((row, idx) => (
            <tr key={idx} className="border-b border-gray-100 hover:bg-gray-50">
              {columns.map(col => {
                const value = row[col.key];
                const comp = typeof value === 'number' ? getComparisonValue(col.key, value, idx) : null;
                return (
                  <td key={col.key} className="py-3 px-4">
                    <div className="text-sm font-medium text-gray-900">
                      {formatValue(value, col.format)}
                    </div>
                    {comp && (
                      <div 
                        className="text-xs flex items-center gap-1"
                        style={{ color: comp.changePercent > 0 ? COLORS.success : comp.changePercent < 0 ? COLORS.danger : COLORS.gray }}
                      >
                        {comp.changePercent > 0 ? '↑' : comp.changePercent < 0 ? '↓' : '−'}
                        {Math.abs(comp.changePercent).toFixed(1)}%
                      </div>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ============ TAB CONTENT COMPONENTS ============

function SummaryTab({ data, comparison }: { data: SummaryData; comparison?: SummaryData }) {
  const getComparison = (key: keyof SummaryData) => {
    if (!comparison) return undefined;
    const current = data[key];
    const previous = comparison[key];
    return {
      current,
      previous,
      change: current - previous,
      changePercent: previous > 0 ? ((current - previous) / previous) * 100 : 0
    };
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard 
          title="Total Revenue" 
          value={data.totalRevenue} 
          icon={DollarSign}
          color={COLORS.primary}
          comparison={getComparison('totalRevenue')} 
        />
        <MetricCard 
          title="Gross Profit" 
          value={data.totalProfit}
          icon={TrendingUp}
          color={COLORS.success}
          comparison={getComparison('totalProfit')} 
        />
        <MetricCard 
          title="Gross Margin" 
          value={data.grossMarginPercent} 
          format="percent"
          icon={Percent}
          color={COLORS.navy}
          comparison={getComparison('grossMarginPercent')} 
        />
        <MetricCard 
          title="Avg Order Value" 
          value={data.avgOrderValue}
          icon={ShoppingCart}
          color={COLORS.warning}
          comparison={getComparison('avgOrderValue')} 
        />
      </div>
      
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard 
          title="Transactions" 
          value={data.transactionCount} 
          format="number"
          icon={ShoppingCart}
          comparison={getComparison('transactionCount')} 
        />
        <MetricCard 
          title="Customers" 
          value={data.customerCount} 
          format="number"
          icon={Users}
          comparison={getComparison('customerCount')} 
        />
        <MetricCard 
          title="Units Sold" 
          value={data.totalUnits} 
          format="number"
          icon={Package}
          comparison={getComparison('totalUnits')} 
        />
        <MetricCard 
          title="Avg Units/Order" 
          value={data.avgUnitsPerOrder} 
          format="number"
          icon={Package}
          comparison={getComparison('avgUnitsPerOrder')} 
        />
      </div>
    </div>
  );
}

function TrendsTab({ data, comparison }: { data: any[]; comparison?: any[] }) {
  return (
    <div className="space-y-6">
      <div className="bg-white rounded-xl p-6 shadow-sm border border-gray-100">
        <h3 className="text-lg font-semibold text-gray-900 mb-4">Revenue & Profit Trend</h3>
        <ResponsiveContainer width="100%" height={350}>
          <LineChart data={data}>
            <CartesianGrid strokeDasharray="3 3" stroke={COLORS.lightGray} />
            <XAxis 
              dataKey="period" 
              tickFormatter={formatMonth}
              tick={{ fill: COLORS.gray, fontSize: 12 }}
            />
            <YAxis 
              tickFormatter={(v) => `$${(v / 1000).toFixed(0)}K`}
              tick={{ fill: COLORS.gray, fontSize: 12 }}
            />
            <Tooltip 
              formatter={(value: number) => formatCurrency(value)}
              labelFormatter={formatMonth}
            />
            <Legend />
            <Line 
              type="monotone" 
              dataKey="revenue" 
              name="Revenue" 
              stroke={COLORS.primary} 
              strokeWidth={2}
              dot={{ fill: COLORS.primary }}
            />
            <Line 
              type="monotone" 
              dataKey="profit" 
              name="Profit" 
              stroke={COLORS.success} 
              strokeWidth={2}
              dot={{ fill: COLORS.success }}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
      
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl p-6 shadow-sm border border-gray-100">
          <h3 className="text-lg font-semibold text-gray-900 mb-4">Transactions & Customers</h3>
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={data}>
              <CartesianGrid strokeDasharray="3 3" stroke={COLORS.lightGray} />
              <XAxis dataKey="period" tickFormatter={formatMonth} tick={{ fontSize: 12 }} />
              <YAxis tick={{ fontSize: 12 }} />
              <Tooltip labelFormatter={formatMonth} />
              <Legend />
              <Bar dataKey="transactions" name="Transactions" fill={COLORS.primary} />
              <Bar dataKey="customers" name="Customers" fill={COLORS.navy} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        
        <div className="bg-white rounded-xl p-6 shadow-sm border border-gray-100">
          <h3 className="text-lg font-semibold text-gray-900 mb-4">Gross Margin %</h3>
          <ResponsiveContainer width="100%" height={300}>
            <LineChart data={data}>
              <CartesianGrid strokeDasharray="3 3" stroke={COLORS.lightGray} />
              <XAxis dataKey="period" tickFormatter={formatMonth} tick={{ fontSize: 12 }} />
              <YAxis tickFormatter={(v) => `${v.toFixed(0)}%`} domain={[0, 60]} tick={{ fontSize: 12 }} />
              <Tooltip formatter={(v: number) => `${v.toFixed(1)}%`} labelFormatter={formatMonth} />
              <Line 
                type="monotone" 
                dataKey="marginPercent" 
                name="Margin %" 
                stroke={COLORS.success} 
                strokeWidth={2}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}

function ProductsTab({ products, categories, comparison }: { products: any[]; categories: any[]; comparison?: { products: any[]; categories: any[] } }) {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl p-6 shadow-sm border border-gray-100">
          <h3 className="text-lg font-semibold text-gray-900 mb-4">Revenue by Category</h3>
          <ResponsiveContainer width="100%" height={300}>
            <PieChart>
              <Pie
                data={categories}
                dataKey="revenue"
                nameKey="category"
                cx="50%"
                cy="50%"
                outerRadius={100}
                label={({ category, revenuePercent }) => `${category}: ${revenuePercent.toFixed(0)}%`}
              >
                {categories.map((_, idx) => (
                  <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                ))}
              </Pie>
              <Tooltip formatter={(value: number) => formatCurrency(value)} />
            </PieChart>
          </ResponsiveContainer>
        </div>
        
        <div className="bg-white rounded-xl p-6 shadow-sm border border-gray-100">
          <h3 className="text-lg font-semibold text-gray-900 mb-4">Category Performance</h3>
          <DataTable 
            data={categories}
            columns={[
              { key: 'category', label: 'Category' },
              { key: 'revenue', label: 'Revenue', format: 'currency' },
              { key: 'marginPercent', label: 'Margin', format: 'percent' },
              { key: 'revenuePercent', label: '% of Total', format: 'percent' }
            ]}
            comparison={comparison?.categories}
          />
        </div>
      </div>
      
      <div className="bg-white rounded-xl p-6 shadow-sm border border-gray-100">
        <h3 className="text-lg font-semibold text-gray-900 mb-4">Top Products</h3>
        <DataTable 
          data={products}
          columns={[
            { key: 'product', label: 'Product' },
            { key: 'category', label: 'Category' },
            { key: 'revenue', label: 'Revenue', format: 'currency' },
            { key: 'profit', label: 'Profit', format: 'currency' },
            { key: 'marginPercent', label: 'Margin', format: 'percent' },
            { key: 'units', label: 'Units', format: 'number' }
          ]}
          comparison={comparison?.products}
        />
      </div>
    </div>
  );
}

function CustomersTab({ customers, customerTypes, comparison }: { customers: any[]; customerTypes: any[]; comparison?: { customers: any[]; customerTypes: any[] } }) {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl p-6 shadow-sm border border-gray-100">
          <h3 className="text-lg font-semibold text-gray-900 mb-4">Pro vs DIY</h3>
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={customerTypes} layout="vertical">
              <CartesianGrid strokeDasharray="3 3" stroke={COLORS.lightGray} />
              <XAxis type="number" tickFormatter={(v) => `$${(v / 1000).toFixed(0)}K`} />
              <YAxis type="category" dataKey="customerType" width={120} tick={{ fontSize: 12 }} />
              <Tooltip formatter={(value: number) => formatCurrency(value)} />
              <Legend />
              <Bar dataKey="revenue" name="Revenue" fill={COLORS.primary} />
              <Bar dataKey="profit" name="Profit" fill={COLORS.success} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        
        <div className="bg-white rounded-xl p-6 shadow-sm border border-gray-100">
          <h3 className="text-lg font-semibold text-gray-900 mb-4">Customer Segment Metrics</h3>
          <DataTable 
            data={customerTypes}
            columns={[
              { key: 'customerType', label: 'Type' },
              { key: 'customers', label: 'Customers', format: 'number' },
              { key: 'revenue', label: 'Revenue', format: 'currency' },
              { key: 'avgOrderValue', label: 'AOV', format: 'currency' },
              { key: 'marginPercent', label: 'Margin', format: 'percent' }
            ]}
            comparison={comparison?.customerTypes}
          />
        </div>
      </div>
      
      <div className="bg-white rounded-xl p-6 shadow-sm border border-gray-100">
        <h3 className="text-lg font-semibold text-gray-900 mb-4">Top Customers</h3>
        <DataTable 
          data={customers}
          columns={[
            { key: 'customer', label: 'Customer' },
            { key: 'customerType', label: 'Type' },
            { key: 'transactions', label: 'Orders', format: 'number' },
            { key: 'revenue', label: 'Revenue', format: 'currency' },
            { key: 'profit', label: 'Profit', format: 'currency' },
            { key: 'avgOrderValue', label: 'AOV', format: 'currency' }
          ]}
          comparison={comparison?.customers}
        />
      </div>
    </div>
  );
}

function ChannelsTab({ channels, fulfillment, sources, comparison }: { 
  channels: any[]; 
  fulfillment: any[]; 
  sources: any[];
  comparison?: { channels: any[]; fulfillment: any[]; sources: any[] };
}) {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-white rounded-xl p-6 shadow-sm border border-gray-100">
          <h3 className="text-lg font-semibold text-gray-900 mb-4 flex items-center gap-2">
            <Globe className="w-5 h-5" /> Online vs Offline
          </h3>
          <DataTable 
            data={channels}
            columns={[
              { key: 'channel', label: 'Channel' },
              { key: 'revenue', label: 'Revenue', format: 'currency' },
              { key: 'revenuePercent', label: '% Total', format: 'percent' }
            ]}
            comparison={comparison?.channels}
          />
        </div>
        
        <div className="bg-white rounded-xl p-6 shadow-sm border border-gray-100">
          <h3 className="text-lg font-semibold text-gray-900 mb-4 flex items-center gap-2">
            <Truck className="w-5 h-5" /> Delivery vs Pick Up
          </h3>
          <DataTable 
            data={fulfillment}
            columns={[
              { key: 'fulfillmentType', label: 'Type' },
              { key: 'revenue', label: 'Revenue', format: 'currency' },
              { key: 'revenuePercent', label: '% Total', format: 'percent' }
            ]}
            comparison={comparison?.fulfillment}
          />
        </div>
        
        <div className="bg-white rounded-xl p-6 shadow-sm border border-gray-100">
          <h3 className="text-lg font-semibold text-gray-900 mb-4 flex items-center gap-2">
            <Store className="w-5 h-5" /> By Source
          </h3>
          <DataTable 
            data={sources}
            columns={[
              { key: 'source', label: 'Source' },
              { key: 'revenue', label: 'Revenue', format: 'currency' },
              { key: 'revenuePercent', label: '% Total', format: 'percent' }
            ]}
            comparison={comparison?.sources}
          />
        </div>
      </div>
      
      <div className="bg-white rounded-xl p-6 shadow-sm border border-gray-100">
        <h3 className="text-lg font-semibold text-gray-900 mb-4">Channel Revenue Comparison</h3>
        <ResponsiveContainer width="100%" height={300}>
          <BarChart data={[...channels, ...fulfillment]}>
            <CartesianGrid strokeDasharray="3 3" stroke={COLORS.lightGray} />
            <XAxis dataKey="channel" tick={{ fontSize: 12 }} />
            <YAxis tickFormatter={(v) => `$${(v / 1000).toFixed(0)}K`} tick={{ fontSize: 12 }} />
            <Tooltip formatter={(value: number) => formatCurrency(value)} />
            <Bar dataKey="revenue" name="Revenue" fill={COLORS.primary} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

// ============ MAIN DASHBOARD ============

export default function SalesDashboard() {
  const [activeTab, setActiveTab] = useState('summary');
  const [period, setPeriod] = useState('ytd');
  const [compareYear, setCompareYear] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  
  // Data state
  const [summary, setSummary] = useState<SummaryData | null>(null);
  const [summaryComparison, setSummaryComparison] = useState<SummaryData | null>(null);
  const [trends, setTrends] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [customerTypes, setCustomerTypes] = useState<any[]>([]);
  const [channels, setChannels] = useState<any[]>([]);
  const [fulfillment, setFulfillment] = useState<any[]>([]);
  const [sources, setSources] = useState<any[]>([]);
  
  // Comparison data
  const [comparisonData, setComparisonData] = useState<any>({});

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    
    try {
      const baseUrl = `/api/metrics/sales?period=${period}`;
      const compareParam = compareYear ? `&compareYear=${compareYear}` : '';
      
      // Fetch all views in parallel
      const [
        summaryRes, trendsRes, productsRes, categoriesRes,
        customersRes, customerTypeRes, channelsRes, fulfillmentRes, sourcesRes
      ] = await Promise.all([
        fetch(`${baseUrl}&view=summary${compareParam}`),
        fetch(`${baseUrl}&view=trends${compareParam}`),
        fetch(`${baseUrl}&view=products${compareParam}`),
        fetch(`${baseUrl}&view=categories${compareParam}`),
        fetch(`${baseUrl}&view=customers${compareParam}`),
        fetch(`${baseUrl}&view=customerTypes${compareParam}`),
        fetch(`${baseUrl}&view=channels${compareParam}`),
        fetch(`${baseUrl}&view=fulfillment${compareParam}`),
        fetch(`${baseUrl}&view=sources${compareParam}`)
      ]);
      
      const [
        summaryData, trendsData, productsData, categoriesData,
        customersData, customerTypeData, channelsData, fulfillmentData, sourcesData
       ] = await Promise.all([
        summaryRes.json(), trendsRes.json(), productsRes.json(), categoriesRes.json(),
        customersRes.json(), customerTypeRes.json(),
        channelsRes.json(), fulfillmentRes.json(), sourcesRes.json()
      ]);
      
      setSummary(summaryData.data);
      setSummaryComparison(summaryData.comparison);
      setTrends(trendsData.data || []);
      setProducts(productsData.data || []);
      setCategories(categoriesData.data || []);
      setCustomers(customersData.data || []);
      setCustomerTypes(customerTypeData.data || []);
      setChannels(channelsData.data || []);
      setFulfillment(fulfillmentData.data || []);
      setSources(sourcesData.data || []);
      
      // Store comparison data
      setComparisonData({
        products: productsData.comparison,
        categories: categoriesData.comparison,
        customers: (await customersData).comparison,
        customerTypes: customerTypeData.comparison,
        channels: channelsData.comparison,
        fulfillment: fulfillmentData.comparison,
        sources: sourcesData.comparison
      });
      
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch data');
    } finally {
      setLoading(false);
    }
  }, [period, compareYear]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <div className="bg-white border-b border-gray-200 sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="py-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <h1 className="text-2xl font-bold text-gray-900">Sales Analytics</h1>
              
              <div className="flex flex-wrap items-center gap-3">
                {/* Period Selector */}
                <select
                  value={period}
                  onChange={(e) => setPeriod(e.target.value)}
                  className="px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                >
                  {PERIODS.map(p => (
                    <option key={p.value} value={p.value}>{p.label}</option>
                  ))}
                </select>
                
                {/* Comparison Selector */}
                <select
                  value={compareYear}
                  onChange={(e) => setCompareYear(e.target.value)}
                  className="px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                >
                  {COMPARE_YEARS.map(y => (
                    <option key={y.value} value={y.value}>{y.label}</option>
                  ))}
                </select>
                
                {/* Refresh Button */}
                <button
                  onClick={fetchData}
                  disabled={loading}
                  className="p-2 text-gray-500 hover:text-gray-700 hover:bg-gray-100 rounded-lg transition-colors disabled:opacity-50"
                >
                  <RefreshCw className={`w-5 h-5 ${loading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>
            
            {/* Tabs */}
            <div className="flex gap-1 mt-4 overflow-x-auto pb-2">
              {TABS.map(tab => {
                const Icon = tab.icon;
                return (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                      activeTab === tab.id
                        ? 'bg-blue-100 text-blue-700'
                        : 'text-gray-600 hover:bg-gray-100'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
      
      {/* Content */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {error && (
          <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg mb-6">
            {error}
          </div>
        )}
        
        {loading ? (
          <div className="flex items-center justify-center h-64">
            <RefreshCw className="w-8 h-8 text-blue-500 animate-spin" />
          </div>
        ) : (
          <>
            {activeTab === 'summary' && summary && (
              <SummaryTab data={summary} comparison={summaryComparison || undefined} />
            )}
            
            {activeTab === 'trends' && (
              <TrendsTab data={trends} />
            )}
            
            {activeTab === 'products' && (
              <ProductsTab 
                products={products} 
                categories={categories}
                comparison={compareYear ? comparisonData : undefined}
              />
            )}
            
            {activeTab === 'customers' && (
              <CustomersTab 
                customers={customers} 
                customerTypes={customerTypes}
                comparison={compareYear ? comparisonData : undefined}
              />
            )}
            
            {activeTab === 'channels' && (
              <ChannelsTab 
                channels={channels}
                fulfillment={fulfillment}
                sources={sources}
                comparison={compareYear ? comparisonData : undefined}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}