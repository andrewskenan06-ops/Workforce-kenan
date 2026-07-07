'use client';

import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import {
  Users, Activity, ListChecks, ClipboardList, CalendarDays, FileCheck, Clock,
  Briefcase, MessageSquare, Target, AlertTriangle, Heart, BarChart3, FileText,
  Scale, Banknote, Monitor, Award, Settings, Sparkles, ArrowUpRight, Megaphone,
} from 'lucide-react';

const KpiStrip = dynamic(() => import('./kpi-strip'), {
  ssr: false,
  loading: () => <div className="h-32" />,
});

const HomeChat = dynamic(() => import('./home-chat'), {
  ssr: false,
  loading: () => <div className="h-64 rounded-xl bg-white/[0.04] ring-1 ring-white/10" />,
});

type QuickTile = {
  name: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  iconBg: string;
  iconColor: string;
  glow: string; // radial-gradient string for hover corner glow
};

const quickAccess: QuickTile[] = [
  {
    name: 'Daily Timesheet',
    href: '/admin-portal/daily-timesheet',
    icon: Clock,
    iconBg: 'bg-emerald-50',
    iconColor: 'text-emerald-600',
    glow: 'radial-gradient(circle, rgba(16,185,129,0.25), transparent 70%)',
  },
  {
    name: 'PTO Requests',
    href: '/admin-portal/approvals',
    icon: FileCheck,
    iconBg: 'bg-amber-50',
    iconColor: 'text-amber-600',
    glow: 'radial-gradient(circle, rgba(245,158,11,0.25), transparent 70%)',
  },
  {
    name: 'Payroll',
    href: '/admin-portal/payroll',
    icon: Banknote,
    iconBg: 'bg-teal-50',
    iconColor: 'text-teal-600',
    glow: 'radial-gradient(circle, rgba(20,184,166,0.25), transparent 70%)',
  },
  {
    name: 'Employees',
    href: '/admin-portal/employees',
    icon: Users,
    iconBg: 'bg-sky-50',
    iconColor: 'text-sky-600',
    glow: 'radial-gradient(circle, rgba(56,189,248,0.25), transparent 70%)',
  },
  {
    name: 'Schedules',
    href: '/admin-portal/schedules',
    icon: ClipboardList,
    iconBg: 'bg-violet-50',
    iconColor: 'text-violet-600',
    glow: 'radial-gradient(circle, rgba(139,92,246,0.25), transparent 70%)',
  },
  {
    name: 'Team Briefings',
    href: '/admin-portal/briefings',
    icon: Megaphone,
    iconBg: 'bg-rose-50',
    iconColor: 'text-rose-600',
    glow: 'radial-gradient(circle, rgba(244,63,94,0.25), transparent 70%)',
  },
];

function useClientDate() {
  const [d, setD] = useState<Date | null>(null);
  useEffect(() => { setD(new Date()); }, []);
  return d;
}

function greetFor(d: Date | null): string {
  if (!d) return 'Welcome';
  const h = d.getHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

function isoDate(d: Date) {
  return d.toISOString().slice(0, 10);
}

function thisWeekRange(): [string, string] {
  const today = new Date();
  const day = today.getDay(); // 0=Sun, 1=Mon
  const diff = today.getDate() - day + (day === 0 ? -6 : 1);
  const mon = new Date(today.getFullYear(), today.getMonth(), diff);
  const sun = new Date(mon);
  sun.setDate(sun.getDate() + 6);
  return [isoDate(mon), isoDate(sun)];
}

function useKpis() {
  const [payroll, setPayroll] = useState<number | null>(null);
  const [employees, setEmployees] = useState<number | null>(null);
  const [onClock, setOnClock] = useState<number | null>(null);
  const [otHours, setOtHours] = useState<number | null>(null);
  const [totalHours, setTotalHours] = useState<number | null>(null);

  useEffect(() => {
    const [start, end] = thisWeekRange();
    fetch(`/api/workforce/analytics/hours?view=employee&start=${start}&end=${end}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        const rows = Array.isArray(j?.data) ? j.data : Array.isArray(j) ? j : [];
        if (rows.length === 0) return;
        let pay = 0, ot = 0, clocked = 0, hours = 0;
        for (const r of rows) {
          pay += r.estimated_pay ?? (r.estimated_regular_pay ?? 0) + (r.estimated_ot_pay ?? 0);
          ot += r.total_overtime ?? 0;
          hours += r.total_hours ?? 0;
          if (r.is_currently_clocked_in) clocked += 1;
        }
        setPayroll(pay);
        setOtHours(ot);
        setOnClock(clocked);
        setTotalHours(hours);
      })
      .catch(() => {});

    fetch('/api/workforce/employees')
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (Array.isArray(j)) setEmployees(j.length);
        else if (Array.isArray(j?.data)) setEmployees(j.data.length);
        else if (Array.isArray(j?.employees)) setEmployees(j.employees.length);
      })
      .catch(() => {});
  }, []);

  return { payroll, employees, onClock, otHours, totalHours };
}

function fmtCurrency(n: number | null) {
  if (n === null) return '—';
  return '$' + Math.round(n).toLocaleString('en-US');
}

function KpiCard({
  label, value, sub, icon: Icon, accent, href,
}: {
  label: string;
  value: string;
  sub?: string;
  icon: React.ComponentType<{ className?: string }>;
  accent: string; // gradient e.g. 'from-emerald-500 to-teal-600'
  href?: string;
}) {
  const inner = (
    <div className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white p-5 shadow-sm hover:shadow-md hover:-translate-y-0.5 transition-all h-full">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
          <p className="text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">{value}</p>
          {sub && <p className="text-[12px] text-slate-500 mt-1">{sub}</p>}
        </div>
        <div className={`w-10 h-10 rounded-xl bg-gradient-to-br ${accent} flex items-center justify-center shadow-sm ring-1 ring-black/5 flex-shrink-0`}>
          <Icon className="w-5 h-5 text-white" />
        </div>
      </div>
    </div>
  );
  return href ? <Link href={href} className="block">{inner}</Link> : inner;
}

function MiniCalendar() {
  const today = useClientDate();
  if (!today) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm h-full" aria-hidden />
    );
  }
  const year = today.getFullYear();
  const month = today.getMonth();
  const todayDate = today.getDate();
  const monthName = today.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

  const firstOfMonth = new Date(year, month, 1);
  const startOffset = (firstOfMonth.getDay() + 6) % 7; // Mon=0
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const cells: (number | null)[] = [];
  for (let i = 0; i < startOffset; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);

  return (
    <Link
      href="/admin-portal/calendar"
      className="block rounded-2xl border border-slate-200 bg-white p-5 shadow-sm hover:shadow-md hover:-translate-y-0.5 transition-all"
    >
      <div className="flex items-center justify-between mb-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Calendar</p>
          <p className="text-[15px] font-bold text-slate-900 mt-0.5">{monthName}</p>
        </div>
        <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center shadow-sm ring-1 ring-black/5">
          <CalendarDays className="w-5 h-5 text-white" />
        </div>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center">
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
          <div key={i} className="text-[10px] font-semibold text-slate-400 py-0.5">{d}</div>
        ))}
        {cells.map((c, i) => (
          <div
            key={i}
            className={
              c === null
                ? ''
                : c === todayDate
                ? 'text-[11px] font-bold text-white bg-gradient-to-br from-indigo-500 to-purple-600 rounded-md py-1 shadow-sm'
                : 'text-[11px] text-slate-600 py-1 hover:bg-slate-100 rounded-md cursor-pointer'
            }
          >
            {c ?? ''}
          </div>
        ))}
      </div>
    </Link>
  );
}

export default function AdminPortalHome() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);

  // Render nothing on the server pass to eliminate any possibility of a
  // hydration mismatch between server and client trees. The page is
  // navigation-heavy and entirely client-driven, so paying for SSR here
  // costs us nothing.
  if (!mounted) return <div className="min-h-[40vh]" />;

  return <AdminPortalContent />;
}

function AdminPortalContent() {
  const now = useClientDate();
  return (
    <div className="space-y-10">
      {/* Hero */}
      <div className="relative overflow-hidden rounded-3xl border border-slate-200 bg-gradient-to-br from-slate-900 via-slate-800 to-teal-900 p-6 lg:p-8 text-white shadow-lg">
        <div className="absolute inset-0 opacity-20 pointer-events-none"
             style={{
               backgroundImage:
                 'radial-gradient(circle at 20% 0%, rgba(20, 184, 166, 0.5), transparent 50%), radial-gradient(circle at 80% 100%, rgba(99, 102, 241, 0.3), transparent 50%)',
             }}
        />
        <div className="relative z-10 grid lg:grid-cols-[1fr_360px] gap-6 items-stretch">
          <div className="flex flex-col">
            <div className="mb-5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/images/brand/logo-white.png"
                alt="Cummin Landscape Supply"
                className="h-9 object-contain"
              />
            </div>
            <h1 className="text-3xl lg:text-4xl font-bold tracking-tight">{greetFor(now)}.</h1>
            <p className="text-base text-slate-300 mt-2 max-w-xl">
              Your workforce command center — people, time, performance, and communications, all in one place.
            </p>
            <div className="flex flex-wrap gap-2 mt-6">
              <Link
                href="/admin-portal/daily-timesheet"
                className="inline-flex items-center gap-1.5 bg-white text-slate-900 hover:bg-slate-100 text-sm font-semibold px-4 py-2 rounded-lg transition-colors"
              >
                <Clock className="w-4 h-4" />
                Today's Timesheet
              </Link>
              <Link
                href="/admin-portal/approvals"
                className="inline-flex items-center gap-1.5 bg-white/10 hover:bg-white/20 text-white text-sm font-semibold px-4 py-2 rounded-lg ring-1 ring-white/20 transition-colors"
              >
                <FileCheck className="w-4 h-4" />
                PTO Requests
              </Link>
              <Link
                href="/admin-portal/analytics/hours"
                className="inline-flex items-center gap-1.5 bg-white/10 hover:bg-white/20 text-white text-sm font-semibold px-4 py-2 rounded-lg ring-1 ring-white/20 transition-colors"
              >
                <BarChart3 className="w-4 h-4" />
                Time Clock
              </Link>
            </div>
          </div>
          <HomeChat />
        </div>
      </div>

      <KpiStrip />

      {/* Quick access */}
      <section>
        <h2 className="text-[11px] font-bold uppercase tracking-[0.12em] text-slate-500 mb-3">Quick access</h2>
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          {quickAccess.map((t) => {
            const Icon = t.icon;
            return (
              <Link
                key={t.href}
                href={t.href}
                className="group relative overflow-hidden rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:shadow-md hover:-translate-y-0.5 hover:border-slate-300 transition-all"
              >
                <div
                  className="absolute -top-12 -right-12 w-32 h-32 rounded-full opacity-0 group-hover:opacity-100 transition-opacity duration-300 blur-2xl pointer-events-none"
                  style={{ background: t.glow }}
                />
                <div className="relative flex items-start justify-between mb-3">
                  <div className={`w-9 h-9 rounded-lg flex items-center justify-center ${t.iconBg}`}>
                    <Icon className={`w-4 h-4 ${t.iconColor}`} />
                  </div>
                  <ArrowUpRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-slate-600 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
                </div>
                <p className="relative text-[14px] font-semibold text-slate-900 leading-tight">{t.name}</p>
              </Link>
            );
          })}
        </div>
      </section>
    </div>
  );
}
