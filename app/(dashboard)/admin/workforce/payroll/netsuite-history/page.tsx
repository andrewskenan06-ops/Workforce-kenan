'use client';

// Admin NetSuite paycheck history. Pick an employee, see their checks in
// the selected date range, drill into line items, and see YTD + period
// totals by payroll-item type.

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft, DollarSign, Loader2, Search, ChevronRight, X, FileText, Calendar, Link2, ListChecks, Check, AlertCircle,
} from 'lucide-react';

interface EmployeeRow {
  id: number;
  employee_number: string;
  first_name: string;
  last_name: string;
  preferred_name: string | null;
  netsuite_id: string;
  employment_status: string;
  check_count: number;
  latest_check_date: string | null;
}

interface CheckRow {
  batch_number: string | null;
  check_date: string;
  period_start: string | null;
  period_end: string | null;
  gross: string;
  deductions: string;
  taxes: string;
  net_pay: string;
  hours: string;
  line_count: number;
}

interface LineRow {
  netsuite_internal_id: string;
  payroll_item: string | null;
  payroll_item_type: string | null;
  account: string | null;
  hours: string | null;
  amount: string | null;
  subject_wages: string | null;
  taxable_wages: string | null;
}

interface TypeSummaryRow {
  payroll_item_type: string;
  amount: string;
  hours: string;
  line_count: number;
}

interface YtdRow {
  payroll_item: string;
  payroll_item_type: string;
  amount: string;
  hours: string;
}

const money = (n: unknown) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n) || 0);

const fmtDate = (d: string | null) => {
  if (!d) return '—';
  const ymd = String(d).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return '—';
  const [y, m, day] = ymd.split('-').map(Number);
  return new Date(y, m - 1, day, 12).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

function defaultRange() {
  const today = new Date();
  const start = new Date(today.getFullYear(), 0, 1);
  return { start: start.toISOString().slice(0, 10), end: today.toISOString().slice(0, 10) };
}

function displayName(e: { first_name: string; last_name: string; preferred_name: string | null }) {
  return e.preferred_name ? `${e.preferred_name} ${e.last_name}` : `${e.first_name} ${e.last_name}`;
}

export default function NetSuitePayrollHistoryPage() {
  const [employees, setEmployees] = useState<EmployeeRow[]>([]);
  const [empLoading, setEmpLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<EmployeeRow | null>(null);

  const [{ start, end }, setRange] = useState(defaultRange());
  const year = useMemo(() => Number(end.slice(0, 4)), [end]);

  const [checks, setChecks] = useState<CheckRow[]>([]);
  const [summary, setSummary] = useState<TypeSummaryRow[]>([]);
  const [ytd, setYtd] = useState<YtdRow[]>([]);
  const [loadingChecks, setLoadingChecks] = useState(false);
  const [error, setError] = useState('');

  const [openCheck, setOpenCheck] = useState<CheckRow | null>(null);
  const [lines, setLines] = useState<LineRow[]>([]);
  const [linesLoading, setLinesLoading] = useState(false);

  const [showStatus, setShowStatus] = useState(false);
  const [statusRows, setStatusRows] = useState<Array<{
    id: number; employee_number: string; first_name: string; last_name: string;
    preferred_name: string | null; netsuite_id: string | null; employment_status: string;
    check_count: number; latest_check_date: string | null;
  }>>([]);
  const [statusLoading, setStatusLoading] = useState(false);

  const loadStatus = useCallback(async () => {
    setStatusLoading(true);
    try {
      const r = await fetch('/api/workforce/netsuite-payroll-history?view=link_status');
      const d = await r.json();
      setStatusRows(d.rows ?? []);
    } catch {
      setError('Failed to load link status');
    }
    setStatusLoading(false);
  }, []);

  const toggleStatus = useCallback(() => {
    setShowStatus((s) => {
      const next = !s;
      if (next && statusRows.length === 0) loadStatus();
      return next;
    });
  }, [statusRows.length, loadStatus]);

  const [backfilling, setBackfilling] = useState(false);
  const [backfillResult, setBackfillResult] = useState<{
    scanned: number;
    linked: Array<{ id: number; name: string; netsuite_id: string }>;
    ambiguous: Array<{ id: number; name: string; matches: string[] }>;
    unmatched: Array<{ id: number; name: string }>;
  } | null>(null);

  const runBackfill = useCallback(async () => {
    if (!confirm('Link all employees to their NetSuite paycheck history by name match? Employees that are already linked are not changed.')) return;
    setBackfilling(true);
    setBackfillResult(null);
    setError('');
    try {
      const res = await fetch('/api/workforce/netsuite-payroll-history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'backfill_employee_links' }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Backfill failed');
      } else {
        setBackfillResult(data);
        const r = await fetch('/api/workforce/netsuite-payroll-history?view=employees');
        const refreshed = await r.json();
        setEmployees(refreshed.employees ?? []);
        if (showStatus) loadStatus();
      }
    } catch {
      setError('Network error during backfill');
    }
    setBackfilling(false);
  }, []);

  useEffect(() => {
    let dead = false;
    (async () => {
      try {
        const res = await fetch('/api/workforce/netsuite-payroll-history?view=employees');
        const data = await res.json();
        if (!dead) setEmployees(data.employees ?? []);
      } catch {
        if (!dead) setError('Failed to load employees');
      } finally {
        if (!dead) setEmpLoading(false);
      }
    })();
    return () => { dead = true; };
  }, []);

  const loadForEmployee = useCallback(async (emp: EmployeeRow) => {
    setLoadingChecks(true);
    setError('');
    try {
      const qs = `employee_id=${emp.id}&start=${start}&end=${end}`;
      const [c, s, y] = await Promise.all([
        fetch(`/api/workforce/netsuite-payroll-history?view=checks&${qs}`).then((r) => r.json()),
        fetch(`/api/workforce/netsuite-payroll-history?view=type_summary&${qs}`).then((r) => r.json()),
        fetch(`/api/workforce/netsuite-payroll-history?view=ytd&employee_id=${emp.id}&year=${year}`).then((r) => r.json()),
      ]);
      setChecks(c.checks ?? []);
      setSummary(s.summary ?? []);
      setYtd(y.ytd ?? []);
    } catch {
      setError('Failed to load paychecks');
    }
    setLoadingChecks(false);
  }, [start, end, year]);

  useEffect(() => {
    if (selected) loadForEmployee(selected);
  }, [selected, loadForEmployee]);

  const openLines = useCallback(async (check: CheckRow) => {
    if (!selected) return;
    setOpenCheck(check);
    setLinesLoading(true);
    setLines([]);
    try {
      const qs = `employee_id=${selected.id}&check_date=${check.check_date}${check.batch_number ? `&batch=${encodeURIComponent(check.batch_number)}` : ''}`;
      const data = await fetch(`/api/workforce/netsuite-payroll-history?view=lines&${qs}`).then((r) => r.json());
      setLines(data.lines ?? []);
    } catch {
      setError('Failed to load line items');
    }
    setLinesLoading(false);
  }, [selected]);

  const filteredEmployees = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter((e) =>
      `${e.first_name} ${e.last_name} ${e.preferred_name ?? ''} ${e.employee_number}`.toLowerCase().includes(q),
    );
  }, [employees, search]);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <Link href="/admin/workforce/payroll" className="inline-flex items-center gap-1 text-xs text-gray-500 hover:text-gray-700">
            <ArrowLeft className="w-3.5 h-3.5" /> Payroll
          </Link>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3 mt-1">
            <div className="w-10 h-10 bg-violet-100 rounded-xl flex items-center justify-center">
              <DollarSign className="w-5 h-5 text-violet-600" />
            </div>
            NetSuite Paycheck History
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            Historical paychecks synced from NetSuite. Pick an employee, drill into any check for the full line breakdown.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={toggleStatus}
            className="px-3 py-2.5 text-sm text-gray-700 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 inline-flex items-center gap-2 shadow-sm"
          >
            <ListChecks className="w-4 h-4" />
            {showStatus ? 'Hide link status' : 'View link status'}
          </button>
          <button
            onClick={runBackfill}
            disabled={backfilling}
            className="px-3 py-2.5 text-sm text-white bg-violet-600 rounded-xl hover:bg-violet-700 disabled:opacity-50 inline-flex items-center gap-2 shadow-sm"
            title="Match unlinked employees to their NetSuite paycheck records by name."
          >
            {backfilling ? <Loader2 className="w-4 h-4 animate-spin" /> : <Link2 className="w-4 h-4" />}
            Link employees to NetSuite
          </button>
        </div>
      </div>

      {showStatus && (
        <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="px-5 py-3 border-b border-gray-100 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-gray-900">NetSuite link status</h3>
              <p className="text-xs text-gray-500">
                {statusRows.filter((r) => r.netsuite_id).length} linked · {statusRows.filter((r) => !r.netsuite_id).length} unlinked · {statusRows.length} total
              </p>
            </div>
            <button onClick={() => setShowStatus(false)} className="text-gray-400 hover:text-gray-600"><X className="w-4 h-4" /></button>
          </div>
          {statusLoading ? (
            <div className="p-8 text-center text-gray-400 text-sm flex items-center justify-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>
          ) : (
            <div className="max-h-[60vh] overflow-y-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide sticky top-0">
                  <tr>
                    <th className="px-4 py-2 text-left font-semibold">Linked</th>
                    <th className="px-4 py-2 text-left font-semibold">Employee</th>
                    <th className="px-4 py-2 text-left font-semibold">NS ID</th>
                    <th className="px-4 py-2 text-right font-semibold">Checks</th>
                    <th className="px-4 py-2 text-left font-semibold">Latest</th>
                    <th className="px-4 py-2 text-left font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {statusRows.map((r) => (
                    <tr key={r.id} className={r.netsuite_id ? '' : 'bg-amber-50/40'}>
                      <td className="px-4 py-2">
                        {r.netsuite_id ? (
                          <Check className="w-4 h-4 text-emerald-600" />
                        ) : (
                          <AlertCircle className="w-4 h-4 text-amber-600" />
                        )}
                      </td>
                      <td className="px-4 py-2 text-gray-900">
                        {displayName(r)}{' '}
                        <span className="text-xs text-gray-500">({r.employee_number})</span>
                      </td>
                      <td className="px-4 py-2 font-mono text-xs text-gray-600">{r.netsuite_id ?? '—'}</td>
                      <td className="px-4 py-2 text-right text-gray-700">{r.check_count}</td>
                      <td className="px-4 py-2 text-xs text-gray-500">{fmtDate(r.latest_check_date)}</td>
                      <td className="px-4 py-2 text-xs text-gray-500 capitalize">{r.employment_status.replace('_', ' ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {backfillResult && (
        <div className="bg-white border border-gray-200 rounded-2xl shadow-sm p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-gray-900">Backfill complete</h3>
            <button onClick={() => setBackfillResult(null)} className="text-gray-400 hover:text-gray-600"><X className="w-4 h-4" /></button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
            <div className="bg-gray-50 rounded-xl p-3">
              <p className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold">Scanned</p>
              <p className="text-base font-bold text-gray-900 mt-0.5">{backfillResult.scanned}</p>
            </div>
            <div className="bg-emerald-50 rounded-xl p-3">
              <p className="text-[10px] uppercase tracking-wide text-emerald-700 font-semibold">Linked</p>
              <p className="text-base font-bold text-gray-900 mt-0.5">{backfillResult.linked.length}</p>
            </div>
            <div className="bg-amber-50 rounded-xl p-3">
              <p className="text-[10px] uppercase tracking-wide text-amber-700 font-semibold">Ambiguous</p>
              <p className="text-base font-bold text-gray-900 mt-0.5">{backfillResult.ambiguous.length}</p>
            </div>
            <div className="bg-gray-50 rounded-xl p-3">
              <p className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold">Unmatched</p>
              <p className="text-base font-bold text-gray-900 mt-0.5">{backfillResult.unmatched.length}</p>
            </div>
          </div>
          {backfillResult.linked.length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer text-emerald-700 font-medium">Show linked ({backfillResult.linked.length})</summary>
              <ul className="mt-2 space-y-0.5 text-gray-600 max-h-48 overflow-y-auto">
                {backfillResult.linked.map((l) => (
                  <li key={l.id}>{l.name} → NS #{l.netsuite_id}</li>
                ))}
              </ul>
            </details>
          )}
          {backfillResult.ambiguous.length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer text-amber-700 font-medium">Show ambiguous ({backfillResult.ambiguous.length}) — needs manual review</summary>
              <ul className="mt-2 space-y-0.5 text-gray-600 max-h-48 overflow-y-auto">
                {backfillResult.ambiguous.map((a) => (
                  <li key={a.id}>{a.name} → multiple NS IDs: {a.matches.join(', ')}</li>
                ))}
              </ul>
            </details>
          )}
          {backfillResult.unmatched.length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer text-gray-500 font-medium">Show unmatched ({backfillResult.unmatched.length})</summary>
              <ul className="mt-2 space-y-0.5 text-gray-600 max-h-48 overflow-y-auto">
                {backfillResult.unmatched.map((u) => (
                  <li key={u.id}>{u.name}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[280px,1fr] gap-6">
        {/* Employee list */}
        <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="p-3 border-b border-gray-100">
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search employee…"
                className="w-full pl-9 pr-3 py-2 text-sm border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-violet-500 focus:border-transparent"
              />
            </div>
          </div>
          <div className="max-h-[70vh] overflow-y-auto">
            {empLoading ? (
              <div className="p-6 text-center text-gray-400 text-sm flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Loading…
              </div>
            ) : filteredEmployees.length === 0 ? (
              <div className="p-6 text-center text-gray-400 text-sm">No employees with NS paychecks.</div>
            ) : (
              <ul className="divide-y divide-gray-50">
                {filteredEmployees.map((e) => (
                  <li key={e.id}>
                    <button
                      onClick={() => setSelected(e)}
                      className={`w-full text-left px-3 py-2.5 hover:bg-gray-50 flex items-center justify-between gap-2 ${selected?.id === e.id ? 'bg-violet-50' : ''}`}
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-gray-900 truncate">{displayName(e)}</p>
                        <p className="text-[11px] text-gray-500 truncate">
                          {e.employee_number} · {e.check_count} checks · last {fmtDate(e.latest_check_date)}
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

        {/* Detail pane */}
        <div className="space-y-4">
          {!selected ? (
            <div className="bg-white border border-gray-200 rounded-2xl shadow-sm p-12 text-center text-gray-400">
              <FileText className="w-10 h-10 mx-auto mb-3 opacity-40" />
              <p>Pick an employee to view their paychecks.</p>
            </div>
          ) : (
            <>
              {/* Filters + summary */}
              <div className="bg-white border border-gray-200 rounded-2xl shadow-sm p-5 space-y-4">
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
                  <div className="ml-auto text-xs text-gray-500 flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5" /> YTD year: <span className="font-medium text-gray-700">{year}</span>
                  </div>
                </div>

                {loadingChecks ? (
                  <div className="text-sm text-gray-400 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {(['earning', 'deduction', 'tax'] as const).map((t) => {
                      const row = summary.find((s) => (s.payroll_item_type ?? '').toLowerCase() === t);
                      const val = Number(row?.amount ?? 0);
                      const display = t === 'earning' ? val : -val;
                      return (
                        <div key={t} className="bg-gray-50 rounded-xl p-3">
                          <p className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold">{t}s · range</p>
                          <p className="text-base font-bold text-gray-900 mt-0.5">{money(display)}</p>
                        </div>
                      );
                    })}
                    <div className="bg-violet-50 rounded-xl p-3">
                      <p className="text-[10px] uppercase tracking-wide text-violet-700 font-semibold">YTD gross</p>
                      <p className="text-base font-bold text-gray-900 mt-0.5">
                        {money(ytd.filter((r) => (r.payroll_item_type ?? '').toLowerCase() === 'earning').reduce((a, r) => a + Number(r.amount), 0))}
                      </p>
                    </div>
                  </div>
                )}
              </div>

              {error && (
                <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center justify-between">
                  <span>{error}</span>
                  <button onClick={() => setError('')}><X className="w-4 h-4" /></button>
                </div>
              )}

              {/* Check list */}
              <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
                {loadingChecks ? null : checks.length === 0 ? (
                  <div className="p-12 text-center text-gray-400 text-sm">No paychecks in this range.</div>
                ) : (
                  <table className="min-w-full text-sm">
                    <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
                      <tr>
                        <th className="px-4 py-3 text-left font-semibold">Check Date</th>
                        <th className="px-4 py-3 text-left font-semibold">Period</th>
                        <th className="px-4 py-3 text-left font-semibold">Batch</th>
                        <th className="px-4 py-3 text-right font-semibold">Hours</th>
                        <th className="px-4 py-3 text-right font-semibold">Gross</th>
                        <th className="px-4 py-3 text-right font-semibold">Taxes</th>
                        <th className="px-4 py-3 text-right font-semibold">Net</th>
                        <th className="px-4 py-3"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {checks.map((c, i) => (
                        <tr key={`${c.batch_number}-${c.check_date}-${i}`} className="hover:bg-gray-50/50">
                          <td className="px-4 py-3 font-medium text-gray-900">{fmtDate(c.check_date)}</td>
                          <td className="px-4 py-3 text-gray-500 text-xs">
                            {fmtDate(c.period_start)} – {fmtDate(c.period_end)}
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-gray-500">{c.batch_number ?? '—'}</td>
                          <td className="px-4 py-3 text-right text-gray-700">{Number(c.hours).toFixed(2)}</td>
                          <td className="px-4 py-3 text-right text-gray-700">{money(c.gross)}</td>
                          <td className="px-4 py-3 text-right text-gray-500">{money(c.taxes)}</td>
                          <td className="px-4 py-3 text-right font-semibold text-gray-900">{money(c.net_pay)}</td>
                          <td className="px-4 py-3 text-right">
                            <button
                              onClick={() => openLines(c)}
                              className="text-xs font-medium text-violet-700 hover:text-violet-900"
                            >
                              View lines
                            </button>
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

      {/* Lines drawer */}
      {openCheck && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-end sm:items-center sm:justify-center" onClick={() => setOpenCheck(null)}>
          <div onClick={(e) => e.stopPropagation()} className="bg-white w-full sm:max-w-3xl sm:rounded-2xl shadow-xl max-h-[90vh] overflow-hidden flex flex-col">
            <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-gray-900">Line items · {fmtDate(openCheck.check_date)}</h3>
                <p className="text-xs text-gray-500">Batch {openCheck.batch_number ?? '—'} · {openCheck.line_count} lines</p>
              </div>
              <button onClick={() => setOpenCheck(null)} className="p-1 text-gray-400 hover:text-gray-600"><X className="w-5 h-5" /></button>
            </div>
            <div className="overflow-y-auto">
              {linesLoading ? (
                <div className="p-8 text-center text-gray-400 text-sm flex items-center justify-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>
              ) : (
                <table className="min-w-full text-sm">
                  <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide sticky top-0">
                    <tr>
                      <th className="px-4 py-2 text-left font-semibold">Type</th>
                      <th className="px-4 py-2 text-left font-semibold">Item</th>
                      <th className="px-4 py-2 text-left font-semibold">Account</th>
                      <th className="px-4 py-2 text-right font-semibold">Hours</th>
                      <th className="px-4 py-2 text-right font-semibold">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {lines.map((l) => (
                      <tr key={l.netsuite_internal_id} className="hover:bg-gray-50/50">
                        <td className="px-4 py-2 text-xs text-gray-500 capitalize">{l.payroll_item_type ?? '—'}</td>
                        <td className="px-4 py-2 text-gray-900">{l.payroll_item ?? '—'}</td>
                        <td className="px-4 py-2 text-xs text-gray-500">{l.account ?? '—'}</td>
                        <td className="px-4 py-2 text-right text-gray-700">{l.hours ? Number(l.hours).toFixed(2) : '—'}</td>
                        <td className="px-4 py-2 text-right font-medium text-gray-900">{money(l.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
