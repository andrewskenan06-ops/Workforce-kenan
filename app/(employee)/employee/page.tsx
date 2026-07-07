'use client';

import { useState, useEffect } from 'react';
import {
  Clock,
  PlayCircle,
  Palmtree,
  DollarSign,
  Loader2,
  AlertCircle,
  CheckCircle,
  Lock,
  RefreshCw,
  Flame,
  TrendingUp,
  Coffee,
  Sparkles,
  FileText,
  CalendarDays,
} from 'lucide-react';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import { DailyApprovalCard, type DailyApprovalEntry } from '@/components/workforce/daily-approval-card';

interface DashboardData {
  employee: {
    first_name: string;
    last_name: string;
    preferred_name: string | null;
  };
  clock: {
    is_clocked_in: boolean;
    is_on_break: boolean;
    hours_today: number;
    clock_in_time: string | null;
    current_shift_started_at: string | null;
    current_shift_break_ms: number;
    current_break_started_at: string | null;
  };
  briefings: {
    clock_in_gate: { complete: boolean; pending: number; total: number };
    clock_out_gate: { complete: boolean; pending: number; total: number };
    today: Array<{
      id: number;
      title: string;
      content_type: string;
      gates_clock_in: boolean;
      completion: { interaction_passed: boolean | null } | null;
    }>;
  };
  daily_approval: {
    gate: {
      approved: boolean;
      reason: string;
      entry: { id: number; entry_date: string; total_hours: number; disputed_at: string | null } | null;
      yesterday: string;
    };
    pending: Array<{ id: number; entry_date: string; total_hours: number; disputed_at: string | null }>;
  };
  attendance: {
    earnings: { earnings_today: number; pay_rate: number; currency: string } | null;
    streak_days: number;
    last_30_days: { on_time_days: number; late_days: number; on_time_pct: number } | null;
    recent_hours: {
      last_7_days: number;
      last_30_days: number;
      this_week_hours: number;
      last_week_hours: number;
      last_paystub_hours: number | null;
      source: string;
    } | null;
  };
  branding?: {
    name: string;
    brand_logo_url: string | null;
    brand_primary_color: string | null;
    mission_statement: string | null;
  };
  tenure?: string;
  accruals?: Array<{
    accrual_type: string;
    balance_hours: number;
    max_balance: number | null;
  }>;
}

export default function EmployeeDashboard() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState<number>(() => Date.now());

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const r = await fetch('/api/workforce/me', { cache: 'no-store' });
      if (!r.ok) throw new Error(`Server returned ${r.status}`);
      setData(await r.json());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load your dashboard');
      setData(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

  useEffect(() => {
    if (!data?.clock.current_shift_started_at) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [data?.clock.current_shift_started_at]);

  if (loading && !data) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="w-6 h-6 animate-spin text-teal-600" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="flex items-center justify-center py-16 px-4">
        <div className="max-w-sm w-full bg-white rounded-2xl border border-rose-200 p-6 shadow-sm text-center">
          <div className="w-12 h-12 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center mx-auto mb-3">
            <AlertCircle className="w-6 h-6" />
          </div>
          <h2 className="text-base font-semibold text-slate-900 mb-1">Couldn&apos;t load your dashboard</h2>
          <p className="text-sm text-slate-600 mb-4">{error}</p>
          <button
            type="button"
            onClick={load}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-teal-600 text-white text-sm font-medium hover:bg-teal-700"
          >
            <RefreshCw className="w-4 h-4" />
            Try again
          </button>
        </div>
      </div>
    );
  }

  const firstName = data?.employee.preferred_name || data?.employee.first_name || '';
  const isClockedIn = !!data?.clock.is_clocked_in;
  const isOnBreak = !!data?.clock.is_on_break;

  const clockInGate = data?.briefings.clock_in_gate;
  const briefingLabel = !clockInGate ? '--'
    : clockInGate.complete ? 'All clear' : `${clockInGate.pending} pending`;
  const briefingColor = !clockInGate ? 'text-slate-500'
    : clockInGate.complete ? 'text-emerald-600' : 'text-amber-600';

  // Live session math — see original file for the why; ticks via `now`.
  const sessionHours = (() => {
    const c = data?.clock;
    if (!c?.current_shift_started_at) return 0;
    const elapsed = now - new Date(c.current_shift_started_at).getTime();
    const inProgressBreak = c.current_break_started_at
      ? now - new Date(c.current_break_started_at).getTime()
      : 0;
    const worked = elapsed - c.current_shift_break_ms - inProgressBreak;
    return Math.max(0, worked) / 3_600_000;
  })();

  const sessionMs = (() => {
    const c = data?.clock;
    if (!c?.current_shift_started_at) return 0;
    const elapsed = now - new Date(c.current_shift_started_at).getTime();
    const inProgressBreak = c.current_break_started_at
      ? now - new Date(c.current_break_started_at).getTime()
      : 0;
    return Math.max(0, elapsed - c.current_shift_break_ms - inProgressBreak);
  })();

  const totalPto = data?.accruals
    ? data.accruals.reduce((s, a) => s + (Number(a.balance_hours) || 0), 0)
    : 0;
  const recent = data?.attendance?.recent_hours;

  // Use brand color if set, otherwise teal→indigo. CSS vars so the hero can
  // theme itself without hardcoding to one tenant.
  const brandColor = data?.branding?.brand_primary_color || '#0d9488';
  const heroStyle = {
    '--brand': brandColor,
  } as React.CSSProperties;

  return (
    <div className="space-y-4 sm:space-y-5 pb-24 lg:pb-0">
      {/* HERO — gradient slab. Live shift timer is the centerpiece when
          clocked in; otherwise a welcome + clock-in CTA. */}
      <div
        style={heroStyle}
        className="relative overflow-hidden rounded-3xl text-white shadow-xl"
      >
        {/* layered gradient + radial highlight */}
        <div className="absolute inset-0 bg-gradient-to-br from-[var(--brand)] via-slate-900 to-slate-950" />
        <div className="absolute -top-24 -right-24 w-80 h-80 rounded-full bg-white/10 blur-3xl" />
        <div className="absolute -bottom-32 -left-16 w-80 h-80 rounded-full bg-[var(--brand)]/40 blur-3xl" />
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_left,rgba(255,255,255,0.18),transparent_50%)]" />

        <div className="relative p-5 sm:p-7 lg:p-9">
          {/* top row: logo / greeting / refresh */}
          <div className="flex items-start justify-between gap-3 mb-6 sm:mb-8">
            <div className="flex items-center gap-3 min-w-0">
              {data?.branding?.brand_logo_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={data.branding.brand_logo_url}
                  alt=""
                  className="h-10 sm:h-11 max-w-[140px] object-contain bg-white/95 rounded-lg p-1.5 shrink-0"
                />
              ) : null}
              <div className="min-w-0">
                <p className="text-xs sm:text-sm text-white/70 font-medium">{greetingPart()}</p>
                <h1 className="text-xl sm:text-2xl lg:text-3xl font-bold tracking-tight truncate">
                  {firstName ? `${firstName}.` : 'Welcome.'}
                </h1>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {data?.tenure && (
                <span className="hidden sm:inline-flex px-2.5 py-1 rounded-full bg-white/10 backdrop-blur text-white/90 text-xs font-medium ring-1 ring-white/15 whitespace-nowrap">
                  <Sparkles className="w-3 h-3 mr-1" />
                  {data.tenure}{data.branding?.name ? ` · ${data.branding.name}` : ''}
                </span>
              )}
              <button
                type="button"
                onClick={load}
                disabled={loading}
                aria-label="Refresh dashboard"
                className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 backdrop-blur ring-1 ring-white/15 text-white disabled:opacity-50 transition-colors"
              >
                <RefreshCw className={cn('w-4 h-4', loading && 'animate-spin')} />
              </button>
            </div>
          </div>

          {/* The big stage. Live timer when clocked in, welcome panel otherwise.
              No live $ ticker on shift — see [[employee_dashboard_no_live_earnings]]. */}
          {isClockedIn ? (
            <div>
              <div className="flex items-center gap-2 mb-2">
                <span className={cn(
                  'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold ring-1',
                  isOnBreak
                    ? 'bg-amber-400/20 text-amber-100 ring-amber-300/40'
                    : 'bg-emerald-400/20 text-emerald-100 ring-emerald-300/40'
                )}>
                  <span className={cn(
                    'w-1.5 h-1.5 rounded-full',
                    isOnBreak ? 'bg-amber-300' : 'bg-emerald-300 animate-pulse'
                  )} />
                  {isOnBreak ? 'On break' : 'On the clock'}
                </span>
                {isOnBreak && <Coffee className="w-4 h-4 text-amber-200/80" />}
              </div>
              <div className="flex items-baseline gap-2 sm:gap-3">
                <div className="font-mono font-bold text-white tabular-nums leading-none text-[44px] sm:text-6xl lg:text-7xl tracking-tight">
                  {formatHMS(sessionMs)}
                </div>
                <span className="text-white/60 text-sm sm:text-base lg:text-lg font-semibold uppercase tracking-wider">
                  hrs worked
                </span>
              </div>
              <p className="text-white/60 text-xs sm:text-sm mt-2">
                Shift started {fmtTime(data?.clock.current_shift_started_at)}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-end">
              <div className="md:col-span-2 flex items-center gap-3">
                <span className="w-3 h-3 rounded-full bg-slate-300 shrink-0" />
                <p className="text-3xl sm:text-4xl lg:text-5xl font-bold leading-tight">
                  Off the clock
                </p>
              </div>
              {(data?.attendance?.earnings?.earnings_today ?? 0) > 0 && (
                <div className="bg-white/10 backdrop-blur-md rounded-2xl ring-1 ring-white/15 p-4 sm:p-5">
                  <p className="text-[11px] uppercase tracking-wider text-white/60 font-semibold mb-1">Gross pay</p>
                  <p className="text-3xl sm:text-4xl font-bold tabular-nums text-white">
                    ${(data!.attendance!.earnings!.earnings_today).toFixed(2)}
                  </p>
                  <p className="text-white/50 text-xs mt-1">
                    Today · {(data?.clock.hours_today ?? 0).toFixed(2)}h
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Glass status cards — frosted, with subtle accent rings. */}
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-3">
        <GlassCard
          label="Today"
          value={data ? `${sessionHours.toFixed(1)}h` : '--'}
          accent={isClockedIn ? 'emerald' : 'slate'}
          icon={<Clock className="w-4 h-4" />}
          href="/employee/my-time"
          hrefLabel="View"
        />
        <GlassCard
          label="Request Time-off"
          value={totalPto > 0 ? `${totalPto.toFixed(1)}h` : '--'}
          valueSuffix={totalPto > 0 ? 'PTO hours' : undefined}
          accent="indigo"
          icon={<Palmtree className="w-4 h-4" />}
          href="/employee/time-off"
          hrefLabel="Request"
        />
        <GlassCard
          label="This Week"
          value={recent ? `${recent.this_week_hours.toFixed(1)}h` : '--'}
          accent="violet"
          icon={<FileText className="w-4 h-4" />}
          href="/employee/my-time"
          hrefLabel="View"
        />
        <GlassCard
          label="Briefings"
          value={briefingLabel}
          accent={clockInGate?.complete ? 'emerald' : 'amber'}
          icon={clockInGate?.complete ? <CheckCircle className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
          valueColor={briefingColor}
          href="/employee/briefings"
          hrefLabel="View"
        />
        <GlassCard
          label="Recent Pay Stubs"
          value={recent?.last_paystub_hours != null ? `${recent.last_paystub_hours.toFixed(1)}h` : '--'}
          accent="emerald"
          icon={<DollarSign className="w-4 h-4" />}
          href="/employee/pay"
          hrefLabel="View"
        />
        <GlassCard
          label="Schedule"
          value="View"
          accent="teal"
          icon={<CalendarDays className="w-4 h-4" />}
          href="/employee/schedule"
          hrefLabel="Open"
        />
      </div>

      {/* Streak — refreshed pill with gradient + flame. Only when meaningful. */}
      {data?.attendance && data.attendance.streak_days >= 3 && (
        <div className="relative overflow-hidden rounded-2xl border border-amber-200/70 bg-gradient-to-r from-amber-50 via-orange-50 to-rose-50 p-4 flex items-center gap-3 shadow-sm">
          <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-amber-400 to-orange-500 text-white flex items-center justify-center shadow-md shrink-0">
            <Flame className="w-5 h-5" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="font-bold text-sm text-slate-900">
              {data.attendance.streak_days}-day on-time streak
            </p>
            <p className="text-xs text-slate-600">Don&apos;t break the chain.</p>
          </div>
          {data.attendance.last_30_days && (
            <div className="text-right shrink-0">
              <p className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">30-day</p>
              <p className="text-sm font-bold text-slate-900 tabular-nums">
                {data.attendance.last_30_days.on_time_pct}%
              </p>
            </div>
          )}
        </div>
      )}

{/* Daily-approval card — inline approve/dispute, no navigation. */}
      {data?.daily_approval?.gate?.entry && !data.daily_approval.gate.approved && (
        <DailyApprovalCard
          entry={data.daily_approval.gate.entry as unknown as DailyApprovalEntry}
          onResolved={load}
        />
      )}

      {/* Briefings alert (when not already shown in hero CTA) */}
      {data && isClockedIn && !clockInGate?.complete && (
        <Link
          href="/employee/briefings"
          className="flex items-center gap-3 p-4 rounded-2xl bg-amber-50 border-2 border-amber-300 hover:shadow-md transition-all"
        >
          <PlayCircle className="w-6 h-6 text-amber-600 flex-shrink-0" />
          <div className="flex-1">
            <p className="font-semibold text-sm text-amber-800">
              {clockInGate!.pending} briefing(s) required
            </p>
            <p className="text-xs text-amber-600">Tap to watch and complete</p>
          </div>
        </Link>
      )}
    </div>
  );
}

function greetingPart() {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning,';
  if (h < 18) return 'Good afternoon,';
  return 'Good evening,';
}

function fmtTime(iso: string | null | undefined) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  } catch { return ''; }
}

function formatHMS(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

type Accent = 'slate' | 'emerald' | 'amber' | 'teal' | 'indigo' | 'violet';

const ACCENT_RING: Record<Accent, string> = {
  slate:   'before:bg-slate-400/40',
  emerald: 'before:bg-emerald-400/60',
  amber:   'before:bg-amber-400/60',
  teal:    'before:bg-teal-400/60',
  indigo:  'before:bg-indigo-400/60',
  violet:  'before:bg-violet-400/60',
};

const ACCENT_ICON: Record<Accent, string> = {
  slate:   'bg-slate-100 text-slate-600',
  emerald: 'bg-emerald-100 text-emerald-700',
  amber:   'bg-amber-100 text-amber-700',
  teal:    'bg-teal-100 text-teal-700',
  indigo:  'bg-indigo-100 text-indigo-700',
  violet:  'bg-violet-100 text-violet-700',
};

function GlassCard({
  label, value, accent = 'slate', icon, valueColor, valueSuffix, href, hrefLabel,
}: {
  label: string;
  value: string;
  accent?: Accent;
  icon: React.ReactNode;
  valueColor?: string;
  valueSuffix?: string;
  href?: string;
  hrefLabel?: string;
}) {
  const inner = (
    <div
      className={cn(
        'relative h-full bg-white/70 backdrop-blur-xl rounded-2xl border border-white/60 shadow-sm hover:shadow-md transition-all p-3.5 sm:p-4 lg:p-5 overflow-hidden',
        'before:absolute before:inset-x-0 before:top-0 before:h-px before:content-[""]',
        ACCENT_RING[accent],
      )}
    >
      <div className="flex items-center gap-2 mb-2">
        <span className={cn('w-7 h-7 lg:w-8 lg:h-8 rounded-lg inline-flex items-center justify-center shrink-0', ACCENT_ICON[accent])}>
          {icon}
        </span>
        <p className="text-[10px] sm:text-[11px] text-slate-500 font-semibold uppercase tracking-wider truncate">{label}</p>
      </div>
      <p className={cn('text-lg sm:text-xl lg:text-3xl font-bold tabular-nums leading-tight truncate', valueColor || 'text-slate-900')}>
        {value}
        {valueSuffix && (
          <span className="ml-1 text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider text-slate-400 align-middle">
            {valueSuffix}
          </span>
        )}
      </p>
      {href && hrefLabel && (
        <p className="text-[11px] font-medium text-teal-600 mt-1.5">{hrefLabel} →</p>
      )}
    </div>
  );
  return href ? <Link href={href} className="block h-full">{inner}</Link> : inner;
}
