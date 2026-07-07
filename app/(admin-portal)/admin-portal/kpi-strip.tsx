'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Users, DollarSign, TrendingUp, CalendarDays, AlertTriangle, History } from 'lucide-react';

interface Kpis {
  payroll: number | null;
  employees: number | null;
  onClock: number | null;
  otHours: number | null;
  otPay: number | null;
  empsWithOt: number | null;
  totalHours: number | null;
  payrollPriorYear: number | null;
  priorYearHours: number | null;
  priorYearRange: { start: string; end: string } | null;
}

function isoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

function thisWeekRange(): [string, string] {
  const today = new Date();
  const day = today.getDay();
  const diff = today.getDate() - day + (day === 0 ? -6 : 1);
  const mon = new Date(today.getFullYear(), today.getMonth(), diff);
  const sun = new Date(mon);
  sun.setDate(sun.getDate() + 6);
  return [isoDate(mon), isoDate(sun)];
}

function fmtUsd(n: number | null): string {
  if (n === null || !isFinite(n)) return '—';
  try {
    return '$' + Math.round(n).toLocaleString('en-US');
  } catch {
    return '$' + Math.round(n);
  }
}

function fmtInt(n: number | null, suffix = ''): string {
  if (n === null || !isFinite(n)) return '—';
  try {
    return Math.round(n).toLocaleString('en-US') + suffix;
  } catch {
    return String(Math.round(n)) + suffix;
  }
}

function fmtDecimal(n: number | null): string {
  if (n === null || !isFinite(n)) return '—';
  return n.toFixed(1);
}

async function safeFetch(url: string): Promise<any | null> {
  try {
    const res = await fetch(url, { credentials: 'include' });
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') ?? '';
    if (!ct.includes('application/json')) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function KpiTile({
  label, value, sub, icon: Icon, accent, segments, href,
}: {
  label: string;
  value: string;
  sub: string;
  icon: React.ComponentType<{ className?: string }>;
  accent: { text: string; bg: string; chip: string; bar: string; barTrack: string };
  segments: { label: string; value: number; color: string }[];
  href: string;
}) {
  const total = segments.reduce((s, x) => s + x.value, 0);
  return (
    <Link
      href={href}
      className="group block relative rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:shadow-md hover:border-slate-300 transition-all"
    >
      {/* top: label + icon chip */}
      <div className="flex items-center justify-between">
        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{label}</p>
        <div className={`w-7 h-7 rounded-lg flex items-center justify-center ${accent.chip}`}>
          <Icon className={`w-3.5 h-3.5 ${accent.text}`} />
        </div>
      </div>

      {/* value */}
      <p className="text-[28px] font-bold text-slate-900 tabular-nums leading-none tracking-tight mt-3">
        {value}
      </p>
      <p className="text-[11px] text-slate-500 mt-1.5 truncate">{sub}</p>

      {/* segmented breakdown bar */}
      {total > 0 && (
        <div className="mt-3">
          <div className={`flex h-1.5 w-full overflow-hidden rounded-full ${accent.barTrack}`}>
            {segments.map((s, i) => (
              <div
                key={i}
                className={s.color}
                style={{ width: `${(s.value / total) * 100}%` }}
              />
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2">
            {segments.filter((s) => s.value > 0).map((s, i) => (
              <span key={i} className="inline-flex items-center gap-1 text-[10px] text-slate-500">
                <span className={`w-1.5 h-1.5 rounded-full ${s.color}`} />
                <span className="font-semibold text-slate-700 tabular-nums">{s.value.toLocaleString('en-US', { maximumFractionDigits: 1 })}</span>
                {s.label}
              </span>
            ))}
          </div>
        </div>
      )}
    </Link>
  );
}

function MiniCalendar() {
  const [today, setToday] = useState<Date | null>(null);
  useEffect(() => { setToday(new Date()); }, []);

  if (!today) {
    return <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" aria-hidden />;
  }

  const year = today.getFullYear();
  const month = today.getMonth();
  const todayDate = today.getDate();
  let monthName = '';
  try {
    monthName = today.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  } catch {
    monthName = `${month + 1}/${year}`;
  }

  const firstOfMonth = new Date(year, month, 1);
  const startOffset = (firstOfMonth.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const cells: (number | null)[] = [];
  for (let i = 0; i < startOffset; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);

  return (
    <Link
      href="/admin-portal/calendar"
      className="group block rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:shadow-md hover:border-slate-300 transition-all"
    >
      <div className="flex items-center justify-between">
        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{monthName}</p>
        <div className="w-7 h-7 rounded-lg bg-violet-50 flex items-center justify-center">
          <CalendarDays className="w-3.5 h-3.5 text-violet-600" />
        </div>
      </div>
      <div className="grid grid-cols-7 gap-0.5 text-center mt-3">
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
          <div key={i} className="text-[9px] font-bold uppercase tracking-wider text-slate-400">{d}</div>
        ))}
        {cells.map((c, i) => (
          <div
            key={i}
            className={
              c === null
                ? ''
                : c === todayDate
                ? 'text-[11px] font-bold text-white bg-violet-600 rounded-md py-0.5 shadow-sm'
                : 'text-[11px] text-slate-600 py-0.5 rounded-md hover:bg-slate-100 transition-colors'
            }
          >
            {c ?? ''}
          </div>
        ))}
      </div>
    </Link>
  );
}

export default function KpiStrip() {
  const [k, setK] = useState<Kpis>({
    payroll: null, employees: null, onClock: null,
    otHours: null, otPay: null, empsWithOt: null, totalHours: null,
    payrollPriorYear: null, priorYearHours: null, priorYearRange: null,
  });

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const [start, end] = thisWeekRange();
        const hoursJson = await safeFetch(
          `/api/workforce/analytics/hours?view=employee&start=${start}&end=${end}`,
        );
        const rows = Array.isArray(hoursJson?.data)
          ? hoursJson.data
          : Array.isArray(hoursJson)
          ? hoursJson
          : [];

        let pay = 0, ot = 0, otPayTotal = 0, empsWithOt = 0, clocked = 0, hours = 0;
        for (const r of rows) {
          if (!r || typeof r !== 'object') continue;
          const reg = Number(r.estimated_regular_pay) || 0;
          const otPayRow = Number(r.estimated_ot_pay) || 0;
          const estPay = r.estimated_pay != null ? Number(r.estimated_pay) || 0 : reg + otPayRow;
          const otRow = Number(r.total_overtime) || 0;
          pay += estPay;
          ot += otRow;
          otPayTotal += otPayRow;
          if (otRow > 0) empsWithOt += 1;
          hours += Number(r.total_hours) || 0;
          if (r.is_currently_clocked_in) clocked += 1;
        }

        if (!cancelled && rows.length > 0) {
          setK((prev) => ({
            ...prev,
            payroll: pay,
            otHours: ot,
            otPay: otPayTotal,
            empsWithOt,
            onClock: clocked,
            totalHours: hours,
          }));
        }
      } catch {
        /* swallow */
      }

      try {
        const [start, end] = thisWeekRange();
        const py = await safeFetch(`/api/workforce/payroll-prior-year?start=${start}&end=${end}`);
        if (!cancelled && py && typeof py.earnings === 'number') {
          setK((prev) => ({
            ...prev,
            payrollPriorYear: py.earnings,
            priorYearHours: typeof py.hours === 'number' ? py.hours : null,
            priorYearRange: py.start && py.end ? { start: py.start, end: py.end } : null,
          }));
        }
      } catch {
        /* swallow */
      }

      try {
        const empJson = await safeFetch('/api/workforce/employees');
        let count: number | null = null;
        if (Array.isArray(empJson)) count = empJson.length;
        else if (Array.isArray(empJson?.data)) count = empJson.data.length;
        else if (Array.isArray(empJson?.employees)) count = empJson.employees.length;
        if (!cancelled && count !== null) {
          setK((prev) => ({ ...prev, employees: count }));
        }
      } catch {
        /* swallow */
      }
    })();

    return () => { cancelled = true; };
  }, []);

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
      <KpiTile
        label="Payroll this week"
        value={fmtUsd(k.payroll)}
        sub="Est. labor cost"
        icon={DollarSign}
        accent={{
          text: 'text-emerald-600',
          bg: 'bg-emerald-50',
          chip: 'bg-emerald-50',
          bar: 'bg-emerald-500',
          barTrack: 'bg-emerald-100',
        }}
        segments={
          k.totalHours !== null && k.otHours !== null && k.totalHours > 0
            ? [
                { label: 'reg h', value: Math.max(0, k.totalHours - k.otHours), color: 'bg-emerald-500' },
                { label: 'OT h', value: k.otHours, color: 'bg-amber-500' },
              ]
            : []
        }
        href="/admin-portal/daily-timesheet"
      />
      <KpiTile
        label="Same week last year"
        value={fmtUsd(k.payrollPriorYear)}
        sub={
          k.priorYearRange
            ? `Actual paid ${k.priorYearRange.start} – ${k.priorYearRange.end}`
            : 'Actual paid (prior year)'
        }
        icon={History}
        accent={{
          text: 'text-slate-600',
          bg: 'bg-slate-50',
          chip: 'bg-slate-100',
          bar: 'bg-slate-500',
          barTrack: 'bg-slate-100',
        }}
        segments={[]}
        href="/admin-portal/payroll"
      />
      <KpiTile
        label="Employees"
        value={fmtInt(k.employees)}
        sub="Active roster"
        icon={Users}
        accent={{
          text: 'text-sky-600',
          bg: 'bg-sky-50',
          chip: 'bg-sky-50',
          bar: 'bg-sky-500',
          barTrack: 'bg-sky-100',
        }}
        segments={
          k.employees !== null && k.employees > 0 && k.onClock !== null
            ? [
                { label: 'on clock', value: k.onClock, color: 'bg-emerald-500' },
                { label: 'off', value: Math.max(0, k.employees - k.onClock), color: 'bg-slate-300' },
              ]
            : []
        }
        href="/admin-portal/employees"
      />
      <KpiTile
        label="Overtime"
        value={fmtInt(k.otHours, ' h')}
        sub={
          k.otPay !== null && k.otPay > 0
            ? `${fmtUsd(k.otPay)} OT pay`
            : k.empsWithOt !== null && k.empsWithOt > 0
            ? `${k.empsWithOt} employees in OT`
            : 'No OT this week'
        }
        icon={AlertTriangle}
        accent={{
          text: 'text-red-600',
          bg: 'bg-red-50',
          chip: 'bg-red-50',
          bar: 'bg-red-500',
          barTrack: 'bg-red-100',
        }}
        segments={
          k.empsWithOt !== null && k.employees !== null && k.employees > 0
            ? [
                { label: 'in OT', value: k.empsWithOt, color: 'bg-red-500' },
                { label: 'on time', value: Math.max(0, k.employees - k.empsWithOt), color: 'bg-slate-200' },
              ]
            : []
        }
        href="/admin-portal/analytics/hours"
      />
      <KpiTile
        label="Hours this week"
        value={fmtInt(k.totalHours, ' h')}
        sub="Across all employees"
        icon={TrendingUp}
        accent={{
          text: 'text-amber-600',
          bg: 'bg-amber-50',
          chip: 'bg-amber-50',
          bar: 'bg-amber-500',
          barTrack: 'bg-amber-100',
        }}
        segments={
          k.totalHours !== null && k.otHours !== null && k.totalHours > 0
            ? [
                { label: 'regular', value: Math.max(0, k.totalHours - k.otHours), color: 'bg-amber-500' },
                { label: 'OT', value: k.otHours, color: 'bg-red-500' },
              ]
            : []
        }
        href="/admin-portal/analytics/hours"
      />
      <MiniCalendar />
    </div>
  );
}
