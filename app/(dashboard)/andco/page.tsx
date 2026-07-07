'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Wallet, Coins, PiggyBank, Receipt, TrendingUp, Calendar, DollarSign, AlertCircle } from 'lucide-react';

interface Summary {
  portfolio: {
    active_loan_count: number;
    total_principal_outstanding: number;
    total_principal_originated: number;
    total_interest_collected_ytd: number;
    next_payment_due: string | null;
    next_payment_amount: number | null;
  };
  capital: {
    total_raised: number;
    total_distributed: number;
    net_capital: number;
  };
  expenses: {
    total_ytd: number;
    by_category: Array<{ category: string; total: number }>;
  };
}

function money(n: number): string {
  return n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 0 });
}

export default function AndcoDashboardPage() {
  const [data, setData] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/andco/summary')
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        if (d) setData(d);
        setLoading(false);
      });
  }, []);

  if (loading) return <div className="p-6 text-gray-500">Loading…</div>;
  if (!data) return <div className="p-6 text-red-500">Could not load summary.</div>;

  const { portfolio, capital, expenses } = data;

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Wallet className="w-6 h-6 text-emerald-600" />
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">Andco Group</h1>
          <p className="text-sm text-gray-500">Family investment arm — lending, capital, and operating expenses</p>
        </div>
      </div>

      {/* Top metrics */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <MetricCard
          label="Active Loans"
          value={String(portfolio.active_loan_count)}
          sub={`${money(portfolio.total_principal_outstanding)} outstanding`}
          icon={Coins}
          color="emerald"
        />
        <MetricCard
          label="Principal Originated"
          value={money(portfolio.total_principal_originated)}
          sub="All loans, lifetime"
          icon={TrendingUp}
          color="blue"
        />
        <MetricCard
          label="Interest Collected"
          value={money(portfolio.total_interest_collected_ytd)}
          sub="YTD"
          icon={DollarSign}
          color="amber"
        />
        <MetricCard
          label="Net Capital"
          value={money(capital.net_capital)}
          sub={`${money(capital.total_raised)} raised`}
          icon={PiggyBank}
          color="purple"
        />
      </div>

      {/* Next payment + OpEx */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white border border-gray-200 rounded-xl p-5">
          <div className="flex items-center gap-2 mb-3">
            <Calendar className="w-4 h-4 text-gray-400" />
            <h2 className="text-sm font-semibold text-gray-900">Next payment due</h2>
          </div>
          {portfolio.next_payment_due ? (
            <>
              <p className="text-3xl font-semibold text-gray-900">{money(portfolio.next_payment_amount ?? 0)}</p>
              <p className="text-sm text-gray-500 mt-1">{portfolio.next_payment_due}</p>
            </>
          ) : (
            <p className="text-sm text-gray-500">No upcoming scheduled payments.</p>
          )}
          <Link href="/andco/loans" className="inline-block mt-4 text-sm text-cls-blue hover:underline">
            View all loans →
          </Link>
        </div>

        <div className="bg-white border border-gray-200 rounded-xl p-5">
          <div className="flex items-center gap-2 mb-3">
            <Receipt className="w-4 h-4 text-gray-400" />
            <h2 className="text-sm font-semibold text-gray-900">Operating expenses YTD</h2>
          </div>
          <p className="text-3xl font-semibold text-gray-900">{money(expenses.total_ytd)}</p>
          <div className="mt-3 space-y-1">
            {expenses.by_category.slice(0, 5).map(c => (
              <div key={c.category} className="flex items-center justify-between text-xs text-gray-600">
                <span className="capitalize">{c.category.replace(/_/g, ' ')}</span>
                <span>{money(c.total)}</span>
              </div>
            ))}
            {expenses.by_category.length === 0 && (
              <p className="text-xs text-gray-400">No expenses recorded yet.</p>
            )}
          </div>
        </div>
      </div>

      {/* Quick actions */}
      <div className="bg-gradient-to-br from-emerald-50 to-blue-50 border border-emerald-100 rounded-xl p-5">
        <div className="flex items-center gap-2 mb-3">
          <AlertCircle className="w-4 h-4 text-emerald-600" />
          <h2 className="text-sm font-semibold text-gray-900">Get started</h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <Link href="/andco/loans/new" className="bg-white rounded-lg px-4 py-3 border border-gray-200 hover:border-emerald-300 hover:shadow-sm transition text-sm">
            <span className="font-medium text-gray-900">+ New loan</span>
            <p className="text-xs text-gray-500 mt-0.5">Record a loan you've made</p>
          </Link>
          <Link href="/andco/borrowers" className="bg-white rounded-lg px-4 py-3 border border-gray-200 hover:border-emerald-300 hover:shadow-sm transition text-sm">
            <span className="font-medium text-gray-900">+ New borrower</span>
            <p className="text-xs text-gray-500 mt-0.5">Add a company or individual</p>
          </Link>
          <Link href="/andco/capital" className="bg-white rounded-lg px-4 py-3 border border-gray-200 hover:border-emerald-300 hover:shadow-sm transition text-sm">
            <span className="font-medium text-gray-900">+ Capital event</span>
            <p className="text-xs text-gray-500 mt-0.5">Record inflows / distributions</p>
          </Link>
        </div>
      </div>
    </div>
  );
}

function MetricCard({ label, value, sub, icon: Icon, color }: {
  label: string; value: string; sub: string;
  icon: React.ComponentType<{ className?: string }>;
  color: 'emerald' | 'blue' | 'amber' | 'purple';
}) {
  const colorCls = {
    emerald: 'bg-emerald-50 text-emerald-700',
    blue: 'bg-blue-50 text-blue-700',
    amber: 'bg-amber-50 text-amber-700',
    purple: 'bg-purple-50 text-purple-700',
  }[color];
  return (
    <div className="bg-white border border-gray-200 rounded-xl p-5">
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">{label}</span>
        <span className={`w-8 h-8 rounded-lg flex items-center justify-center ${colorCls}`}>
          <Icon className="w-4 h-4" />
        </span>
      </div>
      <p className="text-2xl font-semibold text-gray-900">{value}</p>
      <p className="text-xs text-gray-500 mt-1">{sub}</p>
    </div>
  );
}
