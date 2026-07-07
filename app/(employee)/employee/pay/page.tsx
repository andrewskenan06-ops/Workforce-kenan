'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { DollarSign, Download, Loader2, Info, History, Printer } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatDateSafe } from '@/lib/dates';

interface DayBreakdown {
  date: string;
  day_of_week: string;
  clocked_hours: number;
  pto_hours: number;
  dollars: number;
}

interface PayStub {
  id: number | string;
  payroll_run_id: number;
  period_start: string;
  period_end: string;
  pay_date: string;
  regular_hours: number;
  overtime_hours: number;
  pto_hours: number;
  regular_pay: number;
  overtime_pay: number;
  pto_pay: number;
  other_pay: number;
  gross_pay: number;
  days?: DayBreakdown[];
  deductions: Array<{ type: string; description: string; employee_amount: number }>;
  taxes: Array<{ type: string; description: string; employee_amount: number }>;
  total_deductions: number;
  total_taxes: number;
  net_pay: number;
  benefits_summary: Array<{ benefit: string; company_cost: number; employee_cost: number }>;
  ytd_gross: number | null;
  ytd_net: number | null;
  ytd_periods?: number | null;
  pdf_url: string | null;
  /** Per-stub source. Lets a single response mix an in-progress estimate
   *  (this week) with real historical paychecks below it. */
  _source?: StubSource;
}

type StubSource = 'native' | 'netsuite_mirror' | 'estimated';

export default function PayStubsPage() {
  const [stubs, setStubs] = useState<PayStub[]>([]);
  const [source, setSource] = useState<StubSource>('native');
  const [employee, setEmployee] = useState<{ name: string; id: string | null } | null>(null);
  const [selectedStub, setSelectedStub] = useState<PayStub | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/workforce/payroll', { cache: 'no-store' })
      .then((r) => r.ok ? r.json() : { stubs: [] })
      .then((data) => {
        const mapped = (data.stubs ?? []).map((s: any) => ({
          id: s.id,
          payroll_run_id: s.payroll_run_id,
          period_start: s.period_start,
          period_end: s.period_end,
          pay_date: s.pay_date,
          regular_hours: Number(s.regular_hours ?? 0),
          overtime_hours: Number(s.overtime_hours ?? 0),
          pto_hours: Number(s.pto_hours ?? 0),
          regular_pay: Number(s.regular_pay ?? 0),
          overtime_pay: Number(s.overtime_pay ?? 0),
          pto_pay: Number(s.pto_pay ?? 0),
          other_pay: Number(s.other_pay ?? 0),
          gross_pay: Number(s.gross_pay ?? 0),
          days: Array.isArray(s.days) ? s.days.map((d: any) => ({
            date: d.date,
            day_of_week: d.day_of_week,
            clocked_hours: Number(d.clocked_hours ?? 0),
            pto_hours: Number(d.pto_hours ?? 0),
            dollars: Number(d.dollars ?? 0),
          })) : undefined,
          deductions: s.deductions ?? [],
          taxes: s.taxes ?? [],
          total_deductions: Number(s.total_deductions ?? 0),
          total_taxes: Number(s.total_taxes ?? 0),
          net_pay: Number(s.net_pay ?? 0),
          benefits_summary: s.benefits_summary ?? [],
          ytd_gross: s.ytd_gross != null ? Number(s.ytd_gross) : null,
          ytd_net: s.ytd_net != null ? Number(s.ytd_net) : null,
          ytd_periods: s.ytd_periods != null ? Number(s.ytd_periods) : null,
          pdf_url: s.pdf_url,
          _source: (s._source as StubSource | undefined) ?? undefined,
        }));
        setStubs(mapped);
        setSource((data.source as StubSource) ?? 'native');
        setEmployee(data.employee ?? null);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="w-6 h-6 animate-spin text-teal-600" />
      </div>
    );
  }

  if (selectedStub) {
    return <PayStubDetail stub={selectedStub} source={source} employee={employee} onBack={() => setSelectedStub(null)} />;
  }

  const ytdGross = stubs[0]?.ytd_gross ?? stubs.reduce((s, st) => s + st.gross_pay, 0);
  // Year + period count for the YTD card. Prefer the server-computed period
  // count (accurate even past the 20-stub display cap); fall back to counting
  // loaded stubs in the most recent stub's year.
  const ytdYear = stubs[0]?.pay_date ? new Date(stubs[0].pay_date).getFullYear() : null;
  const ytdPeriods = stubs[0]?.ytd_periods
    ?? (ytdYear != null
      ? stubs.filter((s) => s.pay_date && new Date(s.pay_date).getFullYear() === ytdYear).length
      : stubs.length);
  // Today's date in America/New_York — date.toISOString() flips after ~8pm ET
  // which would incorrectly mark the wrong stub as "current week".
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const isCurrent = (s: PayStub) => s.period_start <= today && s.period_end >= today;
  const isEstimated = source === 'estimated';
  const currentStubs = stubs.filter(isCurrent);

  return (
    <div className="space-y-5 pb-20 lg:pb-0">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-gray-900">Pay Stubs</h1>
          {isEstimated && stubs.length > 0 && (
            <p className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1">
              <Info className="w-3 h-3 text-slate-400" />
              Estimated from your clock &amp; time-off data — final taxes &amp; deductions come from payroll.
            </p>
          )}
        </div>
        <Link
          href="/employee/pay/history"
          className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-teal-700 bg-teal-50 rounded-xl hover:bg-teal-100 transition-colors"
        >
          <History className="w-3.5 h-3.5" />
          See pay history
        </Link>
      </div>

      {stubs.length > 1 && (
        <div className="bg-white rounded-2xl border border-slate-200/70 p-4 shadow-sm flex items-center justify-between">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              {ytdYear ? `${ytdYear} year to date` : 'Year to date'}
            </p>
            <p className="text-2xl font-bold text-emerald-700 tabular-nums">
              ${ytdGross.toFixed(2)}
            </p>
            <p className="text-[11px] text-slate-400 mt-0.5">
              {isEstimated ? 'gross (estimated)' : 'gross'}
            </p>
          </div>
          <div className="text-right">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Periods
            </p>
            <p className="text-lg font-bold text-slate-900 tabular-nums">{ytdPeriods}</p>
          </div>
        </div>
      )}

      {currentStubs.length === 0 ? (
        <div className="text-center py-16 text-gray-500">
          <DollarSign className="w-10 h-10 mx-auto mb-3 opacity-40" />
          <p className="font-medium">No pay stub for this week yet</p>
          <p className="text-sm mt-1">Your current week&apos;s pay will appear here once you clock in.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {currentStubs.map((stub) => (
            <WeekCard
              key={stub.id}
              stub={stub}
              source={source}
              current={isCurrent(stub)}
              ytdGross={stubs.length === 1 ? ytdGross : null}
              // Every stub opens the printable earnings statement — including
              // estimated ones, so people can print a clean stub regardless.
              onOpenDetail={() => setSelectedStub(stub)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function WeekCard({
  stub, source, current, ytdGross, onOpenDetail,
}: {
  stub: PayStub;
  source: StubSource;
  current: boolean;
  ytdGross: number | null;
  onOpenDetail?: () => void;
}) {
  const totalHours = stub.regular_hours + stub.overtime_hours + stub.pto_hours;
  // Per-stub source wins over the page-level source. Lets a single mixed
  // list show "est. gross" on the in-flight current-week tile while the
  // historical NetSuite stubs below it still render as "net pay".
  const isEstimated = (stub._source ?? source) === 'estimated';
  const workedDays = stub.days?.filter((d) => d.clocked_hours + d.pto_hours > 0).length ?? 0;
  return (
    <div className={cn(
      'rounded-2xl border bg-white shadow-sm overflow-hidden',
      current ? 'border-emerald-200/70 ring-1 ring-emerald-100' : 'border-slate-200/70',
    )}>
      {/* Hero header: gradient when current period, with status + big amount */}
      <div className={cn(
        'px-5 py-4',
        current
          ? 'bg-gradient-to-br from-emerald-50 via-white to-teal-50/40'
          : 'bg-white',
      )}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              {current && (
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-emerald-700 bg-emerald-100 rounded-full px-2 py-0.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  This week
                </span>
              )}
              {!current && (
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 bg-slate-100 rounded-full px-2 py-0.5">
                  Paid
                </span>
              )}
            </div>
            <p className="text-base font-semibold text-slate-900 mt-1.5">
              {formatDate(stub.period_start)} — {formatDate(stub.period_end)}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {current ? `Pays ${formatDate(stub.pay_date)}` : `Paid ${formatDate(stub.pay_date)}`}
              {workedDays > 0 && (
                <>
                  {' · '}
                  <span className="tabular-nums">{workedDays} day{workedDays === 1 ? '' : 's'} · {totalHours.toFixed(2)}h</span>
                </>
              )}
            </p>
          </div>
          <div className="text-right shrink-0">
            <p className="text-2xl font-bold text-emerald-700 tabular-nums leading-tight">
              ${stub.net_pay.toFixed(2)}
            </p>
            <p className="text-[10px] uppercase tracking-wider text-slate-400 mt-0.5">
              {isEstimated ? 'est. gross' : 'net pay'}
            </p>
          </div>
        </div>

        {/* Inline YTD pill, only when this is the sole period (avoids
            duplicating the YTD card above for single-period employees). */}
        {ytdGross != null && ytdGross !== stub.net_pay && (
          <div className="mt-3 flex items-center gap-2 text-[11px] text-slate-500">
            <span className="font-medium text-slate-600">YTD:</span>
            <span className="tabular-nums font-semibold text-slate-700">${ytdGross.toFixed(2)}</span>
            <span className="text-slate-300">·</span>
            <span>1 period</span>
          </div>
        )}
      </div>

      {/* Day-of-week strip — base rate dollars per day so columns sum cleanly. */}
      {stub.days && stub.days.length > 0 ? (
        <div className="px-3 pb-3 pt-1">
          <div className="grid grid-cols-7 gap-1.5">
            {stub.days.map((d) => (
              <DayCell key={d.date} day={d} />
            ))}
          </div>
          {stub.overtime_hours > 0 && (
            <p className="mt-2 px-2 text-[10px] text-amber-700">
              + ${stub.overtime_pay.toFixed(2)} OT premium ({stub.overtime_hours.toFixed(2)}h × 0.5 over 40)
            </p>
          )}
        </div>
      ) : (
        // Fallback for native / NetSuite stubs that don't carry per-day data.
        <div className="grid grid-cols-3 gap-2 px-5 pb-4 pt-1 border-t border-slate-100">
          <BreakdownCell label="Regular" hours={stub.regular_hours} dollars={stub.regular_pay} />
          <BreakdownCell
            label="OT × 1.5"
            hours={stub.overtime_hours}
            dollars={stub.overtime_pay}
            accent={stub.overtime_hours > 0 ? 'amber' : undefined}
          />
          <BreakdownCell
            label="PTO"
            hours={stub.pto_hours}
            dollars={stub.pto_pay}
            accent={stub.pto_hours > 0 ? 'blue' : undefined}
          />
        </div>
      )}

      {/* Optional taxes / deductions — only for real stubs. */}
      {(stub.total_taxes > 0 || stub.total_deductions > 0) && (
        <div className="grid grid-cols-2 gap-2 px-5 py-3 border-t border-slate-100 text-xs bg-slate-50/50">
          {stub.total_taxes > 0 && (
            <div className="text-right">
              <p className="text-[10px] uppercase text-slate-400 tracking-wider">Taxes</p>
              <p className="font-semibold text-red-600 tabular-nums">−${stub.total_taxes.toFixed(2)}</p>
            </div>
          )}
          {stub.total_deductions > 0 && (
            <div className="text-right">
              <p className="text-[10px] uppercase text-slate-400 tracking-wider">Deductions</p>
              <p className="font-semibold text-red-600 tabular-nums">−${stub.total_deductions.toFixed(2)}</p>
            </div>
          )}
        </div>
      )}

      {/* Optional row of secondary actions — full breakdown / PDF. */}
      {(onOpenDetail || stub.pdf_url) && (
        <div className="flex items-center justify-end gap-3 px-5 py-2.5 border-t border-slate-100 bg-slate-50/30">
          {onOpenDetail && (
            <button
              onClick={onOpenDetail}
              className="text-[11px] font-medium text-teal-600 hover:text-teal-800"
            >
              Full breakdown →
            </button>
          )}
          {stub.pdf_url && (
            <a
              href={stub.pdf_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-700"
            >
              <Download className="w-3 h-3" /> PDF
            </a>
          )}
        </div>
      )}
    </div>
  );
}

function DayCell({ day }: { day: DayBreakdown }) {
  const hours = day.clocked_hours + day.pto_hours;
  const isOff = hours === 0;
  const isPto = day.pto_hours > 0 && day.clocked_hours === 0;
  const isWeekend = day.day_of_week === 'Sat' || day.day_of_week === 'Sun';
  return (
    <div
      className={cn(
        'rounded-lg px-1.5 py-2 text-center min-w-0 border',
        isPto
          ? 'bg-blue-50 border-blue-100'
          : isOff
            ? 'bg-slate-50/60 border-slate-100 border-dashed'
            : 'bg-emerald-50/40 border-emerald-100/70',
      )}
    >
      <p className={cn(
        'text-[9px] uppercase tracking-wider font-semibold leading-tight',
        isPto ? 'text-blue-700' : isOff ? (isWeekend ? 'text-slate-300' : 'text-slate-400') : 'text-emerald-700',
      )}>
        {day.day_of_week}
      </p>
      <p className={cn(
        'text-[13px] font-bold tabular-nums leading-tight mt-1',
        isOff ? 'text-slate-300' : 'text-slate-900',
      )}>
        {isOff ? <span className="text-slate-300">·</span> : `${hours.toFixed(1)}h`}
      </p>
      <p className={cn(
        'text-[10px] tabular-nums leading-tight mt-0.5',
        isOff ? 'text-transparent' : isPto ? 'text-blue-600' : 'text-slate-500',
      )}>
        {isOff ? '—' : `$${day.dollars.toFixed(0)}`}
      </p>
    </div>
  );
}

function BreakdownCell({
  label, hours, dollars, accent,
}: {
  label: string;
  hours: number;
  dollars: number;
  accent?: 'amber' | 'blue';
}) {
  const labelColor = accent === 'amber'
    ? 'text-amber-700'
    : accent === 'blue'
      ? 'text-blue-700'
      : 'text-gray-500';
  const dollarsColor = hours > 0 ? 'text-gray-900' : 'text-gray-300';
  return (
    <div>
      <p className={cn('text-[10px] uppercase tracking-wider font-semibold', labelColor)}>{label}</p>
      <p className="text-sm font-semibold tabular-nums leading-tight text-gray-900">
        {hours > 0 ? `${hours.toFixed(2)}h` : <span className="text-gray-300">—</span>}
      </p>
      <p className={cn('text-[11px] tabular-nums', dollarsColor)}>
        {hours > 0 ? `$${dollars.toFixed(2)}` : ''}
      </p>
    </div>
  );
}

// Employer identity for the printed earnings statement. Mirrors the history
// page's printable stub so both look like the same document.
const EMPLOYER_NAME = 'Cummin Landscape Supply';
const EMPLOYER_ADDRESS_LINES = ['Cummin Landscape Supply Inc.'];

/** Per-line earnings rows with an hourly rate (amount ÷ hours). */
function earningsRows(stub: PayStub): Array<{ label: string; hours: number; rate: number | null; amount: number }> {
  const rows: Array<{ label: string; hours: number; rate: number | null; amount: number }> = [];
  const rate = (amt: number, hrs: number) => (hrs > 0 ? amt / hrs : null);
  if (stub.regular_hours > 0 || stub.regular_pay > 0) {
    rows.push({ label: 'Regular', hours: stub.regular_hours, rate: rate(stub.regular_pay, stub.regular_hours), amount: stub.regular_pay });
  }
  if (stub.overtime_hours > 0 || stub.overtime_pay > 0) {
    rows.push({ label: 'Overtime (×1.5)', hours: stub.overtime_hours, rate: rate(stub.overtime_pay, stub.overtime_hours), amount: stub.overtime_pay });
  }
  if (stub.pto_hours > 0 || stub.pto_pay > 0) {
    rows.push({ label: 'PTO', hours: stub.pto_hours, rate: rate(stub.pto_pay, stub.pto_hours), amount: stub.pto_pay });
  }
  if (stub.other_pay > 0) {
    rows.push({ label: 'Other', hours: 0, rate: null, amount: stub.other_pay });
  }
  return rows;
}

function PayStubDetail({
  stub, source, employee, onBack,
}: {
  stub: PayStub;
  source: StubSource;
  employee: { name: string; id: string | null } | null;
  onBack: () => void;
}) {
  const isEstimated = source === 'estimated';
  const earnings = earningsRows(stub);
  const totalHours = stub.regular_hours + stub.overtime_hours + stub.pto_hours;
  const money = (n: number) => `$${n.toFixed(2)}`;

  return (
    <div className="space-y-4 pb-20 lg:pb-0">
      <div className="flex items-center justify-between print:hidden">
        <button onClick={onBack} className="text-sm text-teal-600 hover:text-teal-800">
          &larr; Back to Pay Stubs
        </button>
        <div className="flex items-center gap-2">
          <button
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-teal-600 text-white hover:bg-teal-700"
          >
            <Printer className="w-3.5 h-3.5" /> Print
          </button>
          {stub.pdf_url && (
            <a href={stub.pdf_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-teal-600 hover:text-teal-800">
              <Download className="w-4 h-4" /> PDF
            </a>
          )}
        </div>
      </div>

      {isEstimated && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 flex items-start gap-2 text-xs text-amber-800 print:hidden">
          <Info className="w-4 h-4 mt-0.5 shrink-0" />
          <p>
            Computed from your clock events + approved time off. Taxes and
            deductions aren&apos;t shown — those come from your payroll provider&apos;s
            official stub.
          </p>
        </div>
      )}

      <div id="paystub-print" className="bg-white rounded-xl border border-gray-200 p-6 sm:p-8 text-slate-900 print:border-0 print:p-0">
        {/* Statement header */}
        <div className="flex items-start justify-between gap-6 pb-4 border-b-2 border-slate-900">
          <div>
            <p className="text-base font-bold uppercase tracking-wide">{EMPLOYER_NAME}</p>
            {EMPLOYER_ADDRESS_LINES.map((line, i) => (
              <p key={i} className="text-[11px] text-slate-600">{line}</p>
            ))}
          </div>
          <div className="text-right">
            <p className="text-[10px] uppercase tracking-wider text-slate-500">
              {isEstimated ? 'Pay Estimate' : 'Earnings Statement'}
            </p>
            <p className="text-[11px] text-slate-600 mt-1">
              {isEstimated ? `Pays ${formatDate(stub.pay_date)}` : `Pay Date: ${formatDate(stub.pay_date)}`}
            </p>
          </div>
        </div>

        {/* Employee + pay period block */}
        <div className="grid grid-cols-2 gap-6 py-4 border-b border-slate-200 text-xs">
          <div>
            <p className="text-[10px] uppercase tracking-wider text-slate-500">Employee</p>
            <p className="font-semibold text-sm mt-0.5">{employee?.name || (isEstimated ? 'Estimate' : 'Paycheck')}</p>
            {employee?.id && <p className="text-[11px] text-slate-500">ID #{employee.id}</p>}
          </div>
          <div className="text-right">
            <p className="text-[10px] uppercase tracking-wider text-slate-500">Pay Period</p>
            <p className="font-semibold text-sm mt-0.5">{formatDate(stub.period_start)} – {formatDate(stub.period_end)}</p>
          </div>
        </div>

        {/* Earnings — Description / Hours / Rate / Amount */}
        <StubTable
          title="Earnings"
          head={['Description', 'Hours', 'Rate', 'Amount']}
          rows={earnings.map((e) => [
            e.label,
            e.hours > 0 ? e.hours.toFixed(2) : '—',
            e.rate != null ? `$${e.rate.toFixed(2)}` : '—',
            money(e.amount),
          ])}
          total={['Gross Pay', totalHours > 0 ? totalHours.toFixed(2) : '—', '', money(stub.gross_pay)]}
        />

        {/* Taxes */}
        {stub.taxes.length > 0 && (
          <StubTable
            title="Taxes Withheld"
            head={['Description', '', '', 'Amount']}
            rows={stub.taxes.map((t) => [t.description, '', '', money(t.employee_amount)])}
            total={['Total Taxes', '', '', money(stub.total_taxes)]}
          />
        )}

        {/* Deductions */}
        {stub.deductions.length > 0 && (
          <StubTable
            title="Deductions"
            head={['Description', '', '', 'Amount']}
            rows={stub.deductions.map((d) => [d.description, '', '', money(d.employee_amount)])}
            total={['Total Deductions', '', '', money(stub.total_deductions)]}
          />
        )}

        {/* Benefits */}
        {stub.benefits_summary.length > 0 && (
          <StubTable
            title="Benefits (Company / You)"
            head={['Benefit', '', 'Company', 'You']}
            rows={stub.benefits_summary.map((b) => [b.benefit, '', money(b.company_cost), money(b.employee_cost)])}
          />
        )}

        {/* Net pay */}
        <div className="mt-6 border-t-2 border-slate-900 pt-3 flex items-center justify-between">
          <p className="text-sm font-bold uppercase tracking-wide">{isEstimated ? 'Estimated Gross' : 'Net Pay'}</p>
          <p className="text-xl font-bold tabular-nums">{money(stub.net_pay)}</p>
        </div>

        <p className="mt-6 text-[10px] text-slate-400 text-center print:text-slate-500">
          {isEstimated
            ? 'Estimated from clock & time-off data. Your official stub comes from payroll.'
            : 'This earnings statement is for the pay period shown above. Keep this stub for your records.'}
        </p>
      </div>

      {/* Print stylesheet — isolate the stub on its own page. */}
      <style jsx global>{`
        @media print {
          @page { margin: 0.5in; }
          body * { visibility: hidden !important; }
          #paystub-print, #paystub-print * { visibility: visible !important; }
          #paystub-print { position: absolute; left: 0; top: 0; width: 100%; }
        }
      `}</style>
    </div>
  );
}

/** Earnings-statement style table: 4 columns, header band, totals row. */
function StubTable({
  title, head, rows, total,
}: {
  title: string;
  head: [string, string, string, string];
  rows: Array<[string, string, string, string]>;
  total?: [string, string, string, string];
}) {
  return (
    <div className="mt-4">
      <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-600 bg-slate-100 px-2 py-1 border-b border-slate-300 print:bg-slate-100">
        {title}
      </p>
      <table className="w-full text-xs">
        <thead>
          <tr className="text-[10px] uppercase tracking-wider text-slate-500">
            <th className="px-2 py-1 text-left font-medium">{head[0]}</th>
            <th className="px-2 py-1 text-right font-medium">{head[1]}</th>
            <th className="px-2 py-1 text-right font-medium">{head[2]}</th>
            <th className="px-2 py-1 text-right font-medium">{head[3]}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-slate-100">
              <td className="px-2 py-1.5">{r[0]}</td>
              <td className="px-2 py-1.5 text-right tabular-nums text-slate-600">{r[1]}</td>
              <td className="px-2 py-1.5 text-right tabular-nums text-slate-600">{r[2]}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{r[3]}</td>
            </tr>
          ))}
          {total && (
            <tr className="border-t border-slate-400 font-semibold">
              <td className="px-2 py-1.5">{total[0]}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{total[1]}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{total[2]}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{total[3]}</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function formatDate(d: string): string {
  return formatDateSafe(d, { month: 'short', day: 'numeric', year: 'numeric' });
}
