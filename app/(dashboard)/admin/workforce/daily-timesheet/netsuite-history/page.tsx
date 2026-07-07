'use client';

// Admin NetSuite employee_time history. Per-employee daily hours from
// NetSuite, weekly rollups, and NS-vs-CLS variance.

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft, Clock, Loader2, Search, ChevronRight, AlertTriangle, X, Calendar,
} from 'lucide-react';

interface EmpRow {
  id: number;
  employee_number: string;
  first_name: string;
  last_name: string;
  preferred_name: string | null;
  netsuite_id: string | null;
  row_count: number;
  latest_date: string | null;
  has_name_only_rows: boolean;
}

interface DailyRow {
  work_date: string;
  payroll_item: string | null;
  hours: string;
  entries: number;
  name_matched: boolean;
}

interface WeeklyRow {
  week_start: string;
  hours: string;
  entries: number;
}

interface VarianceRow {
  work_date: string;
  ns_hours: number;
  cls_hours: number;
  diff: number;
  flagged: boolean;
}

function parseYmd(d: string | null): Date | null {
  if (!d) return null;
  const ymd = String(d).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const [y, m, day] = ymd.split('-').map(Number);
  return new Date(y, m - 1, day, 12);
}

const fmtDate = (d: string | null) => {
  const dt = parseYmd(d);
  return dt ? dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : '—';
};

const fmtShort = (d: string | null) => {
  const dt = parseYmd(d);
  return dt ? dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
};

function defaultRange() {
  const today = new Date();
  const start = new Date(today);
  start.setDate(start.getDate() - 14);
  return { start: start.toISOString().slice(0, 10), end: today.toISOString().slice(0, 10) };
}

function displayName(e: { first_name: string; last_name: string; preferred_name: string | null }) {
  return e.preferred_name ? `${e.preferred_name} ${e.last_name}` : `${e.first_name} ${e.last_name}`;
}

export default function NetSuiteTimeHistoryPage() {
  const [employees, setEmployees] = useState<EmpRow[]>([]);
  const [empLoading, setEmpLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<EmpRow | null>(null);

  const [{ start, end }, setRange] = useState(defaultRange());
  const [tab, setTab] = useState<'daily' | 'weekly' | 'variance'>('daily');

  const [daily, setDaily] = useState<DailyRow[]>([]);
  const [weekly, setWeekly] = useState<WeeklyRow[]>([]);
  const [variance, setVariance] = useState<VarianceRow[]>([]);
  const [threshold, setThreshold] = useState(0.25);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let dead = false;
    (async () => {
      try {
        const data = await fetch('/api/workforce/netsuite-time-history?view=employees').then((r) => r.json());
        if (!dead) setEmployees(data.employees ?? []);
      } catch {
        if (!dead) setError('Failed to load employees');
      } finally {
        if (!dead) setEmpLoading(false);
      }
    })();
    return () => { dead = true; };
  }, []);

  const loadForEmployee = useCallback(async (emp: EmpRow) => {
    setLoading(true);
    setError('');
    try {
      const qs = `employee_id=${emp.id}&start=${start}&end=${end}`;
      const [d, w, v] = await Promise.all([
        fetch(`/api/workforce/netsuite-time-history?view=daily&${qs}`).then((r) => r.json()),
        fetch(`/api/workforce/netsuite-time-history?view=weekly&${qs}`).then((r) => r.json()),
        fetch(`/api/workforce/netsuite-time-history?view=variance&${qs}`).then((r) => r.json()),
      ]);
      setDaily(d.daily ?? []);
      setWeekly(w.weekly ?? []);
      setVariance(v.variance ?? []);
      setThreshold(v.threshold ?? 0.25);
    } catch {
      setError('Failed to load time history');
    }
    setLoading(false);
  }, [start, end]);

  useEffect(() => {
    if (selected) loadForEmployee(selected);
  }, [selected, loadForEmployee]);

  const filteredEmployees = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter((e) =>
      `${e.first_name} ${e.last_name} ${e.preferred_name ?? ''} ${e.employee_number}`.toLowerCase().includes(q),
    );
  }, [employees, search]);

  const flaggedCount = useMemo(() => variance.filter((v) => v.flagged).length, [variance]);
  const totalNs = useMemo(() => daily.reduce((a, r) => a + Number(r.hours), 0), [daily]);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div>
        <Link href="/admin/workforce/daily-timesheet" className="inline-flex items-center gap-1 text-xs text-gray-500 hover:text-gray-700">
          <ArrowLeft className="w-3.5 h-3.5" /> Daily Timesheet
        </Link>
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3 mt-1">
          <div className="w-10 h-10 bg-blue-100 rounded-xl flex items-center justify-center">
            <Clock className="w-5 h-5 text-blue-600" />
          </div>
          NetSuite Time History
        </h1>
        <p className="text-sm text-gray-500 mt-1">
          Historical employee_time entries from NetSuite, with weekly rollups and CLS-vs-NS variance.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[280px,1fr] gap-6">
        {/* Employees */}
        <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="p-3 border-b border-gray-100">
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search employee…"
                className="w-full pl-9 pr-3 py-2 text-sm border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
              />
            </div>
          </div>
          <div className="max-h-[70vh] overflow-y-auto">
            {empLoading ? (
              <div className="p-6 text-center text-gray-400 text-sm flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Loading…
              </div>
            ) : filteredEmployees.length === 0 ? (
              <div className="p-6 text-center text-gray-400 text-sm">No employees with NS time rows.</div>
            ) : (
              <ul className="divide-y divide-gray-50">
                {filteredEmployees.map((e) => (
                  <li key={e.id}>
                    <button
                      onClick={() => setSelected(e)}
                      className={`w-full text-left px-3 py-2.5 hover:bg-gray-50 flex items-center justify-between gap-2 ${selected?.id === e.id ? 'bg-blue-50' : ''}`}
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-gray-900 truncate flex items-center gap-1.5">
                          {displayName(e)}
                          {e.has_name_only_rows && (
                            <span title="Some rows match by name only — resync employee_time once the NS internal-id backfill runs.">
                              <AlertTriangle className="w-3 h-3 text-amber-500 shrink-0" />
                            </span>
                          )}
                        </p>
                        <p className="text-[11px] text-gray-500 truncate">
                          {e.employee_number} · {e.row_count} rows · last {fmtShort(e.latest_date)}
                        </p>
                      </div>
                      <ChevronRight className="w-4 h-4 text-gray-300 shrink-0" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* Detail */}
        <div className="space-y-4">
          {!selected ? (
            <div className="bg-white border border-gray-200 rounded-2xl shadow-sm p-12 text-center text-gray-400">
              <Clock className="w-10 h-10 mx-auto mb-3 opacity-40" />
              <p>Pick an employee to view their NetSuite time history.</p>
            </div>
          ) : (
            <>
              <div className="bg-white border border-gray-200 rounded-2xl shadow-sm p-5 space-y-3">
                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">Start</label>
                    <input
                      type="date" value={start}
                      onChange={(e) => setRange((r) => ({ ...r, start: e.target.value }))}
                      className="border border-gray-200 rounded-xl px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">End</label>
                    <input
                      type="date" value={end}
                      onChange={(e) => setRange((r) => ({ ...r, end: e.target.value }))}
                      className="border border-gray-200 rounded-xl px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="ml-auto flex items-center gap-3 text-xs text-gray-500">
                    <span className="flex items-center gap-1"><Calendar className="w-3.5 h-3.5" /> {totalNs.toFixed(2)} NS hrs</span>
                    {flaggedCount > 0 && (
                      <span className="flex items-center gap-1 text-amber-700">
                        <AlertTriangle className="w-3.5 h-3.5" /> {flaggedCount} variance day{flaggedCount === 1 ? '' : 's'}
                      </span>
                    )}
                  </div>
                </div>

                {/* Tabs */}
                <div className="flex gap-1 border-b border-gray-100">
                  {(['daily', 'weekly', 'variance'] as const).map((t) => (
                    <button
                      key={t}
                      onClick={() => setTab(t)}
                      className={`px-3 py-2 text-xs font-medium capitalize border-b-2 transition-colors ${
                        tab === t ? 'border-blue-600 text-blue-700' : 'border-transparent text-gray-500 hover:text-gray-700'
                      }`}
                    >
                      {t === 'variance' ? `Variance (>${threshold}h)` : t}
                    </button>
                  ))}
                </div>
              </div>

              {error && (
                <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center justify-between">
                  <span>{error}</span>
                  <button onClick={() => setError('')}><X className="w-4 h-4" /></button>
                </div>
              )}

              <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
                {loading ? (
                  <div className="p-12 text-center text-gray-400 text-sm flex items-center justify-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" /> Loading…
                  </div>
                ) : tab === 'daily' ? (
                  daily.length === 0 ? (
                    <div className="p-12 text-center text-gray-400 text-sm">No NS time rows in this range.</div>
                  ) : (
                    <table className="min-w-full text-sm">
                      <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
                        <tr>
                          <th className="px-4 py-3 text-left font-semibold">Date</th>
                          <th className="px-4 py-3 text-left font-semibold">Payroll Item</th>
                          <th className="px-4 py-3 text-right font-semibold">Hours</th>
                          <th className="px-4 py-3 text-right font-semibold">Entries</th>
                          <th className="px-4 py-3"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {daily.map((r, i) => (
                          <tr key={`${r.work_date}-${r.payroll_item}-${i}`} className="hover:bg-gray-50/50">
                            <td className="px-4 py-3 text-gray-900">{fmtDate(r.work_date)}</td>
                            <td className="px-4 py-3 text-gray-700">{r.payroll_item ?? '—'}</td>
                            <td className="px-4 py-3 text-right font-medium text-gray-900">{Number(r.hours).toFixed(2)}</td>
                            <td className="px-4 py-3 text-right text-gray-500">{r.entries}</td>
                            <td className="px-4 py-3">
                              {r.name_matched && (
                                <span title="Joined by name; resync after employee_internal_id backfill." className="inline-flex">
                                  <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )
                ) : tab === 'weekly' ? (
                  weekly.length === 0 ? (
                    <div className="p-12 text-center text-gray-400 text-sm">No data.</div>
                  ) : (
                    <table className="min-w-full text-sm">
                      <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
                        <tr>
                          <th className="px-4 py-3 text-left font-semibold">Week Starting</th>
                          <th className="px-4 py-3 text-right font-semibold">Hours</th>
                          <th className="px-4 py-3 text-right font-semibold">Entries</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {weekly.map((r) => (
                          <tr key={r.week_start} className="hover:bg-gray-50/50">
                            <td className="px-4 py-3 text-gray-900">{fmtDate(r.week_start)}</td>
                            <td className="px-4 py-3 text-right font-medium text-gray-900">{Number(r.hours).toFixed(2)}</td>
                            <td className="px-4 py-3 text-right text-gray-500">{r.entries}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )
                ) : variance.length === 0 ? (
                  <div className="p-12 text-center text-gray-400 text-sm">No data to compare.</div>
                ) : (
                  <table className="min-w-full text-sm">
                    <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
                      <tr>
                        <th className="px-4 py-3 text-left font-semibold">Date</th>
                        <th className="px-4 py-3 text-right font-semibold">NS Hours</th>
                        <th className="px-4 py-3 text-right font-semibold">CLS Hours</th>
                        <th className="px-4 py-3 text-right font-semibold">Δ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {variance.map((r) => (
                        <tr key={r.work_date} className={`hover:bg-gray-50/50 ${r.flagged ? 'bg-amber-50/50' : ''}`}>
                          <td className="px-4 py-3 text-gray-900 flex items-center gap-2">
                            {r.flagged && <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />}
                            {fmtDate(r.work_date)}
                          </td>
                          <td className="px-4 py-3 text-right text-gray-700">{r.ns_hours.toFixed(2)}</td>
                          <td className="px-4 py-3 text-right text-gray-700">{r.cls_hours.toFixed(2)}</td>
                          <td className={`px-4 py-3 text-right font-semibold ${r.flagged ? 'text-amber-700' : 'text-gray-900'}`}>
                            {r.diff > 0 ? '+' : ''}{r.diff.toFixed(2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
