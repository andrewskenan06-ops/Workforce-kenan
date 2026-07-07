'use client';

// Employee pay history — every NetSuite paycheck for the signed-in employee.
// Tap any row to see the full line-item breakdown.

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, DollarSign, Loader2, ChevronRight, X, Printer, Download, Mail } from 'lucide-react';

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
  payroll_item: string | null;
  payroll_item_type: string | null;
  hours: string | null;
  amount: string | null;
  account: string | null;
  employee: string | null;
  employee_internal_id: string | null;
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

export default function MyPayHistoryPage() {
  const [checks, setChecks] = useState<CheckRow[]>([]);
  const [linked, setLinked] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [open, setOpen] = useState<CheckRow | null>(null);
  const [lines, setLines] = useState<LineRow[]>([]);
  const [linesLoading, setLinesLoading] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const r = await fetch('/api/workforce/my-pay-history?view=checks', { cache: 'no-store' });
        const data = await r.json();
        if (!r.ok) {
          setError(data.error || 'Failed to load pay history');
        } else {
          // Limit to the current calendar year (America/New_York) — prior
          // years stay in NetSuite but aren't shown in the employee portal.
          const currentYear = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric' }).format(new Date());
          const all: CheckRow[] = data.checks ?? [];
          setChecks(all.filter((c) => String(c.check_date ?? '').slice(0, 4) === currentYear));
          setLinked(data.linked !== false);
        }
      } catch {
        setError('Network error');
      }
      setLoading(false);
    })();
  }, []);

  const openLines = useCallback(async (c: CheckRow) => {
    setOpen(c);
    setLinesLoading(true);
    setLines([]);
    try {
      const qs = `view=lines&check_date=${c.check_date}${c.batch_number ? `&batch=${encodeURIComponent(c.batch_number)}` : ''}`;
      const r = await fetch(`/api/workforce/my-pay-history?${qs}`, { cache: 'no-store' });
      const data = await r.json();
      setLines(data.lines ?? []);
    } catch {
      setError('Failed to load line items');
    }
    setLinesLoading(false);
  }, []);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="w-6 h-6 animate-spin text-teal-600" />
      </div>
    );
  }

  return (
    <div className="space-y-5 pb-20 lg:pb-0">
      <div>
        <Link href="/employee/pay" className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-700">
          <ArrowLeft className="w-3.5 h-3.5" /> Pay Stubs
        </Link>
        <h1 className="text-lg font-bold text-gray-900 mt-1">Pay History</h1>
        <p className="text-xs text-slate-500 mt-0.5">Every paycheck on file. Tap a row to see the breakdown.</p>
      </div>

      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center justify-between">
          <span>{error}</span>
          <button onClick={() => setError('')}><X className="w-4 h-4" /></button>
        </div>
      )}

      {!linked ? (
        <div className="text-center py-16 text-gray-500">
          <DollarSign className="w-10 h-10 mx-auto mb-3 opacity-40" />
          <p className="font-medium">No history available yet</p>
          <p className="text-sm mt-1">Your account isn't linked to your NetSuite paycheck records yet — ask an admin to link it.</p>
        </div>
      ) : checks.length === 0 ? (
        <div className="text-center py-16 text-gray-500">
          <DollarSign className="w-10 h-10 mx-auto mb-3 opacity-40" />
          <p className="font-medium">No paychecks on file</p>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200/70 shadow-sm overflow-hidden">
          <ul className="divide-y divide-slate-100">
            {checks.map((c, i) => (
              <li key={`${c.batch_number}-${c.check_date}-${i}`}>
                <button
                  onClick={() => openLines(c)}
                  className="w-full text-left px-4 py-3 hover:bg-slate-50 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900">{fmtDate(c.check_date)}</p>
                    <p className="text-[11px] text-slate-500">
                      {fmtDate(c.period_start)} – {fmtDate(c.period_end)} · {Number(c.hours).toFixed(2)}h
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-sm font-bold text-emerald-700 tabular-nums">{money(c.net_pay)}</p>
                    <p className="text-[10px] text-slate-400 tabular-nums">gross {money(c.gross)}</p>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-300 shrink-0" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {open && (
        <PayStubModal
          check={open}
          lines={lines}
          loading={linesLoading}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

// ── Printable pay stub ──────────────────────────────────────────────
// Renders the selected paycheck as a real, printable pay stub. Print
// styles hide everything else on the page so window.print() produces a
// clean one-page document the employee can hand to a landlord/lender.

const EMPLOYER_NAME = 'Cummin Landscape Supply';
const EMPLOYER_ADDRESS_LINES = ['Cummin Landscape Supply Inc.'];

function PayStubModal({
  check,
  lines,
  loading,
  onClose,
}: {
  check: CheckRow;
  lines: LineRow[];
  loading: boolean;
  onClose: () => void;
}) {
  const employeeName = lines.find((l) => l.employee)?.employee ?? '';
  const employeeId = lines.find((l) => l.employee_internal_id)?.employee_internal_id ?? '';

  // Bucket lines: earnings (positive), taxes (negative employee withholdings
  // only — exclude employer-side accrued taxes), and deductions (negative).
  const earnings: LineRow[] = [];
  const taxes: LineRow[] = [];
  const deductions: LineRow[] = [];

  for (const l of lines) {
    const type = (l.payroll_item_type ?? '').toLowerCase();
    const item = (l.payroll_item ?? '').toLowerCase();
    const acct = (l.account ?? '').toLowerCase();
    const amt = Number(l.amount ?? 0);
    if (item === 'net pay') continue; // shown as the total, not a line
    if (type === 'earning') {
      if (amt !== 0) earnings.push(l);
    } else if (type === 'tax') {
      // Employee-side withholdings are the negative amounts charged to
      // the Payroll Liabilities account. Employer-side accruals (positive,
      // charged to Payroll Taxes expense) shouldn't appear on the stub.
      if (amt < 0 && acct.includes('payroll liabilities')) taxes.push(l);
    } else if (type === 'deduction') {
      if (amt !== 0) deductions.push(l);
    }
  }

  const totalEarnings = earnings.reduce((s, l) => s + Number(l.amount ?? 0), 0);
  const totalTaxes = taxes.reduce((s, l) => s + Math.abs(Number(l.amount ?? 0)), 0);
  const totalDeductions = deductions.reduce((s, l) => s + Math.abs(Number(l.amount ?? 0)), 0);
  const netPay = Number(check.net_pay) || totalEarnings - totalTaxes - totalDeductions;
  const totalHours = earnings.reduce((s, l) => s + Number(l.hours ?? 0), 0);

  return (
    <div
      className="fixed inset-0 bg-black/40 z-50 flex items-start sm:items-center sm:justify-center overflow-y-auto print:static print:bg-white print:overflow-visible"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white w-full sm:max-w-2xl sm:rounded-2xl shadow-xl my-4 sm:my-8 print:my-0 print:shadow-none print:max-w-full print:w-full"
      >
        {/* Header bar — sticky so PDF / Email / Print stay reachable when the
            stub is taller than the viewport. Hidden when printing. */}
        <div className="sticky top-0 z-10 bg-white px-5 py-3 border-b border-slate-100 flex items-center justify-between gap-3 sm:rounded-t-2xl print:hidden print:static">
          <h3 className="text-sm font-semibold text-slate-900">Pay Stub</h3>
          <div className="flex items-center gap-2">
            <StubActions check={check} disabled={loading} />
            <button
              onClick={() => window.print()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-teal-600 text-white hover:bg-teal-700 disabled:opacity-50"
            >
              <Printer className="w-3.5 h-3.5" /> Print
            </button>
            <button onClick={onClose} className="p-1 text-slate-400 hover:text-slate-600">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {loading ? (
          <div className="p-12 text-center text-slate-400 text-sm flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading…
          </div>
        ) : (
          <div id="paystub-print" className="p-6 sm:p-8 text-slate-900 print:p-0">
            {/* Stub header */}
            <div className="flex items-start justify-between gap-6 pb-4 border-b-2 border-slate-900">
              <div>
                <p className="text-base font-bold uppercase tracking-wide">{EMPLOYER_NAME}</p>
                {EMPLOYER_ADDRESS_LINES.map((line, i) => (
                  <p key={i} className="text-[11px] text-slate-600">{line}</p>
                ))}
              </div>
              <div className="text-right">
                <p className="text-[10px] uppercase tracking-wider text-slate-500">Earnings Statement</p>
                <p className="text-[11px] text-slate-600 mt-1">Check #{check.batch_number ?? '—'}</p>
                <p className="text-[11px] text-slate-600">Pay Date: {fmtDate(check.check_date)}</p>
              </div>
            </div>

            {/* Employee + period block */}
            <div className="grid grid-cols-2 gap-6 py-4 border-b border-slate-200 text-xs">
              <div>
                <p className="text-[10px] uppercase tracking-wider text-slate-500">Employee</p>
                <p className="font-semibold text-sm mt-0.5">{employeeName || '—'}</p>
                {employeeId && <p className="text-[11px] text-slate-500">ID #{employeeId}</p>}
              </div>
              <div className="text-right">
                <p className="text-[10px] uppercase tracking-wider text-slate-500">Pay Period</p>
                <p className="font-semibold text-sm mt-0.5">
                  {fmtDate(check.period_start)} – {fmtDate(check.period_end)}
                </p>
              </div>
            </div>

            {/* Earnings */}
            <PayStubSection
              title="Earnings"
              cols={['Description', 'Hours', 'Amount']}
              rows={earnings.map((l) => [
                l.payroll_item ?? '—',
                l.hours ? Number(l.hours).toFixed(2) : '—',
                money(l.amount),
              ])}
              total={['Gross Pay', totalHours.toFixed(2), money(totalEarnings)]}
            />

            {/* Taxes */}
            {taxes.length > 0 && (
              <PayStubSection
                title="Taxes Withheld"
                cols={['Description', '', 'Amount']}
                rows={taxes.map((l) => [l.payroll_item ?? '—', '', money(Math.abs(Number(l.amount ?? 0)))])}
                total={['Total Taxes', '', money(totalTaxes)]}
              />
            )}

            {/* Deductions */}
            {deductions.length > 0 && (
              <PayStubSection
                title="Deductions"
                cols={['Description', '', 'Amount']}
                rows={deductions.map((l) => [l.payroll_item ?? '—', '', money(Math.abs(Number(l.amount ?? 0)))])}
                total={['Total Deductions', '', money(totalDeductions)]}
              />
            )}

            {/* Net pay */}
            <div className="mt-6 border-t-2 border-slate-900 pt-3 flex items-center justify-between">
              <p className="text-sm font-bold uppercase tracking-wide">Net Pay</p>
              <p className="text-xl font-bold tabular-nums">{money(netPay)}</p>
            </div>

            <p className="mt-6 text-[10px] text-slate-400 text-center print:text-slate-500">
              This earnings statement is for the pay period shown above. Keep this stub for your records.
            </p>
          </div>
        )}
      </div>

      {/* Print stylesheet — hide everything except the stub, normalise margins. */}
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

function StubActions({ check, disabled }: { check: CheckRow; disabled: boolean }) {
  const [busy, setBusy] = useState<'pdf' | 'email' | null>(null);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const post = async (action: 'pdf' | 'email') => {
    setBusy(action);
    setToast(null);
    try {
      const r = await fetch(`/api/workforce/my-pay-history/stub?action=${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ check_date: check.check_date, batch: check.batch_number }),
      });
      if (action === 'pdf') {
        if (!r.ok) {
          const data = await r.json().catch(() => ({}));
          throw new Error(data.error || 'Failed to generate PDF');
        }
        const blob = await r.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `PayStub_${check.check_date}.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      } else {
        const data = await r.json();
        if (!r.ok || !data.sent) throw new Error(data.error || 'Failed to send email');
        setToast({ kind: 'ok', text: `Emailed to ${data.to}` });
      }
    } catch (e) {
      setToast({ kind: 'err', text: e instanceof Error ? e.message : 'Action failed' });
    }
    setBusy(null);
  };

  return (
    <>
      <button
        onClick={() => post('pdf')}
        disabled={disabled || busy !== null}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 disabled:opacity-50"
      >
        {busy === 'pdf' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
        PDF
      </button>
      <button
        onClick={() => post('email')}
        disabled={disabled || busy !== null}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 disabled:opacity-50"
      >
        {busy === 'email' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mail className="w-3.5 h-3.5" />}
        Email
      </button>
      {toast && (
        <span className={`text-[11px] ${toast.kind === 'ok' ? 'text-emerald-600' : 'text-red-600'}`}>
          {toast.text}
        </span>
      )}
    </>
  );
}

function PayStubSection({
  title,
  cols,
  rows,
  total,
}: {
  title: string;
  cols: [string, string, string];
  rows: Array<[string, string, string]>;
  total: [string, string, string];
}) {
  return (
    <div className="mt-4">
      <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-600 bg-slate-100 px-2 py-1 border-b border-slate-300">
        {title}
      </p>
      <table className="w-full text-xs">
        <thead>
          <tr className="text-[10px] uppercase tracking-wider text-slate-500">
            <th className="px-2 py-1 text-left font-medium">{cols[0]}</th>
            <th className="px-2 py-1 text-right font-medium">{cols[1]}</th>
            <th className="px-2 py-1 text-right font-medium">{cols[2]}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-slate-100">
              <td className="px-2 py-1.5">{r[0]}</td>
              <td className="px-2 py-1.5 text-right tabular-nums text-slate-600">{r[1]}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{r[2]}</td>
            </tr>
          ))}
          <tr className="border-t border-slate-400 font-semibold">
            <td className="px-2 py-1.5">{total[0]}</td>
            <td className="px-2 py-1.5 text-right tabular-nums">{total[1]}</td>
            <td className="px-2 py-1.5 text-right tabular-nums">{total[2]}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
