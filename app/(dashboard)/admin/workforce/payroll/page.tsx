'use client';

// Payroll — create and process payroll runs.

import Link from 'next/link';
import { useState, useEffect, useCallback } from 'react';
import {
  DollarSign,
  Calendar,
  Users,
  CheckCircle,
  Clock,
  Send,
  Loader2,
  Plus,
  FileText,
  AlertCircle,
  RefreshCw,
  X,
  History,
  Tag,
} from 'lucide-react';
import { cn } from '@/lib/utils';

/* ---------- types ---------- */

interface PayrollRun {
  id: number;
  run_number: string;
  period_start: string;
  period_end: string;
  pay_date: string;
  status: string;
  employee_count: number;
  total_gross: number;
  total_deductions: number;
  total_taxes: number;
  total_net: number;
  external_provider: string | null;
  external_status: string | null;
  created_at: string;
}

/* ---------- helpers ---------- */

const STATUS_STYLES: Record<string, { label: string; cls: string; icon: typeof Clock }> = {
  draft:      { label: 'Draft',      cls: 'bg-gray-100 text-gray-700',    icon: FileText },
  processing: { label: 'Processing', cls: 'bg-blue-100 text-blue-700',    icon: Loader2 },
  approved:   { label: 'Approved',   cls: 'bg-amber-100 text-amber-700',  icon: CheckCircle },
  paid:       { label: 'Paid',       cls: 'bg-emerald-100 text-emerald-700', icon: DollarSign },
  voided:     { label: 'Voided',     cls: 'bg-red-100 text-red-700',      icon: AlertCircle },
};

const formatMoney = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n));

const formatDate = (d: string | null) =>
  d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';

const toInputDate = (d: Date) => d.toISOString().split('T')[0];

/* ---------- component ---------- */

export default function PayrollPage() {
  const [runs, setRuns] = useState<PayrollRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionLoading, setActionLoading] = useState<number | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [creating, setCreating] = useState(false);

  // Form fields — default to current biweekly period
  const today = new Date();
  const [periodStart, setPeriodStart] = useState(toInputDate(new Date(today.getFullYear(), today.getMonth(), 1)));
  const [periodEnd, setPeriodEnd] = useState(toInputDate(new Date(today.getFullYear(), today.getMonth() + 1, 0)));
  const [payDate, setPayDate] = useState(toInputDate(new Date(today.getFullYear(), today.getMonth() + 1, 5)));

  /* --- fetch --- */

  const fetchRuns = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/workforce/payroll');
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) setError('You need to sign in.');
        else if (res.status === 403) setError('Workforce module is not enabled for your tenant.');
        else setError(data.error || 'Failed to load payroll runs');
        setRuns([]);
      } else {
        const data = await res.json();
        setRuns(data.runs ?? []);
      }
    } catch {
      setError('Network error loading payroll runs');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchRuns();
  }, [fetchRuns]);

  /* --- create --- */

  const handleCreate = async () => {
    if (!periodStart || !periodEnd || !payDate) return;
    setCreating(true);
    setError('');
    try {
      const res = await fetch('/api/workforce/payroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'create', period_start: periodStart, period_end: periodEnd, pay_date: payDate }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || 'Failed to create payroll run');
      } else {
        setShowForm(false);
        await fetchRuns();
      }
    } catch {
      setError('Network error creating payroll run');
    }
    setCreating(false);
  };

  /* --- actions --- */

  const handleAction = async (runId: number, action: string) => {
    setActionLoading(runId);
    setError('');
    try {
      const res = await fetch('/api/workforce/payroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, payroll_run_id: runId }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || `Failed to ${action} payroll run`);
      } else {
        await fetchRuns();
      }
    } catch {
      setError(`Network error during ${action}`);
    }
    setActionLoading(null);
  };

  /* --- computed --- */

  const totalRuns = runs.length;
  const paidYTD = runs
    .filter((r) => r.status === 'paid')
    .reduce((sum, r) => sum + Number(r.total_net), 0);
  const nextPayDate = runs
    .filter((r) => r.status !== 'paid' && r.status !== 'voided')
    .sort((a, b) => a.pay_date.localeCompare(b.pay_date))[0]?.pay_date ?? null;

  /* --- render --- */

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
            <div className="w-10 h-10 bg-violet-100 rounded-xl flex items-center justify-center">
              <DollarSign className="w-5 h-5 text-violet-600" />
            </div>
            Payroll
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            Create, approve, and process payroll runs. Integrates with Check.com.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/admin/workforce/payroll-items"
            className="px-3 py-2.5 text-sm text-gray-700 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 flex items-center gap-2 shadow-sm transition-colors"
          >
            <Tag className="w-4 h-4" /> Payroll items
          </Link>
          <Link
            href="/admin/workforce/payroll/netsuite-history"
            className="px-3 py-2.5 text-sm text-gray-700 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 flex items-center gap-2 shadow-sm transition-colors"
          >
            <History className="w-4 h-4" /> NetSuite history
          </Link>
          <button
            onClick={() => setShowForm(!showForm)}
            className="px-4 py-2.5 text-sm text-white bg-violet-600 rounded-xl hover:bg-violet-700 flex items-center gap-2 shadow-sm transition-colors"
          >
            <Plus className="w-4 h-4" /> New run
          </button>
        </div>
      </div>

      {/* summary cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 bg-violet-50 rounded-lg flex items-center justify-center">
              <FileText className="w-4 h-4 text-violet-600" />
            </div>
            <div>
              <p className="text-xs text-gray-500 uppercase tracking-wide font-medium">Total Runs</p>
              <p className="text-xl font-bold text-gray-900">{totalRuns}</p>
            </div>
          </div>
        </div>
        <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 bg-emerald-50 rounded-lg flex items-center justify-center">
              <DollarSign className="w-4 h-4 text-emerald-600" />
            </div>
            <div>
              <p className="text-xs text-gray-500 uppercase tracking-wide font-medium">Paid YTD</p>
              <p className="text-xl font-bold text-gray-900">{formatMoney(paidYTD)}</p>
            </div>
          </div>
        </div>
        <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 bg-amber-50 rounded-lg flex items-center justify-center">
              <Calendar className="w-4 h-4 text-amber-600" />
            </div>
            <div>
              <p className="text-xs text-gray-500 uppercase tracking-wide font-medium">Next Pay Date</p>
              <p className="text-xl font-bold text-gray-900">{formatDate(nextPayDate)}</p>
            </div>
          </div>
        </div>
      </div>

      {/* create form */}
      {showForm && (
        <div className="bg-white border border-gray-200 rounded-2xl shadow-sm p-6 space-y-4">
          <h2 className="text-sm font-semibold text-gray-900">Create Payroll Run</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Period Start</label>
              <input
                type="date"
                value={periodStart}
                onChange={(e) => setPeriodStart(e.target.value)}
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500 focus:border-transparent"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Period End</label>
              <input
                type="date"
                value={periodEnd}
                onChange={(e) => setPeriodEnd(e.target.value)}
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500 focus:border-transparent"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Pay Date</label>
              <input
                type="date"
                value={payDate}
                onChange={(e) => setPayDate(e.target.value)}
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500 focus:border-transparent"
              />
            </div>
          </div>
          <div className="flex items-center gap-3 pt-2">
            <button
              onClick={handleCreate}
              disabled={creating || !periodStart || !periodEnd || !payDate}
              className={cn(
                'px-4 py-2 text-sm font-medium rounded-xl flex items-center gap-2 transition-colors shadow-sm',
                creating
                  ? 'bg-gray-100 text-gray-400 cursor-not-allowed'
                  : 'bg-violet-600 text-white hover:bg-violet-700',
              )}
            >
              {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              Create Run
            </button>
            <button
              onClick={() => setShowForm(false)}
              className="px-4 py-2 text-sm text-gray-500 hover:text-gray-700 transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* error */}
      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center justify-between">
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {error}
          </span>
          <button onClick={() => setError('')}><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* runs table */}
      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-16 text-center text-gray-400 flex flex-col items-center gap-3">
            <RefreshCw className="w-6 h-6 animate-spin" />
            <span className="text-sm">Loading payroll runs…</span>
          </div>
        ) : runs.length === 0 ? (
          <div className="p-16 text-center text-gray-400">
            <DollarSign className="w-10 h-10 mx-auto mb-3 opacity-40" />
            <p className="font-medium">No payroll runs</p>
            <p className="text-sm mt-1">Click &quot;New run&quot; to create your first payroll run.</p>
          </div>
        ) : (
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Run #</th>
                <th className="px-4 py-3 text-left font-semibold">Period</th>
                <th className="px-4 py-3 text-left font-semibold">Pay Date</th>
                <th className="px-4 py-3 text-right font-semibold">Employees</th>
                <th className="px-4 py-3 text-right font-semibold">Gross</th>
                <th className="px-4 py-3 text-right font-semibold">Net</th>
                <th className="px-4 py-3 text-left font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {runs.map((r) => {
                const status = STATUS_STYLES[r.status] ?? { label: r.status, cls: 'bg-gray-100 text-gray-700', icon: Clock };
                const isActioning = actionLoading === r.id;
                return (
                  <tr key={r.id} className="hover:bg-gray-50/50">
                    <td className="px-4 py-3 font-mono text-xs text-violet-700 font-medium">
                      {r.run_number}
                    </td>
                    <td className="px-4 py-3 text-gray-500 text-xs">
                      {formatDate(r.period_start)} – {formatDate(r.period_end)}
                    </td>
                    <td className="px-4 py-3 text-gray-500">{formatDate(r.pay_date)}</td>
                    <td className="px-4 py-3 text-right text-gray-700">
                      <span className="inline-flex items-center gap-1">
                        <Users className="w-3.5 h-3.5 text-gray-400" />
                        {r.employee_count}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right text-gray-700">{formatMoney(r.total_gross)}</td>
                    <td className="px-4 py-3 text-right font-semibold text-gray-900">{formatMoney(r.total_net)}</td>
                    <td className="px-4 py-3">
                      <span className={cn('inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold', status.cls)}>
                        {status.label}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {r.status === 'draft' && (
                        <button
                          onClick={() => handleAction(r.id, 'approve')}
                          disabled={isActioning}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-amber-50 text-amber-700 hover:bg-amber-100 transition-colors disabled:opacity-50"
                        >
                          {isActioning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle className="w-3.5 h-3.5" />}
                          Approve
                        </button>
                      )}
                      {r.status === 'approved' && (
                        <button
                          onClick={() => handleAction(r.id, 'process')}
                          disabled={isActioning}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 transition-colors disabled:opacity-50"
                        >
                          {isActioning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                          Process via Check.com
                        </button>
                      )}
                      {r.status === 'processing' && (
                        <button
                          onClick={() => handleAction(r.id, 'check_status')}
                          disabled={isActioning}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-violet-50 text-violet-700 hover:bg-violet-100 transition-colors disabled:opacity-50"
                        >
                          {isActioning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Clock className="w-3.5 h-3.5" />}
                          Check Status
                        </button>
                      )}
                      {(r.status === 'paid' || r.status === 'voided') && (
                        <span className="text-xs text-gray-400">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
