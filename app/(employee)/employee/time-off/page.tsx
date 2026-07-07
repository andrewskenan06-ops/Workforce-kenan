'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  CalendarOff,
  Plus,
  Clock,
  Check,
  X,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatDateSafe } from '@/lib/dates';

interface Accrual {
  accrual_type: string;
  balance_hours: number;
  accrued_ytd: number;
  used_ytd: number;
  max_balance: number | null;
}

interface TimeOffRequest {
  id: string;
  leave_type: string;
  start_date: string;
  end_date: string;
  hours_requested: number;
  reason: string;
  status: 'pending' | 'approved' | 'denied' | 'cancelled';
  review_notes: string | null;
  created_at: string;
  /** When set, multiple rows sharing this id were submitted as a single
   *  mixed PTO/Unpaid request. Group them visually in the UI. */
  group_id: string | null;
}

// Single PTO bucket. New requests are always submitted as 'pto'; historical
// rows in other leave_type values still render via leaveTypeLabel below.

const STATUS_STYLES: Record<string, { bg: string; text: string; dot: string }> = {
  pending:   { bg: 'bg-amber-50 border-amber-200', text: 'text-amber-700', dot: 'bg-amber-400' },
  approved:  { bg: 'bg-green-50 border-green-200', text: 'text-green-700', dot: 'bg-green-400' },
  denied:    { bg: 'bg-red-50 border-red-200', text: 'text-red-700', dot: 'bg-red-400' },
  cancelled: { bg: 'bg-gray-50 border-gray-200', text: 'text-gray-500', dot: 'bg-gray-400' },
};

function formatDate(dateStr: string) {
  return formatDateSafe(dateStr, { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatDateRange(start: string, end: string) {
  if (start === end) return formatDate(start);
  return `${formatDate(start)} – ${formatDate(end)}`;
}

// Display label for whatever leave_type comes back from the API. The
// platform uses a single PTO bucket now; the old vacation/sick/personal
// values collapse to the same label. Anything else (bereavement,
// jury_duty) gets a Title Case fallback so it's still readable.
function leaveTypeLabel(type: string) {
  if (!type) return 'PTO';
  if (['pto', 'vacation', 'sick', 'personal'].includes(type)) return 'PTO';
  if (type === 'unpaid') return 'Unpaid';
  return type.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

// Mirror of the server-side computeRequestedHours so the form can show a
// live preview ("This will use 16 PTO hours") before submit. Weekdays × 8h.
const HOURS_PER_WORKDAY = 8;
function previewHours(start: string, end: string, override: string): number {
  if (override) {
    const n = parseFloat(override);
    if (Number.isFinite(n) && n > 0) return n;
  }
  if (!start || !end) return 0;
  const s = new Date(start + 'T12:00:00Z');
  const e = new Date(end + 'T12:00:00Z');
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || e < s) return 0;
  let workdays = 0;
  for (const d = new Date(s); d <= e; d.setUTCDate(d.getUTCDate() + 1)) {
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) workdays += 1;
  }
  return Math.max(workdays, 1) * HOURS_PER_WORKDAY;
}

// Enumerate every calendar date in [start, end] so the form can list
// each day. Weekends are flagged so the employee sees which days are
// included in the hour count vs. just spanned by the range.
function enumerateDays(start: string, end: string): Array<{ iso: string; dow: number; isWeekend: boolean }> {
  if (!start || !end) return [];
  const s = new Date(start + 'T12:00:00Z');
  const e = new Date(end + 'T12:00:00Z');
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || e < s) return [];
  const days: Array<{ iso: string; dow: number; isWeekend: boolean }> = [];
  for (const d = new Date(s); d <= e; d.setUTCDate(d.getUTCDate() + 1)) {
    const dow = d.getUTCDay();
    days.push({ iso: d.toISOString().slice(0, 10), dow, isWeekend: dow === 0 || dow === 6 });
    // Safety stop — never list more than ~3 months to keep the UI sane.
    if (days.length > 95) break;
  }
  return days;
}

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function formatDayLabel(iso: string): string {
  return formatDateSafe(iso, { month: 'short', day: 'numeric' });
}

export default function TimeOffPage() {
  const [accruals, setAccruals] = useState<Accrual[]>([]);
  const [requests, setRequests] = useState<TimeOffRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  // Sub-tab inside the requests section: live items vs. archive.
  const [historyTab, setHistoryTab] = useState<'active' | 'history'>('active');
  // Within History, optionally narrow to a single outcome.
  const [historyFilter, setHistoryFilter] = useState<'all' | 'taken' | 'denied' | 'cancelled'>('all');

  // Form state
  const [formType, setFormType] = useState('pto');
  const [formStart, setFormStart] = useState('');
  const [formEnd, setFormEnd] = useState('');
  const [formHours, setFormHours] = useState('');
  const [formReason, setFormReason] = useState('');
  // Per-day override of paid/unpaid. Days not present here inherit formType.
  const [dayTypes, setDayTypes] = useState<Record<string, 'pto' | 'unpaid'>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const res = await fetch('/api/workforce/time-off');
      if (!res.ok) throw new Error('Failed to load');
      const data = await res.json();
      setAccruals(data.accruals ?? []);
      setRequests(data.requests ?? []);
      // If the employee has no PTO available, default the form to Unpaid
      // so they can't even start filling out a request they can't submit.
      const ptoBal = (data.accruals ?? [])
        .filter((a: Accrual) => ['pto', 'vacation', 'sick', 'personal'].includes(a.accrual_type))
        .reduce((s: number, a: Accrual) => s + (Number(a.balance_hours) || 0), 0);
      if (ptoBal <= 0) setFormType('unpaid');
    } catch {
      setError('Failed to load time-off data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  function resetForm() {
    setFormType('pto');
    setFormStart('');
    setFormEnd('');
    setFormHours('');
    setFormReason('');
    setDayTypes({});
    setFormError(null);
    setShowForm(false);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    if (!formStart || !formEnd) {
      setFormError('Start and end dates are required');
      return;
    }
    if (formEnd < formStart) {
      setFormError('End date cannot be before start date');
      return;
    }
    // PTO balance check — only count the days actually flagged as PTO
    // (form-level default + per-day overrides). Unpaid days don't draw.
    {
      const weekdays = enumerateDays(formStart, formEnd).filter((d) => !d.isWeekend);
      const defaultKind: 'pto' | 'unpaid' = formType === 'unpaid' ? 'unpaid' : 'pto';
      const ptoDays = weekdays.filter((d) => (dayTypes[d.iso] ?? defaultKind) === 'pto').length;
      if (ptoDays > 0) {
        const totalBalance = accruals.reduce((s, a) => s + (Number(a.balance_hours) || 0), 0);
        const hoursPlanned = formHours && Number.isFinite(parseFloat(formHours))
          ? Math.min(parseFloat(formHours), ptoDays * 8)
          : ptoDays * 8;
        if (totalBalance <= 0) {
          setFormError("You have no PTO available. Switch those days to Unpaid to submit this request.");
          return;
        }
        if (hoursPlanned > totalBalance) {
          setFormError(`Requested ${hoursPlanned}h of PTO exceeds your balance (${totalBalance.toFixed(1)}h). Switch some days to Unpaid.`);
          return;
        }
      }
    }

    setSubmitting(true);
    try {
      // If the employee toggled any individual day to a type that differs
      // from the form-level default, split into per-day requests so the
      // server records the right leave_type for each. Otherwise stick with
      // a single ranged request (cheaper + carries the hours override).
      const days = enumerateDays(formStart, formEnd).filter((d) => !d.isWeekend);
      const hasMixed = days.some(
        (d) => dayTypes[d.iso] && dayTypes[d.iso] !== (formType === 'unpaid' ? 'unpaid' : 'pto'),
      );

      if (hasMixed) {
        // Group contiguous weekdays of the same kind into spans so the user
        // gets one request per span (not one per day). E.g. PTO Mon–Tue,
        // Unpaid Wed, PTO Thu–Fri → three requests, not five. All spans
        // share a group_id so the UI can render them as a single grouped
        // intent ("Time off · Jun 1 – Jun 5 · 24h PTO + 8h unpaid").
        const defaultKind: 'pto' | 'unpaid' = formType === 'unpaid' ? 'unpaid' : 'pto';
        type Span = { kind: 'pto' | 'unpaid'; start: string; end: string };
        const spans: Span[] = [];
        for (const d of days) {
          const kind: 'pto' | 'unpaid' = dayTypes[d.iso] ?? defaultKind;
          const last = spans[spans.length - 1];
          if (last && last.kind === kind) last.end = d.iso;
          else spans.push({ kind, start: d.iso, end: d.iso });
        }

        const groupId = (globalThis.crypto?.randomUUID?.() ?? `g-${Date.now()}-${Math.random().toString(36).slice(2)}`);
        const failures: string[] = [];
        for (const span of spans) {
          const res = await fetch('/api/workforce/time-off', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              leave_type: span.kind,
              start_date: span.start,
              end_date: span.end,
              reason: formReason || undefined,
              group_id: groupId,
            }),
          });
          if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            const label = span.start === span.end
              ? formatDayLabel(span.start)
              : `${formatDayLabel(span.start)} – ${formatDayLabel(span.end)}`;
            failures.push(`${label}: ${data.error ?? 'failed'}`);
          }
        }
        if (failures.length > 0) {
          setFormError(`Some days didn't submit — ${failures.join('; ')}`);
          return;
        }
      } else {
        const body: Record<string, unknown> = {
          leave_type: formType,
          start_date: formStart,
          end_date: formEnd,
          reason: formReason || undefined,
        };
        if (formHours) body.hours_requested = parseFloat(formHours);

        const res = await fetch('/api/workforce/time-off', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = await res.json();
        if (!res.ok) {
          setFormError(data.error ?? 'Failed to submit request');
          return;
        }
      }

      resetForm();
      await loadData();
    } catch {
      setFormError('Network error');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCancel(requestId: string, wasApproved: boolean, hours: number, leaveType: string) {
    if (wasApproved) {
      const isPaid = leaveType !== 'unpaid';
      const msg = isPaid
        ? `Cancel this approved request? ${hours.toFixed(1)} PTO hours will be refunded to your balance.`
        : 'Cancel this approved unpaid request?';
      const ok = window.confirm(msg);
      if (!ok) return;
    }
    setCancellingId(requestId);
    try {
      const res = await fetch('/api/workforce/time-off', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancel', request_id: requestId }),
      });
      if (!res.ok) {
        const data = await res.json();
        setError(data.error ?? 'Failed to cancel');
        return;
      }
      await loadData();
    } catch {
      setError('Network error');
    } finally {
      setCancellingId(null);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="w-6 h-6 animate-spin text-teal-600" />
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-20 lg:pb-0 max-w-2xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <CalendarOff className="w-5 h-5 text-teal-600" />
          <h1 className="text-xl font-bold text-gray-900">Time Off</h1>
        </div>
        <button
          onClick={() => setShowForm((v) => !v)}
          className={cn(
            'flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-medium transition-all',
            showForm
              ? 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              : 'bg-teal-600 text-white hover:bg-teal-700 shadow-sm'
          )}
        >
          {showForm ? (
            <>
              <X className="w-4 h-4" />
              Cancel
            </>
          ) : (
            <>
              <Plus className="w-4 h-4" />
              New Request
            </>
          )}
        </button>
      </div>

      {/* Global error */}
      {error && (
        <div className="flex items-start gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm">
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <p>{error}</p>
        </div>
      )}

      {/* PTO balance — sum of every accrual bucket the employee has. */}
      {accruals.length > 0 && (() => {
        const totalBalance = accruals.reduce((s, a) => s + (Number(a.balance_hours) || 0), 0);
        const totalAccrued = accruals.reduce((s, a) => s + (Number(a.accrued_ytd) || 0), 0);
        const totalUsed    = accruals.reduce((s, a) => s + (Number(a.used_ytd) || 0), 0);
        const totalMax     = accruals.reduce((s, a) => s + (Number(a.max_balance) || 0), 0);
        const pct = totalMax > 0 ? Math.min((totalBalance / totalMax) * 100, 100) : null;
        return (
          <div className="rounded-xl border border-gray-200 bg-white p-5 space-y-3">
            <div className="flex items-baseline justify-between">
              <span className="text-sm font-medium text-gray-600">PTO</span>
              <p className="text-3xl font-bold text-gray-900 tabular-nums">
                {totalBalance.toFixed(1)}
                <span className="text-sm font-normal text-gray-400 ml-1">hrs</span>
              </p>
            </div>
            {pct !== null && (
              <div className="space-y-1">
                <div className="h-2 rounded-full bg-gray-100 overflow-hidden">
                  <div
                    className={cn(
                      'h-full rounded-full transition-all',
                      pct > 80 ? 'bg-teal-500' : pct > 40 ? 'bg-teal-400' : 'bg-amber-400',
                    )}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <p className="text-xs text-gray-400">
                  {totalBalance.toFixed(1)} / {totalMax.toFixed(0)} max
                </p>
              </div>
            )}
            <div className="flex justify-between text-xs text-gray-400 pt-1 border-t border-gray-100">
              <span>Accrued YTD: {totalAccrued.toFixed(1)}</span>
              <span>Used YTD: {totalUsed.toFixed(1)}</span>
            </div>
          </div>
        );
      })()}

      {/* New request form */}
      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="rounded-xl border-2 border-teal-200 bg-teal-50/30 p-4 space-y-4"
        >
          <h2 className="font-semibold text-gray-900">New Time Off Request</h2>

          <div className="space-y-3">
            {/* Leave type — PTO or Unpaid. Mutually exclusive, but rendered
                as checkbox tiles per request rather than a dropdown. */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Leave Type
              </label>
              {(() => {
                const totalBalance = accruals.reduce((s, a) => s + (Number(a.balance_hours) || 0), 0);
                const ptoExhausted = totalBalance <= 0;
                return (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      {([
                        { value: 'pto',    title: 'PTO',    sub: 'Paid time off',  badge: 'P', badgeClass: 'bg-teal-100 text-teal-700' },
                        { value: 'unpaid', title: 'Unpaid', sub: 'No PTO deducted', badge: 'U', badgeClass: 'bg-slate-200 text-slate-700' },
                      ] as const).map((opt) => {
                        const checked = formType === opt.value;
                        const disabled = opt.value === 'pto' && ptoExhausted;
                        return (
                          <label
                            key={opt.value}
                            className={cn(
                              'flex items-start gap-2 rounded-lg border px-3 py-2 transition-colors',
                              disabled
                                ? 'cursor-not-allowed border-gray-200 bg-gray-100 opacity-60'
                                : checked
                                ? 'cursor-pointer border-teal-400 bg-white ring-1 ring-teal-300'
                                : 'cursor-pointer border-gray-200 bg-gray-50 hover:bg-white',
                            )}
                          >
                            <input
                              type="checkbox"
                              className="mt-0.5 h-4 w-4 rounded border-gray-300 text-teal-600 focus:ring-teal-500"
                              checked={checked}
                              disabled={disabled}
                              onChange={() => { if (!disabled) setFormType(opt.value); }}
                            />
                            <span className="flex-1 min-w-0">
                              <span className="flex items-center gap-1.5">
                                <span className={cn(
                                  'inline-flex items-center justify-center w-5 h-5 rounded-full text-[10px] font-bold',
                                  opt.badgeClass,
                                )}>
                                  {opt.badge}
                                </span>
                                <span className="text-sm font-medium text-gray-900">{opt.title}</span>
                              </span>
                              <span className="block text-xs text-gray-500 mt-0.5">{opt.sub}</span>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                    {ptoExhausted && (
                      <p className="text-xs text-amber-700 mt-2">
                        You have no PTO balance available — submit this request as Unpaid.
                      </p>
                    )}
                  </>
                );
              })()}
            </div>

            {/* Date range */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Start Date
                </label>
                <input
                  type="date"
                  value={formStart}
                  onChange={(e) => {
                    setFormStart(e.target.value);
                    if (!formEnd || e.target.value > formEnd) setFormEnd(e.target.value);
                  }}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm bg-white focus:border-teal-500 focus:ring-1 focus:ring-teal-500 outline-none"
                  required
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  End Date
                </label>
                <input
                  type="date"
                  value={formEnd}
                  onChange={(e) => setFormEnd(e.target.value)}
                  min={formStart}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm bg-white focus:border-teal-500 focus:ring-1 focus:ring-teal-500 outline-none"
                  required
                />
              </div>
            </div>

            {/* Per-day breakdown — every date in the range, weekdays
                counted toward hours, weekends shown muted so the employee
                can confirm exactly which days they're requesting off. */}
            {(() => {
              const days = enumerateDays(formStart, formEnd);
              if (days.length === 0) return null;
              const counted = days.filter((d) => !d.isWeekend).length;
              return (
                <div className="rounded-lg border border-gray-200 bg-white p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-gray-700">
                      {days.length} {days.length === 1 ? 'day' : 'days'} selected
                    </p>
                    {counted !== days.length && (
                      <p className="text-[11px] text-gray-400">
                        {counted} weekday{counted === 1 ? '' : 's'} counted
                      </p>
                    )}
                  </div>
                  <ul className="divide-y divide-gray-100 border border-gray-100 rounded-md overflow-hidden">
                    {days.map((d) => {
                      const dayKind: 'pto' | 'unpaid' = d.isWeekend
                        ? 'unpaid'
                        : (dayTypes[d.iso] ?? (formType === 'unpaid' ? 'unpaid' : 'pto'));
                      return (
                        <li
                          key={d.iso}
                          className={cn(
                            'flex items-center gap-2 px-2.5 py-1.5 text-xs tabular-nums',
                            d.isWeekend ? 'bg-gray-50 text-gray-400' : 'bg-white text-gray-800',
                          )}
                        >
                          <span className="font-semibold w-8 shrink-0">{WEEKDAY_LABELS[d.dow]}</span>
                          <span className="flex-1 truncate">{formatDayLabel(d.iso)}</span>
                          {d.isWeekend ? (
                            <span className="text-[10px] uppercase tracking-wider text-gray-400">wknd</span>
                          ) : (
                            <div
                              className="inline-flex rounded-md ring-1 ring-gray-200 overflow-hidden text-[10px] font-semibold"
                              role="group"
                              aria-label="Paid or unpaid for this day"
                            >
                              {(['pto', 'unpaid'] as const).map((k) => (
                                <button
                                  key={k}
                                  type="button"
                                  onClick={() =>
                                    setDayTypes((prev) => ({ ...prev, [d.iso]: k }))
                                  }
                                  className={cn(
                                    'px-2 py-0.5 transition-colors',
                                    dayKind === k
                                      ? k === 'pto'
                                        ? 'bg-teal-600 text-white'
                                        : 'bg-amber-600 text-white'
                                      : 'bg-white text-gray-500 hover:bg-gray-50',
                                  )}
                                >
                                  {k === 'pto' ? 'PTO' : 'Unpaid'}
                                </button>
                              ))}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })()}

            {/* Hours */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Hours Requested
                <span className="text-gray-400 font-normal ml-1">(optional — defaults to full days)</span>
              </label>
              <input
                type="number"
                step="0.5"
                min="0.5"
                value={formHours}
                onChange={(e) => setFormHours(e.target.value)}
                placeholder="e.g. 4 for half day"
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm bg-white focus:border-teal-500 focus:ring-1 focus:ring-teal-500 outline-none"
              />
            </div>

            {/* Live deduction preview — splits across PTO vs Unpaid using the
                per-day toggles. Hours override (if any) is applied only to
                the PTO portion since unpaid time doesn't touch the balance. */}
            {(() => {
              const totalHours = previewHours(formStart, formEnd, formHours);
              if (totalHours <= 0) return null;
              const weekdays = enumerateDays(formStart, formEnd).filter((d) => !d.isWeekend);
              const defaultKind: 'pto' | 'unpaid' = formType === 'unpaid' ? 'unpaid' : 'pto';
              const ptoDays    = weekdays.filter((d) => (dayTypes[d.iso] ?? defaultKind) === 'pto').length;
              const unpaidDays = weekdays.length - ptoDays;
              // If the user typed an explicit hours override, give it to PTO
              // first (matches "half-day PTO" intent). Otherwise split 8h/day.
              const ptoHours = formHours && Number.isFinite(parseFloat(formHours))
                ? Math.min(parseFloat(formHours), ptoDays * 8) || 0
                : ptoDays * 8;
              const unpaidHours = Math.max(0, totalHours - ptoHours);
              const totalBalance = accruals.reduce((s, a) => s + (Number(a.balance_hours) || 0), 0);
              const remaining = totalBalance - ptoHours;
              return (
                <div className="rounded-lg bg-white border border-teal-200 px-3 py-2 text-xs flex items-center justify-between gap-2">
                  <span className="text-gray-600">
                    Will use <span className="font-semibold text-teal-700 tabular-nums">{ptoHours}h</span> of PTO
                    {unpaidHours > 0 && (
                      <> · <span className="font-semibold text-amber-700 tabular-nums">{unpaidHours}h</span> unpaid</>
                    )}
                  </span>
                  <span className={cn(
                    'tabular-nums font-medium',
                    remaining < 0 ? 'text-red-600' : 'text-gray-500',
                  )}>
                    Balance after: {remaining.toFixed(1)}h
                  </span>
                </div>
              );
            })()}

            {/* Reason */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Reason
              </label>
              <textarea
                value={formReason}
                onChange={(e) => setFormReason(e.target.value)}
                rows={2}
                placeholder="Optional note for your manager"
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm bg-white focus:border-teal-500 focus:ring-1 focus:ring-teal-500 outline-none resize-none"
              />
            </div>
          </div>

          {formError && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">
              <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
              <p>{formError}</p>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 rounded-xl font-semibold text-white bg-teal-600 hover:bg-teal-700 active:scale-[0.98] transition-all flex items-center justify-center gap-2 shadow-sm disabled:opacity-60"
          >
            {submitting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Check className="w-4 h-4" />
            )}
            Submit Request
          </button>
        </form>
      )}

      {/* Requests — split into Active (live decisions / upcoming time off)
          and History (denied, cancelled, or already-passed approvals) so
          the page doesn't grow forever. */}
      {(() => {
        const todayKey = new Date().toISOString().slice(0, 10);
        const isActive = (r: TimeOffRequest) => {
          if (r.status === 'pending') return true;
          if (r.status === 'approved') {
            const endKey = String(r.end_date).slice(0, 10);
            return endKey >= todayKey;
          }
          return false;
        };
        const active = requests.filter(isActive);
        const history = requests.filter((r) => !isActive(r));
        // History filter chips: "Taken" = past approvals (the ones that
        // actually drew from balance), plus the standard denied/cancelled
        // buckets so they can be isolated separately.
        const historyCounts = {
          all: history.length,
          taken: history.filter((r) => r.status === 'approved').length,
          denied: history.filter((r) => r.status === 'denied').length,
          cancelled: history.filter((r) => r.status === 'cancelled').length,
        };
        const filteredHistory = historyFilter === 'all'
          ? history
          : history.filter((r) =>
              historyFilter === 'taken'     ? r.status === 'approved'
            : historyFilter === 'denied'    ? r.status === 'denied'
            : /* cancelled */                 r.status === 'cancelled',
            );
        const visible = historyTab === 'active' ? active : filteredHistory;
        const empty = historyTab === 'active'
          ? 'Nothing on the books — submit a request above.'
          : historyFilter === 'taken'     ? 'No PTO taken yet.'
          : historyFilter === 'denied'    ? 'No denied requests.'
          : historyFilter === 'cancelled' ? 'No cancelled requests.'
          : 'No past requests yet.';

        return (
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold text-gray-900 flex items-center gap-2">
            <Clock className="w-4 h-4 text-gray-400" />
            My Requests
          </h2>
          <div className="inline-flex rounded-lg border border-gray-200 bg-white p-0.5">
            {(['active', 'history'] as const).map((t) => (
              <button
                key={t}
                onClick={() => setHistoryTab(t)}
                className={cn(
                  'px-3 py-1 text-xs font-semibold rounded-md transition-colors capitalize',
                  historyTab === t
                    ? 'bg-teal-600 text-white shadow-sm'
                    : 'text-gray-600 hover:bg-gray-50',
                )}
              >
                {t}
                <span className="ml-1.5 text-[10px] opacity-70 tabular-nums">
                  {t === 'active' ? active.length : history.length}
                </span>
              </button>
            ))}
          </div>
        </div>

        {historyTab === 'history' && history.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            {([
              { value: 'all',       label: 'All' },
              { value: 'taken',     label: 'Taken' },
              { value: 'denied',    label: 'Denied' },
              { value: 'cancelled', label: 'Cancelled' },
            ] as const).map((chip) => {
              const active = historyFilter === chip.value;
              const count = historyCounts[chip.value];
              return (
                <button
                  key={chip.value}
                  onClick={() => setHistoryFilter(chip.value)}
                  className={cn(
                    'px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors',
                    active
                      ? 'bg-teal-600 text-white border-teal-600'
                      : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50',
                  )}
                >
                  {chip.label}
                  <span className={cn('ml-1 tabular-nums', active ? 'opacity-80' : 'text-gray-400')}>
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {visible.length === 0 ? (
          <div className="text-center py-10 text-gray-400">
            <CalendarOff className="w-10 h-10 mx-auto mb-2 opacity-40" />
            <p className="text-sm">{empty}</p>
          </div>
        ) : (
          <div className="space-y-2">
            {groupByGroupId(visible).map((group) => (
              <RequestGroupCard
                key={group.key}
                group={group}
                cancellingId={cancellingId}
                onCancel={(r) => handleCancel(r.id, r.status === 'approved', Number(r.hours_requested) || 0, r.leave_type)}
              />
            ))}
          </div>
        )}
      </div>
        );
      })()}
    </div>
  );
}

// ── Group + group-card helpers ─────────────────────────────────────

interface RequestGroup {
  /** Stable key for React. group_id when set, otherwise the singleton row id. */
  key: string;
  rows: TimeOffRequest[];
  /** Earliest start, latest end across all rows. */
  start_date: string;
  end_date: string;
  /** Total hours across all rows (sum of hours_requested). */
  total_hours: number;
  pto_hours: number;
  unpaid_hours: number;
  /** Aggregate status — pending if any row pending; otherwise the most
   *  authoritative shared state (approved > denied > cancelled). */
  status: TimeOffRequest['status'];
  reason: string | null;
}

function groupByGroupId(rows: TimeOffRequest[]): RequestGroup[] {
  // Preserve original order: walk the input list and emit a new group on
  // each new group_id (or singleton row).
  const out: RequestGroup[] = [];
  const byKey = new Map<string, RequestGroup>();
  for (const r of rows) {
    const key = r.group_id ?? `solo-${r.id}`;
    let g = byKey.get(key);
    if (!g) {
      g = {
        key,
        rows: [],
        start_date: r.start_date,
        end_date: r.end_date,
        total_hours: 0,
        pto_hours: 0,
        unpaid_hours: 0,
        status: r.status,
        reason: r.reason || null,
      };
      byKey.set(key, g);
      out.push(g);
    }
    g.rows.push(r);
    if (r.start_date < g.start_date) g.start_date = r.start_date;
    if (r.end_date   > g.end_date)   g.end_date   = r.end_date;
    const h = Number(r.hours_requested) || 0;
    g.total_hours += h;
    if (r.leave_type === 'unpaid') g.unpaid_hours += h;
    else g.pto_hours += h;
    // Aggregate status: pending wins, else denied, else approved, else cancelled.
    const rank = (s: TimeOffRequest['status']) =>
      s === 'pending' ? 4 : s === 'denied' ? 3 : s === 'approved' ? 2 : 1;
    if (rank(r.status) > rank(g.status)) g.status = r.status;
    if (!g.reason && r.reason) g.reason = r.reason;
  }
  return out;
}

function RequestGroupCard({
  group,
  cancellingId,
  onCancel,
}: {
  group: RequestGroup;
  cancellingId: string | null;
  onCancel: (r: TimeOffRequest) => void;
}) {
  const todayKey = new Date().toISOString().slice(0, 10);
  const isGrouped = group.rows.length > 1;
  const style = STATUS_STYLES[group.status] ?? STATUS_STYLES.cancelled;
  const r0 = group.rows[0];
  // Sort sub-rows by start date for display.
  const sortedRows = [...group.rows].sort((a, b) => (a.start_date < b.start_date ? -1 : 1));

  return (
    <div
      className={cn(
        'rounded-xl border p-4 space-y-2 bg-white',
        group.status === 'pending' && 'border-amber-200',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium text-gray-900 text-sm">
            {isGrouped
              ? 'Time off'
              : leaveTypeLabel(r0.leave_type)}
          </p>
          <p className="text-xs text-gray-500">
            {formatDateRange(group.start_date, group.end_date)}
            {group.total_hours > 0 && (
              <span className="ml-1.5 text-gray-400">· {group.total_hours}h</span>
            )}
          </p>
          {isGrouped && (
            <p className="text-[11px] text-gray-500 mt-0.5">
              {group.pto_hours > 0 && (
                <span className="text-teal-700 font-semibold tabular-nums">{group.pto_hours}h PTO</span>
              )}
              {group.pto_hours > 0 && group.unpaid_hours > 0 && <span className="text-gray-300"> · </span>}
              {group.unpaid_hours > 0 && (
                <span className="text-amber-700 font-semibold tabular-nums">{group.unpaid_hours}h unpaid</span>
              )}
            </p>
          )}
        </div>
        <span
          className={cn(
            'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border shrink-0',
            style.bg,
            style.text,
          )}
        >
          <span className={cn('w-1.5 h-1.5 rounded-full', style.dot)} />
          {group.status.charAt(0).toUpperCase() + group.status.slice(1)}
        </span>
      </div>

      {isGrouped && (
        <ul className="border border-gray-100 rounded-lg divide-y divide-gray-100 text-xs">
          {sortedRows.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5">
              <span className="text-gray-700">
                {formatDateRange(r.start_date, r.end_date)}
              </span>
              <span className="flex items-center gap-2 shrink-0">
                <span className={cn(
                  'inline-flex px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wider',
                  r.leave_type === 'unpaid' ? 'bg-amber-100 text-amber-700' : 'bg-teal-100 text-teal-700',
                )}>
                  {leaveTypeLabel(r.leave_type)}
                </span>
                <span className="text-gray-500 tabular-nums">{Number(r.hours_requested) || 0}h</span>
                {(r.status === 'pending' || (r.status === 'approved' && String(r.end_date).slice(0, 10) >= todayKey)) && (
                  <button
                    onClick={() => onCancel(r)}
                    disabled={cancellingId === r.id}
                    title={r.status === 'approved' ? 'Cancel & refund' : 'Cancel'}
                    className="text-red-500 hover:text-red-700 disabled:opacity-50"
                  >
                    {cancellingId === r.id
                      ? <Loader2 className="w-3 h-3 animate-spin" />
                      : <X className="w-3 h-3" />}
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}

      {group.reason && (
        <p className="text-xs text-gray-500 line-clamp-2">{group.reason}</p>
      )}

      {!isGrouped && r0.review_notes && (
        <p className="text-xs text-gray-500 italic border-t border-gray-100 pt-2">
          Manager: {r0.review_notes}
        </p>
      )}

      <div className="flex items-center justify-between">
        <p className="text-xs text-gray-400">
          Submitted {formatDate(r0.created_at.split('T')[0])}
        </p>
        {!isGrouped && (r0.status === 'pending' || (r0.status === 'approved' && String(r0.end_date).slice(0, 10) >= todayKey)) && (
          <button
            onClick={() => onCancel(r0)}
            disabled={cancellingId === r0.id}
            className="text-xs text-red-500 hover:text-red-700 font-medium flex items-center gap-1 transition-colors"
          >
            {cancellingId === r0.id ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <X className="w-3 h-3" />
            )}
            {r0.status === 'approved' ? 'Cancel & refund' : 'Cancel'}
          </button>
        )}
      </div>
    </div>
  );
}
