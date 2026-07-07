'use client';

import { useEffect, useState } from 'react';
import { RefreshCw, TrendingUp, TrendingDown, Users, DollarSign, ShoppingCart, Package, Megaphone, Target, Zap } from 'lucide-react';
import {
  BarChart, Bar, Cell,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer
} from 'recharts';

// ============ HELPERS ============
function fmtCurrency(n: number) {
  if (n >= 1000000) return `$${(n / 1000000).toFixed(2)}M`;
  if (n >= 1000) return `$${(n / 1000).toFixed(1)}k`;
  return `$${n.toFixed(0)}`;
}

function fmtNum(n: number) {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return (n ?? 0).toFixed(0);
}

function pctChange(current: number, previous: number) {
  if (!previous || previous === 0) return 0;
  return ((current - previous) / previous) * 100;
}

function periodToDays(period: string): number {
  const now = new Date();
  switch (period) {
    case 'mtd': return now.getDate();
    case 'qtd': {
      const qStart = new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1);
      return Math.ceil((now.getTime() - qStart.getTime()) / 86400000);
    }
    case 'ytd': {
      const yStart = new Date(now.getFullYear(), 0, 1);
      return Math.ceil((now.getTime() - yStart.getTime()) / 86400000);
    }
    case 'last30': return 30;
    case 'last90': return 90;
    default: return 30;
  }
}

const PERIOD_OPTIONS = [
  { label: 'MTD', value: 'mtd' },
  { label: 'QTD', value: 'qtd' },
  { label: 'YTD', value: 'ytd' },
  { label: 'Last 30d', value: 'last30' },
  { label: 'Last 90d', value: 'last90' },
];

const PIE_COLORS = ['#1e3a5f', '#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899'];

// ============ KPI CARD ============
function KPICard({ title, value, previous, isCurrency = false, icon: Icon }: {
  title: string; value: number; previous?: number; isCurrency?: boolean; icon?: any;
}) {
  const change = previous !== undefined ? pctChange(value, previous) : 0;
  const display = isCurrency ? fmtCurrency(value) : fmtNum(value);
  const prevDisplay = isCurrency ? fmtCurrency(previous ?? 0) : fmtNum(previous ?? 0);

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4 hover:shadow-sm transition-shadow">
      <div className="flex items-start justify-between">
        <div className="flex-1">
          <p className="text-gray-500 text-xs font-medium uppercase tracking-wide flex items-center gap-1.5">
            {Icon && <Icon className="w-3.5 h-3.5" />}{title}
          </p>
          <p className="text-2xl font-bold text-cls-navy mt-1">{display}</p>
        </div>
        {previous !== undefined && change !== 0 && (
          <div className={`flex items-center gap-1 text-sm font-medium ${change > 0 ? 'text-emerald-600' : 'text-red-600'}`}>
            {change > 0 ? <TrendingUp className="w-4 h-4" /> : <TrendingDown className="w-4 h-4" />}
            {Math.abs(change).toFixed(1)}%
          </div>
        )}
      </div>
      {previous !== undefined && (
        <p className="text-gray-400 text-xs mt-1">vs {prevDisplay} prior year</p>
      )}
    </div>
  );
}

// ============ TOP CUSTOMERS TABLE ============
function TopCustomersTable({ data }: { data: any[] }) {
  const maxRevenue = data[0]?.revenue || 1;

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4">
      <h3 className="text-gray-700 font-semibold mb-4">Top Customers by Revenue</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200">
              <th className="text-left py-2 px-2 text-gray-500 font-medium text-xs">#</th>
              <th className="text-left py-2 px-2 text-gray-500 font-medium text-xs">Customer</th>
              <th className="text-left py-2 px-2 text-gray-500 font-medium text-xs">Type</th>
              <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Revenue</th>
              <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Orders</th>
              <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Avg Order</th>
              <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Margin</th>
              <th className="text-left py-2 px-2 text-gray-500 font-medium text-xs w-24">Share</th>
            </tr>
          </thead>
          <tbody>
            {data.map((row: any, i: number) => (
              <tr key={i} className="border-b border-gray-100 hover:bg-gray-50">
                <td className="py-2 px-2 text-gray-400 text-xs">{i + 1}</td>
                <td className="py-2 px-2 text-gray-900 font-medium max-w-[160px] truncate">{row.customer}</td>
                <td className="py-2 px-2">
                  <span className={`px-1.5 py-0.5 rounded text-xs font-medium ${row.type === 'Pro' ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-600'}`}>
                    {row.type}
                  </span>
                </td>
                <td className="text-right py-2 px-2 text-gray-900 font-medium">{fmtCurrency(row.revenue)}</td>
                <td className="text-right py-2 px-2 text-gray-600">{row.transactions}</td>
                <td className="text-right py-2 px-2 text-gray-600">{fmtCurrency(row.avgOrderValue)}</td>
                <td className={`text-right py-2 px-2 font-medium ${row.marginPercent >= 30 ? 'text-emerald-600' : row.marginPercent >= 15 ? 'text-yellow-600' : 'text-red-600'}`}>
                  {row.marginPercent.toFixed(1)}%
                </td>
                <td className="py-2 px-2">
                  <div className="h-2 bg-gray-100 rounded-full overflow-hidden w-20">
                    <div className="h-full bg-cls-navy rounded-full" style={{ width: `${(row.revenue / maxRevenue) * 100}%` }} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ============ TOP PRODUCTS TABLE ============
function TopProductsTable({ data }: { data: any[] }) {
  const maxRevenue = data[0]?.revenue || 1;

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4">
      <h3 className="text-gray-700 font-semibold mb-4">Top Products by Revenue</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200">
              <th className="text-left py-2 px-2 text-gray-500 font-medium text-xs">#</th>
              <th className="text-left py-2 px-2 text-gray-500 font-medium text-xs">Product</th>
              <th className="text-left py-2 px-2 text-gray-500 font-medium text-xs">Category</th>
              <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Revenue</th>
              <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Units</th>
              <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Orders</th>
              <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Margin</th>
              <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">% of Total</th>
            </tr>
          </thead>
          <tbody>
            {data.map((row: any, i: number) => (
              <tr key={i} className="border-b border-gray-100 hover:bg-gray-50">
                <td className="py-2 px-2 text-gray-400 text-xs">{i + 1}</td>
                <td className="py-2 px-2 text-gray-900 font-medium max-w-[180px] truncate">{row.product}</td>
                <td className="py-2 px-2 text-gray-500 text-xs">{row.category}</td>
                <td className="text-right py-2 px-2 text-gray-900 font-medium">{fmtCurrency(row.revenue)}</td>
                <td className="text-right py-2 px-2 text-gray-600">{Number(row.units).toFixed(0)}</td>
                <td className="text-right py-2 px-2 text-gray-600">{row.transactions}</td>
                <td className={`text-right py-2 px-2 font-medium ${row.marginPercent >= 30 ? 'text-emerald-600' : row.marginPercent >= 15 ? 'text-yellow-600' : 'text-red-600'}`}>
                  {row.marginPercent.toFixed(1)}%
                </td>
                <td className="text-right py-2 px-2">
                  <div className="flex items-center justify-end gap-2">
                    <div className="h-2 bg-gray-100 rounded-full overflow-hidden w-16">
                      <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${(row.revenue / maxRevenue) * 100}%` }} />
                    </div>
                    <span className="text-gray-500 text-xs w-8 text-right">{row.revenuePercent.toFixed(0)}%</span>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ============ CATEGORY CHART ============
function CategoryChart({ data }: { data: any[] }) {
  const chartData = data.slice(0, 8).map(d => ({
    name: d.category?.length > 20 ? d.category.substring(0, 18) + '…' : d.category,
    revenue: Math.round(d.revenue),
    margin: Math.round(d.marginPercent * 10) / 10,
  }));

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4">
      <h3 className="text-gray-600 text-sm font-medium mb-4">Revenue by Category</h3>
      <ResponsiveContainer width="100%" height={260}>
        <BarChart data={chartData} layout="vertical" margin={{ left: 8, right: 16 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" horizontal={false} />
          <XAxis type="number" tick={{ fill: '#6b7280', fontSize: 11 }} tickLine={false} axisLine={false}
            tickFormatter={v => `$${(v / 1000).toFixed(0)}k`} />
          <YAxis type="category" dataKey="name" tick={{ fill: '#6b7280', fontSize: 11 }} tickLine={false} axisLine={false} width={120} />
          <Tooltip contentStyle={{ backgroundColor: '#fff', border: '1px solid #e5e7eb', borderRadius: '8px', fontSize: '12px' }}
            formatter={(v: number) => [fmtCurrency(v), 'Revenue']} />
          <Bar dataKey="revenue" name="Revenue" fill="#1e3a5f" radius={[0, 4, 4, 0]}>
            {chartData.map((_, i) => <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

// ============ PRO VS DIY ============
function TypeBreakdown({ data }: { data: any[] }) {
  const totalRevenue = data.reduce((s, d) => s + d.revenue, 0);

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4">
      <h3 className="text-gray-700 font-semibold mb-4">Pro vs DIY Split</h3>
      <div className="space-y-4">
        {data.map((row: any) => {
          const share = totalRevenue > 0 ? (row.revenue / totalRevenue) * 100 : 0;
          const isPro = row.type === 'Pro';
          return (
            <div key={row.type}>
              <div className="flex items-center justify-between mb-1">
                <span className={`px-2 py-0.5 rounded text-xs font-medium ${isPro ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-600'}`}>
                  {row.type}
                </span>
                <span className="text-sm font-bold text-gray-800">{fmtCurrency(row.revenue)}</span>
              </div>
              <div className="h-3 bg-gray-100 rounded-full overflow-hidden">
                <div className="h-full rounded-full transition-all" style={{ width: `${share}%`, backgroundColor: isPro ? '#3b82f6' : '#94a3b8' }} />
              </div>
              <div className="flex justify-between text-xs text-gray-500 mt-1">
                <span>{row.customerCount.toLocaleString()} customers · {row.transactions.toLocaleString()} orders</span>
                <span>{share.toFixed(0)}% of revenue</span>
              </div>
              <div className="text-xs text-gray-500 mt-0.5">
                Avg order: {fmtCurrency(row.avgOrderValue)} · Margin: {row.marginPercent.toFixed(1)}%
              </div>
            </div>
          );
        })}
      </div>

      {/* Concentration risk */}
      {data.length > 0 && (
        <div className="mt-4 pt-4 border-t border-gray-200">
          <p className="text-xs text-gray-500">
            {data.find(d => d.type === 'Pro')
              ? `Pro customers drive ${((data.find(d => d.type === 'Pro')?.revenue / totalRevenue) * 100).toFixed(0)}% of revenue at higher avg order values.`
              : 'No Pro/DIY split data available.'}
          </p>
        </div>
      )}
    </div>
  );
}

// ============ MAIN PAGE ============
export default function CustomersPage() {
  const [period, setPeriod] = useState('ytd');
  const [activeTab, setActiveTab] = useState<'customers' | 'products' | 'categories'>('customers');
  const [loading, setLoading] = useState(true);

  const [summary, setSummary] = useState<any>(null);
  const [prevSummary, setPrevSummary] = useState<any>(null);
  const [customerTypes, setCustomerTypes] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [adSpend, setAdSpend] = useState<any>(null);

  const fetchAll = async () => {
    setLoading(true);
    try {
      const compareYear = new Date().getFullYear() - 1;
      const [summaryRes, typesRes, custRes, prodRes, catRes] = await Promise.all([
        fetch(`/api/metrics/sales?view=summary&period=${period}&compareYear=${compareYear}`),
        fetch(`/api/metrics/sales?view=customerTypes&period=${period}`),
        fetch(`/api/metrics/sales?view=customers&period=${period}&limit=50`),
        fetch(`/api/metrics/sales?view=products&period=${period}&limit=50`),
        fetch(`/api/metrics/sales?view=categories&period=${period}`),
      ]);

      const [summaryData, typesData, custData, prodData, catData] = await Promise.all([
        summaryRes.json(), typesRes.json(), custRes.json(), prodRes.json(), catRes.json(),
      ]);

      if (summaryData.success) {
        setSummary(summaryData.data);
        setPrevSummary(summaryData.comparison);
      }
      if (typesData.success) setCustomerTypes(typesData.data);
      if (custData.success) setCustomers(custData.data);
      if (prodData.success) setProducts(prodData.data);
      if (catData.success) setCategories(catData.data);
    } finally {
      setLoading(false);
    }

    // Marketing data is non-critical — fetch separately so failures don't break the page
    try {
      const days = periodToDays(period);
      const adsRes = await fetch(`/api/metrics/marketing?days=${days}`);
      const adsData = await adsRes.json();
      if (!adsData.error) setAdSpend(adsData);
    } catch {
      // leave adSpend as previous value
    }
  };

  useEffect(() => { fetchAll(); }, [period]);

  if (loading && !summary) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="flex items-center gap-3 text-gray-500">
          <RefreshCw className="w-5 h-5 animate-spin" />
          <span>Loading customer data...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-cls-navy">Customer Analytics</h1>
          <p className="text-gray-600">Top customers, products, and category performance</p>
        </div>
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-1 bg-gray-100 rounded-lg p-1">
            {PERIOD_OPTIONS.map((opt) => (
              <button key={opt.value} onClick={() => setPeriod(opt.value)}
                className={`px-3 py-1.5 text-sm rounded-md transition-colors ${period === opt.value ? 'bg-cls-navy text-white' : 'text-gray-600 hover:text-gray-900'}`}>
                {opt.label}
              </button>
            ))}
          </div>
          <button onClick={fetchAll} className="p-2 text-gray-500 hover:text-gray-700" disabled={loading}>
            <RefreshCw className={`w-5 h-5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      {summary && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <KPICard title="Unique Customers" value={summary.customerCount} previous={prevSummary?.customerCount} icon={Users} />
          <KPICard title="Total Revenue" value={summary.totalRevenue} previous={prevSummary?.totalRevenue} isCurrency icon={DollarSign} />
          <KPICard title="Avg Order Value" value={summary.avgOrderValue} previous={prevSummary?.avgOrderValue} isCurrency icon={ShoppingCart} />
          <KPICard title="Total Orders" value={summary.transactionCount} previous={prevSummary?.transactionCount} icon={Package} />
        </div>
      )}

      {/* Ad Spend KPIs */}
      {adSpend && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {/* Total Ad Spend */}
          <div className="bg-white border border-gray-200 rounded-lg p-4 hover:shadow-sm transition-shadow">
            <p className="text-gray-500 text-xs font-medium uppercase tracking-wide flex items-center gap-1.5">
              <Megaphone className="w-3.5 h-3.5" />Total Ad Spend
            </p>
            <p className="text-2xl font-bold text-cls-navy mt-1">{fmtCurrency(adSpend.summary?.totalSpend ?? 0)}</p>
            {adSpend.previousPeriod?.totalSpend > 0 && (
              <p className="text-gray-400 text-xs mt-1">vs {fmtCurrency(adSpend.previousPeriod.totalSpend)} prior period</p>
            )}
          </div>
          {/* Blended ROAS */}
          <div className="bg-white border border-gray-200 rounded-lg p-4 hover:shadow-sm transition-shadow">
            <p className="text-gray-500 text-xs font-medium uppercase tracking-wide flex items-center gap-1.5">
              <Target className="w-3.5 h-3.5" />Blended ROAS
            </p>
            <p className="text-2xl font-bold text-cls-navy mt-1">{(adSpend.summary?.blendedRoas ?? 0).toFixed(2)}x</p>
            <p className="text-gray-400 text-xs mt-1">ad-attributed rev / spend</p>
          </div>
          {/* Ad Spend as % of Sales */}
          <div className="bg-white border border-gray-200 rounded-lg p-4 hover:shadow-sm transition-shadow">
            <p className="text-gray-500 text-xs font-medium uppercase tracking-wide flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5" />Spend / Revenue
            </p>
            <p className="text-2xl font-bold text-cls-navy mt-1">
              {summary?.totalRevenue > 0
                ? `${((adSpend.summary?.totalSpend ?? 0) / summary.totalRevenue * 100).toFixed(1)}%`
                : '—'}
            </p>
            <p className="text-gray-400 text-xs mt-1">ad spend as % of net sales</p>
          </div>
          {/* Cost Per Order */}
          <div className="bg-white border border-gray-200 rounded-lg p-4 hover:shadow-sm transition-shadow">
            <p className="text-gray-500 text-xs font-medium uppercase tracking-wide flex items-center gap-1.5">
              <DollarSign className="w-3.5 h-3.5" />Cost Per Order
            </p>
            <p className="text-2xl font-bold text-cls-navy mt-1">
              {summary?.transactionCount > 0
                ? fmtCurrency((adSpend.summary?.totalSpend ?? 0) / summary.transactionCount)
                : '—'}
            </p>
            <p className="text-gray-400 text-xs mt-1">total spend / NetSuite orders</p>
          </div>
        </div>
      )}

      {/* Ad Channel Breakdown */}
      {adSpend && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Google Ads */}
          <div className="bg-white border border-gray-200 rounded-lg p-4">
            <h3 className="text-gray-700 font-semibold mb-3 flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-blue-500 inline-block" />
              Google Ads
            </h3>
            <div className="grid grid-cols-3 gap-3 text-sm">
              <div>
                <p className="text-gray-400 text-xs">Spend</p>
                <p className="font-bold text-gray-800 text-base">{fmtCurrency(parseFloat(adSpend.googleAds?.spend ?? 0))}</p>
              </div>
              <div>
                <p className="text-gray-400 text-xs">ROAS</p>
                <p className="font-bold text-gray-800 text-base">{parseFloat(adSpend.googleAds?.roas ?? 0).toFixed(2)}x</p>
              </div>
              <div>
                <p className="text-gray-400 text-xs">CPC</p>
                <p className="font-bold text-gray-800 text-base">{fmtCurrency(parseFloat(adSpend.googleAds?.cpc ?? 0))}</p>
              </div>
              <div>
                <p className="text-gray-400 text-xs">Clicks</p>
                <p className="font-medium text-gray-700">{fmtNum(parseInt(adSpend.googleAds?.clicks ?? 0))}</p>
              </div>
              <div>
                <p className="text-gray-400 text-xs">Conversions</p>
                <p className="font-medium text-gray-700">{parseFloat(adSpend.googleAds?.conversions ?? 0).toFixed(0)}</p>
              </div>
              <div>
                <p className="text-gray-400 text-xs">Conv. Revenue</p>
                <p className="font-medium text-gray-700">{fmtCurrency(parseFloat(adSpend.googleAds?.revenue ?? 0))}</p>
              </div>
            </div>
          </div>
          {/* Facebook Ads */}
          <div className="bg-white border border-gray-200 rounded-lg p-4">
            <h3 className="text-gray-700 font-semibold mb-3 flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-indigo-500 inline-block" />
              Facebook / Meta Ads
            </h3>
            <div className="grid grid-cols-3 gap-3 text-sm">
              <div>
                <p className="text-gray-400 text-xs">Spend</p>
                <p className="font-bold text-gray-800 text-base">{fmtCurrency(parseFloat(adSpend.facebookAds?.spend ?? 0))}</p>
              </div>
              <div>
                <p className="text-gray-400 text-xs">ROAS</p>
                <p className="font-bold text-gray-800 text-base">{parseFloat(adSpend.facebookAds?.roas ?? 0).toFixed(2)}x</p>
              </div>
              <div>
                <p className="text-gray-400 text-xs">CPC</p>
                <p className="font-bold text-gray-800 text-base">{fmtCurrency(parseFloat(adSpend.facebookAds?.cpc ?? 0))}</p>
              </div>
              <div>
                <p className="text-gray-400 text-xs">Clicks</p>
                <p className="font-medium text-gray-700">{fmtNum(parseInt(adSpend.facebookAds?.clicks ?? 0))}</p>
              </div>
              <div>
                <p className="text-gray-400 text-xs">Conversions</p>
                <p className="font-medium text-gray-700">{parseFloat(adSpend.facebookAds?.conversions ?? 0).toFixed(0)}</p>
              </div>
              <div>
                <p className="text-gray-400 text-xs">Conv. Revenue</p>
                <p className="font-medium text-gray-700">{fmtCurrency(parseFloat(adSpend.facebookAds?.revenue ?? 0))}</p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Pro vs DIY + Category Chart side-by-side */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {customerTypes.length > 0 && <TypeBreakdown data={customerTypes} />}
        {categories.length > 0 && <CategoryChart data={categories} />}
      </div>

      {/* Tabs */}
      <div className="flex gap-1 border-b border-gray-200">
        {(['customers', 'products', 'categories'] as const).map((tab) => (
          <button key={tab} onClick={() => setActiveTab(tab)}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${activeTab === tab ? 'border-cls-navy text-cls-navy' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>
            {tab === 'customers' ? '👥 Top Customers' : tab === 'products' ? '📦 Top Products' : '🗂 Categories'}
          </button>
        ))}
      </div>

      {activeTab === 'customers' && <TopCustomersTable data={customers} />}
      {activeTab === 'products' && <TopProductsTable data={products} />}
      {activeTab === 'categories' && (
        <div className="bg-white border border-gray-200 rounded-lg p-4">
          <h3 className="text-gray-700 font-semibold mb-4">Category Breakdown</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200">
                  <th className="text-left py-2 px-2 text-gray-500 font-medium text-xs">Category</th>
                  <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Revenue</th>
                  <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">% of Total</th>
                  <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Margin</th>
                  <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Orders</th>
                  <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Products</th>
                  <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Units</th>
                </tr>
              </thead>
              <tbody>
                {categories.map((row: any, i: number) => (
                  <tr key={i} className="border-b border-gray-100 hover:bg-gray-50">
                    <td className="py-2 px-2 text-gray-900 font-medium">{row.category}</td>
                    <td className="text-right py-2 px-2 text-gray-900 font-medium">{fmtCurrency(row.revenue)}</td>
                    <td className="text-right py-2 px-2">
                      <div className="flex items-center justify-end gap-2">
                        <div className="h-2 bg-gray-100 rounded-full overflow-hidden w-16">
                          <div className="h-full rounded-full" style={{ width: `${row.revenuePercent}%`, backgroundColor: PIE_COLORS[i % PIE_COLORS.length] }} />
                        </div>
                        <span className="text-gray-500 text-xs w-8 text-right">{row.revenuePercent.toFixed(0)}%</span>
                      </div>
                    </td>
                    <td className={`text-right py-2 px-2 font-medium ${row.marginPercent >= 30 ? 'text-emerald-600' : row.marginPercent >= 15 ? 'text-yellow-600' : 'text-red-600'}`}>
                      {row.marginPercent.toFixed(1)}%
                    </td>
                    <td className="text-right py-2 px-2 text-gray-600">{row.transactions.toLocaleString()}</td>
                    <td className="text-right py-2 px-2 text-gray-600">{row.productCount}</td>
                    <td className="text-right py-2 px-2 text-gray-600">{Number(row.units).toFixed(0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
