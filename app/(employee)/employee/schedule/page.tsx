'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Calendar,
  MapPin,
  Clock,
  Check,
  ChevronLeft,
  ChevronRight,
  Loader2,
  X,
  CalendarOff,
} from 'lucide-react';
import { cn } from '@/lib/utils';

// ── Types ──────────────────────────────────────────────────────────

interface Schedule {
  id: number;
  schedule_date: string;
  start_time: string;
  end_time: string;
  break_minutes: number;
  location_name: string;
  position_title: string;
  status: 'draft' | 'published' | 'confirmed';
  confirmed_by_emp: boolean;
}

interface Coworker {
  first_name: string;
  last_initial: string;
}

interface TimeOffSpan {
  id: number;
  leave_type: string;
  start_date: string;
  end_date: string;
  hours_requested: number | null;
}

interface ScheduleResponse {
  schedules: Schedule[];
  /** Map of YYYY-MM-DD → coworkers scheduled that day. Names-only per the
   *  privacy spec (first_name + last_initial). */
  coworkers?: Record<string, Coworker[]>;
  /** Approved time-off spans overlapping the requested range. Used to
   *  override scheduled shifts visually on PTO days. */
  time_off?: TimeOffSpan[];
  period: { start: string; end: string };
}

// ── Date helpers ───────────────────────────────────────────────────

function startOfMonth(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function addMonths(date: Date, months: number): Date {
  return new Date(date.getFullYear(), date.getMonth() + months, 1);
}

function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

/** Sunday on or before the given date — anchors the calendar grid to a Sunday. */
function startOfCalendarWeek(date: Date): Date {
  const d = new Date(date);
  d.setDate(d.getDate() - d.getDay());
  d.setHours(0, 0, 0, 0);
  return d;
}

function ymd(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatTime(time: string): string {
  const [h, m] = time.split(':');
  const hour = parseInt(h, 10);
  const ampm = hour >= 12 ? 'PM' : 'AM';
  const display = hour === 0 ? 12 : hour > 12 ? hour - 12 : hour;
  return `${display}:${m} ${ampm}`;
}

/** Compact time for tight month-grid cells — "7:30a", "4p". */
function formatTimeCompact(time: string): string {
  const [h, m] = time.split(':');
  const hour = parseInt(h, 10);
  const suffix = hour >= 12 ? 'p' : 'a';
  const display = hour === 0 ? 12 : hour > 12 ? hour - 12 : hour;
  return m === '00' ? `${display}${suffix}` : `${display}:${m}${suffix}`;
}

const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

// Always render a 6-week grid so every month has the same height.
const GRID_DAYS = 42;

/** Combine a schedule's date + start_time into a real Date object so we can
 *  sort future shifts and compute "in 2h 30m" countdowns. */
function shiftStartDate(s: { schedule_date: string; start_time: string }): Date {
  const datePart = String(s.schedule_date).slice(0, 10); // tolerates Date objects too
  const [y, m, d] = datePart.split('-').map(Number);
  const [h, mm] = s.start_time.split(':').map(Number);
  return new Date(y, m - 1, d, h, mm);
}

/** Human-friendly countdown — "in 2h 30m", "in 3 days", "tomorrow", etc. */
function humanCountdown(target: Date, now: Date): string {
  const diffMs = target.getTime() - now.getTime();
  if (diffMs <= 0) return 'now';
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 60) return `in ${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const remMin = minutes % 60;
    return remMin > 0 ? `in ${hours}h ${remMin}m` : `in ${hours}h`;
  }
  const days = Math.floor(hours / 24);
  if (days === 1) return 'tomorrow';
  if (days < 7) return `in ${days} days`;
  const weeks = Math.floor(days / 7);
  return weeks === 1 ? 'in 1 week' : `in ${weeks} weeks`;
}

// ── Page ───────────────────────────────────────────────────────────

type ViewMode = 'week' | 'month';

export default function SchedulePage() {
  const [view, setView] = useState<ViewMode>('week');
  const [monthAnchor, setMonthAnchor] = useState<Date>(() => startOfMonth(new Date()));
  const [weekAnchor, setWeekAnchor] = useState<Date>(() => startOfCalendarWeek(new Date()));
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [coworkers, setCoworkers] = useState<Record<string, Coworker[]>>({});
  const [timeOff, setTimeOff] = useState<TimeOffSpan[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<number | null>(null);
  // Bulk-confirm progress: total + how many done so far. null when idle.
  const [bulkConfirm, setBulkConfirm] = useState<{ done: number; total: number } | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [ptoRequestDate, setPtoRequestDate] = useState<string | null>(null);
  // Tick once a minute so the "next shift in X" countdown stays fresh
  // without a refetch.
  const [, setNowTick] = useState(0);

  const today = ymd(new Date());

  const gridDays = view === 'week' ? 7 : GRID_DAYS;
  const gridStart = useMemo(
    () => (view === 'week' ? weekAnchor : startOfCalendarWeek(monthAnchor)),
    [view, weekAnchor, monthAnchor],
  );
  const gridEnd = useMemo(() => addDays(gridStart, gridDays - 1), [gridStart, gridDays]);

  const fetchSchedules = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/workforce/schedules?start=${ymd(gridStart)}&end=${ymd(gridEnd)}`,
        { cache: 'no-store' },
      );
      if (!res.ok) throw new Error('Failed to load schedule');
      const data: ScheduleResponse = await res.json();
      setSchedules(data.schedules);
      setCoworkers(data.coworkers ?? {});
      setTimeOff(data.time_off ?? []);
    } catch {
      setError('Unable to load your schedule. Please try again.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [gridStart, gridEnd]);

  useEffect(() => { fetchSchedules(); }, [fetchSchedules]);

  // Revalidate when the tab regains focus + every 60s while visible.
  // (No SWR/React Query in this repo — the existing pattern is plain
  // fetch + useEffect. This mirrors the kiosk's approach.)
  useEffect(() => {
    function onFocus() { fetchSchedules(true); }
    function onVisibility() { if (!document.hidden) fetchSchedules(true); }
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    const poll = setInterval(() => {
      if (!document.hidden) fetchSchedules(true);
    }, 60_000);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      clearInterval(poll);
    };
  }, [fetchSchedules]);

  // Tick once a minute for the countdown.
  useEffect(() => {
    const t = setInterval(() => setNowTick((n) => n + 1), 60_000);
    return () => clearInterval(t);
  }, []);

  async function confirmShift(scheduleId: number) {
    setConfirmingId(scheduleId);
    try {
      const res = await fetch('/api/workforce/schedules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'confirm', schedule_id: scheduleId }),
      });
      if (!res.ok) throw new Error('Failed to confirm');
      setSchedules((prev) =>
        prev.map((s) =>
          s.id === scheduleId ? { ...s, status: 'confirmed', confirmed_by_emp: true } : s,
        ),
      );
    } catch {
      setError('Failed to confirm shift. Please try again.');
    } finally {
      setConfirmingId(null);
    }
  }

  async function confirmAllPending() {
    const pending = schedules.filter((s) => s.status === 'published' && !s.confirmed_by_emp);
    if (pending.length === 0) return;
    setBulkConfirm({ done: 0, total: pending.length });
    setError(null);
    let failed = 0;
    for (let i = 0; i < pending.length; i++) {
      const s = pending[i];
      try {
        const res = await fetch('/api/workforce/schedules', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'confirm', schedule_id: s.id }),
        });
        if (res.ok) {
          setSchedules((prev) =>
            prev.map((x) =>
              x.id === s.id ? { ...x, status: 'confirmed', confirmed_by_emp: true } : x,
            ),
          );
        } else {
          failed++;
        }
      } catch {
        failed++;
      }
      setBulkConfirm({ done: i + 1, total: pending.length });
    }
    setBulkConfirm(null);
    if (failed > 0) setError(`${failed} shift${failed === 1 ? '' : 's'} could not be confirmed. Try again or open the day to confirm individually.`);
  }

  // Index shifts by date for fast cell lookup. Calendar cell keys are
  // 'YYYY-MM-DD' but Postgres DATE columns come back over JSON as full ISO
  // strings ('2026-05-11T04:00:00.000Z'). Normalize to the bare date so the
  // .get() lookup actually finds them.
  const shiftsByDate = useMemo(() => {
    const map = new Map<string, Schedule[]>();
    for (const s of schedules) {
      const key = String(s.schedule_date).slice(0, 10);
      const arr = map.get(key) ?? [];
      arr.push(s);
      map.set(key, arr);
    }
    return map;
  }, [schedules]);

  // Set of YYYY-MM-DD strings that are covered by an approved time-off
  // request. Used to override the calendar cell + day-detail copy so a
  // scheduled shift on a PTO day renders as "Time off" instead.
  const ptoDates = useMemo(() => {
    const set = new Set<string>();
    for (const span of timeOff) {
      const start = new Date(span.start_date + 'T12:00:00Z');
      const end = new Date(span.end_date + 'T12:00:00Z');
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) continue;
      for (const d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
        set.add(d.toISOString().slice(0, 10));
      }
    }
    return set;
  }, [timeOff]);

  const monthLabel = monthAnchor.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const weekEnd = addDays(weekAnchor, 6);
  const weekLabel =
    weekAnchor.getMonth() === weekEnd.getMonth()
      ? `${weekAnchor.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} – ${weekEnd.getDate()}, ${weekEnd.getFullYear()}`
      : `${weekAnchor.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} – ${weekEnd.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${weekEnd.getFullYear()}`;
  const periodLabel = view === 'week' ? weekLabel : monthLabel;
  const todayDate = new Date();
  const isCurrentMonth =
    monthAnchor.getFullYear() === todayDate.getFullYear() &&
    monthAnchor.getMonth() === todayDate.getMonth();
  const currentWeekStart = startOfCalendarWeek(todayDate);
  const isCurrentWeek = ymd(weekAnchor) === ymd(currentWeekStart);
  const isCurrentPeriod = view === 'week' ? isCurrentWeek : isCurrentMonth;

  function goPrev() {
    if (view === 'week') setWeekAnchor((w) => addDays(w, -7));
    else setMonthAnchor((m) => addMonths(m, -1));
  }
  function goNext() {
    if (view === 'week') setWeekAnchor((w) => addDays(w, 7));
    else setMonthAnchor((m) => addMonths(m, 1));
  }
  function goCurrent() {
    if (view === 'week') setWeekAnchor(startOfCalendarWeek(new Date()));
    else setMonthAnchor(startOfMonth(new Date()));
  }

  const selectedShifts = selectedDate ? (shiftsByDate.get(selectedDate) ?? []) : [];
  const selectedCoworkers = selectedDate ? (coworkers[selectedDate] ?? []) : [];

  // ── This-week summary (current Mon→Sun) — uses already-fetched data ──
  const thisWeek = useMemo(() => {
    const now = new Date();
    // Anchor to Sunday-start to match the calendar grid.
    const monday = new Date(now);
    const day = monday.getDay(); // 0=Sun
    const diffToMon = day === 0 ? -6 : 1 - day;
    monday.setDate(monday.getDate() + diffToMon);
    monday.setHours(0, 0, 0, 0);
    const sunday = addDays(monday, 6);
    sunday.setHours(23, 59, 59, 999);

    const inWeek = schedules.filter((s) => {
      const d = new Date(s.schedule_date);
      // Drop shifts on PTO days — they're overridden by approved time-off.
      const key = String(s.schedule_date).slice(0, 10);
      if (ptoDates.has(key)) return false;
      return d >= monday && d <= sunday;
    });

    let totalMin = 0;
    for (const s of inWeek) {
      const [sh, sm] = s.start_time.split(':').map(Number);
      const [eh, em] = s.end_time.split(':').map(Number);
      totalMin += Math.max(0, eh * 60 + em - (sh * 60 + sm) - s.break_minutes);
    }

    // Find the next future shift across the whole loaded range, skipping
    // any day the employee has approved PTO on.
    const future = schedules
      .filter((s) => !ptoDates.has(String(s.schedule_date).slice(0, 10)))
      .map((s) => ({ s, when: shiftStartDate(s) }))
      .filter((x) => x.when.getTime() > now.getTime())
      .sort((a, b) => a.when.getTime() - b.when.getTime())[0];

    return {
      shifts: inWeek.length,
      hours: totalMin / 60,
      next: future
        ? { shift: future.s, when: future.when, countdown: humanCountdown(future.when, now) }
        : null,
    };
  }, [schedules, ptoDates]);

  return (
    <div className="space-y-4 pb-20 lg:pb-0">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Calendar className="w-5 h-5 text-teal-600" />
          <h1 className="text-lg font-semibold text-gray-900">My Schedule</h1>
        </div>
        <div className="flex items-center gap-2">
          {!isCurrentPeriod && (
            <button
              onClick={goCurrent}
              className="text-xs font-medium text-teal-600 hover:text-teal-800 px-2 py-1 rounded-md hover:bg-teal-50 transition-colors"
            >
              {view === 'week' ? 'This Week' : 'This Month'}
            </button>
          )}
          <div className="inline-flex rounded-lg border border-gray-200 bg-white p-0.5 text-xs font-medium">
            <button
              onClick={() => setView('week')}
              className={cn(
                'px-2.5 py-1 rounded-md transition-colors',
                view === 'week' ? 'bg-teal-600 text-white' : 'text-gray-600 hover:text-gray-900',
              )}
            >
              Week
            </button>
            <button
              onClick={() => setView('month')}
              className={cn(
                'px-2.5 py-1 rounded-md transition-colors',
                view === 'month' ? 'bg-teal-600 text-white' : 'text-gray-600 hover:text-gray-900',
              )}
            >
              Month
            </button>
          </div>
        </div>
      </div>

      {/* This-week summary */}
      <div className="grid grid-cols-2 gap-3">
        <div className="bg-white border border-slate-200/70 rounded-2xl p-4 shadow-sm">
          <p className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">This week</p>
          <p className="text-2xl font-bold text-slate-900 tabular-nums">
            {thisWeek.hours.toFixed(1)}<span className="text-sm font-normal text-slate-400 ml-0.5">h</span>
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {thisWeek.shifts} shift{thisWeek.shifts === 1 ? '' : 's'} scheduled
          </p>
        </div>
        <div className="bg-white border border-slate-200/70 rounded-2xl p-4 shadow-sm">
          <p className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Next shift</p>
          {thisWeek.next ? (
            <>
              <p className="text-base font-bold text-slate-900">
                {thisWeek.next.countdown}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                {thisWeek.next.when.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
                {' · '}
                {formatTime(thisWeek.next.shift.start_time)}
              </p>
            </>
          ) : (
            <>
              <p className="text-base font-bold text-slate-400">No upcoming</p>
              <p className="text-[11px] text-slate-400 mt-0.5">Nothing on the books yet</p>
            </>
          )}
        </div>
      </div>

      {/* Bulk-confirm banner — appears when any shift in the loaded range
          still needs employee confirmation. Single click confirms them all. */}
      {(() => {
        const pending = schedules.filter((s) => s.status === 'published' && !s.confirmed_by_emp);
        if (pending.length === 0) return null;
        const inProgress = bulkConfirm !== null;
        return (
          <div className="bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3 flex items-center justify-between gap-3 shadow-sm">
            <div className="flex items-center gap-2 min-w-0">
              <Check className="w-4 h-4 text-amber-700 flex-shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-amber-800 truncate">
                  {inProgress
                    ? `Confirming ${bulkConfirm!.done} of ${bulkConfirm!.total}...`
                    : `${pending.length} shift${pending.length === 1 ? '' : 's'} need${pending.length === 1 ? 's' : ''} your confirmation`}
                </p>
                <p className="text-[11px] text-amber-700/80">
                  Tap below to confirm them all in one go, or open a day for details.
                </p>
              </div>
            </div>
            <button
              onClick={confirmAllPending}
              disabled={inProgress}
              className="flex-shrink-0 px-4 py-2 rounded-xl bg-amber-500 text-white text-sm font-semibold hover:bg-amber-600 active:scale-[0.97] transition-all disabled:opacity-60 inline-flex items-center gap-1.5"
            >
              {inProgress
                ? <Loader2 className="w-4 h-4 animate-spin" />
                : <Check className="w-4 h-4" />}
              Confirm all
            </button>
          </div>
        );
      })()}

      {/* Period navigation */}
      <div className="flex items-center justify-between bg-white rounded-xl border border-gray-200 px-3 py-2.5">
        <button
          onClick={goPrev}
          className="p-1.5 rounded-lg hover:bg-gray-100 transition-colors"
          aria-label={view === 'week' ? 'Previous week' : 'Previous month'}
        >
          <ChevronLeft className="w-5 h-5 text-gray-600" />
        </button>
        <span className="text-sm font-medium text-gray-900">{periodLabel}</span>
        <button
          onClick={goNext}
          className="p-1.5 rounded-lg hover:bg-gray-100 transition-colors"
          aria-label={view === 'week' ? 'Next week' : 'Next month'}
        >
          <ChevronRight className="w-5 h-5 text-gray-600" />
        </button>
      </div>

      {/* Error */}
      {error && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm">
          {error}
        </div>
      )}

      {/* Calendar — month grid or week list */}
      {view === 'month' ? (
        <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-sm">
          {/* Day-of-week header */}
          <div className="grid grid-cols-7 bg-gray-50 border-b border-gray-200">
            {DAY_LETTERS.map((d, i) => (
              <div
                key={i}
                className="text-center text-[10px] sm:text-xs font-semibold text-gray-500 uppercase tracking-wider py-1.5"
              >
                {d}
              </div>
            ))}
          </div>

          {/* Cells — short fixed height so all 6 weeks fit on a phone screen */}
          <div className="grid grid-cols-7">
            {loading
              ? Array.from({ length: GRID_DAYS }).map((_, i) => (
                  <div key={i} className="h-14 sm:h-20 border-r border-b border-gray-100 bg-gray-50/40" />
                ))
              : Array.from({ length: GRID_DAYS }).map((_, i) => {
                  const cellDate = addDays(gridStart, i);
                  const dateStr = ymd(cellDate);
                  const inMonth = cellDate.getMonth() === monthAnchor.getMonth();
                  const isToday = dateStr === today;
                  const dayShifts = shiftsByDate.get(dateStr) ?? [];
                  const isPto = ptoDates.has(dateStr);
                  const isLastCol = i % 7 === 6;
                  const isLastRow = i >= GRID_DAYS - 7;
                  // Pick the dominant pill color for this day (PTO > unconfirmed > confirmed > draft).
                  const dotClass = isPto
                    ? 'bg-blue-500'
                    : dayShifts.some((s) => s.status === 'published' && !s.confirmed_by_emp)
                      ? 'bg-amber-500'
                      : dayShifts.some((s) => s.confirmed_by_emp)
                        ? 'bg-teal-500'
                        : dayShifts.length > 0
                          ? 'bg-gray-400'
                          : '';
                  return (
                    <button
                      key={dateStr}
                      onClick={() => setSelectedDate(dateStr)}
                      className={cn(
                        'h-14 sm:h-20 text-left px-1 pt-1 pb-0.5 transition-colors flex flex-col items-center gap-0.5',
                        'border-gray-100 focus:outline-none focus:ring-2 focus:ring-teal-400/40 focus:z-10',
                        !isLastCol && 'border-r',
                        !isLastRow && 'border-b',
                        !inMonth && 'bg-gray-50/40',
                        isToday && !isPto && 'bg-teal-50',
                        isPto && 'bg-blue-50',
                        'hover:bg-teal-50/70',
                      )}
                    >
                      <span
                        className={cn(
                          'inline-flex items-center justify-center text-[11px] sm:text-xs font-semibold rounded-full w-5 h-5 sm:w-6 sm:h-6',
                          isToday
                            ? 'bg-teal-600 text-white'
                            : inMonth
                              ? 'text-gray-900'
                              : 'text-gray-400',
                        )}
                      >
                        {cellDate.getDate()}
                      </span>
                      {isPto ? (
                        <span className="text-[9px] sm:text-[10px] font-semibold text-blue-700 leading-tight">PTO</span>
                      ) : dayShifts.length > 0 ? (
                        <>
                          <span className="text-[9px] sm:text-[11px] font-semibold text-gray-700 leading-tight tabular-nums text-center">
                            {formatTimeCompact(dayShifts[0].start_time)}
                            <span className="text-gray-400">–</span>
                            {formatTimeCompact(dayShifts[0].end_time)}
                          </span>
                          {dayShifts.length > 1 && (
                            <span className="text-[8px] sm:text-[9px] text-gray-400 leading-none">+{dayShifts.length - 1}</span>
                          )}
                          <span className={cn('w-1.5 h-1.5 rounded-full mt-auto mb-0.5', dotClass)} />
                        </>
                      ) : null}
                    </button>
                  );
                })}
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-sm divide-y divide-gray-100">
          {loading
            ? Array.from({ length: 7 }).map((_, i) => (
                <div key={i} className="h-16 bg-gray-50/40" />
              ))
            : Array.from({ length: 7 }).map((_, i) => {
                const cellDate = addDays(gridStart, i);
                const dateStr = ymd(cellDate);
                const isToday = dateStr === today;
                const dayShifts = shiftsByDate.get(dateStr) ?? [];
                const isPto = ptoDates.has(dateStr);
                const weekday = cellDate.toLocaleDateString('en-US', { weekday: 'short' });
                const isPast = dateStr < today;
                const canRequestOff = !isPto && !isPast;
                return (
                  <div
                    key={dateStr}
                    className={cn(
                      'w-full flex items-center gap-2 pr-2 transition-colors',
                      isToday && !isPto && 'bg-teal-50/60',
                      isPto && 'bg-blue-50/60',
                      'hover:bg-gray-50',
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedDate(dateStr)}
                      className="flex-1 flex items-center gap-3 px-3 py-2.5 text-left focus:outline-none focus:ring-2 focus:ring-teal-400/40 min-w-0"
                    >
                      <div className="flex flex-col items-center w-10 flex-shrink-0">
                        <span className="text-[10px] uppercase tracking-wider text-gray-500 font-semibold">{weekday}</span>
                        <span
                          className={cn(
                            'inline-flex items-center justify-center text-sm font-semibold rounded-full w-7 h-7',
                            isToday ? 'bg-teal-600 text-white' : 'text-gray-900',
                          )}
                        >
                          {cellDate.getDate()}
                        </span>
                      </div>
                      <div className="flex-1 min-w-0">
                        {isPto ? (
                          <span className="inline-block text-xs font-semibold px-2 py-0.5 rounded-full bg-blue-100 text-blue-700">
                            Approved time off
                          </span>
                        ) : dayShifts.length === 0 ? (
                          <span className="text-xs text-gray-400">Off</span>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {dayShifts.map((s) => (
                              <span
                                key={s.id}
                                className={cn(
                                  'inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full',
                                  shiftPillClass(s),
                                )}
                              >
                                <Clock className="w-3 h-3" />
                                {formatTime(s.start_time)} – {formatTime(s.end_time)}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                      <ChevronRight className="w-4 h-4 text-gray-300 flex-shrink-0" />
                    </button>
                    {canRequestOff && (
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); setPtoRequestDate(dateStr); }}
                        title="Request time off for this day"
                        className="flex-shrink-0 inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 transition-colors"
                      >
                        <CalendarOff className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Request off</span>
                      </button>
                    )}
                  </div>
                );
              })}
        </div>
      )}

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-3 text-[11px] text-gray-500 px-1">
        <LegendDot className="bg-teal-500" label="Confirmed" />
        <LegendDot className="bg-amber-500" label="Needs confirmation" />
        <LegendDot className="bg-gray-400" label="Draft" />
        <LegendDot className="bg-blue-500" label="Approved time off" />
      </div>

      {/* Monthly summary */}
      {!loading && !error && schedules.length > 0 && (
        <MonthlySummary schedules={schedules.filter(
          (s) => parseInt(s.schedule_date.slice(5, 7), 10) === monthAnchor.getMonth() + 1
              && parseInt(s.schedule_date.slice(0, 4), 10) === monthAnchor.getFullYear(),
        )} />
      )}

      {/* Day detail sheet */}
      {selectedDate && (
        <DayDetailSheet
          dateStr={selectedDate}
          shifts={selectedShifts}
          coworkers={selectedCoworkers}
          isPto={ptoDates.has(selectedDate)}
          confirmingId={confirmingId}
          onConfirm={confirmShift}
          onClose={() => setSelectedDate(null)}
        />
      )}

      {/* Single-day PTO request modal */}
      {ptoRequestDate && (
        <RequestOffModal
          dateStr={ptoRequestDate}
          onClose={() => setPtoRequestDate(null)}
          onSubmitted={() => { setPtoRequestDate(null); fetchSchedules(true); }}
        />
      )}
    </div>
  );
}

function RequestOffModal({
  dateStr,
  onClose,
  onSubmitted,
}: {
  dateStr: string;
  onClose: () => void;
  onSubmitted: () => void;
}) {
  const [reason, setReason] = useState('');
  const [leaveType, setLeaveType] = useState<'pto' | 'unpaid'>('pto');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmStep, setConfirmStep] = useState(false);

  const date = new Date(dateStr + 'T12:00:00');
  const heading = date.toLocaleDateString('en-US', {
    weekday: 'long', month: 'long', day: 'numeric',
  });

  async function submit(leaveType: 'pto' | 'unpaid') {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/workforce/time-off', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leave_type: leaveType,
          start_date: dateStr,
          end_date: dateStr,
          reason: reason.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        // Fall back to unpaid if the PTO bucket isn't fundable.
        if (leaveType === 'pto' && typeof data.error === 'string' &&
            (data.error.includes('PTO') || data.error.includes('balance'))) {
          setError(`${data.error} Resubmit as Unpaid?`);
          setSubmitting(false);
          return;
        }
        throw new Error(data.error || 'Request failed');
      }
      onSubmitted();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request failed');
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center px-4">
      <div className="absolute inset-0 bg-black/40" onClick={submitting ? undefined : onClose} />
      <div className="relative w-full sm:max-w-sm bg-white rounded-t-2xl sm:rounded-2xl shadow-xl">
        <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold text-gray-900">Request time off</h3>
            <p className="text-xs text-gray-500 mt-0.5">{heading}</p>
          </div>
          <button onClick={onClose} disabled={submitting} className="p-1 text-gray-400 hover:text-gray-700">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="px-5 py-4 space-y-4">
          {!confirmStep ? (
            <>
              <div>
                <span className="text-xs font-semibold text-gray-700">Type</span>
                <div className="mt-1 grid grid-cols-2 gap-2">
                  {([
                    { key: 'pto',    label: 'Paid (PTO)',  hint: 'Uses your PTO balance' },
                    { key: 'unpaid', label: 'Unpaid',      hint: 'No PTO deducted' },
                  ] as const).map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setLeaveType(opt.key)}
                      className={cn(
                        'rounded-lg border px-3 py-2 text-left transition-colors',
                        leaveType === opt.key
                          ? 'border-indigo-500 bg-indigo-50 ring-1 ring-indigo-500'
                          : 'border-gray-200 hover:border-gray-300',
                      )}
                    >
                      <p className={cn('text-sm font-semibold', leaveType === opt.key ? 'text-indigo-800' : 'text-gray-900')}>
                        {opt.label}
                      </p>
                      <p className="text-[11px] text-gray-500 mt-0.5">{opt.hint}</p>
                    </button>
                  ))}
                </div>
              </div>
              <label className="block">
                <span className="text-xs font-semibold text-gray-700">Reason (optional)</span>
                <textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Doctor's appointment, family event…"
                  rows={3}
                  className="mt-1 w-full text-sm rounded-lg border border-gray-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-teal-400/40"
                />
              </label>
              {error && <p className="text-xs text-red-600">{error}</p>}
              <div className="flex justify-end gap-2">
                <button onClick={onClose} className="px-3 py-2 text-sm font-medium text-gray-600 hover:text-gray-900">
                  Cancel
                </button>
                <button
                  onClick={() => setConfirmStep(true)}
                  className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700"
                >
                  Continue
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="text-sm text-gray-800">
                Submit a <span className="font-semibold">{leaveType === 'pto' ? 'Paid (PTO)' : 'Unpaid'}</span> time-off
                request for <span className="font-semibold">{heading}</span>? Your manager will review it.
              </p>
              {reason.trim() && (
                <p className="text-xs text-gray-500">Reason: <span className="text-gray-800">{reason.trim()}</span></p>
              )}
              {error && <p className="text-xs text-red-600">{error}</p>}
              <div className="flex justify-end gap-2">
                <button
                  onClick={() => { setConfirmStep(false); setError(null); }}
                  disabled={submitting}
                  className="px-3 py-2 text-sm font-medium text-gray-600 hover:text-gray-900 disabled:opacity-50"
                >
                  Back
                </button>
                {error && error.includes('Unpaid') ? (
                  <button
                    onClick={() => submit('unpaid')}
                    disabled={submitting}
                    className="px-4 py-2 rounded-lg bg-amber-600 text-white text-sm font-semibold hover:bg-amber-700 disabled:opacity-60 inline-flex items-center gap-1.5"
                  >
                    {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                    Submit as Unpaid
                  </button>
                ) : (
                  <button
                    onClick={() => submit(leaveType)}
                    disabled={submitting}
                    className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-60 inline-flex items-center gap-1.5"
                  >
                    {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                    Confirm request
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Sub-components ─────────────────────────────────────────────────

function shiftPillClass(s: Schedule): string {
  if (s.confirmed_by_emp) return 'bg-teal-100 text-teal-800';
  if (s.status === 'draft') return 'bg-gray-200 text-gray-600';
  return 'bg-amber-100 text-amber-800';
}

function LegendDot({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn('w-2 h-2 rounded-full', className)} />
      {label}
    </span>
  );
}

function DayDetailSheet({
  dateStr,
  shifts,
  coworkers,
  isPto,
  confirmingId,
  onConfirm,
  onClose,
}: {
  dateStr: string;
  shifts: Schedule[];
  coworkers: Coworker[];
  isPto: boolean;
  confirmingId: number | null;
  onConfirm: (id: number) => void;
  onClose: () => void;
}) {
  const date = new Date(dateStr + 'T12:00:00');
  const heading = date.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} />
      <div className="relative w-full sm:max-w-md sm:mx-4 bg-white rounded-t-2xl sm:rounded-2xl shadow-xl max-h-[80vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-3 border-b border-gray-200">
          <h2 className="text-base font-semibold text-gray-900">{heading}</h2>
          <button
            onClick={onClose}
            className="p-1.5 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg transition-colors"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-4 space-y-4">
          {isPto ? (
            <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 flex items-start gap-3">
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-blue-100 text-blue-700 shrink-0">
                <Calendar className="w-4 h-4" />
              </span>
              <div>
                <p className="text-sm font-semibold text-blue-900">Approved time off</p>
                <p className="text-xs text-blue-700 mt-0.5">
                  You're not scheduled today. Enjoy.
                  {shifts.length > 0 && ' Any auto-scheduled shift for this day is overridden.'}
                </p>
              </div>
            </div>
          ) : shifts.length === 0 ? (
            <p className="text-sm text-gray-400 text-center py-6">No shifts scheduled.</p>
          ) : (
            <div className="space-y-2.5">
              {shifts.map((s) => (
                <ShiftCard
                  key={s.id}
                  shift={s}
                  confirming={confirmingId === s.id}
                  onConfirm={() => onConfirm(s.id)}
                />
              ))}
            </div>
          )}

          {/* Coworkers — names only (first name + last initial) per the
              platform privacy spec. No contact info, no full last names. */}
          {coworkers.length > 0 && (
            <div className="border-t border-gray-100 pt-3">
              <p className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider mb-2">
                Also working ({coworkers.length})
              </p>
              <div className="flex flex-wrap gap-1.5">
                {coworkers.map((c, i) => (
                  <span
                    key={`${c.first_name}-${c.last_initial}-${i}`}
                    className="inline-flex items-center text-xs px-2 py-1 rounded-full bg-gray-100 text-gray-700"
                  >
                    {c.first_name} {c.last_initial}.
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ShiftCard({
  shift,
  confirming,
  onConfirm,
}: {
  shift: Schedule;
  confirming: boolean;
  onConfirm: () => void;
}) {
  const isDraft = shift.status === 'draft';
  const isUnconfirmed = shift.status === 'published' && !shift.confirmed_by_emp;
  const isConfirmed = shift.confirmed_by_emp;

  return (
    <div
      className={cn(
        'rounded-lg p-3 border text-sm',
        isDraft && 'bg-gray-50 border-gray-200 opacity-60',
        isUnconfirmed && 'bg-amber-50 border-amber-200',
        isConfirmed && 'bg-teal-50 border-teal-200',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="space-y-1.5 flex-1 min-w-0">
          <div className="flex items-center gap-1.5 text-gray-900 font-medium">
            <Clock className="w-3.5 h-3.5 text-gray-500 flex-shrink-0" />
            <span>
              {formatTime(shift.start_time)} – {formatTime(shift.end_time)}
            </span>
            {shift.break_minutes > 0 && (
              <span className="text-xs text-gray-400 font-normal">
                ({shift.break_minutes}m break)
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 text-gray-600">
            <MapPin className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />
            <span className="truncate">{shift.location_name}</span>
          </div>
          <span
            className={cn(
              'inline-block text-xs font-medium px-2 py-0.5 rounded-full',
              isDraft && 'bg-gray-200 text-gray-600',
              isUnconfirmed && 'bg-amber-100 text-amber-700',
              isConfirmed && 'bg-teal-100 text-teal-700',
            )}
          >
            {shift.position_title}
          </span>
        </div>
        <div className="flex-shrink-0">
          {isDraft && <span className="text-xs text-gray-400 font-medium">Draft</span>}
          {isConfirmed && (
            <div className="flex items-center gap-1 text-teal-600">
              <Check className="w-4 h-4" />
              <span className="text-xs font-medium">Confirmed</span>
            </div>
          )}
          {isUnconfirmed && (
            <button
              onClick={onConfirm}
              disabled={confirming}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500 text-white text-xs font-medium hover:bg-amber-600 active:scale-95 transition-all disabled:opacity-50"
            >
              {confirming ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              Confirm
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function MonthlySummary({ schedules }: { schedules: Schedule[] }) {
  const totalShifts = schedules.length;
  const confirmedCount = schedules.filter((s) => s.confirmed_by_emp).length;
  const unconfirmedCount = schedules.filter(
    (s) => s.status === 'published' && !s.confirmed_by_emp,
  ).length;

  let totalMinutes = 0;
  for (const s of schedules) {
    const [sh, sm] = s.start_time.split(':').map(Number);
    const [eh, em] = s.end_time.split(':').map(Number);
    const shiftMin = eh * 60 + em - (sh * 60 + sm);
    totalMinutes += Math.max(0, shiftMin - s.break_minutes);
  }
  const totalHours = (totalMinutes / 60).toFixed(1);

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-4 grid grid-cols-2 sm:grid-cols-4 gap-3">
      <Stat label="Shifts this month" value={String(totalShifts)} />
      <Stat label="Hours" value={`${totalHours}h`} />
      <Stat label="Confirmed" value={String(confirmedCount)} color="text-teal-700" />
      <Stat label="Need confirm" value={String(unconfirmedCount)} color="text-amber-700" />
    </div>
  );
}

function Stat({ label, value, color = 'text-gray-900' }: { label: string; value: string; color?: string }) {
  return (
    <div>
      <p className="text-[10px] uppercase tracking-wider text-gray-500 font-medium">{label}</p>
      <p className={cn('text-base font-semibold tabular-nums', color)}>{value}</p>
    </div>
  );
}
