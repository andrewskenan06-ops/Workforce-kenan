'use client';

// Admin → Daily Timesheet. For a chosen day, list every employee who
// punched in/out, their first clock-in, last clock-out, hours worked,
// break time, and estimated pay. Live ticking for anyone still on
// the clock so the totals update without a refresh.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Clock, ChevronLeft, ChevronRight, Loader2, Calendar, X,
  DollarSign, Users, Coffee, CheckCircle, Check, RotateCcw, AlertTriangle,
  Pencil, Plus, Trash2,
} from 'lucide-react';
import { formatDateSafe } from '@/lib/dates';
import { cn } from '@/lib/utils';
import { prettifyDisputeReason } from '@/lib/workforce/dispute-format';

type View = 'day' | 'week' | 'month';

interface DailyEmployeeSummary {
  employee_id: number;
  employee_number: string;
  first_name: string;
  last_name: string;
  preferred_name: string | null;
  pay_rate: number | null;
  pay_type: string;
  first_clock_in: string | null;
  last_clock_out: string | null;
  total_hours: number;
  break_hours: number;
  days_worked: number;
  regular_hours: number;
  overtime_hours: number;
  pto_hours: number;
  is_currently_clocked_in: boolean;
  is_on_break: boolean;
  estimated_pay: number;
}

interface DisputedEntry {
  id: number;
  employee_id: number;
  employee_first_name: string;
  employee_last_name: string;
  entry_date: string;
  regular_hours: number;
  overtime_hours: number;
  break_hours: number;
  total_hours: number;
  disputed_at: string;
  dispute_reason: string;
}

// ── Date helpers (ET-anchored) ─────────────────────────────────────

function todayInET(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}

function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function fmtDateLabel(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d, 12).toLocaleDateString('en-US', {
    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
  });
}

/** ET wall-clock HH:MM (24h) for a given ISO timestamp. Empty for null. */
function hhmmInET(iso: string | null): string {
  if (!iso) return '';
  // en-GB → 24h "HH:MM"
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/New_York',
  }).format(new Date(iso));
}

function fmtTime(ts: string | null): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleTimeString('en-US', {
    hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York',
  });
}

function startOfWeek(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay();
  const diffToMon = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diffToMon);
  return dt.toISOString().slice(0, 10);
}

function startOfMonth(date: string): string {
  return date.slice(0, 7) + '-01';
}

/** Step the anchor by N months (preserving the day-of-month, clamped to the
 *  new month's last day). Used by the Month view's prev/next buttons. */
function stepMonth(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number);
  // Day 0 of (y, m + months + 1) = last day of the target month → clamps d.
  const lastDay = new Date(Date.UTC(y, m + months, 0)).getUTCDate();
  const day = Math.min(d, lastDay);
  const dt = new Date(Date.UTC(y, m - 1 + months, day));
  return dt.toISOString().slice(0, 10);
}

function endOfMonth(date: string): string {
  const [y, m] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m, 0));
  return dt.toISOString().slice(0, 10);
}

function fmtRangeLabel(start: string, end: string, view: View): string {
  if (view === 'day' || start === end) return fmtDateLabel(start);
  if (view === 'month') {
    const [y, m] = start.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  }
  // Week → "May 11 – May 17, 2026"
  const a = new Date(start + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const b = new Date(end + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  return `${a} – ${b}`;
}

function displayName(e: { first_name: string; last_name: string; preferred_name: string | null }): string {
  return e.preferred_name ? `${e.preferred_name} ${e.last_name}` : `${e.first_name} ${e.last_name}`;
}

/** Translate a raw NS sync error into a plain-English fix. Returns null when
 *  the message is already actionable on its own. */
function nsErrorHint(raw: string): string | null {
  const m = /Invalid Field Value (\d+) for the following field: payrollitem/i.exec(raw);
  if (m) {
    return `NetSuite rejected payroll item #${m[1]}. Either it's a Salary item (Time Bills only accept Wage items) or it isn't authorized on the employee's NS record. Fix in Edit Employee, or add the item to the employee's NS payroll subtab.`;
  }
  if (/Invalid Field Value [\d:.]+ for the following field: hours/i.test(raw)) {
    return `Hours format mismatch — the deployed RESTlet is sending a string instead of a decimal. Re-upload the RESTlet from netsuite/neon_database_sync.js.`;
  }
  if (/no NetSuite id mapped/i.test(raw)) {
    return `Set the NetSuite internal ID in Edit Employee → NetSuite internal ID.`;
  }
  if (/primary location has no NetSuite id/i.test(raw)) {
    return `The employee's primary location isn't linked to a NetSuite location id. Run the Conley location seed migration or set primary_location_id.`;
  }
  if (/no Regular NS payroll item set/i.test(raw)) {
    return `Pick a Regular payroll item in Edit Employee. For salaried employees, leave it blank to skip sync entirely.`;
  }
  if (/no Overtime NS payroll item set/i.test(raw)) {
    return `This day has OT hours but no Overtime payroll item is set. Pick one in Edit Employee, or wipe the OT hours.`;
  }
  return null;
}

function NsErrorPill({ rawError }: { rawError: string }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const hint = nsErrorHint(rawError);

  useEffect(() => {
    if (!open) return;
    function onClickAway(e: MouseEvent) {
      const t = e.target as Node;
      if (btnRef.current && !btnRef.current.contains(t)) {
        const pop = document.getElementById('ns-error-popover');
        if (pop && !pop.contains(t)) setOpen(false);
      }
    }
    function onEsc(e: KeyboardEvent) { if (e.key === 'Escape') setOpen(false); }
    window.addEventListener('mousedown', onClickAway);
    window.addEventListener('keydown', onEsc);
    return () => {
      window.removeEventListener('mousedown', onClickAway);
      window.removeEventListener('keydown', onEsc);
    };
  }, [open]);

  function toggle(e: React.MouseEvent) {
    e.stopPropagation();
    if (open) { setOpen(false); return; }
    const rect = btnRef.current?.getBoundingClientRect();
    if (rect) {
      // Anchor below the pill; clamp to viewport so we don't overflow the right edge.
      const popWidth = 320;
      const left = Math.min(rect.left, window.innerWidth - popWidth - 12);
      setPos({ top: rect.bottom + 6, left: Math.max(12, left) });
    }
    setOpen(true);
  }

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={toggle}
        className="inline-flex items-center text-[9px] font-semibold px-1.5 py-0.5 rounded bg-red-100 text-red-700 hover:bg-red-200"
        aria-label="Show NetSuite sync error"
      >
        NS error
      </button>
      {open && pos && typeof document !== 'undefined' && createPortal(
        <div
          id="ns-error-popover"
          className="fixed z-[100] w-80 bg-white border border-red-200 rounded-xl shadow-2xl p-3 text-left"
          style={{ top: pos.top, left: pos.left }}
        >
          <div className="flex items-start justify-between gap-2 mb-2">
            <p className="text-[11px] font-semibold text-red-700">NetSuite sync error</p>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-gray-400 hover:text-gray-600 -mt-0.5"
              aria-label="Close"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          {hint && (
            <div className="mb-2">
              <p className="text-[10px] uppercase tracking-wider text-gray-500 font-semibold mb-1">Likely fix</p>
              <p className="text-xs text-gray-800 leading-snug">{hint}</p>
            </div>
          )}
          <p className="text-[10px] uppercase tracking-wider text-gray-500 font-semibold mb-1">Raw error</p>
          <p className="text-[11px] text-gray-600 font-mono break-words leading-snug">{rawError}</p>
        </div>,
        document.body,
      )}
    </>
  );
}

// One day's timesheet entry — embedded in the Timesheet response so the
// admin can approve each day inline without drilling into a drawer.
interface TimesheetEntry {
  id: number;
  employee_id: number;
  entry_date: string;
  regular_hours: number;
  overtime_hours: number;
  break_hours: number;
  total_hours: number;
  employee_approved_at: string | null;
  disputed_at: string | null;
  dispute_reason: string | null;
  dispute_resolved_at: string | null;
  admin_approved_at: string | null;
  admin_approved_by: number | null;
  admin_review_notes: string | null;
  is_manual: boolean;
  clock_in_time: string | null;
  clock_out_time: string | null;
  break_segments?: Array<{ start: string; end: string }>;
  // NetSuite Time Bill sync state (migration 067).
  ns_time_id: string | null;
  ns_synced_at: string | null;
  ns_sync_error: string | null;
  // Per-entry NetSuite payroll item override (migration 071).
  payroll_item_id: number | null;
  payroll_item_name?: string | null;
}

/** Pull the YYYY-MM-DD slice from a Postgres DATE (Neon returns full ISO). */
function dateKey(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'string') {
    const m = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  }
  return '';
}

function fmtDayLabel(value: unknown): string {
  const k = dateKey(value);
  if (!k) return '—';
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d, 12).toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric',
  });
}

// ── Page ───────────────────────────────────────────────────────────

export default function DailyTimesheetPage() {
  const [view, setView] = useState<View>('week');
  const [layout, setLayout] = useState<'table' | 'cards'>('table');
  const [anchor, setAnchor] = useState<string>(todayInET());
  const [employees, setEmployees] = useState<DailyEmployeeSummary[]>([]);
  // Per-day timesheet entries embedded in the response — keyed by employee_id.
  const [entriesByEmployee, setEntriesByEmployee] = useState<Record<number, TimesheetEntry[]>>({});
  // Per-entry action spinner state. Keyed by entry id.
  const [actingEntryId, setActingEntryId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // Tick to live-update on-the-clock totals.
  const [, setTick] = useState(0);
  // Disputed days, tenant-wide, awaiting admin resolution. Surfaced
  // above the timesheet because the admin is already in the right
  // mental context (looking at hours) to fix them.
  const [disputes, setDisputes] = useState<DisputedEntry[]>([]);
  const [disputeBusyId, setDisputeBusyId] = useState<number | null>(null);
  // Edit-time modal state. `entry` is null when the admin is filling in a
  // day that had no clock activity at all (forgot-to-clock-in flow).
  const [editing, setEditing] = useState<{
    employee: DailyEmployeeSummary;
    entry_date: string;
    entry: TimesheetEntry | null;
  } | null>(null);

  const today = todayInET();

  // Compute the date range for the active view + anchor.
  const { start, end } = useMemo(() => {
    if (view === 'week') {
      const s = startOfWeek(anchor);
      return { start: s, end: addDays(s, 6) };
    }
    if (view === 'month') {
      return { start: startOfMonth(anchor), end: endOfMonth(anchor) };
    }
    return { start: anchor, end: anchor };
  }, [view, anchor]);

  // Includes today? Drives the live-tick + auto-refresh behavior.
  const includesToday = today >= start && today <= end;
  const hasLive = useMemo(
    () => employees.some((e) => e.is_currently_clocked_in),
    [employees],
  );

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(
        `/api/workforce/daily-timesheet?view=${view}&date=${anchor}`,
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || 'Failed to load timesheet');
        setEmployees([]);
        setEntriesByEmployee({});
      } else {
        const data = await res.json();
        setEmployees(data.employees ?? []);
        setEntriesByEmployee(data.entriesByEmployee ?? {});
      }
    } catch {
      setError('Network error loading timesheet');
    }
    setLoading(false);
  }, [view, anchor]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // Disputes are tenant-wide and not range-scoped, so fetch once.
  useEffect(() => {
    fetch('/api/workforce/daily-approvals')
      .then((r) => r.ok ? r.json() : { disputes: [] })
      .then((d) => setDisputes(d.disputes ?? []))
      .catch(() => {});
  }, []);

  async function handleResolveDispute(
    id: number,
    input: { regular_hours?: number; overtime_hours?: number; break_hours?: number; notes?: string; auto_approve?: boolean },
  ) {
    setDisputeBusyId(id);
    const res = await fetch('/api/workforce/daily-approvals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'resolve', entry_id: id, ...input }),
    });
    if (res.ok) {
      setDisputes((prev) => prev.filter((d) => d.id !== id));
      // Resolving may change hours on a day already on screen — refresh.
      fetchData();
    }
    setDisputeBusyId(null);
  }

  // Re-fetch every 60s on the live day to keep clocked-in totals fresh.
  useEffect(() => {
    if (!hasLive || !includesToday) return;
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [hasLive, includesToday]);

  // For live employees, recompute hours client-side based on first_clock_in
  // and a tick so the displayed total ticks up. The server total is the
  // baseline at last fetch.
  const enriched = useMemo(() => {
    if (!hasLive || !includesToday) return employees;
    return employees.map((e) => {
      if (!e.is_currently_clocked_in) return e;
      // Crude live tick: use server's total_hours + drift since first_clock_in
      // would double-count; instead, just keep the server value (re-fetched
      // every 60s when clocked-in employees exist). The setTick above does
      // the visual heartbeat.
      return e;
    });
  }, [employees, hasLive, includesToday]);

  const totalHours = enriched.reduce((s, e) => s + e.total_hours, 0);
  const totalPay = enriched.reduce((s, e) => s + e.estimated_pay, 0);
  const onClockCount = enriched.filter((e) => e.is_currently_clocked_in).length;
  const onLunchCount = enriched.filter((e) => e.is_on_break).length;

  // Re-fetch every 60s when on the live day so totals stay current.
  useEffect(() => {
    if (!hasLive || !includesToday) return;
    const t = setInterval(fetchData, 60_000);
    return () => clearInterval(t);
  }, [hasLive, includesToday, fetchData]);

  // Download the current view as a CSV (payroll-friendly columns).
  function exportCsv() {
    const headers = [
      'Employee', 'Employee #', 'Status',
      'Days', 'Hours', 'Regular', 'OT', 'PTO', 'Lunch',
      'Rate', 'Estimated pay',
    ];
    const rows = enriched.map((e) => [
      displayName(e),
      e.employee_number,
      e.is_on_break ? 'On lunch' : e.is_currently_clocked_in ? 'On the clock' : 'Clocked out',
      e.days_worked,
      e.total_hours.toFixed(2),
      e.regular_hours.toFixed(2),
      e.overtime_hours.toFixed(2),
      e.pto_hours.toFixed(2),
      e.break_hours.toFixed(2),
      e.pay_type === 'hourly' && e.pay_rate != null ? e.pay_rate.toFixed(2) : '',
      e.pay_type === 'hourly' && e.pay_rate != null ? e.estimated_pay.toFixed(2) : '',
    ]);
    const escape = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = [headers, ...rows].map((r) => r.map(escape).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `timesheet-${start}${start === end ? '' : `-to-${end}`}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  async function handleDeleteEntry(entryId: number, employeeId: number, label: string) {
    if (!window.confirm(`Delete this timesheet entry (${label})? This removes all punches for the day and cannot be undone.`)) {
      return;
    }
    setActingEntryId(entryId);
    try {
      const res = await fetch('/api/workforce/daily-timesheet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete_entry', entry_id: entryId }),
      });
      if (res.ok) {
        setEntriesByEmployee((prev) => {
          const list = prev[employeeId] ?? [];
          return { ...prev, [employeeId]: list.filter((e) => e.id !== entryId) };
        });
      } else {
        const data = await res.json().catch(() => ({}));
        window.alert(data.error || `Failed to delete (HTTP ${res.status})`);
      }
    } catch {
      window.alert('Network error while deleting');
    }
    setActingEntryId(null);
  }

  const [bulkApprovingEmployeeId, setBulkApprovingEmployeeId] = useState<number | null>(null);

  async function handleApproveAllForEmployee(employeeId: number) {
    setBulkApprovingEmployeeId(employeeId);
    try {
      const res = await fetch('/api/workforce/daily-timesheet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'admin_approve_all_for_employee',
          employee_id: employeeId,
          start,
          end,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        const updated: TimesheetEntry[] = data.entries ?? [];
        if (updated.length > 0) {
          const byId = new Map(updated.map((e) => [e.id, e]));
          setEntriesByEmployee((prev) => {
            const list = prev[employeeId] ?? [];
            return {
              ...prev,
              [employeeId]: list.map((e) => byId.has(e.id) ? { ...e, ...byId.get(e.id)! } : e),
            };
          });
        }
      }
    } catch { /* swallow */ }
    setBulkApprovingEmployeeId(null);
  }

  // Sync — bulk push every admin-approved + not-yet-synced entry in the
  // current range to whichever system the tenant has connected (NetSuite,
  // a webhook, etc. — configured at /admin/integrations). The API does the
  // eligibility query so the UI doesn't need to know which ids qualify.
  const [syncConnector, setSyncConnector] = useState<{ key: string; label: string } | null>(null);
  const [nsSyncing, setNsSyncing] = useState(false);
  const [nsResult, setNsResult] = useState<{ ok: number; fail: number; skipped: number } | null>(null);

  useEffect(() => {
    fetch('/api/workforce/sync')
      .then((res) => res.json())
      .then((data) => setSyncConnector(data.connector ?? null))
      .catch(() => setSyncConnector(null));
  }, []);

  async function handleSyncToConnector() {
    setNsSyncing(true);
    setNsResult(null);
    try {
      const res = await fetch('/api/workforce/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataset: 'timesheets', start, end }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setNsResult({ ok: data.ok_count ?? 0, fail: data.fail_count ?? 0, skipped: data.skipped_count ?? 0 });
        // Refresh so the synced badges show up on the cards.
        fetchData();
      } else {
        setError(data.error || 'Sync failed');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sync failed');
    }
    setNsSyncing(false);
  }

  async function handleEntryAction(
    entryId: number,
    employeeId: number,
    action: 'admin_approve' | 'admin_unapprove' | 'approve_for_employee',
  ) {
    setActingEntryId(entryId);
    try {
      const res = await fetch('/api/workforce/daily-timesheet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, entry_id: entryId }),
      });
      if (res.ok) {
        const data = await res.json();
        setEntriesByEmployee((prev) => {
          const list = prev[employeeId] ?? [];
          return {
            ...prev,
            [employeeId]: list.map((e) => (e.id === entryId ? { ...e, ...data.entry } : e)),
          };
        });
      }
    } catch { /* swallow */ }
    setActingEntryId(null);
  }

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
            <div className="w-10 h-10 bg-teal-100 rounded-xl flex items-center justify-center">
              <Clock className="w-5 h-5 text-teal-600" />
            </div>
            Timesheet
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            Every employee's clock activity {view === 'day' ? 'for the selected day' : view === 'week' ? 'across the selected week' : 'across the selected month'} — hours, breaks, and estimated pay.
          </p>
        </div>
        <a
          href="/admin/workforce/daily-timesheet/netsuite-history"
          className="px-3 py-2 text-sm text-gray-700 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 inline-flex items-center gap-2 shadow-sm"
        >
          <Clock className="w-4 h-4" /> Sync history
        </a>
      </div>

      {/* Disputed days — banner-style list above the timesheet. Each
          row lets the admin either confirm the hours as-is or edit
          and approve. */}
      {disputes.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-orange-600" />
            <h2 className="text-sm font-semibold text-gray-900">
              Daily disputes
              <span className="ml-2 text-xs font-medium text-orange-700 bg-orange-100 px-1.5 py-0.5 rounded-full">
                {disputes.length}
              </span>
            </h2>
          </div>
          {disputes.map((d) => (
            <DisputeRow
              key={d.id}
              dispute={d}
              busy={disputeBusyId === d.id}
              onResolve={(input) => handleResolveDispute(d.id, input)}
            />
          ))}
        </div>
      )}

      {/* View selector + range nav */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="inline-flex rounded-lg border border-gray-200 bg-white p-0.5">
          {(['day', 'week', 'month'] as View[]).map((v) => (
            <button
              key={v}
              onClick={() => setView(v)}
              className={cn(
                'px-3 py-1.5 text-xs font-semibold rounded-md transition-colors capitalize',
                view === v
                  ? 'bg-teal-600 text-white shadow-sm'
                  : 'text-gray-600 hover:bg-gray-50',
              )}
            >
              {v}
            </button>
          ))}
        </div>
        <div className="inline-flex rounded-lg border border-gray-200 bg-white p-0.5">
          {(['table', 'cards'] as const).map((L) => (
            <button
              key={L}
              onClick={() => setLayout(L)}
              className={cn(
                'px-3 py-1.5 text-xs font-semibold rounded-md transition-colors capitalize',
                layout === L
                  ? 'bg-gray-900 text-white shadow-sm'
                  : 'text-gray-600 hover:bg-gray-50',
              )}
            >
              {L}
            </button>
          ))}
        </div>
        {!includesToday && (
          <button
            onClick={() => setAnchor(today)}
            className="text-xs font-medium text-teal-600 hover:text-teal-700 px-2 py-1 rounded-md hover:bg-teal-50"
          >
            Jump to today
          </button>
        )}
      </div>

      {/* Range nav — step by view (1 day / 7 days / 1 month). */}
      <div className="flex items-center justify-between bg-white rounded-xl border border-gray-200 px-3 py-2.5">
        <button
          onClick={() => {
            if (view === 'day') setAnchor(addDays(anchor, -1));
            else if (view === 'week') setAnchor(addDays(anchor, -7));
            else setAnchor(stepMonth(anchor, -1));
          }}
          className="p-1.5 rounded-lg hover:bg-gray-100"
          aria-label="Previous"
        >
          <ChevronLeft className="w-5 h-5 text-gray-600" />
        </button>
        <div className="flex items-center gap-3">
          <span className="text-sm font-medium text-gray-900">{fmtRangeLabel(start, end, view)}</span>
          {view === 'day' && (
            <input
              type="date"
              value={anchor}
              onChange={(e) => e.target.value && setAnchor(e.target.value)}
              className="text-xs px-2 py-1 border border-gray-200 rounded-md text-gray-600"
            />
          )}
        </div>
        <button
          onClick={() => {
            if (view === 'day') setAnchor(addDays(anchor, 1));
            else if (view === 'week') setAnchor(addDays(anchor, 7));
            else setAnchor(stepMonth(anchor, 1));
          }}
          disabled={start >= today}
          className="p-1.5 rounded-lg hover:bg-gray-100 disabled:opacity-30 disabled:cursor-not-allowed"
          aria-label="Next"
        >
          <ChevronRight className="w-5 h-5 text-gray-600" />
        </button>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Stat icon={<Users className="w-4 h-4" />} label="Punched in" value={String(enriched.length)} />
        <Stat icon={<CheckCircle className="w-4 h-4" />} label="On the clock" value={String(onClockCount)} color="text-emerald-700" />
        <Stat icon={<Coffee className="w-4 h-4" />} label="On lunch" value={String(onLunchCount)} color="text-amber-700" />
        <Stat icon={<Clock className="w-4 h-4" />} label="Total hours" value={`${totalHours.toFixed(1)}h`} />
      </div>
      <div className="bg-white border border-emerald-200 rounded-2xl px-4 py-3 flex items-center justify-between gap-3 shadow-sm">
        <div className="flex items-center gap-2">
          <DollarSign className="w-4 h-4 text-emerald-600" />
          <span className="text-xs uppercase tracking-wider text-gray-500 font-semibold">Estimated labor cost</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-2xl font-bold text-emerald-700 tabular-nums">${totalPay.toFixed(2)}</span>
          <button
            onClick={exportCsv}
            disabled={enriched.length === 0}
            className="text-xs font-medium px-3 py-1.5 rounded-lg border border-gray-200 text-gray-700 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
            title="Download as CSV"
          >
            Export CSV
          </button>
          {syncConnector ? (
            <button
              onClick={handleSyncToConnector}
              disabled={nsSyncing}
              className="text-xs font-medium px-3 py-1.5 rounded-lg bg-teal-600 text-white hover:bg-teal-700 disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5"
              title={`Push every admin-approved, not-yet-synced entry in this range to ${syncConnector.label}`}
            >
              {nsSyncing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Clock className="w-3.5 h-3.5" />}
              Sync to {syncConnector.label}
            </button>
          ) : (
            <a
              href="/admin/integrations"
              className="text-xs font-medium px-3 py-1.5 rounded-lg border border-teal-200 text-teal-700 hover:bg-teal-50 inline-flex items-center gap-1.5"
              title="Connect NetSuite, a webhook, or another system to enable syncing"
            >
              <Clock className="w-3.5 h-3.5" />
              Connect a system to sync
            </a>
          )}
        </div>
      </div>
      {nsResult && (
        <div className="text-xs bg-white border border-gray-200 rounded-xl px-4 py-2 flex items-center justify-between">
          <span className="text-gray-700">
            Synced <span className="font-semibold text-emerald-700">{nsResult.ok}</span>
            {nsResult.fail > 0 && <> · <span className="font-semibold text-red-700">{nsResult.fail} failed</span></>}
            {nsResult.skipped > 0 && <> · <span className="text-gray-500">{nsResult.skipped} skipped (not approved)</span></>}
          </span>
          <button onClick={() => setNsResult(null)} className="text-gray-400 hover:text-gray-600">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center justify-between">
          {error}
          <button onClick={() => setError('')}><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* Per-employee cards. Each card has the summary on the left + a
          horizontal scroll of day-blocks on the right with one-click
          Approve buttons. No drilling required. */}
      {loading ? (
        <div className="bg-white border border-gray-200 rounded-2xl shadow-sm p-16 text-center text-gray-400 flex flex-col items-center gap-3">
          <Loader2 className="w-6 h-6 animate-spin" />
          <span className="text-sm">Loading timesheet...</span>
        </div>
      ) : enriched.length === 0 ? (
        <div className="bg-white border border-gray-200 rounded-2xl shadow-sm p-16 text-center text-gray-400">
          <Calendar className="w-10 h-10 mx-auto mb-3 opacity-40" />
          <p className="font-medium">No clock activity in this range</p>
          <p className="text-sm mt-1">Pick a different range or wait for the first punch.</p>
        </div>
      ) : layout === 'table' && view === 'week' ? (
        <WeekPivot
          start={start}
          employees={enriched}
          entriesByEmployee={entriesByEmployee}
          actingEntryId={actingEntryId}
          onEntryAction={handleEntryAction}
          onApproveAll={handleApproveAllForEmployee}
          bulkApprovingEmployeeId={bulkApprovingEmployeeId}
          onEditEntry={(employee, entry_date, entry) => setEditing({ employee, entry_date, entry })}
          onDeleteEntry={handleDeleteEntry}
        />
      ) : layout === 'table' ? (
        <FlatTable
          employees={enriched}
          entriesByEmployee={entriesByEmployee}
          actingEntryId={actingEntryId}
          onEntryAction={handleEntryAction}
          onApproveAll={handleApproveAllForEmployee}
          bulkApprovingEmployeeId={bulkApprovingEmployeeId}
        />
      ) : (
        <div className="space-y-3">
          {enriched.map((emp) => (
            <EmployeeRow
              key={emp.employee_id}
              emp={emp}
              entries={entriesByEmployee[emp.employee_id] ?? []}
              actingEntryId={actingEntryId}
              onEntryAction={handleEntryAction}
              onApproveAll={handleApproveAllForEmployee}
              bulkApproving={bulkApprovingEmployeeId === emp.employee_id}
            />
          ))}
        </div>
      )}

      {hasLive && includesToday && (
        <p className="text-xs text-gray-400 text-center">
          Auto-refreshing every minute while employees are on the clock.
        </p>
      )}

      {editing && (
        <EditTimeModal
          employee={editing.employee}
          entry_date={editing.entry_date}
          entry={editing.entry}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); fetchData(); }}
        />
      )}
    </div>
  );
}

// ── Employee row: summary header + horizontal strip of day-blocks ──

function EmployeeRow({
  emp,
  entries,
  actingEntryId,
  onEntryAction,
  onApproveAll,
  bulkApproving,
}: {
  emp: DailyEmployeeSummary;
  entries: TimesheetEntry[];
  actingEntryId: number | null;
  onEntryAction: (entryId: number, employeeId: number, action: 'admin_approve' | 'admin_unapprove' | 'approve_for_employee') => void;
  onApproveAll: (employeeId: number) => void;
  bulkApproving: boolean;
}) {
  // "All approved" requires BOTH sides — admin and employee. If only the
  // employee has approved every entry, surface that with their first name
  // so the admin knows it's waiting on them.
  const allAdminApproved = entries.length > 0 && entries.every((e) => !!e.admin_approved_at);
  const allEmployeeApproved = entries.length > 0 && entries.every((e) => !!e.employee_approved_at);
  const allApproved = allAdminApproved && allEmployeeApproved;
  const employeeOnlyApproved = !allAdminApproved && allEmployeeApproved;
  const anyDisputed = entries.some((e) => !!e.disputed_at && !e.dispute_resolved_at);
  const anyNsError = entries.some((e) => !!e.ns_sync_error);
  const nsErrorSummary = entries.find((e) => !!e.ns_sync_error)?.ns_sync_error ?? '';
  const empFirstName = emp.preferred_name || emp.first_name;
  // Approve-all is admin-side only and ignores days with an unresolved
  // dispute (the server filters those out too, but hide the button when
  // nothing's left to do).
  const unapprovedAdminCount = entries.filter(
    (e) => !e.admin_approved_at && !(e.disputed_at && !e.dispute_resolved_at),
  ).length;

  return (
    <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
      {/* Header row */}
      <div className="px-4 py-3 flex items-center gap-4 flex-wrap border-b border-gray-100">
        <div className="flex-1 min-w-[180px]">
          <div className="flex items-center gap-2 flex-wrap">
            <p
              className={cn('text-sm font-semibold', anyNsError ? 'text-red-600' : 'text-gray-900')}
              title={anyNsError ? `NetSuite sync error: ${nsErrorSummary}` : undefined}
            >
              {displayName(emp)}
            </p>
            {anyNsError && <NsErrorPill rawError={nsErrorSummary} />}
            <StatusPill emp={emp} />
            {allApproved && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">
                <Check className="w-3 h-3" /> All approved
              </span>
            )}
            {employeeOnlyApproved && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-blue-100 text-blue-700">
                <Check className="w-3 h-3" /> {empFirstName} approved
              </span>
            )}
            {anyDisputed && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-700">
                Disputed
              </span>
            )}
            {unapprovedAdminCount > 0 && (
              <button
                onClick={() => onApproveAll(emp.employee_id)}
                disabled={bulkApproving}
                title="Admin-approve every un-approved day in this range (no dispute days)"
                className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {bulkApproving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                Approve all ({unapprovedAdminCount})
              </button>
            )}
          </div>
          <p className="text-[10px] text-gray-400 font-mono mt-0.5">{emp.employee_number}</p>
        </div>
        <div className="flex items-center gap-4 text-xs tabular-nums">
          <Stat2 label="Hours" value={emp.total_hours.toFixed(2)} />
          <Stat2 label="Reg" value={emp.regular_hours > 0 ? emp.regular_hours.toFixed(2) : '—'} />
          <Stat2 label="OT" value={emp.overtime_hours > 0 ? emp.overtime_hours.toFixed(2) : '—'} valueClass={emp.overtime_hours > 0 ? 'text-amber-700' : 'text-gray-300'} />
          <Stat2 label="PTO" value={emp.pto_hours > 0 ? emp.pto_hours.toFixed(2) : '—'} valueClass={emp.pto_hours > 0 ? 'text-blue-700' : 'text-gray-300'} />
          <Stat2 label="Lunch" value={emp.break_hours > 0 ? emp.break_hours.toFixed(2) : '—'} valueClass="text-gray-500" />
          <Stat2
            label="Pay"
            value={emp.pay_type === 'hourly' && emp.pay_rate != null ? `$${emp.estimated_pay.toFixed(2)}` : '—'}
            valueClass={emp.pay_type === 'hourly' && emp.pay_rate != null ? 'text-emerald-700 font-semibold' : 'text-gray-300'}
          />
        </div>
      </div>

      {/* Day-block strip — horizontal scroll on overflow */}
      {entries.length === 0 ? (
        <div className="px-4 py-4 text-xs text-gray-400 italic">
          No clock activity in this range.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <div className="flex gap-2 px-4 py-3 min-w-max">
            {entries.map((entry) => (
              <DayBlock
                key={entry.id}
                entry={entry}
                acting={actingEntryId === entry.id}
                onApprove={() => onEntryAction(entry.id, emp.employee_id, 'admin_approve')}
                onUnapprove={() => onEntryAction(entry.id, emp.employee_id, 'admin_unapprove')}
                onApproveForEmployee={() => onEntryAction(entry.id, emp.employee_id, 'approve_for_employee')}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function Stat2({ label, value, valueClass = 'text-gray-900' }: { label: string; value: string; valueClass?: string }) {
  return (
    <div className="flex flex-col items-end leading-tight">
      <span className="text-[9px] uppercase tracking-wider text-gray-400">{label}</span>
      <span className={cn('font-semibold', valueClass)}>{value}</span>
    </div>
  );
}

function DayBlock({
  entry,
  acting,
  onApprove,
  onUnapprove,
  onApproveForEmployee,
}: {
  entry: TimesheetEntry;
  acting: boolean;
  onApprove: () => void;
  onUnapprove: () => void;
  onApproveForEmployee: () => void;
}) {
  const isAdminApproved = !!entry.admin_approved_at;
  const isDisputed = !!entry.disputed_at && !entry.dispute_resolved_at;
  const isEmployeeApproved = !!entry.employee_approved_at;
  const total = Number(entry.total_hours);
  const ot = Number(entry.overtime_hours);

  return (
    <div
      className={cn(
        'w-44 shrink-0 rounded-xl border p-3 flex flex-col gap-2',
        isAdminApproved
          ? 'border-emerald-200 bg-emerald-50/40'
          : isDisputed
            ? 'border-amber-300 bg-amber-50'
            : 'border-gray-200 bg-white',
      )}
    >
      <div className="flex items-start justify-between gap-1">
        <p className="text-xs font-semibold text-gray-900">{fmtDayLabel(entry.entry_date)}</p>
        {isAdminApproved && <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
      </div>

      <div className="text-[11px] text-gray-600 tabular-nums leading-tight">
        <div>{fmtTime(entry.clock_in_time)} <span className="text-gray-400">→</span> {fmtTime(entry.clock_out_time)}</div>
        <div className="font-semibold text-gray-900 mt-0.5">
          {total.toFixed(2)}h
          {ot > 0 && <span className="ml-1 text-amber-700 font-medium">({ot.toFixed(2)} OT)</span>}
        </div>
      </div>

      {isDisputed && entry.dispute_reason && (
        <p className="text-[10px] text-amber-700 italic line-clamp-2" title={prettifyDisputeReason(entry.dispute_reason)}>
          &ldquo;{prettifyDisputeReason(entry.dispute_reason)}&rdquo;
        </p>
      )}

      <div className="flex items-center gap-1.5 mt-auto">
        {isEmployeeApproved ? (
          <span className="text-[9px] px-1.5 py-0.5 rounded bg-blue-100 text-blue-700">Emp ✓</span>
        ) : (
          <button
            onClick={onApproveForEmployee}
            disabled={acting}
            title="Stamp the employee-side approval on the employee's behalf"
            className="text-[9px] px-1.5 py-0.5 rounded border border-blue-200 text-blue-600 hover:bg-blue-50 disabled:opacity-50"
          >
            Approve for emp
          </button>
        )}
        {entry.is_manual && (
          <span className="text-[9px] text-gray-400">manual</span>
        )}
        {entry.ns_synced_at && entry.ns_time_id && (
          <span
            className="text-[9px] px-1.5 py-0.5 rounded bg-teal-100 text-teal-700"
            title={`Synced to NetSuite as Time Bill #${entry.ns_time_id}`}
          >
            NS #{entry.ns_time_id}
          </span>
        )}
        {entry.ns_sync_error && !entry.ns_synced_at && (
          <span
            className="text-[9px] px-1.5 py-0.5 rounded bg-red-100 text-red-700"
            title={entry.ns_sync_error}
          >
            NS error
          </span>
        )}
      </div>

      {isAdminApproved ? (
        <button
          onClick={onUnapprove}
          disabled={acting}
          className="w-full py-1 text-[11px] rounded-md border border-gray-200 text-gray-500 hover:bg-gray-50 inline-flex items-center justify-center gap-1 disabled:opacity-50"
        >
          {acting ? <Loader2 className="w-3 h-3 animate-spin" /> : <RotateCcw className="w-3 h-3" />}
          Unapprove
        </button>
      ) : (
        <button
          onClick={onApprove}
          disabled={acting}
          className="w-full py-1.5 text-xs font-semibold rounded-md bg-emerald-600 text-white hover:bg-emerald-700 active:scale-[0.97] transition-all disabled:opacity-50 inline-flex items-center justify-center gap-1"
        >
          {acting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
          Approve
        </button>
      )}
    </div>
  );
}

// One flat table for the whole range. Each clock entry is one row,
// grouped under a thin employee header. Approve button is inline on
// the right so admins can rip through everyone without scrolling
// into individual cards.
function FlatTable({
  employees,
  entriesByEmployee,
  actingEntryId,
  onEntryAction,
  onApproveAll,
  bulkApprovingEmployeeId,
}: {
  employees: DailyEmployeeSummary[];
  entriesByEmployee: Record<number, TimesheetEntry[]>;
  actingEntryId: number | null;
  onEntryAction: (entryId: number, employeeId: number, action: 'admin_approve' | 'admin_unapprove' | 'approve_for_employee') => void;
  onApproveAll: (employeeId: number) => void;
  bulkApprovingEmployeeId: number | null;
}) {
  return (
    <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-[10px] uppercase tracking-wider text-gray-500">
            <tr>
              <th className="text-left px-3 py-2 font-semibold">Employee</th>
              <th className="text-left px-2 py-2 font-semibold">Day</th>
              <th className="text-left px-2 py-2 font-semibold">In → Out</th>
              <th className="text-right px-2 py-2 font-semibold">Hours</th>
              <th className="text-right px-2 py-2 font-semibold">Reg</th>
              <th className="text-right px-2 py-2 font-semibold">OT</th>
              <th className="text-right px-2 py-2 font-semibold">Lunch</th>
              <th className="text-right px-2 py-2 font-semibold">Pay</th>
              <th className="text-left px-2 py-2 font-semibold">Status</th>
              <th className="text-right px-3 py-2 font-semibold w-28">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {employees.map((emp) => {
              const entries = entriesByEmployee[emp.employee_id] ?? [];
              const rate = emp.pay_type === 'hourly' && emp.pay_rate != null ? emp.pay_rate : null;
              if (entries.length === 0) {
                return (
                  <tr key={emp.employee_id} className="hover:bg-gray-50/60">
                    <td className="px-3 py-2 align-top">
                      <EmployeeCell emp={emp} entries={entries} />
                    </td>
                    <td colSpan={9} className="px-2 py-2 text-xs italic text-gray-400">
                      No clock activity in this range.
                    </td>
                  </tr>
                );
              }
              const unapprovedAdminCount = entries.filter(
                (e) => !e.admin_approved_at && !(e.disputed_at && !e.dispute_resolved_at),
              ).length;
              const isBulkBusy = bulkApprovingEmployeeId === emp.employee_id;
              return entries.map((entry, idx) => {
                const isAdminApproved = !!entry.admin_approved_at;
                const isDisputed = !!entry.disputed_at && !entry.dispute_resolved_at;
                const isEmployeeApproved = !!entry.employee_approved_at;
                const total = Number(entry.total_hours);
                const reg = Number(entry.regular_hours);
                const ot = Number(entry.overtime_hours);
                const brk = Number(entry.break_hours);
                const pay = rate != null ? rate * total : null;
                const acting = actingEntryId === entry.id;
                return (
                  <tr
                    key={entry.id}
                    className={cn(
                      'hover:bg-gray-50/60',
                      isDisputed && 'bg-amber-50/40',
                      isAdminApproved && 'bg-emerald-50/30',
                    )}
                  >
                    <td className="px-3 py-2 align-top">
                      {idx === 0 ? (
                        <div className="flex flex-col gap-1">
                          <EmployeeCell emp={emp} entries={entries} />
                          {unapprovedAdminCount > 0 && (
                            <button
                              onClick={() => onApproveAll(emp.employee_id)}
                              disabled={isBulkBusy}
                              title="Admin-approve every un-approved day in this range"
                              className="self-start inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
                            >
                              {isBulkBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                              Approve all ({unapprovedAdminCount})
                            </button>
                          )}
                        </div>
                      ) : (
                        <span className="text-[11px] text-gray-300">↳</span>
                      )}
                    </td>
                    <td className="px-2 py-2 text-xs font-medium text-gray-700 whitespace-nowrap">
                      {fmtDayLabel(entry.entry_date)}
                    </td>
                    <td className="px-2 py-2 text-xs text-gray-600 tabular-nums whitespace-nowrap">
                      {fmtTime(entry.clock_in_time)} <span className="text-gray-400">→</span> {fmtTime(entry.clock_out_time)}
                      {entry.is_manual && <span className="ml-2 text-[9px] text-gray-400">manual</span>}
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums font-semibold text-gray-900">{total.toFixed(2)}</td>
                    <td className="px-2 py-2 text-right tabular-nums text-gray-700">{reg > 0 ? reg.toFixed(2) : '—'}</td>
                    <td className={cn('px-2 py-2 text-right tabular-nums', ot > 0 ? 'text-amber-700 font-semibold' : 'text-gray-300')}>
                      {ot > 0 ? ot.toFixed(2) : '—'}
                    </td>
                    <td className={cn('px-2 py-2 text-right tabular-nums', brk > 0 ? 'text-gray-500' : 'text-gray-300')}>
                      {brk > 0 ? brk.toFixed(2) : '—'}
                    </td>
                    <td className={cn('px-2 py-2 text-right tabular-nums', pay != null ? 'text-emerald-700 font-semibold' : 'text-gray-300')}>
                      {pay != null ? `$${pay.toFixed(2)}` : '—'}
                    </td>
                    <td className="px-2 py-2">
                      <div className="flex items-center gap-1 flex-wrap">
                        {isEmployeeApproved ? (
                          <span
                            className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-blue-100 text-blue-700"
                            title={`Employee approved ${new Date(entry.employee_approved_at!).toLocaleString()}`}
                          >
                            <Check className="w-3 h-3" /> Emp
                          </span>
                        ) : (
                          <button
                            onClick={() => onEntryAction(entry.id, emp.employee_id, 'approve_for_employee')}
                            disabled={acting || isDisputed}
                            title={isDisputed
                              ? 'Resolve the dispute first'
                              : "Stamp the employee-side approval on the employee's behalf"}
                            className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded border border-blue-200 text-blue-600 hover:bg-blue-50 disabled:opacity-50"
                          >
                            <Clock className="w-3 h-3" /> Approve for emp
                          </button>
                        )}
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded',
                            isAdminApproved
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-gray-100 text-gray-400',
                          )}
                          title={isAdminApproved
                            ? `Admin approved ${new Date(entry.admin_approved_at!).toLocaleString()}`
                            : 'Not yet approved by admin'}
                        >
                          {isAdminApproved ? <Check className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
                          Admin
                        </span>
                        {isDisputed && (
                          <span
                            className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-700"
                            title={prettifyDisputeReason(entry.dispute_reason)}
                          >
                            <AlertTriangle className="w-3 h-3" /> Disputed
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right">
                      {isAdminApproved ? (
                        <button
                          onClick={() => onEntryAction(entry.id, emp.employee_id, 'admin_unapprove')}
                          disabled={acting}
                          className="px-2 py-1 text-[11px] rounded-md border border-gray-200 text-gray-500 hover:bg-gray-50 inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          {acting ? <Loader2 className="w-3 h-3 animate-spin" /> : <RotateCcw className="w-3 h-3" />}
                          Unapprove
                        </button>
                      ) : (
                        <button
                          onClick={() => onEntryAction(entry.id, emp.employee_id, 'admin_approve')}
                          disabled={acting}
                          className="px-2.5 py-1 text-[11px] font-semibold rounded-md bg-emerald-600 text-white hover:bg-emerald-700 inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          {acting ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                          Approve
                        </button>
                      )}
                    </td>
                  </tr>
                );
              });
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// Week-pivot table: one row per employee, one column per day-of-week.
// Each cell shows the day's hours + emp/admin approval state + a tiny
// approve button. Designed so an admin can see and clear an entire
// week at a glance.
function WeekPivot({
  start,
  employees,
  entriesByEmployee,
  actingEntryId,
  onEntryAction,
  onApproveAll,
  bulkApprovingEmployeeId,
  onEditEntry,
  onDeleteEntry,
}: {
  start: string;
  employees: DailyEmployeeSummary[];
  entriesByEmployee: Record<number, TimesheetEntry[]>;
  actingEntryId: number | null;
  onEntryAction: (entryId: number, employeeId: number, action: 'admin_approve' | 'admin_unapprove' | 'approve_for_employee') => void;
  onApproveAll: (employeeId: number) => void;
  bulkApprovingEmployeeId: number | null;
  onEditEntry: (employee: DailyEmployeeSummary, entry_date: string, entry: TimesheetEntry | null) => void;
  onDeleteEntry: (entryId: number, employeeId: number, label: string) => void;
}) {
  const days: string[] = [];
  for (let i = 0; i < 7; i++) days.push(addDays(start, i));
  const dayLabels = days.map((d) => {
    const [y, m, dd] = d.split('-').map(Number);
    const dt = new Date(y, m - 1, dd, 12);
    return {
      key: d,
      short: dt.toLocaleDateString('en-US', { weekday: 'short' }),
      num: dt.toLocaleDateString('en-US', { month: 'numeric', day: 'numeric' }),
    };
  });

  return (
    <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-[10px] uppercase tracking-wider text-gray-500">
            <tr>
              <th className="text-left px-3 py-2 font-semibold sticky left-0 bg-gray-50 z-10">Employee</th>
              {dayLabels.map((d) => (
                <th key={d.key} className="text-left px-2 py-2 font-semibold min-w-[140px]">
                  <div>{d.short}</div>
                  <div className="text-[10px] font-normal text-gray-400 normal-case">{d.num}</div>
                </th>
              ))}
              <th className="text-right px-2 py-2 font-semibold">Total</th>
              <th className="text-right px-3 py-2 font-semibold">Pay</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {employees.map((emp) => {
              const entries = entriesByEmployee[emp.employee_id] ?? [];
              const byDate = new Map<string, TimesheetEntry[]>();
              for (const e of entries) {
                const k = dateKey(e.entry_date);
                if (!byDate.has(k)) byDate.set(k, []);
                byDate.get(k)!.push(e);
              }
              const unapprovedAdminCount = entries.filter(
                (e) => !e.admin_approved_at && !(e.disputed_at && !e.dispute_resolved_at),
              ).length;
              const isBulkBusy = bulkApprovingEmployeeId === emp.employee_id;
              return (
                <tr key={emp.employee_id} className="hover:bg-gray-50/40">
                  <td className="px-3 py-2 sticky left-0 bg-white">
                    <div className="flex flex-col gap-1">
                      <EmployeeCell emp={emp} entries={entries} />
                      {unapprovedAdminCount > 0 && (
                        <button
                          onClick={() => onApproveAll(emp.employee_id)}
                          disabled={isBulkBusy}
                          title="Admin-approve every un-approved day this week"
                          className="self-start inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          {isBulkBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                          Approve all ({unapprovedAdminCount})
                        </button>
                      )}
                    </div>
                  </td>
                  {days.map((d) => {
                    const cellEntries = byDate.get(d) ?? [];
                    return (
                      <td key={d} className="px-2 py-2 border-l border-gray-100 h-full align-top">
                        {cellEntries.length === 0 ? (
                          <button
                            onClick={() => onEditEntry(emp, d, null)}
                            className="text-[10px] text-gray-300 hover:text-teal-600 inline-flex items-center gap-0.5"
                            title="Add time"
                          >
                            <Plus className="w-3 h-3" /> add
                          </button>
                        ) : (
                          <div className="space-y-1.5 h-full flex flex-col">
                            {cellEntries.map((entry) => {
                              const isAdminApproved = !!entry.admin_approved_at;
                              const isEmployeeApproved = !!entry.employee_approved_at;
                              const isDisputed = !!entry.disputed_at && !entry.dispute_resolved_at;
                              const total = Number(entry.total_hours);
                              const ot = Number(entry.overtime_hours);
                              const acting = actingEntryId === entry.id;
                              return (
                                <div
                                  key={entry.id}
                                  className={cn(
                                    'rounded-md border px-1.5 py-1 flex flex-col gap-1 h-full min-h-[120px]',
                                    isAdminApproved
                                      ? 'border-emerald-200 bg-emerald-50/50'
                                      : isDisputed
                                        ? 'border-amber-200 bg-amber-50'
                                        : 'border-gray-200 bg-white',
                                  )}
                                >
                                  <div className="flex items-baseline justify-between gap-1 tabular-nums">
                                    <span className="text-[11px] font-semibold text-gray-900 whitespace-nowrap">
                                      {fmtTime(entry.clock_in_time)} <span className="text-gray-400 font-normal">→</span> {fmtTime(entry.clock_out_time)}
                                    </span>
                                    <div className="flex flex-col items-center gap-0.5 shrink-0">
                                      <button
                                        onClick={() => onDeleteEntry(entry.id, emp.employee_id, `${displayName(emp)} · ${fmtDayLabel(entry.entry_date)}`)}
                                        disabled={acting}
                                        className="text-gray-400 hover:text-red-600 disabled:opacity-50"
                                        title="Delete this entry"
                                      >
                                        <Trash2 className="w-3 h-3" />
                                      </button>
                                      <button
                                        onClick={() => onEditEntry(emp, d, entry)}
                                        className="text-gray-400 hover:text-teal-600"
                                        title="Edit time / hours"
                                      >
                                        <Pencil className="w-3 h-3" />
                                      </button>
                                    </div>
                                  </div>
                                  <div className="text-[10px] text-gray-500 tabular-nums">
                                    <span className="font-semibold text-gray-700">{total.toFixed(2)}h</span>
                                    {ot > 0 && <span className="ml-1 text-amber-700 font-medium">(+{ot.toFixed(2)} OT)</span>}
                                  </div>
                                  {(() => {
                                    // Filter out sub-minute "lunch" segments — those are
                                    // auto-injected break_end events fired at clock-out time
                                    // by some terminals and just clutter the UI.
                                    const meaningful = (entry.break_segments ?? []).filter((b) => {
                                      const ms = new Date(b.end).getTime() - new Date(b.start).getTime();
                                      return ms >= 60_000;
                                    });
                                    if (meaningful.length > 0) {
                                      return (
                                        <div className="text-[10px] text-amber-700 tabular-nums flex items-start gap-1 min-h-[14px]">
                                          <Coffee className="w-2.5 h-2.5 mt-0.5 flex-shrink-0" />
                                          <div className="flex flex-col">
                                            {meaningful.map((b, i) => (
                                              <span key={i}>{fmtTime(b.start)} – {fmtTime(b.end)}</span>
                                            ))}
                                          </div>
                                        </div>
                                      );
                                    }
                                    if (Number(entry.break_hours) > 0) {
                                      return (
                                        <div className="text-[10px] text-amber-700 tabular-nums inline-flex items-center gap-1 min-h-[14px]">
                                          <Coffee className="w-2.5 h-2.5" />
                                          {Number(entry.break_hours).toFixed(2)}h lunch
                                        </div>
                                      );
                                    }
                                    return <div className="min-h-[14px]" aria-hidden />;
                                  })()}
                                  <div className="flex items-center gap-1 flex-wrap mt-auto">
                                    {isEmployeeApproved ? (
                                      <span
                                        className="inline-flex items-center gap-0.5 text-[9px] font-semibold px-1 py-0.5 rounded bg-blue-100 text-blue-700"
                                        title={`Employee approved ${new Date(entry.employee_approved_at!).toLocaleString()}`}
                                      >
                                        <Check className="w-2.5 h-2.5" /> Emp
                                      </span>
                                    ) : (
                                      <button
                                        onClick={() => onEntryAction(entry.id, emp.employee_id, 'approve_for_employee')}
                                        disabled={acting || isDisputed}
                                        title={isDisputed
                                          ? 'Resolve the dispute first'
                                          : "Stamp the employee-side approval on the employee's behalf"}
                                        className="inline-flex items-center gap-0.5 text-[9px] font-semibold px-1 py-0.5 rounded border border-blue-200 text-blue-600 hover:bg-blue-50 disabled:opacity-50"
                                      >
                                        <Clock className="w-2.5 h-2.5" /> Emp+
                                      </button>
                                    )}
                                    <span
                                      className={cn(
                                        'inline-flex items-center gap-0.5 text-[9px] font-semibold px-1 py-0.5 rounded',
                                        isAdminApproved ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-400',
                                      )}
                                      title={isAdminApproved
                                        ? `Admin approved ${new Date(entry.admin_approved_at!).toLocaleString()}`
                                        : 'Not yet approved by admin'}
                                    >
                                      {isAdminApproved ? <Check className="w-2.5 h-2.5" /> : <Clock className="w-2.5 h-2.5" />} Admin
                                    </span>
                                  </div>
                                  {isAdminApproved ? (
                                    <button
                                      onClick={() => onEntryAction(entry.id, emp.employee_id, 'admin_unapprove')}
                                      disabled={acting}
                                      className="w-full py-0.5 text-[10px] rounded border border-gray-200 text-gray-500 hover:bg-gray-50 inline-flex items-center justify-center gap-1 disabled:opacity-50 whitespace-nowrap"
                                    >
                                      {acting ? <Loader2 className="w-2.5 h-2.5 animate-spin" /> : <RotateCcw className="w-2.5 h-2.5" />}
                                      Unapprove
                                    </button>
                                  ) : (
                                    <button
                                      onClick={() => onEntryAction(entry.id, emp.employee_id, 'admin_approve')}
                                      disabled={acting}
                                      className="w-full py-0.5 text-[10px] font-semibold rounded bg-emerald-600 text-white hover:bg-emerald-700 inline-flex items-center justify-center gap-1 disabled:opacity-50 whitespace-nowrap"
                                    >
                                      {acting ? <Loader2 className="w-2.5 h-2.5 animate-spin" /> : <Check className="w-2.5 h-2.5" />}
                                      Approve
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </td>
                    );
                  })}
                  <td className="px-2 py-2 text-right tabular-nums font-bold text-gray-900 border-l border-gray-100">
                    {emp.total_hours.toFixed(2)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums font-semibold text-emerald-700">
                    {emp.pay_type === 'hourly' && emp.pay_rate != null ? `$${emp.estimated_pay.toFixed(2)}` : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function EmployeeCell({ emp, entries }: { emp: DailyEmployeeSummary; entries?: TimesheetEntry[] }) {
  const nsErr = (entries ?? []).find((e) => !!e.ns_sync_error)?.ns_sync_error ?? '';
  const anyNsError = !!nsErr;
  return (
    <div className="flex flex-col gap-0.5 min-w-[140px]">
      <div className="flex items-center gap-1.5 flex-wrap">
        <span
          className={cn('text-sm font-semibold', anyNsError ? 'text-red-600' : 'text-gray-900')}
          title={anyNsError ? `NetSuite sync error: ${nsErr}` : undefined}
        >
          {displayName(emp)}
        </span>
        {anyNsError && <NsErrorPill rawError={nsErr} />}
        <StatusPill emp={emp} />
      </div>
      <span className="text-[10px] text-gray-400 font-mono">{emp.employee_number}</span>
    </div>
  );
}

function Stat({ icon, label, value, color = 'text-gray-900' }: {
  icon: React.ReactNode; label: string; value: string; color?: string;
}) {
  return (
    <div className="bg-white border border-gray-200 rounded-2xl p-3 shadow-sm">
      <div className="flex items-center gap-1.5 text-gray-500 mb-1">
        {icon}
        <span className="text-[10px] uppercase tracking-wider font-semibold">{label}</span>
      </div>
      <p className={cn('text-xl font-bold tabular-nums', color)}>{value}</p>
    </div>
  );
}

function StatusPill({ emp }: { emp: DailyEmployeeSummary }) {
  if (emp.is_on_break) {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-700">
        <Coffee className="w-3 h-3" /> On lunch
      </span>
    );
  }
  if (emp.is_currently_clocked_in) {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" /> On the clock
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-gray-100 text-gray-500">
      Clocked out
    </span>
  );
}

// Admin edit modal — set clock-in / clock-out times for a missed punch,
// and/or directly override the hours on the entry. Sends one or two
// POSTs (edit_punch per changed punch, override_hours if hours changed),
// then notifies the parent to refresh.
function EditTimeModal({
  employee,
  entry_date,
  entry,
  onClose,
  onSaved,
}: {
  employee: DailyEmployeeSummary;
  entry_date: string;
  entry: TimesheetEntry | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const initialIn = hhmmInET(entry?.clock_in_time ?? null);
  const initialOut = hhmmInET(entry?.clock_out_time ?? null);
  const firstBreak = entry?.break_segments?.[0] ?? null;
  const initialBreakStart = hhmmInET(firstBreak?.start ?? null);
  const initialBreakEnd = hhmmInET(firstBreak?.end ?? null);
  const [clockIn, setClockIn] = useState(initialIn);
  const [clockOut, setClockOut] = useState(initialOut);
  const [breakStart, setBreakStart] = useState(initialBreakStart);
  const [breakEnd, setBreakEnd] = useState(initialBreakEnd);
  const [reg, setReg] = useState(entry ? String(entry.regular_hours) : '');
  const [ot, setOt]   = useState(entry ? String(entry.overtime_hours) : '');
  const [brk, setBrk] = useState(entry ? String(entry.break_hours) : '');
  const initialReg = entry ? String(entry.regular_hours) : '';
  const initialOt  = entry ? String(entry.overtime_hours) : '';
  const initialBrk = entry ? String(entry.break_hours) : '';
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [err, setErr] = useState('');
  // Payroll item override (migration 071). null = use employee default.
  const initialPayrollItemId = entry?.payroll_item_id ?? null;
  const [payrollItemId, setPayrollItemId] = useState<number | null>(initialPayrollItemId);
  const [payrollItems, setPayrollItems] = useState<Array<{ internal_id: number; name: string }>>([]);
  useEffect(() => {
    fetch('/api/workforce/netsuite-payroll-items?type=regular')
      .then((r) => r.ok ? r.json() : { items: [] })
      .then((d) => setPayrollItems(d.items ?? []))
      .catch(() => {});
  }, []);

  async function deleteEntry() {
    if (!entry) return;
    if (!window.confirm(`Delete this timesheet entry for ${displayName(employee)} on ${dateLabel}? This removes all punches for the day.`)) {
      return;
    }
    setErr('');
    setDeleting(true);
    try {
      const res = await fetch('/api/workforce/daily-timesheet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete_entry', entry_id: entry.id }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Failed to delete (HTTP ${res.status})`);
      }
      onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to delete');
    } finally {
      setDeleting(false);
    }
  }

  const dateLabel = formatDateSafe(entry_date, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });

  async function save() {
    setErr('');
    setSaving(true);
    // eslint-disable-next-line no-console
    console.log('[EditTimeModal] save start', {
      initialIn, clockIn, initialOut, clockOut,
      initialBreakStart, breakStart, initialBreakEnd, breakEnd,
      initialReg, reg, initialOt, ot, initialBrk, brk,
      entry_id: entry?.id ?? null,
    });
    try {
      // 1) Punch edits — fire one per changed (and non-empty) bookend.
      const punchCalls: Promise<Response>[] = [];
      if (clockIn && clockIn !== initialIn) {
        punchCalls.push(fetch('/api/workforce/daily-timesheet', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'edit_punch',
            employee_id: employee.employee_id,
            entry_date,
            event_type: 'clock_in',
            event_time_hhmm: clockIn,
            reason: reason || undefined,
          }),
        }));
      }
      if (clockOut && clockOut !== initialOut) {
        punchCalls.push(fetch('/api/workforce/daily-timesheet', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'edit_punch',
            employee_id: employee.employee_id,
            entry_date,
            event_type: 'clock_out',
            event_time_hhmm: clockOut,
            reason: reason || undefined,
          }),
        }));
      }
      if (breakStart && breakStart !== initialBreakStart) {
        punchCalls.push(fetch('/api/workforce/daily-timesheet', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'edit_punch',
            employee_id: employee.employee_id,
            entry_date,
            event_type: 'break_start',
            event_time_hhmm: breakStart,
            reason: reason || undefined,
          }),
        }));
      }
      if (breakEnd && breakEnd !== initialBreakEnd) {
        punchCalls.push(fetch('/api/workforce/daily-timesheet', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'edit_punch',
            employee_id: employee.employee_id,
            entry_date,
            event_type: 'break_end',
            event_time_hhmm: breakEnd,
            reason: reason || undefined,
          }),
        }));
      }
      // eslint-disable-next-line no-console
      console.log('[EditTimeModal] punchCalls.length =', punchCalls.length);
      const punchResults = await Promise.all(punchCalls);
      for (const r of punchResults) {
        if (!r.ok) {
          const data = await r.json().catch(() => ({}));
          throw new Error(data.error || `Failed to save punch (HTTP ${r.status})`);
        }
      }

      // 2) Hour overrides — only fire if the admin changed any numeric
      //    field. Requires an entry_id, which only exists once ensure
      //    has run; if we just created the entry via edit_punch above,
      //    the parent's refresh will surface it next time.
      const hoursChanged =
        (reg !== initialReg && reg !== '') ||
        (ot !== initialOt && ot !== '') ||
        (brk !== initialBrk && brk !== '');
      if (hoursChanged) {
        // If we don't have an entry id yet, the punch step would have
        // created one — but we don't have its id here. Fetch latest first
        // by hitting the drawer endpoint for this employee + date.
        let entryId = entry?.id ?? null;
        if (!entryId) {
          const lookup = await fetch(
            `/api/workforce/daily-timesheet?employee_id=${employee.employee_id}&start=${entry_date}&end=${entry_date}`,
          );
          if (lookup.ok) {
            const data = await lookup.json();
            entryId = data.entries?.[0]?.id ?? null;
          }
        }
        if (entryId) {
          const res = await fetch('/api/workforce/daily-timesheet', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'override_hours',
              entry_id: entryId,
              regular_hours: reg === '' ? undefined : parseFloat(reg),
              overtime_hours: ot === '' ? undefined : parseFloat(ot),
              break_hours: brk === '' ? undefined : parseFloat(brk),
              reason: reason || undefined,
            }),
          });
          if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.error || 'Failed to override hours');
          }
        }
      }

      // 3) Payroll item override — independent of punches/hours. Need the
      //    entry id; if we just created it via edit_punch above, look it up.
      const payrollChanged = payrollItemId !== initialPayrollItemId;
      if (payrollChanged) {
        let entryId = entry?.id ?? null;
        if (!entryId) {
          const lookup = await fetch(
            `/api/workforce/daily-timesheet?employee_id=${employee.employee_id}&start=${entry_date}&end=${entry_date}`,
          );
          if (lookup.ok) {
            const data = await lookup.json();
            entryId = data.entries?.[0]?.id ?? null;
          }
        }
        if (entryId) {
          const res = await fetch('/api/workforce/daily-timesheet', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'set_payroll_item',
              entry_id: entryId,
              payroll_item_id: payrollItemId,
            }),
          });
          if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.error || 'Failed to set payroll item');
          }
        }
      }

      if (punchCalls.length === 0 && !hoursChanged && !payrollChanged) {
        setErr('No changes to save. Adjust a time, hour value, or payroll item, then click Save.');
        return;
      }
      // eslint-disable-next-line no-console
      console.log('[EditTimeModal] save complete');
      onSaved();
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error('[EditTimeModal] save error', e);
      setErr(e instanceof Error ? e.message : 'Failed to save');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-md" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-4 border-b border-gray-100 flex items-start justify-between">
          <div>
            <h3 className="text-base font-semibold text-gray-900">Edit time</h3>
            <p className="text-xs text-gray-500 mt-0.5">
              {displayName(employee)} · {dateLabel}
            </p>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-4">
          <div>
            <p className="text-[11px] uppercase tracking-wider text-gray-500 font-semibold mb-2">Punches (ET)</p>
            <div className="grid grid-cols-2 gap-3">
              <label className="text-xs">
                <span className="block text-gray-500 mb-1">Clock in</span>
                <input type="time" value={clockIn} onChange={(e) => setClockIn(e.target.value)}
                  className="w-full px-2 py-1.5 border border-gray-200 rounded text-sm" />
              </label>
              <label className="text-xs">
                <span className="block text-gray-500 mb-1">Clock out</span>
                <input type="time" value={clockOut} onChange={(e) => setClockOut(e.target.value)}
                  className="w-full px-2 py-1.5 border border-gray-200 rounded text-sm" />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-3 mt-2">
              <label className="text-xs">
                <span className="block text-gray-500 mb-1">Lunch start</span>
                <input type="time" value={breakStart} onChange={(e) => setBreakStart(e.target.value)}
                  className="w-full px-2 py-1.5 border border-gray-200 rounded text-sm" />
              </label>
              <label className="text-xs">
                <span className="block text-gray-500 mb-1">Lunch end</span>
                <input type="time" value={breakEnd} onChange={(e) => setBreakEnd(e.target.value)}
                  className="w-full px-2 py-1.5 border border-gray-200 rounded text-sm" />
              </label>
            </div>
            <p className="text-[10px] text-gray-400 mt-1.5">
              Setting a time creates or updates the matching punch. Hours recalc automatically.
            </p>
            {(() => {
              const mins = (s: string) => {
                const m = /^(\d{2}):(\d{2})$/.exec(s);
                return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null;
              };
              const ci = mins(clockIn), co = mins(clockOut);
              const bs = mins(breakStart), be = mins(breakEnd);
              if (ci == null || co == null || co <= ci) return null;
              const work = (co - ci) / 60;
              const lunch = (bs != null && be != null && be > bs) ? (be - bs) / 60 : 0;
              const net = Math.max(work - lunch, 0);
              return (
                <p className="text-xs text-gray-700 mt-2">
                  Total from punches: <strong>{net.toFixed(2)}h</strong>
                  {lunch > 0 && <span className="text-gray-500"> ({work.toFixed(2)}h − {lunch.toFixed(2)}h lunch)</span>}
                </p>
              );
            })()}
          </div>

          {entry && (
            <div>
              <p className="text-[11px] uppercase tracking-wider text-gray-500 font-semibold mb-2">
                Or override hours directly
              </p>
              <div className="grid grid-cols-3 gap-2">
                <label className="text-xs">
                  <span className="block text-gray-500 mb-1">Regular</span>
                  <input type="number" step="0.25" value={reg} onChange={(e) => setReg(e.target.value)}
                    className="w-full px-2 py-1.5 border border-gray-200 rounded text-sm" />
                </label>
                <label className="text-xs">
                  <span className="block text-gray-500 mb-1">OT</span>
                  <input type="number" step="0.25" value={ot} onChange={(e) => setOt(e.target.value)}
                    className="w-full px-2 py-1.5 border border-gray-200 rounded text-sm" />
                </label>
                <label className="text-xs">
                  <span className="block text-gray-500 mb-1">Lunch</span>
                  <input type="number" step="0.25" value={brk} onChange={(e) => setBrk(e.target.value)}
                    className="w-full px-2 py-1.5 border border-gray-200 rounded text-sm" />
                </label>
              </div>
            </div>
          )}

          <div>
            <p className="text-[11px] uppercase tracking-wider text-gray-500 font-semibold mb-2">Payroll Item</p>
            <select
              value={payrollItemId ?? ''}
              onChange={(e) => setPayrollItemId(e.target.value === '' ? null : Number(e.target.value))}
              className="w-full px-2 py-1.5 border border-gray-200 rounded text-sm bg-white"
            >
              <option value="">Use employee default</option>
              {payrollItems.map((p) => (
                <option key={p.internal_id} value={p.internal_id}>{p.name}</option>
              ))}
            </select>
            <p className="text-[10px] text-gray-400 mt-1">
              NetSuite payroll item for this day&apos;s regular hours. Leave on default to use the employee&apos;s setting; OT is auto-derived.
            </p>
          </div>

          <label className="text-xs block">
            <span className="block text-gray-500 mb-1">Reason (optional)</span>
            <input value={reason} onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. employee forgot to clock in"
              className="w-full px-2 py-1.5 border border-gray-200 rounded text-sm" />
          </label>

          {err && <p className="text-xs text-red-600">{err}</p>}
        </div>

        <div className="px-5 py-3 border-t border-gray-100 flex items-center gap-2">
          {entry && (
            <button onClick={deleteEntry} disabled={saving || deleting}
              className="px-3 py-1.5 text-sm font-medium text-red-600 hover:bg-red-50 rounded-lg disabled:opacity-50 inline-flex items-center gap-1.5">
              {deleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Delete
            </button>
          )}
          <div className="ml-auto flex gap-2">
            <button onClick={onClose} disabled={saving || deleting}
              className="px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50 rounded-lg">
              Cancel
            </button>
            <button onClick={save} disabled={saving || deleting}
              className="px-4 py-1.5 text-sm font-semibold bg-teal-600 text-white rounded-lg hover:bg-teal-700 disabled:opacity-50 inline-flex items-center gap-1.5">
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function DisputeRow({
  dispute,
  busy,
  onResolve,
}: {
  dispute: DisputedEntry;
  busy: boolean;
  onResolve: (input: { regular_hours?: number; overtime_hours?: number; break_hours?: number; notes?: string; auto_approve?: boolean }) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [reg, setReg] = useState(String(dispute.regular_hours));
  const [ot, setOt] = useState(String(dispute.overtime_hours));
  const [brk, setBrk] = useState(String(dispute.break_hours));
  const [notes, setNotes] = useState('');

  const dateLabel = formatDateSafe(dispute.entry_date, { month: 'short', day: 'numeric' });

  return (
    <div className="bg-white border border-orange-200 rounded-lg p-4">
      <div className="flex items-start justify-between gap-4">
        <div className="flex-1">
          <div className="flex items-center gap-2">
            <p className="font-semibold text-gray-900">
              {dispute.employee_first_name} {dispute.employee_last_name}
            </p>
            <span className="text-xs px-2 py-0.5 rounded-full bg-orange-100 text-orange-700">
              Disputed
            </span>
          </div>
          <p className="text-sm text-gray-500">{dateLabel}</p>
          <div className="flex gap-4 mt-2 text-sm">
            <span className="text-gray-600">Regular: <strong>{dispute.regular_hours}h</strong></span>
            {dispute.overtime_hours > 0 && (
              <span className="text-amber-600">OT: <strong>{dispute.overtime_hours}h</strong></span>
            )}
            <span className="text-gray-900">Total: <strong>{dispute.total_hours}h</strong></span>
          </div>
          <div className="mt-2 p-2 rounded-md bg-orange-50 text-sm">
            <p className="text-orange-800 font-medium text-xs uppercase tracking-wide">Employee says</p>
            <p className="text-orange-900 italic">&ldquo;{prettifyDisputeReason(dispute.dispute_reason)}&rdquo;</p>
          </div>
        </div>
      </div>

      {editing ? (
        <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-2">
          <label className="text-xs">
            <span className="block text-gray-500 mb-0.5">Regular</span>
            <input type="number" step="0.25" value={reg} onChange={(e) => setReg(e.target.value)}
              className="w-full px-2 py-1 border rounded text-sm" />
          </label>
          <label className="text-xs">
            <span className="block text-gray-500 mb-0.5">Overtime</span>
            <input type="number" step="0.25" value={ot} onChange={(e) => setOt(e.target.value)}
              className="w-full px-2 py-1 border rounded text-sm" />
          </label>
          <label className="text-xs">
            <span className="block text-gray-500 mb-0.5">Break</span>
            <input type="number" step="0.25" value={brk} onChange={(e) => setBrk(e.target.value)}
              className="w-full px-2 py-1 border rounded text-sm" />
          </label>
          <label className="text-xs sm:col-span-3">
            <span className="block text-gray-500 mb-0.5">Resolution notes</span>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional"
              className="w-full px-2 py-1 border rounded text-sm" />
          </label>
          <div className="sm:col-span-3 flex gap-2 mt-1">
            <button
              onClick={() => onResolve({
                regular_hours: parseFloat(reg),
                overtime_hours: parseFloat(ot),
                break_hours: parseFloat(brk),
                notes: notes || undefined,
                auto_approve: true,
              })}
              disabled={busy}
              className="px-3 py-1.5 text-sm font-medium bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:opacity-50"
            >
              Save &amp; approve
            </button>
            <button
              onClick={() => setEditing(false)}
              className="px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50 rounded-lg"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex gap-2">
          <button
            onClick={() => setEditing(true)}
            className="px-3 py-1.5 text-sm font-medium bg-blue-50 text-blue-700 border border-blue-200 rounded-lg hover:bg-blue-100"
          >
            Edit hours &amp; resolve
          </button>
          <button
            onClick={() => {
              const n = prompt('Resolution notes (optional):');
              onResolve({ notes: n ?? undefined, auto_approve: true });
            }}
            disabled={busy}
            className="flex items-center gap-1 px-3 py-1.5 text-sm font-medium bg-green-50 text-green-700 border border-green-200 rounded-lg hover:bg-green-100 disabled:opacity-50"
          >
            <CheckCircle className="w-4 h-4" /> Hours are correct — approve
          </button>
        </div>
      )}
    </div>
  );
}
