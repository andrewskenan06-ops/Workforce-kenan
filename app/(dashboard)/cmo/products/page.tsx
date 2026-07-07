'use client';

import { useEffect, useState } from 'react';
import {
  RefreshCw, TrendingUp, TrendingDown, Package, DollarSign,
  ShoppingCart, Users, ArrowUp, ArrowDown, Minus,
} from 'lucide-react';
import {
  BarChart, Bar, Cell, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, LineChart, Line, Legend,
} from 'recharts';

// ============ HELPERS ============
function fmtCurrency(n: number) {
  if (n >= 1000000) return `$${(n / 1000000).toFixed(2)}M`;
  if (n >= 1000) return `$${(n / 1000).toFixed(1)}k`;
  return `$${(n ?? 0).toFixed(0)}`;
}
function fmtNum(n: number) {
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return (n ?? 0).toFixed(0);
}
function pct(a: number, b: number) {
  if (!b) return 0;
  return ((a - b) / b) * 100;
}

const PERIOD_OPTIONS = [
  { label: 'MTD', value: 'mtd' },
  { label: 'QTD', value: 'qtd' },
  { label: 'YTD', value: 'ytd' },
  { label: 'Last 30d', value: 'last30' },
  { label: 'Last 90d', value: 'last90' },
];

const CAT_COLORS = ['#1e3a5f', '#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6'];

// ============ TREND INDICATOR ============
function Trend({ current, prev, suffix = '%' }: { current: number; prev: number; suffix?: string }) {
  const change = pct(current, prev);
  if (!prev) return <span className="text-gray-400 text-xs">—</span>;
  const color = change > 5 ? 'text-emerald-600' : change < -5 ? 'text-red-600' : 'text-gray-500';
  const Icon = change > 5 ? ArrowUp : change < -5 ? ArrowDown : Minus;
  return (
    <span className={`inline-flex items-center gap-0.5 text-xs font-medium ${color}`}>
      <Icon className="w-3 h-3" />
      {Math.abs(change).toFixed(1)}{suffix}
    </span>
  );
}

// ============ KPI CARD ============
function KPICard({ title, value, prev, isCurrency = false, icon: Icon }: {
  title: string; value: number; prev?: number; isCurrency?: boolean; icon?: any;
}) {
  const display = isCurrency ? fmtCurrency(value) : fmtNum(value);
  const change = prev !== undefined ? pct(value, prev) : null;

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4 hover:shadow-sm transition-shadow">
      <p className="text-gray-500 text-xs font-medium uppercase tracking-wide flex items-center gap-1.5">
        {Icon && <Icon className="w-3.5 h-3.5" />}{title}
      </p>
      <p className="text-2xl font-bold text-cls-navy mt-1">{display}</p>
      {change !== null && prev !== undefined && (
        <div className={`flex items-center gap-1 text-xs mt-1 font-medium ${change > 0 ? 'text-emerald-600' : change < 0 ? 'text-red-600' : 'text-gray-400'}`}>
          {change > 0 ? <TrendingUp className="w-3 h-3" /> : change < 0 ? <TrendingDown className="w-3 h-3" /> : null}
          {change === 0 ? 'flat' : `${Math.abs(change).toFixed(1)}% vs prior year`}
        </div>
      )}
    </div>
  );
}

// ============ PRODUCTS TABLE ============
function ProductsTable({ current, prior }: { current: any[]; prior: any[] }) {
  const [sortBy, setSortBy] = useState<'revenue' | 'units' | 'orders' | 'growth'>('revenue');

  const priorMap = new Map(prior.map(p => [p.product, p]));

  const rows = current.map(row => {
    const p = priorMap.get(row.product);
    return {
      ...row,
      priorRevenue: p?.revenue ?? 0,
      priorUnits: p?.units ?? 0,
      revenueGrowth: pct(row.revenue, p?.revenue ?? 0),
    };
  });

  const sorted = [...rows].sort((a, b) => {
    if (sortBy === 'revenue') return b.revenue - a.revenue;
    if (sortBy === 'units') return b.units - a.units;
    if (sortBy === 'orders') return b.transactions - a.transactions;
    if (sortBy === 'growth') return b.revenueGrowth - a.revenueGrowth;
    return 0;
  });

  const maxRevenue = sorted[0]?.revenue || 1;

  function SortBtn({ field, label }: { field: typeof sortBy; label: string }) {
    return (
      <button
        onClick={() => setSortBy(field)}
        className={`text-xs font-medium ${sortBy === field ? 'text-cls-navy underline' : 'text-gray-400 hover:text-gray-600'}`}
      >
        {label}
      </button>
    );
  }

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-gray-700 font-semibold">Top Products</h3>
        <div className="flex items-center gap-3 text-xs text-gray-500">
          Sort by: <SortBtn field="revenue" label="Revenue" /> <SortBtn field="units" label="Units" /> <SortBtn field="orders" label="Orders" /> <SortBtn field="growth" label="Growth" />
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200">
              <th className="text-left py-2 px-2 text-gray-500 font-medium text-xs w-6">#</th>
              <th className="text-left py-2 px-2 text-gray-500 font-medium text-xs">Product</th>
              <th className="text-left py-2 px-2 text-gray-500 font-medium text-xs">Category</th>
              <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Revenue</th>
              <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">vs PY</th>
              <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Units</th>
              <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Orders</th>
              <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Margin</th>
              <th className="text-left py-2 px-2 text-gray-500 font-medium text-xs w-24">Share</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((row, i) => (
              <tr key={i} className="border-b border-gray-100 hover:bg-gray-50">
                <td className="py-2 px-2 text-gray-400 text-xs">{i + 1}</td>
                <td className="py-2 px-2 text-gray-900 font-medium max-w-[180px] truncate">{row.product}</td>
                <td className="py-2 px-2 text-gray-400 text-xs truncate max-w-[120px]">{row.category}</td>
                <td className="text-right py-2 px-2 text-gray-900 font-medium">{fmtCurrency(row.revenue)}</td>
                <td className="text-right py-2 px-2">
                  <Trend current={row.revenue} prev={row.priorRevenue} />
                </td>
                <td className="text-right py-2 px-2 text-gray-600">{fmtNum(row.units)}</td>
                <td className="text-right py-2 px-2 text-gray-600">{row.transactions}</td>
                <td className={`text-right py-2 px-2 font-medium text-xs ${row.marginPercent >= 30 ? 'text-emerald-600' : row.marginPercent >= 15 ? 'text-yellow-600' : 'text-red-600'}`}>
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

// ============ CATEGORY TABLE ============
function CategoriesTable({ current, prior }: { current: any[]; prior: any[] }) {
  const priorMap = new Map(prior.map(p => [p.category, p]));

  const rows = current.map(row => {
    const p = priorMap.get(row.category);
    return { ...row, priorRevenue: p?.revenue ?? 0, priorUnits: p?.units ?? 0 };
  });

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4">
      <h3 className="text-gray-700 font-semibold mb-4">Categories</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200">
              <th className="text-left py-2 px-2 text-gray-500 font-medium text-xs">Category</th>
              <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Revenue</th>
              <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">vs PY</th>
              <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">% of Total</th>
              <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Units</th>
              <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Orders</th>
              <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Margin</th>
              <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Products</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i} className="border-b border-gray-100 hover:bg-gray-50">
                <td className="py-2 px-2 font-medium text-gray-900 flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full inline-block flex-shrink-0" style={{ backgroundColor: CAT_COLORS[i % CAT_COLORS.length] }} />
                  {row.category}
                </td>
                <td className="text-right py-2 px-2 text-gray-900 font-medium">{fmtCurrency(row.revenue)}</td>
                <td className="text-right py-2 px-2"><Trend current={row.revenue} prev={row.priorRevenue} /></td>
                <td className="text-right py-2 px-2 text-gray-600">{row.revenuePercent.toFixed(1)}%</td>
                <td className="text-right py-2 px-2 text-gray-600">{fmtNum(row.units)}</td>
                <td className="text-right py-2 px-2 text-gray-600">{row.transactions.toLocaleString()}</td>
                <td className={`text-right py-2 px-2 font-medium text-xs ${row.marginPercent >= 30 ? 'text-emerald-600' : row.marginPercent >= 15 ? 'text-yellow-600' : 'text-red-600'}`}>
                  {row.marginPercent.toFixed(1)}%
                </td>
                <td className="text-right py-2 px-2 text-gray-500">{row.productCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ============ CATEGORY BAR CHART ============
function CategoryBarChart({ data }: { data: any[] }) {
  const chartData = data.slice(0, 8).map(d => ({
    name: d.category?.length > 18 ? d.category.substring(0, 16) + '…' : d.category,
    revenue: Math.round(d.revenue),
  }));

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4">
      <h3 className="text-gray-600 text-sm font-medium mb-4">Revenue by Category</h3>
      <ResponsiveContainer width="100%" height={240}>
        <BarChart data={chartData} layout="vertical" margin={{ left: 8, right: 24, top: 4, bottom: 4 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" horizontal={false} />
          <XAxis type="number" tick={{ fill: '#6b7280', fontSize: 10 }} tickLine={false} axisLine={false}
            tickFormatter={v => `$${(v / 1000).toFixed(0)}k`} />
          <YAxis type="category" dataKey="name" tick={{ fill: '#6b7280', fontSize: 10 }} tickLine={false} axisLine={false} width={110} />
          <Tooltip contentStyle={{ backgroundColor: '#fff', border: '1px solid #e5e7eb', borderRadius: '8px', fontSize: '12px' }}
            formatter={(v: number) => [fmtCurrency(v), 'Revenue']} />
          <Bar dataKey="revenue" radius={[0, 4, 4, 0]}>
            {chartData.map((_, i) => <Cell key={i} fill={CAT_COLORS[i % CAT_COLORS.length]} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

// ============ MONTHLY TREND CHART ============
function TrendChart({ data }: { data: any[] }) {
  const chartData = data.map(d => ({
    month: new Date(d.period).toLocaleDateString('en-US', { month: 'short' }),
    revenue: Math.round(d.revenue),
    units: Math.round(d.units),
    orders: d.transactions,
  }));

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4">
      <h3 className="text-gray-600 text-sm font-medium mb-4">Monthly Revenue Trend</h3>
      <ResponsiveContainer width="100%" height={200}>
        <LineChart data={chartData} margin={{ left: 0, right: 16, top: 4, bottom: 4 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
          <XAxis dataKey="month" tick={{ fill: '#6b7280', fontSize: 10 }} tickLine={false} axisLine={false} />
          <YAxis tick={{ fill: '#6b7280', fontSize: 10 }} tickLine={false} axisLine={false}
            tickFormatter={v => `$${(v / 1000).toFixed(0)}k`} width={44} />
          <Tooltip contentStyle={{ backgroundColor: '#fff', border: '1px solid #e5e7eb', borderRadius: '8px', fontSize: '12px' }}
            formatter={(v: number, name: string) => [name === 'revenue' ? fmtCurrency(v) : fmtNum(v), name]} />
          <Line type="monotone" dataKey="revenue" stroke="#1e3a5f" strokeWidth={2} dot={false} name="revenue" />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

// ============ ORDER PATTERNS ============
function OrderPatterns({ fulfillment, sources, employees }: { fulfillment: any[]; sources: any[]; employees: any[] }) {
  return (
    <div className="space-y-4">
      {/* Fulfillment */}
      <div className="bg-white border border-gray-200 rounded-lg p-4">
        <h3 className="text-gray-700 font-semibold mb-3">Delivery vs Pick Up</h3>
        <div className="space-y-3">
          {fulfillment.map((row, i) => {
            const totalRev = fulfillment.reduce((s, r) => s + r.revenue, 0);
            const share = totalRev > 0 ? (row.revenue / totalRev) * 100 : 0;
            return (
              <div key={i}>
                <div className="flex items-center justify-between mb-1 text-sm">
                  <span className="font-medium text-gray-700">{row.fulfillment}</span>
                  <div className="flex items-center gap-3 text-gray-500">
                    <span>{row.transactions.toLocaleString()} orders</span>
                    <span className="font-medium text-gray-900">{fmtCurrency(row.revenue)}</span>
                  </div>
                </div>
                <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                  <div className="h-full rounded-full" style={{ width: `${share}%`, backgroundColor: i === 0 ? '#1e3a5f' : '#3b82f6' }} />
                </div>
                <div className="flex justify-between text-xs text-gray-400 mt-0.5">
                  <span>Avg order: {fmtCurrency(row.avgOrderValue)} · Margin: {row.marginPercent.toFixed(1)}%</span>
                  <span>{share.toFixed(0)}%</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Sources */}
      {sources.length > 0 && (
        <div className="bg-white border border-gray-200 rounded-lg p-4">
          <h3 className="text-gray-700 font-semibold mb-3">Order Sources</h3>
          <div className="space-y-2">
            {sources.slice(0, 6).map((row, i) => {
              const totalRev = sources.reduce((s, r) => s + r.revenue, 0);
              const share = totalRev > 0 ? (row.revenue / totalRev) * 100 : 0;
              return (
                <div key={i} className="flex items-center gap-3 text-sm">
                  <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: CAT_COLORS[i % CAT_COLORS.length] }} />
                  <span className="text-gray-700 flex-1 truncate">{row.source}</span>
                  <span className="text-gray-500">{row.transactions} orders</span>
                  <span className="font-medium text-gray-900 w-16 text-right">{fmtCurrency(row.revenue)}</span>
                  <span className="text-gray-400 w-8 text-right text-xs">{share.toFixed(0)}%</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Sales by Employee */}
      {employees.length > 0 && (
        <div className="bg-white border border-gray-200 rounded-lg p-4">
          <h3 className="text-gray-700 font-semibold mb-3">Sales by Employee</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200">
                  <th className="text-left py-1.5 px-2 text-gray-500 font-medium text-xs">Employee</th>
                  <th className="text-right py-1.5 px-2 text-gray-500 font-medium text-xs">Revenue</th>
                  <th className="text-right py-1.5 px-2 text-gray-500 font-medium text-xs">Orders</th>
                  <th className="text-right py-1.5 px-2 text-gray-500 font-medium text-xs">Customers</th>
                  <th className="text-right py-1.5 px-2 text-gray-500 font-medium text-xs">Avg Order</th>
                  <th className="text-right py-1.5 px-2 text-gray-500 font-medium text-xs">Margin</th>
                </tr>
              </thead>
              <tbody>
                {employees.slice(0, 15).map((row, i) => (
                  <tr key={i} className="border-b border-gray-100 hover:bg-gray-50">
                    <td className="py-1.5 px-2 text-gray-900 font-medium">{row.employee}</td>
                    <td className="text-right py-1.5 px-2 text-gray-900 font-medium">{fmtCurrency(row.revenue)}</td>
                    <td className="text-right py-1.5 px-2 text-gray-600">{row.transactions}</td>
                    <td className="text-right py-1.5 px-2 text-gray-600">{row.customers}</td>
                    <td className="text-right py-1.5 px-2 text-gray-600">{fmtCurrency(row.avgOrderValue)}</td>
                    <td className={`text-right py-1.5 px-2 font-medium text-xs ${row.marginPercent >= 30 ? 'text-emerald-600' : row.marginPercent >= 15 ? 'text-yellow-600' : 'text-red-600'}`}>
                      {row.marginPercent.toFixed(1)}%
                    </td>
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

// ============ ONLINE VS OFFLINE ============
function OnlineOfflinePanel({ channels, methods }: { channels: any[]; methods: any[] }) {
  const online = channels.find(c => c.channel === 'Online') || { revenue: 0, transactions: 0, customers: 0, profit: 0, avgOrderValue: 0, marginPercent: 0 };
  const offline = channels.find(c => c.channel === 'Offline') || { revenue: 0, transactions: 0, customers: 0, profit: 0, avgOrderValue: 0, marginPercent: 0 };
  const total = online.revenue + offline.revenue;
  const onlinePct = total > 0 ? (online.revenue / total) * 100 : 0;

  return (
    <div className="space-y-4">
      {onlinePct < 20 && total > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-4">
          <p className="text-amber-800 font-medium text-sm">
            Online is only {onlinePct.toFixed(1)}% of revenue — Online orders carry higher AOV and better margins. Growing this channel protects margin.
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {([
          { label: 'Online (NLWebStore)', data: online, color: '#3b82f6' },
          { label: 'Offline (Phone / Counter)', data: offline, color: '#6b7280' },
        ] as const).map(({ label, data, color }) => (
          <div key={label} className="bg-white border border-gray-200 rounded-lg p-5">
            <div className="flex items-center gap-2 mb-4">
              <span className="w-3 h-3 rounded-full flex-shrink-0" style={{ backgroundColor: color }} />
              <h3 className="font-semibold text-gray-800">{label}</h3>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <p className="text-xs text-gray-500 uppercase tracking-wide">Revenue</p>
                <p className="text-xl font-bold text-cls-navy">{fmtCurrency(data.revenue)}</p>
                <p className="text-xs text-gray-400">{total > 0 ? ((data.revenue / total) * 100).toFixed(1) : 0}% of total</p>
              </div>
              <div>
                <p className="text-xs text-gray-500 uppercase tracking-wide">Gross Margin</p>
                <p className={`text-xl font-bold ${data.marginPercent >= 50 ? 'text-emerald-600' : data.marginPercent >= 40 ? 'text-yellow-600' : 'text-red-500'}`}>
                  {data.marginPercent.toFixed(1)}%
                </p>
                <p className="text-xs text-gray-400">{fmtCurrency(data.profit)} profit</p>
              </div>
              <div>
                <p className="text-xs text-gray-500 uppercase tracking-wide">Orders</p>
                <p className="text-xl font-bold text-gray-800">{data.transactions.toLocaleString()}</p>
                <p className="text-xs text-gray-400">{data.customers} customers</p>
              </div>
              <div>
                <p className="text-xs text-gray-500 uppercase tracking-wide">Avg Order</p>
                <p className="text-xl font-bold text-gray-800">{fmtCurrency(data.avgOrderValue)}</p>
                <p className="text-xs text-gray-400">per transaction</p>
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="bg-white border border-gray-200 rounded-lg p-4">
        <h3 className="text-gray-700 font-semibold mb-3">Revenue Mix</h3>
        <div className="h-8 bg-gray-100 rounded-full overflow-hidden flex">
          <div className="h-full bg-blue-500 flex items-center justify-center text-white text-xs font-medium"
            style={{ width: `${onlinePct}%` }}>
            {onlinePct > 8 ? `${onlinePct.toFixed(0)}%` : ''}
          </div>
          <div className="h-full bg-gray-400 flex items-center justify-center text-white text-xs font-medium flex-1">
            {(100 - onlinePct).toFixed(0)}%
          </div>
        </div>
        <div className="flex justify-between mt-2 text-xs text-gray-500">
          <span className="flex items-center gap-1.5"><span className="w-2 h-2 bg-blue-500 rounded-full inline-block" /> Online — {fmtCurrency(online.revenue)}</span>
          <span className="flex items-center gap-1.5"><span className="w-2 h-2 bg-gray-400 rounded-full inline-block" /> Offline — {fmtCurrency(offline.revenue)}</span>
        </div>
      </div>

      {online.revenue > 0 && offline.revenue > 0 && (
        <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
          <p className="text-blue-800 text-sm">
            <strong>Margin delta:</strong> Online orders earn{' '}
            <strong>{(online.marginPercent - offline.marginPercent).toFixed(1)} margin points more</strong> than offline,
            with a <strong>{fmtCurrency(online.avgOrderValue - offline.avgOrderValue)} higher avg order</strong>.
            {' '}Each offline order converted to online adds ~{fmtCurrency((online.avgOrderValue - offline.avgOrderValue) * (online.marginPercent / 100))} in incremental gross profit.
          </p>
        </div>
      )}

      {/* Method breakdown */}
      {methods.length > 0 && (
        <div className="bg-white border border-gray-200 rounded-lg p-4">
          <h3 className="text-gray-700 font-semibold mb-3">Breakdown by Method of Placing Order</h3>
          <div className="space-y-2">
            {methods.map((row, i) => {
              const isOnline = row.method.toLowerCase().includes('web');
              return (
                <div key={i}>
                  <div className="flex items-center justify-between mb-1 text-sm">
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: isOnline ? '#3b82f6' : '#6b7280' }} />
                      <span className="font-medium text-gray-700">{row.method}</span>
                      {isOnline && <span className="text-xs bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded">Online</span>}
                    </div>
                    <div className="flex items-center gap-4 text-gray-500 text-xs">
                      <span>{row.transactions.toLocaleString()} orders</span>
                      <span>AOV {fmtCurrency(row.avgOrderValue)}</span>
                      <span className={`font-medium ${row.marginPercent >= 50 ? 'text-emerald-600' : row.marginPercent >= 40 ? 'text-yellow-600' : 'text-red-500'}`}>
                        {row.marginPercent.toFixed(1)}%
                      </span>
                      <span className="font-medium text-gray-900 w-16 text-right">{fmtCurrency(row.revenue)}</span>
                    </div>
                  </div>
                  <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
                    <div className="h-full rounded-full" style={{ width: `${row.revenuePercent}%`, backgroundColor: isOnline ? '#3b82f6' : '#6b7280' }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="bg-gray-50 border border-gray-200 rounded-lg p-3">
        <p className="text-gray-500 text-xs">
          <strong>Channel determined by:</strong> NetSuite field <code>custbody71</code> (Method of Placing Order).
          Web orders = value 6 ("Web"). Phone = 1. In Store = 2.
          "Not Set" means the field was not tagged on order entry.
        </p>
      </div>
    </div>
  );
}

// ============ MOVERS PANEL ============
function MoversPanel({ current, prior }: { current: any[]; prior: any[] }) {
  const priorMap = new Map(prior.map(p => [p.product, p]));

  const withGrowth = current
    .filter(r => r.revenue > 500) // filter out tiny items
    .map(row => {
      const p = priorMap.get(row.product);
      const growth = p ? pct(row.revenue, p.revenue) : 0;
      return { ...row, growth, hadPrior: !!p };
    })
    .filter(r => r.hadPrior);

  const gainers = [...withGrowth].sort((a, b) => b.growth - a.growth).slice(0, 5);
  const losers = [...withGrowth].sort((a, b) => a.growth - b.growth).slice(0, 5);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div className="bg-white border border-gray-200 rounded-lg p-4">
        <h3 className="text-gray-700 font-semibold mb-3 flex items-center gap-2">
          <TrendingUp className="w-4 h-4 text-emerald-500" /> Top Movers Up
        </h3>
        <div className="space-y-2">
          {gainers.map((row, i) => (
            <div key={i} className="flex items-center justify-between text-sm">
              <span className="text-gray-700 truncate flex-1 mr-2">{row.product}</span>
              <div className="flex items-center gap-2 flex-shrink-0">
                <span className="text-gray-500 text-xs">{fmtCurrency(row.revenue)}</span>
                <span className="text-emerald-600 font-medium text-xs bg-emerald-50 px-1.5 py-0.5 rounded">
                  +{row.growth.toFixed(0)}%
                </span>
              </div>
            </div>
          ))}
          {gainers.length === 0 && <p className="text-gray-400 text-sm">No prior year data to compare</p>}
        </div>
      </div>
      <div className="bg-white border border-gray-200 rounded-lg p-4">
        <h3 className="text-gray-700 font-semibold mb-3 flex items-center gap-2">
          <TrendingDown className="w-4 h-4 text-red-400" /> Watch List (Declining)
        </h3>
        <div className="space-y-2">
          {losers.map((row, i) => (
            <div key={i} className="flex items-center justify-between text-sm">
              <span className="text-gray-700 truncate flex-1 mr-2">{row.product}</span>
              <div className="flex items-center gap-2 flex-shrink-0">
                <span className="text-gray-500 text-xs">{fmtCurrency(row.revenue)}</span>
                <span className="text-red-600 font-medium text-xs bg-red-50 px-1.5 py-0.5 rounded">
                  {row.growth.toFixed(0)}%
                </span>
              </div>
            </div>
          ))}
          {losers.length === 0 && <p className="text-gray-400 text-sm">No prior year data to compare</p>}
        </div>
      </div>
    </div>
  );
}

// ============ MAIN PAGE ============
export default function ProductsPage() {
  const [period, setPeriod] = useState('ytd');
  const [activeTab, setActiveTab] = useState<'products' | 'categories' | 'orders' | 'online'>('products');
  const [loading, setLoading] = useState(true);

  const [summary, setSummary] = useState<any>(null);
  const [prevSummary, setPrevSummary] = useState<any>(null);
  const [products, setProducts] = useState<any[]>([]);
  const [prevProducts, setPrevProducts] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [prevCategories, setPrevCategories] = useState<any[]>([]);
  const [trends, setTrends] = useState<any[]>([]);
  const [fulfillment, setFulfillment] = useState<any[]>([]);
  const [sources, setSources] = useState<any[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [channels, setChannels] = useState<any[]>([]);
  const [methods, setMethods] = useState<any[]>([]);

  const compareYear = new Date().getFullYear() - 1;

  const fetchAll = async () => {
    setLoading(true);
    try {
      const [summaryRes, prodRes, catRes, trendsRes, fulfillRes, sourcesRes, empRes,
        prevProdRes, prevCatRes, channelsRes, methodsRes] = await Promise.all([
        fetch(`/api/metrics/sales?view=summary&period=${period}&compareYear=${compareYear}`),
        fetch(`/api/metrics/sales?view=products&period=${period}&limit=100`),
        fetch(`/api/metrics/sales?view=categories&period=${period}`),
        fetch(`/api/metrics/sales?view=trends&period=${period}`),
        fetch(`/api/metrics/sales?view=fulfillment&period=${period}`),
        fetch(`/api/metrics/sales?view=sources&period=${period}`),
        fetch(`/api/metrics/sales?view=employees&period=${period}&limit=20`),
        fetch(`/api/metrics/sales?view=products&period=${period}&limit=100&compareYear=${compareYear}`),
        fetch(`/api/metrics/sales?view=categories&period=${period}&compareYear=${compareYear}`),
        fetch(`/api/metrics/sales?view=channels&period=${period}`),
        fetch(`/api/metrics/sales?view=methods&period=${period}`),
      ]);

      const [summaryData, prodData, catData, trendsData, fulfillData, sourcesData, empData,
        prevProdData, prevCatData, channelsData, methodsData] = await Promise.all([
        summaryRes.json(), prodRes.json(), catRes.json(), trendsRes.json(),
        fulfillRes.json(), sourcesRes.json(), empRes.json(),
        prevProdRes.json(), prevCatRes.json(), channelsRes.json(), methodsRes.json(),
      ]);

      if (summaryData.success) {
        setSummary(summaryData.data);
        setPrevSummary(summaryData.comparison);
      }
      if (prodData.success) setProducts(prodData.data);
      if (catData.success) setCategories(catData.data);
      if (trendsData.success) setTrends(trendsData.data);
      if (fulfillData.success) setFulfillment(fulfillData.data);
      if (sourcesData.success) setSources(sourcesData.data);
      if (empData.success) setEmployees(empData.data);
      if (prevProdData.success) setPrevProducts(prevProdData.data);
      if (prevCatData.success) setPrevCategories(prevCatData.data);
      if (channelsData.success) setChannels(channelsData.data);
      if (methodsData.success) setMethods(methodsData.data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchAll(); }, [period]);

  if (loading && !summary) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="flex items-center gap-3 text-gray-500">
          <RefreshCw className="w-5 h-5 animate-spin" />
          <span>Loading product data...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-cls-navy">Products & Orders</h1>
          <p className="text-gray-600">What's selling, what's moving, and how orders come in</p>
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
          <KPICard title="Revenue" value={summary.totalRevenue} prev={prevSummary?.totalRevenue} isCurrency icon={DollarSign} />
          <KPICard title="Units Sold" value={summary.totalUnits} prev={prevSummary?.totalUnits} icon={Package} />
          <KPICard title="Orders" value={summary.transactionCount} prev={prevSummary?.transactionCount} icon={ShoppingCart} />
          <KPICard title="Customers" value={summary.customerCount} prev={prevSummary?.customerCount} icon={Users} />
        </div>
      )}

      {/* Movers (always visible) */}
      {products.length > 0 && prevProducts.length > 0 && (
        <MoversPanel current={products} prior={prevProducts} />
      )}

      {/* Category chart + Trend chart */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {categories.length > 0 && <CategoryBarChart data={categories} />}
        {trends.length > 0 && <TrendChart data={trends} />}
      </div>

      {/* Tabs */}
      <div className="flex gap-1 border-b border-gray-200">
        {(['products', 'categories', 'orders', 'online'] as const).map((tab) => (
          <button key={tab} onClick={() => setActiveTab(tab)}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${activeTab === tab ? 'border-cls-navy text-cls-navy' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>
            {tab === 'products' ? 'Top Products' : tab === 'categories' ? 'Categories' : tab === 'orders' ? 'Order Patterns' : 'Online vs Offline'}
          </button>
        ))}
      </div>

      {activeTab === 'products' && (
        <ProductsTable current={products} prior={prevProducts} />
      )}
      {activeTab === 'categories' && (
        <CategoriesTable current={categories} prior={prevCategories} />
      )}
      {activeTab === 'orders' && (
        <OrderPatterns fulfillment={fulfillment} sources={sources} employees={employees} />
      )}
      {activeTab === 'online' && (
        <OnlineOfflinePanel channels={channels} methods={methods} />
      )}
    </div>
  );
}
