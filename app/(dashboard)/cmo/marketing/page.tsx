'use client';

import { useEffect, useState } from 'react';
import { RefreshCw, TrendingUp, TrendingDown, Minus, AlertTriangle, CheckCircle, Target, DollarSign, MousePointerClick, Eye, ShoppingCart, ArrowRight } from 'lucide-react';
import {
  LineChart, Line, AreaChart, Area, BarChart, Bar,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend, PieChart, Pie, Cell
} from 'recharts';
import { format, parseISO } from 'date-fns';

// ============ TYPES ============
interface MetricsData {
  summary: {
    totalSpend: number;
    totalRevenue: number;
    blendedRoas: number;
    sessions: number;
    users: number;
    transactions: number;
    organicClicks: number;
  };
  previousPeriod: {
    totalSpend: number;
    totalRevenue: number;
    blendedRoas: number;
    sessions: number;
    transactions: number;
    organicClicks: number;
  };
  googleAds: any;
  facebookAds: any;
  ga4: any;
  gsc: any;
  googleAdsPrev: any;
  facebookAdsPrev: any;
}

interface TrendsData {
  paid: any[];
  ga4: any[];
  organic: any[];
}

interface ChannelsData {
  channels: any[];
  topQueries: any[];
}

interface Insight {
  type: 'positive' | 'negative' | 'neutral' | 'action';
  title: string;
  description: string;
  metric?: string;
}

// ============ HELPER FUNCTIONS ============
function calculateChange(current: number, previous: number): number {
  if (!previous || previous === 0) return 0;
  return ((current - previous) / previous) * 100;
}

function formatCurrency(value: number): string {
  if (value >= 1000) return `$${(value / 1000).toFixed(1)}k`;
  return `$${value.toFixed(2)}`;
}

function formatNumber(value: number): string {
  if (value >= 1000000) return `${(value / 1000000).toFixed(1)}M`;
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k`;
  return value.toFixed(0);
}

// ============ KPI CARD WITH COMPARISON ============
function KPICard({ 
  title, 
  value, 
  previousValue,
  prefix = '', 
  suffix = '', 
  format: fmt = 'number',
  invertColors = false,
  icon: Icon
}: {
  title: string;
  value: number;
  previousValue?: number;
  prefix?: string;
  suffix?: string;
  format?: 'currency' | 'number' | 'percent';
  invertColors?: boolean;
  icon?: any;
}) {
  const formatValue = (val: number) => {
    switch (fmt) {
      case 'currency': return formatCurrency(val);
      case 'percent': return `${val.toFixed(1)}%`;
      default: return formatNumber(val);
    }
  };

  const change = previousValue ? calculateChange(value, previousValue) : 0;
  const isPositive = invertColors ? change < 0 : change > 0;
  const isNegative = invertColors ? change > 0 : change < 0;

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4 hover:shadow-sm transition-shadow">
      <div className="flex items-start justify-between">
        <div className="flex-1">
          <p className="text-gray-500 text-xs font-medium uppercase tracking-wide flex items-center gap-1.5">
            {Icon && <Icon className="w-3.5 h-3.5" />}
            {title}
          </p>
          <p className="text-2xl font-bold text-cls-navy mt-1">
            {prefix}{formatValue(value)}{suffix}
          </p>
        </div>
        {previousValue !== undefined && change !== 0 && (
          <div className={`flex items-center gap-1 text-sm font-medium ${
            isPositive ? 'text-emerald-600' : isNegative ? 'text-red-600' : 'text-gray-400'
          }`}>
            {change > 0 ? <TrendingUp className="w-4 h-4" /> : change < 0 ? <TrendingDown className="w-4 h-4" /> : <Minus className="w-4 h-4" />}
            {Math.abs(change).toFixed(1)}%
          </div>
        )}
      </div>
      {previousValue !== undefined && (
        <p className="text-gray-400 text-xs mt-1">vs {formatValue(previousValue)} prior period</p>
      )}
    </div>
  );
}

// ============ INSIGHTS PANEL ============
function InsightsPanel({ insights }: { insights: Insight[] }) {
  const getIcon = (type: Insight['type']) => {
    switch (type) {
      case 'positive': return <CheckCircle className="w-5 h-5 text-emerald-500" />;
      case 'negative': return <AlertTriangle className="w-5 h-5 text-red-500" />;
      case 'action': return <Target className="w-5 h-5 text-blue-500" />;
      default: return <Minus className="w-5 h-5 text-gray-400" />;
    }
  };

  const getBgColor = (type: Insight['type']) => {
    switch (type) {
      case 'positive': return 'bg-emerald-50 border-emerald-200';
      case 'negative': return 'bg-red-50 border-red-200';
      case 'action': return 'bg-blue-50 border-blue-200';
      default: return 'bg-gray-50 border-gray-200';
    }
  };

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4">
      <h3 className="text-gray-700 font-semibold mb-4 flex items-center gap-2">
        <Target className="w-5 h-5 text-cls-navy" />
        Key Insights & Actions
      </h3>
      <div className="space-y-3">
        {insights.map((insight, i) => (
          <div key={i} className={`p-3 rounded-lg border ${getBgColor(insight.type)}`}>
            <div className="flex items-start gap-3">
              {getIcon(insight.type)}
              <div className="flex-1">
                <p className="font-medium text-gray-800 text-sm">{insight.title}</p>
                <p className="text-gray-600 text-xs mt-0.5">{insight.description}</p>
                {insight.metric && (
                  <p className="text-xs font-mono mt-1 text-gray-500">{insight.metric}</p>
                )}
              </div>
            </div>
          </div>
        ))}
        {insights.length === 0 && (
          <p className="text-gray-500 text-sm">No significant insights for this period.</p>
        )}
      </div>
    </div>
  );
}

// ============ CHANNEL EFFICIENCY ============
function ChannelEfficiency({ googleAds, facebookAds, ga4 }: { googleAds: any; facebookAds: any; ga4: any }) {
  const channels = [
    {
      name: 'Google Ads',
      spend: parseFloat(googleAds?.spend || 0),
      revenue: parseFloat(googleAds?.revenue || 0),
      orders: parseFloat(googleAds?.conversions || 0),
      color: '#4285f4'
    },
    {
      name: 'Facebook Ads',
      spend: parseFloat(facebookAds?.spend || 0),
      revenue: parseFloat(facebookAds?.revenue || 0),
      orders: parseFloat(facebookAds?.conversions || 0),
      color: '#1877f2'
    }
  ].map(ch => ({
    ...ch,
    roas: ch.spend > 0 ? ch.revenue / ch.spend : 0,
    costPerOrder: ch.orders > 0 ? ch.spend / ch.orders : 0,
    spendShare: 0
  }));

  const totalSpend = channels.reduce((sum, ch) => sum + ch.spend, 0);
  channels.forEach(ch => {
    ch.spendShare = totalSpend > 0 ? (ch.spend / totalSpend) * 100 : 0;
  });

  // Sort by ROAS
  const sortedByRoas = [...channels].sort((a, b) => b.roas - a.roas);
  const bestChannel = sortedByRoas[0];

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4">
      <h3 className="text-gray-700 font-semibold mb-4">Channel Efficiency</h3>
      
      {/* Spend allocation bar */}
      <div className="mb-4">
        <p className="text-xs text-gray-500 mb-2">Budget Allocation</p>
        <div className="h-4 rounded-full overflow-hidden flex">
          {channels.map((ch, i) => (
            <div 
              key={i}
              style={{ width: `${ch.spendShare}%`, backgroundColor: ch.color }}
              className="h-full"
              title={`${ch.name}: ${ch.spendShare.toFixed(1)}%`}
            />
          ))}
        </div>
        <div className="flex justify-between mt-1">
          {channels.map((ch, i) => (
            <span key={i} className="text-xs text-gray-500">{ch.name}: {ch.spendShare.toFixed(0)}%</span>
          ))}
        </div>
      </div>

      {/* Channel comparison table */}
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-gray-200">
            <th className="text-left py-2 text-gray-500 font-medium text-xs">Channel</th>
            <th className="text-right py-2 text-gray-500 font-medium text-xs">Spend</th>
            <th className="text-right py-2 text-gray-500 font-medium text-xs">ROAS</th>
            <th className="text-right py-2 text-gray-500 font-medium text-xs">Cost/Order</th>
          </tr>
        </thead>
        <tbody>
          {channels.map((ch, i) => (
            <tr key={i} className="border-b border-gray-100">
              <td className="py-2">
                <div className="flex items-center gap-2">
                  <div className="w-3 h-3 rounded-full" style={{ backgroundColor: ch.color }} />
                  <span className="font-medium text-gray-800">{ch.name}</span>
                  {ch === bestChannel && ch.roas > 0 && (
                    <span className="text-xs bg-emerald-100 text-emerald-700 px-1.5 py-0.5 rounded">Best</span>
                  )}
                </div>
              </td>
              <td className="text-right py-2 text-gray-600">{formatCurrency(ch.spend)}</td>
              <td className={`text-right py-2 font-medium ${ch.roas >= 2 ? 'text-emerald-600' : ch.roas >= 1 ? 'text-yellow-600' : 'text-red-600'}`}>
                {ch.roas.toFixed(2)}x
              </td>
              <td className="text-right py-2 text-gray-600">
                {ch.costPerOrder > 0 ? formatCurrency(ch.costPerOrder) : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ============ FUNNEL VISUALIZATION ============
function MarketingFunnel({ metrics, ga4 }: { metrics: any; ga4: any }) {
  const impressions = (parseFloat(metrics?.googleAds?.impressions || 0) + parseFloat(metrics?.facebookAds?.impressions || 0));
  const clicks = (parseFloat(metrics?.googleAds?.clicks || 0) + parseFloat(metrics?.facebookAds?.clicks || 0));
  const sessions = parseFloat(ga4?.sessions || 0);
  const transactions = parseFloat(ga4?.transactions || 0);

  const funnel = [
    { label: 'Ad Impressions', value: impressions, color: '#94a3b8' },
    { label: 'Ad Clicks', value: clicks, color: '#64748b' },
    { label: 'Sessions', value: sessions, color: '#475569' },
    { label: 'Orders', value: transactions, color: '#10b981' },
  ];

  const maxValue = Math.max(...funnel.map(f => f.value));

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4">
      <h3 className="text-gray-700 font-semibold mb-4">Marketing Funnel</h3>
      <div className="space-y-3">
        {funnel.map((stage, i) => {
          const width = maxValue > 0 ? (stage.value / maxValue) * 100 : 0;
          const convRate = i > 0 && funnel[i-1].value > 0 
            ? ((stage.value / funnel[i-1].value) * 100).toFixed(1) 
            : null;
          
          return (
            <div key={i}>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-gray-600">{stage.label}</span>
                <span className="font-medium text-gray-800">{formatNumber(stage.value)}</span>
              </div>
              <div className="h-6 bg-gray-100 rounded relative overflow-hidden">
                <div 
                  className="h-full rounded transition-all duration-500"
                  style={{ width: `${Math.max(width, 2)}%`, backgroundColor: stage.color }}
                />
                {convRate && (
                  <div className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-gray-500">
                    {convRate}% conv
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      
      {/* Overall conversion */}
      <div className="mt-4 pt-4 border-t border-gray-200">
        <div className="flex justify-between items-center">
          <span className="text-sm text-gray-600">Impression → Order Rate</span>
          <span className="text-lg font-bold text-cls-navy">
            {impressions > 0 ? ((transactions / impressions) * 100).toFixed(3) : 0}%
          </span>
        </div>
      </div>
    </div>
  );
}

// ============ CHARTS ============
const COLORS = {
  google: '#4285f4',
  facebook: '#1877f2',
  primary: '#10b981',
  secondary: '#3b82f6',
  tertiary: '#f59e0b',
};

function SpendVsRevenueChart({ data, height = 280 }: { data: any[]; height?: number }) {
  const chartData = [...data].reverse().map(d => ({
    date: format(parseISO(d.date), 'MMM d'),
    spend: (parseFloat(d.google_spend) || 0) + (parseFloat(d.facebook_spend) || 0),
    revenue: parseFloat(d.total_revenue) || 0,
  }));

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4">
      <h3 className="text-gray-600 text-sm font-medium mb-4">Daily Spend vs Revenue</h3>
      <ResponsiveContainer width="100%" height={height}>
        <AreaChart data={chartData}>
          <defs>
            <linearGradient id="spendGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#ef4444" stopOpacity={0.3}/>
              <stop offset="95%" stopColor="#ef4444" stopOpacity={0}/>
            </linearGradient>
            <linearGradient id="revGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#10b981" stopOpacity={0.3}/>
              <stop offset="95%" stopColor="#10b981" stopOpacity={0}/>
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
          <XAxis dataKey="date" tick={{ fill: '#6b7280', fontSize: 11 }} tickLine={false} axisLine={false} />
          <YAxis tick={{ fill: '#6b7280', fontSize: 11 }} tickLine={false} axisLine={false} tickFormatter={(v) => `$${v}`} />
          <Tooltip 
            contentStyle={{ backgroundColor: '#fff', border: '1px solid #e5e7eb', borderRadius: '8px', fontSize: '12px' }}
            formatter={(value: number, name: string) => [`$${value.toFixed(2)}`, name]}
          />
          <Legend wrapperStyle={{ fontSize: '12px' }} />
          <Area type="monotone" dataKey="revenue" name="Revenue" stroke="#10b981" fill="url(#revGrad)" strokeWidth={2} />
          <Area type="monotone" dataKey="spend" name="Ad Spend" stroke="#ef4444" fill="url(#spendGrad)" strokeWidth={2} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

function RoasChart({ data, height = 280 }: { data: any[]; height?: number }) {
  const chartData = [...data].reverse().map(d => {
    const spend = (parseFloat(d.google_spend) || 0) + (parseFloat(d.facebook_spend) || 0);
    const revenue = parseFloat(d.total_revenue) || 0;
    return {
      date: format(parseISO(d.date), 'MMM d'),
      roas: spend > 0 ? revenue / spend : 0,
    };
  });

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4">
      <h3 className="text-gray-600 text-sm font-medium mb-4">Daily ROAS Trend</h3>
      <ResponsiveContainer width="100%" height={height}>
        <LineChart data={chartData}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
          <XAxis dataKey="date" tick={{ fill: '#6b7280', fontSize: 11 }} tickLine={false} axisLine={false} />
          <YAxis tick={{ fill: '#6b7280', fontSize: 11 }} tickLine={false} axisLine={false} tickFormatter={(v) => `${v}x`} />
          <Tooltip 
            contentStyle={{ backgroundColor: '#fff', border: '1px solid #e5e7eb', borderRadius: '8px', fontSize: '12px' }}
            formatter={(value: number) => [`${value.toFixed(2)}x`, 'ROAS']}
          />
          {/* Target line at 2x */}
          <Line type="monotone" dataKey={() => 2} stroke="#d1d5db" strokeDasharray="5 5" dot={false} name="Target (2x)" />
          <Line type="monotone" dataKey="roas" name="ROAS" stroke={COLORS.primary} strokeWidth={2} dot={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function SessionsChart({ data, height = 280 }: { data: any[]; height?: number }) {
  const chartData = [...data].reverse().map(d => ({
    date: format(parseISO(d.date), 'MMM d'),
    sessions: parseInt(d.sessions) || 0,
    transactions: parseInt(d.transactions) || 0,
    convRate: d.sessions > 0 ? (d.transactions / d.sessions) * 100 : 0,
  }));

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4">
      <h3 className="text-gray-600 text-sm font-medium mb-4">Sessions & Conversion Rate</h3>
      <ResponsiveContainer width="100%" height={height}>
        <LineChart data={chartData}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
          <XAxis dataKey="date" tick={{ fill: '#6b7280', fontSize: 11 }} tickLine={false} axisLine={false} />
          <YAxis yAxisId="left" tick={{ fill: '#6b7280', fontSize: 11 }} tickLine={false} axisLine={false} />
          <YAxis yAxisId="right" orientation="right" tick={{ fill: '#6b7280', fontSize: 11 }} tickLine={false} axisLine={false} tickFormatter={(v) => `${v}%`} />
          <Tooltip contentStyle={{ backgroundColor: '#fff', border: '1px solid #e5e7eb', borderRadius: '8px', fontSize: '12px' }} />
          <Legend wrapperStyle={{ fontSize: '12px' }} />
          <Line yAxisId="left" type="monotone" dataKey="sessions" name="Sessions" stroke={COLORS.secondary} strokeWidth={2} dot={false} />
          <Line yAxisId="right" type="monotone" dataKey="convRate" name="Conv. Rate %" stroke={COLORS.primary} strokeWidth={2} dot={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function OrganicVsPaidChart({ trends, gscData }: { trends: any[]; gscData: any[] }) {
  // Merge paid clicks with organic clicks by date
  const dateMap = new Map();
  
  trends.forEach(d => {
    const date = d.date;
    if (!dateMap.has(date)) dateMap.set(date, { date });
    dateMap.get(date).paidClicks = (parseFloat(d.total_clicks) || 0);
  });
  
  gscData.forEach(d => {
    const date = d.date;
    if (!dateMap.has(date)) dateMap.set(date, { date });
    dateMap.get(date).organicClicks = parseInt(d.clicks) || 0;
  });

  const chartData = Array.from(dateMap.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-30)
    .map(d => ({
      ...d,
      date: format(parseISO(d.date), 'MMM d'),
    }));

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4">
      <h3 className="text-gray-600 text-sm font-medium mb-4">Organic vs Paid Traffic</h3>
      <ResponsiveContainer width="100%" height={280}>
        <BarChart data={chartData}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
          <XAxis dataKey="date" tick={{ fill: '#6b7280', fontSize: 11 }} tickLine={false} axisLine={false} />
          <YAxis tick={{ fill: '#6b7280', fontSize: 11 }} tickLine={false} axisLine={false} />
          <Tooltip contentStyle={{ backgroundColor: '#fff', border: '1px solid #e5e7eb', borderRadius: '8px', fontSize: '12px' }} />
          <Legend wrapperStyle={{ fontSize: '12px' }} />
          <Bar dataKey="organicClicks" name="Organic" fill="#22c55e" stackId="a" />
          <Bar dataKey="paidClicks" name="Paid" fill="#3b82f6" stackId="a" />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function TopQueriesTable({ data }: { data: any[] }) {
  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4">
      <h3 className="text-gray-600 text-sm font-medium mb-4">Top Search Queries (Organic)</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200">
              <th className="text-left py-2 px-2 text-gray-500 font-medium text-xs">Query</th>
              <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Clicks</th>
              <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Impr.</th>
              <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">CTR</th>
            </tr>
          </thead>
          <tbody>
            {data.slice(0, 8).map((row, i) => (
              <tr key={i} className="border-b border-gray-100 hover:bg-gray-50">
                <td className="py-2 px-2 text-gray-900 truncate max-w-[200px]">{row.query_text}</td>
                <td className="text-right py-2 px-2 text-emerald-600 font-medium">{parseInt(row.total_clicks).toLocaleString()}</td>
                <td className="text-right py-2 px-2 text-gray-600">{parseInt(row.total_impressions).toLocaleString()}</td>
                <td className="text-right py-2 px-2 text-gray-600">{parseFloat(row.ctr || 0).toFixed(1)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ChannelTable({ data }: { data: any[] }) {
  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4">
      <h3 className="text-gray-600 text-sm font-medium mb-4">Traffic Sources (GA4)</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200">
              <th className="text-left py-2 px-2 text-gray-500 font-medium text-xs">Source / Medium</th>
              <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Sessions</th>
              <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Revenue</th>
              <th className="text-right py-2 px-2 text-gray-500 font-medium text-xs">Orders</th>
            </tr>
          </thead>
          <tbody>
            {data.slice(0, 10).map((row, i) => (
              <tr key={i} className="border-b border-gray-100 hover:bg-gray-50">
                <td className="py-2 px-2 text-gray-900">
                  <span className="font-medium">{row.source}</span>
                  <span className="text-gray-400"> / {row.medium}</span>
                </td>
                <td className="text-right py-2 px-2 text-gray-600">{parseInt(row.sessions).toLocaleString()}</td>
                <td className="text-right py-2 px-2 text-emerald-600">{formatCurrency(parseFloat(row.revenue || 0))}</td>
                <td className="text-right py-2 px-2 text-gray-600">{parseInt(row.transactions || 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ============ GENERATE INSIGHTS ============
function generateInsights(metrics: MetricsData, trends: TrendsData | null): Insight[] {
  const insights: Insight[] = [];
  
  const { summary, previousPeriod, googleAds, facebookAds, googleAdsPrev, facebookAdsPrev } = metrics;
  
  // ROAS insights
  const roasChange = calculateChange(summary.blendedRoas, previousPeriod.blendedRoas);
  if (roasChange > 20) {
    insights.push({
      type: 'positive',
      title: 'ROAS improving significantly',
      description: `Blended ROAS increased ${roasChange.toFixed(0)}% vs prior period. Your ad spend is becoming more efficient.`,
      metric: `${summary.blendedRoas.toFixed(2)}x vs ${previousPeriod.blendedRoas.toFixed(2)}x`
    });
  } else if (roasChange < -20) {
    insights.push({
      type: 'negative',
      title: 'ROAS declining',
      description: `Blended ROAS dropped ${Math.abs(roasChange).toFixed(0)}% vs prior period. Review ad targeting and creative.`,
      metric: `${summary.blendedRoas.toFixed(2)}x vs ${previousPeriod.blendedRoas.toFixed(2)}x`
    });
  }

  // Channel comparison
  const googleRoas = parseFloat(googleAds?.roas || 0);
  const fbRoas = parseFloat(facebookAds?.roas || 0);
  const googleSpend = parseFloat(googleAds?.spend || 0);
  const fbSpend = parseFloat(facebookAds?.spend || 0);
  
  if (googleRoas > 0 && fbRoas > 0) {
    if (fbRoas > googleRoas * 1.5 && fbSpend < googleSpend * 0.3) {
      insights.push({
        type: 'action',
        title: 'Consider shifting budget to Facebook',
        description: `Facebook ROAS (${fbRoas.toFixed(2)}x) is significantly higher than Google (${googleRoas.toFixed(2)}x), but you're only spending ${((fbSpend / (googleSpend + fbSpend)) * 100).toFixed(0)}% of budget there.`,
      });
    } else if (googleRoas > fbRoas * 1.5 && googleSpend < fbSpend * 0.3) {
      insights.push({
        type: 'action',
        title: 'Consider shifting budget to Google',
        description: `Google ROAS (${googleRoas.toFixed(2)}x) is significantly higher than Facebook (${fbRoas.toFixed(2)}x), but you're only spending ${((googleSpend / (googleSpend + fbSpend)) * 100).toFixed(0)}% of budget there.`,
      });
    }
  }

  // Spend vs Revenue
  const spendChange = calculateChange(summary.totalSpend, previousPeriod.totalSpend);
  const revenueChange = calculateChange(summary.totalRevenue, previousPeriod.totalRevenue);
  
  if (spendChange > 20 && revenueChange < 5) {
    insights.push({
      type: 'negative',
      title: 'Increased spend not driving revenue',
      description: `Ad spend increased ${spendChange.toFixed(0)}% but revenue only changed ${revenueChange.toFixed(0)}%. Check for diminishing returns.`,
    });
  }

  // Organic traffic
  const organicChange = calculateChange(summary.organicClicks, previousPeriod.organicClicks);
  if (organicChange > 15) {
    insights.push({
      type: 'positive',
      title: 'Organic traffic growing',
      description: `Organic clicks up ${organicChange.toFixed(0)}% — SEO efforts are paying off. This is free traffic!`,
    });
  } else if (organicChange < -15) {
    insights.push({
      type: 'negative',
      title: 'Organic traffic declining',
      description: `Organic clicks down ${Math.abs(organicChange).toFixed(0)}%. Check for ranking drops or technical issues.`,
    });
  }

  // Conversion rate
  const convRate = summary.sessions > 0 ? (summary.transactions / summary.sessions) * 100 : 0;
  if (convRate < 1) {
    insights.push({
      type: 'action',
      title: 'Low conversion rate',
      description: `Only ${convRate.toFixed(2)}% of sessions convert. Focus on landing page optimization and checkout flow.`,
    });
  }

  // Sessions trend
  const sessionsChange = calculateChange(summary.sessions, previousPeriod.sessions);
  if (sessionsChange > 25) {
    insights.push({
      type: 'positive',
      title: 'Strong traffic growth',
      description: `Sessions up ${sessionsChange.toFixed(0)}% vs prior period.`,
    });
  }

  return insights.slice(0, 5); // Max 5 insights
}

// ============ MAIN PAGE ============
export default function MarketingPage() {
  const [metrics, setMetrics] = useState<MetricsData | null>(null);
  const [trends, setTrends] = useState<TrendsData | null>(null);
  const [channels, setChannels] = useState<ChannelsData | null>(null);
  const [days, setDays] = useState(30);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'insights' | 'performance' | 'channels'>('insights');

  const fetchData = async () => {
    setLoading(true);
    try {
      const [metricsRes, trendsRes, channelsRes] = await Promise.all([
        fetch(`/api/metrics/marketing?days=${days}`),
       fetch(`/api/metrics/marketing?type=trends&days=${days}`),
fetch(`/api/metrics/marketing?type=channels&days=${days}`)
      ]);
      
      const [metricsData, trendsData, channelsData] = await Promise.all([
        metricsRes.json(),
        trendsRes.json(),
        channelsRes.json()
      ]);

      setMetrics(metricsData);
      setTrends(trendsData);
      setChannels(channelsData);
    } catch (error) {
      console.error('Error fetching data:', error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [days]);

  const insights = metrics ? generateInsights(metrics, trends) : [];

  if (loading && !metrics) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="flex items-center gap-3 text-gray-500">
          <RefreshCw className="w-5 h-5 animate-spin" />
          <span>Loading marketing data...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-cls-navy">Marketing ROI</h1>
          <p className="text-gray-600">Ad spend efficiency and channel performance</p>
        </div>
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-1 bg-gray-100 rounded-lg p-1">
            {[7, 14, 30, 90].map((d) => (
              <button
                key={d}
                onClick={() => setDays(d)}
                className={`px-3 py-1.5 text-sm rounded-md transition-colors ${
                  days === d ? 'bg-cls-navy text-white' : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                {d}d
              </button>
            ))}
          </div>
          <button onClick={fetchData} className="p-2 text-gray-500 hover:text-gray-700" disabled={loading}>
            <RefreshCw className={`w-5 h-5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Summary KPIs with comparison */}
      {metrics && (
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-4">
          <KPICard 
            title="Ad Spend" 
            value={metrics.summary.totalSpend} 
            previousValue={metrics.previousPeriod.totalSpend}
            format="currency" 
            icon={DollarSign}
            invertColors={true}
          />
          <KPICard 
            title="Ad Revenue" 
            value={metrics.summary.totalRevenue} 
            previousValue={metrics.previousPeriod.totalRevenue}
            format="currency" 
            icon={ShoppingCart}
          />
          <KPICard 
            title="Blended ROAS" 
            value={metrics.summary.blendedRoas} 
            previousValue={metrics.previousPeriod.blendedRoas}
            suffix="x" 
            icon={Target}
          />
          <KPICard 
            title="Sessions" 
            value={metrics.summary.sessions} 
            previousValue={metrics.previousPeriod.sessions}
            format="number" 
            icon={Eye}
          />
          <KPICard 
            title="Orders" 
            value={metrics.summary.transactions} 
            previousValue={metrics.previousPeriod.transactions}
            format="number" 
            icon={ShoppingCart}
          />
          <KPICard 
            title="Organic Clicks" 
            value={metrics.summary.organicClicks} 
            previousValue={metrics.previousPeriod.organicClicks}
            format="number" 
            icon={MousePointerClick}
          />
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-1 border-b border-gray-200">
        {(['insights', 'performance', 'channels'] as const).map((tab) => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
              activeTab === tab
                ? 'border-cls-navy text-cls-navy'
                : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            {tab === 'insights' ? '📊 Insights' : tab === 'performance' ? '📈 Performance' : '🔀 Channels'}
          </button>
        ))}
      </div>

      {/* Insights Tab */}
      {activeTab === 'insights' && metrics && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            <InsightsPanel insights={insights} />
            {trends && <SpendVsRevenueChart data={trends.paid} />}
          </div>
          <div className="space-y-6">
            <ChannelEfficiency 
              googleAds={metrics.googleAds} 
              facebookAds={metrics.facebookAds} 
              ga4={metrics.ga4} 
            />
            <MarketingFunnel metrics={metrics} ga4={metrics.ga4} />
          </div>
        </div>
      )}

      {/* Performance Tab */}
      {activeTab === 'performance' && metrics && trends && (
        <div className="space-y-6">
          {/* Platform breakdown */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="bg-white border border-gray-200 rounded-lg p-4">
              <h3 className="text-gray-700 font-semibold mb-4 flex items-center gap-2">
                <div className="w-3 h-3 rounded-full bg-[#4285f4]" />
                Google Ads
              </h3>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <p className="text-xs text-gray-500">Spend</p>
                  <p className="text-lg font-bold text-gray-800">{formatCurrency(parseFloat(metrics.googleAds?.spend || 0))}</p>
                </div>
                <div>
                  <p className="text-xs text-gray-500">ROAS</p>
                  <p className="text-lg font-bold text-emerald-600">{parseFloat(metrics.googleAds?.roas || 0).toFixed(2)}x</p>
                </div>
                <div>
                  <p className="text-xs text-gray-500">Clicks</p>
                  <p className="text-lg font-bold text-gray-800">{formatNumber(parseFloat(metrics.googleAds?.clicks || 0))}</p>
                </div>
                <div>
                  <p className="text-xs text-gray-500">CPC</p>
                  <p className="text-lg font-bold text-gray-800">${parseFloat(metrics.googleAds?.cpc || 0).toFixed(2)}</p>
                </div>
              </div>
            </div>
            
            <div className="bg-white border border-gray-200 rounded-lg p-4">
              <h3 className="text-gray-700 font-semibold mb-4 flex items-center gap-2">
                <div className="w-3 h-3 rounded-full bg-[#1877f2]" />
                Facebook Ads
              </h3>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <p className="text-xs text-gray-500">Spend</p>
                  <p className="text-lg font-bold text-gray-800">{formatCurrency(parseFloat(metrics.facebookAds?.spend || 0))}</p>
                </div>
                <div>
                  <p className="text-xs text-gray-500">ROAS</p>
                  <p className="text-lg font-bold text-emerald-600">{parseFloat(metrics.facebookAds?.roas || 0).toFixed(2)}x</p>
                </div>
                <div>
                  <p className="text-xs text-gray-500">Clicks</p>
                  <p className="text-lg font-bold text-gray-800">{formatNumber(parseFloat(metrics.facebookAds?.clicks || 0))}</p>
                </div>
                <div>
                  <p className="text-xs text-gray-500">CPC</p>
                  <p className="text-lg font-bold text-gray-800">${parseFloat(metrics.facebookAds?.cpc || 0).toFixed(2)}</p>
                </div>
              </div>
            </div>
          </div>

          {/* Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <RoasChart data={trends.paid} />
            <SessionsChart data={trends.ga4} />
          </div>
        </div>
      )}

      {/* Channels Tab */}
      {activeTab === 'channels' && channels && trends && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <OrganicVsPaidChart trends={trends.paid} gscData={trends.organic} />
          <TopQueriesTable data={channels.topQueries} />
          <div className="lg:col-span-2">
            <ChannelTable data={channels.channels} />
          </div>
        </div>
      )}
    </div>
  );
}