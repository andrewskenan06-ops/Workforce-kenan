'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Loader2,
  AlertCircle,
  RefreshCw,
  Clock,
  Coffee,
  LogIn,
  LogOut,
  CalendarDays,
  TrendingUp,
  ClipboardCheck,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { DailyApprovalCard, type DailyApprovalEntry } from '@/components/workforce/daily-approval-card';

interface PunchEvent {
  type: 'clock_in' | 'clock_out' | 'break_start' | 'break_end';
  time: string;
}

interface PunchDay {
  date: string;
  first_clock_in: string | null;
  last_clock_out: string | null;
  lunch_start: string | null;
  lunch_end: string | null;
  work_hours: number;
  break_hours: number;
  is_open: boolean;
  events: PunchEvent[];
}

type ViewKey = 'today' | 'yesterday' | 'last_week';

const VIEW_OPTIONS: Array<{ key: ViewKey; label: string }> = [
  { key: 'today',     label: 'Today'     },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'last_week', label: 'Last week' },
];

/** ET YYYY-MM-DD for an offset from today (0 = today, -1 = yesterday). */
function etDateOffset(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d);
}

/** Returns YYYY-MM-DD bounds for the prior Sun→Sat calendar week (ET).
 *  e.g. on Wed 5/27 → { start: '2026-05-17', end: '2026-05-23' }. */
function lastWeekBounds(): { start: string; end: string } {
  // Day-of-week in ET (0 = Sun … 6 = Sat).
  const dowStr = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
  }).format(new Date());
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(dowStr);
  // This Sunday is `dow` days ago; last Sunday is `dow + 7` ago, last Saturday `dow + 1` ago.
  return { start: etDateOffset(-(dow + 7)), end: etDateOffset(-(dow + 1)) };
}

function fmtRangeShort(startYmd: string, endYmd: string): string {
  const parse = (s: string) => {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d, 12));
  };
  const optsMD: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', timeZone: 'America/New_York' };
  return `${parse(startYmd).toLocaleDateString('en-US', optsMD)} – ${parse(endYmd).toLocaleDateString('en-US', optsMD)}`;
}

function fmtTime(iso: string | null) {
  if (!iso) return '—';
  return new Date(iso).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'America/New_York',
  });
}

function fmtDate(yyyymmdd: string) {
  // Parse as ET to avoid UTC off-by-one
  const [y, m, d] = yyyymmdd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12));
  return dt.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'America/New_York',
  });
}

function fmtDow(yyyymmdd: string) {
  const [y, m, d] = yyyymmdd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12));
  return dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'America/New_York' });
}

function fmtDayNum(yyyymmdd: string) {
  const [, , d] = yyyymmdd.split('-').map(Number);
  return String(d);
}

/** Hour-of-day (0–24) in America/New_York for an ISO timestamp. */
function hourOfDayET(iso: string | null): number | null {
  if (!iso) return null;
  // toLocaleTimeString with hourCycle h23 gives us "HH:MM" in ET
  const parts = new Date(iso).toLocaleTimeString('en-US', {
    timeZone: 'America/New_York',
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
  });
  const [hh, mm] = parts.split(':').map(Number);
  if (isNaN(hh) || isNaN(mm)) return null;
  return hh + mm / 60;
}

export default function MyTimePage() {
  const [allDays, setAllDays] = useState<PunchDay[]>([]);
  const [view, setView] = useState<ViewKey>('today');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Pending daily-time approvals — employees review/approve their past shifts
  // here under My Time (where they look at their hours), not under Pay Stubs.
  const [pendingApprovals, setPendingApprovals] = useState<DailyApprovalEntry[]>([]);

  const loadApprovals = useCallback(() => {
    fetch('/api/workforce/daily-approvals?view=mine', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { pending: [] }))
      .then((d) => setPendingApprovals(d.pending ?? []))
      .catch(() => setPendingApprovals([]));
  }, []);

  useEffect(() => { loadApprovals(); }, [loadApprovals]);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      // Fetch 14 days so the "Last week" (Sun→Sat of the prior calendar week)
      // is always fully covered no matter what day of the week we're on.
      const r = await fetch(`/api/workforce/me/time-detail?days=14`, { cache: 'no-store' });
      if (!r.ok) throw new Error(`Server returned ${r.status}`);
      const j = await r.json();
      setAllDays((j.days as PunchDay[]).slice().sort((a, b) => (a.date < b.date ? 1 : -1)));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load your hours');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

  const lastWeek = useMemo(lastWeekBounds, []);

  const days = useMemo(() => {
    if (view === 'last_week') {
      const inRange = allDays.filter((d) => d.date >= lastWeek.start && d.date <= lastWeek.end);
      // Backfill every Sun→Sat date so off days still show as empty bars/cards.
      const byDate = new Map(inRange.map((d) => [d.date, d]));
      const filled: PunchDay[] = [];
      const [y, m, d0] = lastWeek.start.split('-').map(Number);
      for (let i = 0; i < 7; i += 1) {
        const dt = new Date(Date.UTC(y, m - 1, d0 + i, 12));
        const key = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'America/New_York',
          year: 'numeric', month: '2-digit', day: '2-digit',
        }).format(dt);
        filled.push(byDate.get(key) ?? {
          date: key,
          first_clock_in: null,
          last_clock_out: null,
          lunch_start: null,
          lunch_end: null,
          work_hours: 0,
          break_hours: 0,
          is_open: false,
          events: [],
        });
      }
      // Same sort order as the API: newest first.
      return filled.sort((a, b) => (a.date < b.date ? 1 : -1));
    }
    const target = etDateOffset(view === 'today' ? 0 : -1);
    return allDays.filter((d) => d.date === target);
  }, [allDays, view, lastWeek]);

  const heading = view === 'last_week'
    ? `Last week · ${fmtRangeShort(lastWeek.start, lastWeek.end)}`
    : view === 'yesterday' ? 'Yesterday' : 'Today';

  const totalWorked = days.reduce((s, d) => s + d.work_hours, 0);
  const totalLunch = days.reduce((s, d) => s + d.break_hours, 0);
  const daysWorked = days.filter((d) => d.work_hours > 0).length;
  const avgPerDay = daysWorked > 0 ? totalWorked / daysWorked : 0;
  const longestDay = days.reduce((m, d) => Math.max(m, d.work_hours), 0);

  // For the bar chart: oldest → newest, left to right.
  const chartDays = useMemo(() => days.slice().reverse(), [days]);
  // Snap chart max to 8h so a normal day fills the chart; expand only if
  // someone genuinely worked longer than that.
  const chartMax = Math.max(8, Math.ceil(Math.max(0, ...chartDays.map((d) => d.work_hours))));

  return (
    <div className="space-y-4 sm:space-y-5 pb-24 lg:pb-0">
      {/* HERO — gradient summary slab */}
      <div className="relative overflow-hidden rounded-3xl text-white shadow-xl">
        <div className="absolute inset-0 bg-gradient-to-br from-teal-600 via-slate-900 to-slate-950" />
        <div className="absolute -top-24 -right-24 w-80 h-80 rounded-full bg-white/10 blur-3xl" />
        <div className="absolute -bottom-32 -left-16 w-80 h-80 rounded-full bg-teal-500/30 blur-3xl" />

        <div className="relative p-5 sm:p-7 lg:p-8">
          <div className="flex items-start justify-between gap-3 mb-5">
            <div>
              <p className="text-xs sm:text-sm text-white/70 font-medium">My time</p>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
                {heading}
              </h1>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <div className="inline-flex rounded-full bg-white/10 backdrop-blur ring-1 ring-white/15 p-0.5">
                {VIEW_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setView(opt.key)}
                    className={cn(
                      'px-3 py-1.5 text-xs font-semibold rounded-full transition-colors',
                      view === opt.key
                        ? 'bg-white text-slate-900 shadow'
                        : 'text-white/80 hover:text-white',
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => load()}
                disabled={loading}
                aria-label="Refresh"
                className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 backdrop-blur ring-1 ring-white/15 text-white disabled:opacity-50"
              >
                <RefreshCw className={cn('w-4 h-4', loading && 'animate-spin')} />
              </button>
            </div>
          </div>

          {/* Big number row */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <HeroStat label="Total worked" value={`${totalWorked.toFixed(1)}h`} icon={<Clock className="w-4 h-4" />} />
            <HeroStat label="Days worked" value={String(daysWorked)} icon={<CalendarDays className="w-4 h-4" />} />
            <HeroStat label="Daily avg" value={`${avgPerDay.toFixed(1)}h`} icon={<TrendingUp className="w-4 h-4" />} />
            <HeroStat label="Lunch" value={`${totalLunch.toFixed(1)}h`} icon={<Coffee className="w-4 h-4" />} />
          </div>

          {/* Hours-per-day bar chart. Scale snaps to 8h (a normal day) unless
              the longest bar exceeds that, so a light 4h/8h grid gives the
              eye an anchor. */}
          {chartDays.length > 0 && (
            <div className="mt-6 rounded-2xl bg-white/[0.04] ring-1 ring-white/10 backdrop-blur-md p-4 sm:p-5">
              <div className="flex items-center justify-between mb-3">
                <p className="text-[11px] uppercase tracking-wider text-white/60 font-semibold">Hours per day</p>
                <div className="flex items-center gap-3 text-[10px] uppercase tracking-wider text-white/50">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-sm bg-gradient-to-t from-teal-400 to-cyan-300" />
                    Worked
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-sm bg-gradient-to-t from-emerald-400 to-emerald-200" />
                    Today
                  </span>
                </div>
              </div>
              <div className="relative h-32 sm:h-36">
                {/* horizontal guide lines at 4h and 8h */}
                {[8, 4].map((g) => {
                  if (g > chartMax) return null;
                  const top = 100 - (g / chartMax) * 100;
                  return (
                    <div
                      key={g}
                      className="absolute inset-x-0 border-t border-dashed border-white/10 flex items-start justify-end pr-1"
                      style={{ top: `${top}%` }}
                    >
                      <span className="text-[9px] text-white/30 -mt-2 bg-slate-950/0">{g}h</span>
                    </div>
                  );
                })}
                <div className="absolute inset-0 flex items-end gap-1 sm:gap-1.5">
                  {chartDays.map((d) => {
                    const pct = d.work_hours > 0 ? Math.max(4, (d.work_hours / chartMax) * 100) : 1.5;
                    const isToday = d.is_open;
                    return (
                      <div
                        key={d.date}
                        className="group flex-1 flex flex-col items-center justify-end gap-1 min-w-0 h-full relative"
                      >
                        {d.work_hours > 0 && (
                          <div className="text-[10px] sm:text-[11px] font-semibold tabular-nums text-white leading-none drop-shadow">
                            {d.work_hours.toFixed(1)}
                          </div>
                        )}
                        <div
                          className={cn(
                            'w-full rounded-t-md transition-all relative overflow-hidden',
                            isToday
                              ? 'bg-gradient-to-t from-emerald-500 via-emerald-400 to-emerald-200 shadow-[0_0_20px_rgba(52,211,153,0.55)]'
                              : d.work_hours > 0
                                ? 'bg-gradient-to-t from-teal-500 via-teal-400 to-cyan-300 shadow-[0_0_12px_rgba(45,212,191,0.35)]'
                                : 'bg-white/[0.07]',
                          )}
                          style={{ height: `${pct}%` }}
                          title={`${fmtDate(d.date)}: ${d.work_hours.toFixed(2)}h`}
                        >
                          {/* subtle inner highlight on the top edge */}
                          <div className="absolute inset-x-0 top-0 h-1/3 bg-gradient-to-b from-white/30 to-transparent" />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
              <div className="flex gap-1 sm:gap-1.5 mt-2">
                {chartDays.map((d) => (
                  <div
                    key={d.date}
                    className={cn(
                      'flex-1 text-center min-w-0',
                      d.is_open ? 'text-emerald-300' : 'text-white/55',
                    )}
                  >
                    <p className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider leading-none">
                      {fmtDow(d.date).slice(0, 3)}
                    </p>
                    <p className="text-[9px] sm:text-[10px] text-white/35 tabular-nums leading-none mt-0.5">
                      {fmtDayNum(d.date)}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {pendingApprovals.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <ClipboardCheck className="w-4 h-4 text-amber-600" />
            <p className="text-sm font-semibold text-slate-900">
              Approve your hours
            </p>
            <span className="text-[10px] font-semibold uppercase tracking-wider text-amber-700 bg-amber-100 rounded-full px-2 py-0.5">
              {pendingApprovals.length} pending
            </span>
          </div>
          <p className="text-xs text-slate-500">
            Review each past shift below. Approving locks the hours in for payroll;
            tap &ldquo;There&rsquo;s a problem&rdquo; if anything looks wrong.
          </p>
          <div className="space-y-3 pt-1">
            {pendingApprovals.map((entry) => (
              <DailyApprovalCard key={entry.id} entry={entry} onResolved={loadApprovals} />
            ))}
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <div className="text-sm text-rose-800">{error}</div>
        </div>
      )}

      {loading && days.length === 0 ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="w-6 h-6 animate-spin text-teal-600" />
        </div>
      ) : days.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center">
          <Clock className="w-8 h-8 text-slate-300 mx-auto mb-2" />
          <p className="text-sm text-slate-500">No punches in this range.</p>
        </div>
      ) : (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-sm font-semibold text-slate-700 uppercase tracking-wider">Daily breakdown</h2>
            <span className="text-xs text-slate-500">{longestDay.toFixed(1)}h longest day</span>
          </div>
          {days.map((d) => (
            <DayCard key={d.date} day={d} />
          ))}
        </div>
      )}
    </div>
  );
}

function HeroStat({ label, value, icon }: { label: string; value: string; icon: React.ReactNode }) {
  return (
    <div className="bg-white/10 backdrop-blur-md rounded-2xl ring-1 ring-white/15 p-3 sm:p-4">
      <div className="flex items-center gap-1.5 text-white/60 mb-1">
        <span className="w-6 h-6 rounded-lg bg-white/10 flex items-center justify-center">{icon}</span>
        <p className="text-[10px] uppercase tracking-wider font-semibold">{label}</p>
      </div>
      <p className="text-xl sm:text-2xl font-bold tabular-nums text-white leading-tight">{value}</p>
    </div>
  );
}

function DayCard({ day }: { day: PunchDay }) {
  // Build a horizontal day-timeline (6am → 8pm window, clipped if needed).
  // Shows the shift bar with a lunch gap, plus dot markers for each punch.
  const inH = hourOfDayET(day.first_clock_in);
  const outH = day.is_open ? null : hourOfDayET(day.last_clock_out);
  const lunchInH = hourOfDayET(day.lunch_start);
  const lunchOutH = hourOfDayET(day.lunch_end);

  // Window: snap to the earliest punch / latest punch, with padding.
  // Defaults to 6a–8p so an empty / short day still looks balanced.
  const punches = [inH, outH, lunchInH, lunchOutH].filter((x): x is number => x != null);
  const winStart = Math.min(6, punches.length ? Math.floor(Math.min(...punches)) - 0.5 : 6);
  const winEnd = Math.max(20, punches.length ? Math.ceil(Math.max(...punches)) + 0.5 : 20);
  const winLen = Math.max(1, winEnd - winStart);
  const pct = (h: number) => Math.max(0, Math.min(100, ((h - winStart) / winLen) * 100));

  const hasShift = inH != null;
  // For the open shift we render the bar to "now" rendered as the right edge.
  const shiftStart = inH;
  const shiftEnd = day.is_open ? winEnd : outH;

  return (
    <div className="bg-white rounded-2xl border border-slate-200/70 p-4 sm:p-5 shadow-sm hover:shadow-md transition-shadow">
      <div className="flex items-center gap-3 mb-3">
        <div
          className={cn(
            'flex flex-col items-center justify-center w-12 h-12 rounded-xl shrink-0',
            day.is_open
              ? 'bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow'
              : 'bg-slate-100 text-slate-700',
          )}
        >
          <p className="text-[9px] uppercase font-bold leading-none">{fmtDow(day.date)}</p>
          <p className="text-lg font-bold leading-none mt-0.5 tabular-nums">{fmtDayNum(day.date)}</p>
        </div>
        <div className="flex-1 min-w-0">
          <p className="font-semibold text-slate-900">{fmtDate(day.date)}</p>
          <p className="text-xs text-slate-500">
            {day.is_open ? (
              <span className="inline-flex items-center gap-1.5 text-emerald-600 font-semibold">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                Currently on the clock
              </span>
            ) : day.break_hours > 0 ? (
              `${day.break_hours.toFixed(1)}h lunch`
            ) : (
              'No lunch'
            )}
          </p>
        </div>
        <div className="text-right shrink-0">
          <p className="text-2xl font-bold text-slate-900 tabular-nums leading-none">{day.work_hours.toFixed(1)}<span className="text-sm font-normal text-slate-400">h</span></p>
          <p className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold mt-1">Worked</p>
        </div>
      </div>

      {/* Timeline visualization */}
      {hasShift && shiftStart != null && shiftEnd != null && (
        <div className="mt-2">
          <div className="relative h-7">
            {/* baseline */}
            <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-1.5 rounded-full bg-slate-100" />
            {/* shift segment */}
            <div
              className={cn(
                'absolute top-1/2 -translate-y-1/2 h-1.5 rounded-full',
                day.is_open
                  ? 'bg-gradient-to-r from-emerald-400 to-teal-500'
                  : 'bg-gradient-to-r from-teal-400 to-teal-600',
              )}
              style={{
                left: `${pct(shiftStart)}%`,
                width: `${Math.max(2, pct(shiftEnd) - pct(shiftStart))}%`,
              }}
            />
            {/* lunch gap — overlay slate on top of shift */}
            {lunchInH != null && lunchOutH != null && (
              <div
                className="absolute top-1/2 -translate-y-1/2 h-1.5 bg-amber-200 ring-1 ring-amber-300"
                style={{
                  left: `${pct(lunchInH)}%`,
                  width: `${Math.max(1.5, pct(lunchOutH) - pct(lunchInH))}%`,
                }}
              />
            )}
            {/* punch dots */}
            <Dot pos={pct(shiftStart)} color="bg-teal-600" />
            {lunchInH != null && <Dot pos={pct(lunchInH)} color="bg-amber-500" />}
            {lunchOutH != null && <Dot pos={pct(lunchOutH)} color="bg-amber-500" />}
            {outH != null && <Dot pos={pct(outH)} color="bg-slate-700" />}
          </div>
          {/* labels under the bar */}
          <div className="mt-3 grid grid-cols-4 gap-2 text-[11px]">
            <PunchLabel icon={<LogIn className="w-3 h-3" />} label="Clock in" value={fmtTime(day.first_clock_in)} tint="teal" />
            <PunchLabel icon={<Coffee className="w-3 h-3" />} label="Lunch out" value={fmtTime(day.lunch_start)} tint="amber" />
            <PunchLabel icon={<Coffee className="w-3 h-3" />} label="Lunch in" value={fmtTime(day.lunch_end)} tint="amber" />
            <PunchLabel
              icon={<LogOut className="w-3 h-3" />}
              label="Clock out"
              value={day.is_open ? 'Open' : fmtTime(day.last_clock_out)}
              tint={day.is_open ? 'emerald' : 'slate'}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function Dot({ pos, color }: { pos: number; color: string }) {
  return (
    <div
      className={cn('absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full ring-2 ring-white shadow', color)}
      style={{ left: `${pos}%` }}
    />
  );
}

const TINT_BG: Record<string, string> = {
  teal: 'bg-teal-50 text-teal-700',
  amber: 'bg-amber-50 text-amber-700',
  slate: 'bg-slate-50 text-slate-600',
  emerald: 'bg-emerald-50 text-emerald-700',
};

function PunchLabel({
  icon, label, value, tint = 'slate',
}: { icon: React.ReactNode; label: string; value: string; tint?: string }) {
  return (
    <div className="min-w-0">
      <div className={cn('inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wider', TINT_BG[tint])}>
        {icon}
        <span className="hidden sm:inline">{label}</span>
      </div>
      <p className="text-sm font-semibold text-slate-800 tabular-nums mt-1 truncate">{value}</p>
    </div>
  );
}
