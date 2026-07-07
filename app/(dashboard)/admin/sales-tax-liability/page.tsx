'use client';

// Sales Tax Liability — pick a period, see what to pay, export ST-3 XML / CSV.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Calculator, RefreshCw, Download, FileText, AlertTriangle, X, DownloadCloud, Settings, CheckCircle2, Edit3, Trash2 } from 'lucide-react';

interface Jurisdiction {
  tax_code_id: number | null;
  jurisdiction_code: string | null;
  jurisdiction_name: string;
  state: string;
  county: string | null;
  indicator: string | null;
  atlanta_city: boolean;
  state_rate: number;
  local_rate: number;
  rate_end_date: string;
  gross_sales: number;
  exempt_sales: number;
  taxable_sales: number;
  state_tax: number;
  local_tax: number;
  total_tax: number;
  invoice_count: number;
}

interface UseTaxEntry {
  jurisdiction_code: string;
  reason_code: '01' | '02' | '03' | '04';
  location_stn: string | null;
  rate_end_date: string;
  taxable_base: number;
  tax_rate: number;
  tax_amount: number;
}

interface Calibration {
  total_sales: number;
  exempt_sales: number;
  taxable_sales: number;
  total_tax: number;
  source: string;
  notes: string | null;
  entered_by: string | null;
  entered_at: string;
  updated_at: string;
  variance: { total_sales: number; taxable_sales: number; total_tax: number };
}

interface Report {
  state: string;
  period_start: string;
  period_end: string;
  totals: {
    gross_sales: number;
    exempt_sales: number;
    taxable_sales: number;
    state_tax: number;
    local_tax: number;
    total_tax_owed: number;
    total_use_tax: number;
    invoice_count: number;
  };
  jurisdictions: Jurisdiction[];
  use_tax: UseTaxEntry[];
  master_breakdown: unknown[];
  unmapped: { invoice_count: number; gross_sales: number; tax_collected: number };
  calibration: Calibration | null;
}

const USE_TAX_REASONS: Record<UseTaxEntry['reason_code'], string> = {
  '01': 'GA Use (differential local)',
  '02': 'Withdrawal from inventory',
  '03': 'Import-Use (state)',
  '04': 'Import-Use (local)',
};

const formatMoney = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n));
const formatPct = (n: number) => `${(n * 100).toFixed(3)}%`;

function previousMonthBounds(): { from: string; to: string } {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const last = new Date(now.getFullYear(), now.getMonth(), 0);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return { from: iso(first), to: iso(last) };
}

export default function SalesTaxLiabilityPage() {
  const defaults = useMemo(() => previousMonthBounds(), []);
  const [state, setState] = useState('GA');
  const [from, setFrom] = useState(defaults.from);
  const [to, setTo] = useState(defaults.to);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [backfilling, setBackfilling] = useState(false);
  const [backfillResult, setBackfillResult] = useState<string>('');
  const [calibOpen, setCalibOpen] = useState(false);

  const fetchReport = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ state, from, to });
      const res = await fetch(`/api/erp/sales-tax/liability?${params}`);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) setError('You need to sign in.');
        else if (res.status === 403) setError('AR module is not enabled for your tenant.');
        else setError(data.error || 'Failed to generate report');
        setReport(null);
      } else {
        setReport(await res.json());
      }
    } catch {
      setError('Network error');
    }
    setLoading(false);
  }, [state, from, to]);

  useEffect(() => {
    fetchReport();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const downloadUrl = (format: 'csv' | 'xml') => {
    const params = new URLSearchParams({ state, from, to, format });
    return `/api/erp/sales-tax/liability?${params}`;
  };

  const runBackfill = async () => {
    if (backfilling) return;
    if (!confirm(`Pull NetSuite transaction + tax data for ${from} → ${to}?\n\nThis hits the NetSuite API and may take a few minutes for large ranges.`)) return;
    setBackfilling(true);
    setBackfillResult('');
    setError('');
    try {
      const res = await fetch('/api/erp/sales-tax/backfill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ period_start: from, period_end: to }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'Backfill failed');
      } else {
        setBackfillResult(
          `Pulled ${data.rows_fetched} rows, upserted ${data.rows_upserted}. Tax collected (NetSuite): $${Number(data.total_tax_collected).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}. Run #${data.run_id} completed in ${(data.duration_ms / 1000).toFixed(1)}s.`
        );
      }
    } catch {
      setError('Backfill network error');
    }
    setBackfilling(false);
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
            <div className="w-10 h-10 bg-emerald-100 rounded-xl flex items-center justify-center">
              <Calculator className="w-5 h-5 text-emerald-600" />
            </div>
            Sales Tax Liability
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            Period liability with jurisdiction breakdown. Upload the ST-3 XML to <a className="underline" href="https://gtc.dor.ga.gov" target="_blank" rel="noreferrer">GA Tax Center</a>.
          </p>
        </div>
        <div className="flex gap-2">
          <a
            href="/admin/sales-tax-settings"
            className="px-3 py-2 text-sm text-gray-700 bg-gray-100 rounded-xl hover:bg-gray-200 flex items-center gap-2"
            title="Filer identity + ACH payment settings"
          >
            <Settings className="w-4 h-4" /> Settings
          </a>
          <button
            type="button"
            onClick={runBackfill}
            disabled={backfilling}
            className="px-3 py-2 text-sm text-indigo-700 bg-indigo-50 rounded-xl hover:bg-indigo-100 flex items-center gap-2 disabled:opacity-50"
            title="Pull NetSuite transactions for this period into the ERP"
          >
            <DownloadCloud className={`w-4 h-4 ${backfilling ? 'animate-pulse' : ''}`} />
            {backfilling ? 'Pulling…' : 'Pull from NetSuite'}
          </button>
          <a
            href={downloadUrl('csv')}
            className="px-3 py-2 text-sm text-gray-700 bg-gray-100 rounded-xl hover:bg-gray-200 flex items-center gap-2"
          >
            <Download className="w-4 h-4" /> CSV
          </a>
          <a
            href={downloadUrl('xml')}
            className="px-3 py-2 text-sm text-white bg-emerald-600 rounded-xl hover:bg-emerald-700 flex items-center gap-2"
          >
            <FileText className="w-4 h-4" /> ST-3 XML
          </a>
        </div>
      </div>

      {/* Period selector */}
      <form
        onSubmit={(e) => { e.preventDefault(); fetchReport(); }}
        className="flex gap-3 items-end bg-white border border-gray-200 rounded-2xl p-4"
      >
        <div>
          <label className="block text-xs text-gray-500 mb-1 uppercase tracking-wide">State</label>
          <input
            type="text" maxLength={2}
            value={state}
            onChange={(e) => setState(e.target.value.toUpperCase())}
            className="w-20 px-3 py-2 border border-gray-300 rounded-lg text-sm font-mono uppercase"
          />
        </div>
        <div>
          <label className="block text-xs text-gray-500 mb-1 uppercase tracking-wide">Period start</label>
          <input
            type="date" value={from} onChange={(e) => setFrom(e.target.value)}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm"
          />
        </div>
        <div>
          <label className="block text-xs text-gray-500 mb-1 uppercase tracking-wide">Period end</label>
          <input
            type="date" value={to} onChange={(e) => setTo(e.target.value)}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm"
          />
        </div>
        <button
          type="submit"
          className="px-4 py-2 text-sm text-white bg-emerald-600 rounded-lg hover:bg-emerald-700"
        >
          Run report
        </button>
        <button
          type="button"
          onClick={() => {
            const b = previousMonthBounds();
            setFrom(b.from); setTo(b.to);
          }}
          className="px-3 py-2 text-sm text-gray-600 bg-gray-100 rounded-lg hover:bg-gray-200"
        >
          Last month
        </button>
      </form>

      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center justify-between">
          {error}
          <button onClick={() => setError('')}><X className="w-4 h-4" /></button>
        </div>
      )}

      {backfillResult && (
        <div className="text-sm text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-xl px-4 py-3 flex items-center justify-between">
          <span>{backfillResult}</span>
          <button onClick={() => setBackfillResult('')}><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* Totals */}
      {report && (
        <div className="grid grid-cols-2 sm:grid-cols-7 gap-3">
          <Card label="Gross sales" value={formatMoney(report.totals.gross_sales)} />
          <Card label="Exempt" value={formatMoney(report.totals.exempt_sales)} />
          <Card label="Taxable" value={formatMoney(report.totals.taxable_sales)} />
          <Card label="State tax" value={formatMoney(report.totals.state_tax)} />
          <Card label="Local tax" value={formatMoney(report.totals.local_tax)} />
          <Card label="Use tax" value={formatMoney(report.totals.total_use_tax)} />
          <Card
            label="Total remit"
            value={formatMoney(report.totals.total_tax_owed + report.totals.total_use_tax)}
            highlight
          />
        </div>
      )}

      {/* Calibration banner — show variance against NetSuite's authoritative report */}
      {report && <CalibrationBanner report={report} onEdit={() => setCalibOpen(true)} onCleared={fetchReport} />}

      {/* Calibration modal */}
      {report && calibOpen && (
        <CalibrationModal
          report={report}
          onClose={() => setCalibOpen(false)}
          onSaved={() => { setCalibOpen(false); fetchReport(); }}
        />
      )}

      {/* Unmapped invoices warning */}
      {report && report.unmapped.invoice_count > 0 && (
        <div className="flex items-start gap-3 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-sm">
          <AlertTriangle className="w-5 h-5 text-amber-600 mt-0.5" />
          <div>
            <div className="font-semibold text-amber-900">
              {report.unmapped.invoice_count} invoice(s) with no jurisdiction — {formatMoney(report.unmapped.gross_sales)} gross, {formatMoney(report.unmapped.tax_collected)} tax collected
            </div>
            <div className="text-amber-800 mt-0.5">
              These are not included in the jurisdiction rows below. Their ship-to ZIP was not in <code>shipping_zones</code>, or no <code>tax_code</code> matched. Resolve before filing.
            </div>
          </div>
        </div>
      )}

      {/* Jurisdiction table */}
      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-16 text-center text-gray-400 flex flex-col items-center gap-3">
            <RefreshCw className="w-6 h-6 animate-spin" />
            <span className="text-sm">Running report…</span>
          </div>
        ) : !report || report.jurisdictions.length === 0 ? (
          <div className="p-16 text-center text-gray-400">
            <Calculator className="w-10 h-10 mx-auto mb-3 opacity-40" />
            <p className="font-medium">No taxable sales in this period</p>
            <p className="text-sm mt-1">Pick a different range or post some invoices with a valid ship-to ZIP.</p>
          </div>
        ) : (
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Jurisdiction</th>
                <th className="px-4 py-3 text-left font-semibold">Code</th>
                <th className="px-4 py-3 text-right font-semibold">State rate</th>
                <th className="px-4 py-3 text-right font-semibold">Local rate</th>
                <th className="px-4 py-3 text-right font-semibold">Gross</th>
                <th className="px-4 py-3 text-right font-semibold">Taxable</th>
                <th className="px-4 py-3 text-right font-semibold">State tax</th>
                <th className="px-4 py-3 text-right font-semibold">Local tax</th>
                <th className="px-4 py-3 text-right font-semibold">Total</th>
                <th className="px-4 py-3 text-right font-semibold"># Inv</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {report.jurisdictions.map((j) => (
                <tr key={j.tax_code_id ?? j.jurisdiction_name} className="hover:bg-gray-50/50">
                  <td className="px-4 py-3 font-medium text-gray-900">{j.jurisdiction_name}</td>
                  <td className="px-4 py-3 text-xs font-mono text-gray-500">{j.jurisdiction_code ?? '—'}</td>
                  <td className="px-4 py-3 text-right text-xs font-mono text-gray-600">{formatPct(j.state_rate)}</td>
                  <td className="px-4 py-3 text-right text-xs font-mono text-gray-600">{formatPct(j.local_rate)}</td>
                  <td className="px-4 py-3 text-right font-mono text-gray-700">{formatMoney(j.gross_sales)}</td>
                  <td className="px-4 py-3 text-right font-mono text-gray-900">{formatMoney(j.taxable_sales)}</td>
                  <td className="px-4 py-3 text-right font-mono text-gray-700">{formatMoney(j.state_tax)}</td>
                  <td className="px-4 py-3 text-right font-mono text-gray-700">{formatMoney(j.local_tax)}</td>
                  <td className="px-4 py-3 text-right font-mono font-semibold text-emerald-700">{formatMoney(j.total_tax)}</td>
                  <td className="px-4 py-3 text-right text-xs text-gray-500">{j.invoice_count}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-gray-50 border-t-2 border-gray-200">
              <tr>
                <td className="px-4 py-3 font-bold text-gray-900" colSpan={4}>TOTAL</td>
                <td className="px-4 py-3 text-right font-mono font-bold text-gray-900">{formatMoney(report.totals.gross_sales)}</td>
                <td className="px-4 py-3 text-right font-mono font-bold text-gray-900">{formatMoney(report.totals.taxable_sales)}</td>
                <td className="px-4 py-3 text-right font-mono font-bold text-gray-900">{formatMoney(report.totals.state_tax)}</td>
                <td className="px-4 py-3 text-right font-mono font-bold text-gray-900">{formatMoney(report.totals.local_tax)}</td>
                <td className="px-4 py-3 text-right font-mono font-bold text-emerald-700">{formatMoney(report.totals.total_tax_owed)}</td>
                <td className="px-4 py-3 text-right text-xs text-gray-500">{report.totals.invoice_count}</td>
              </tr>
            </tfoot>
          </table>
        )}
      </div>

      {/* Use tax — self-assessed accruals that roll into the same ST-3 */}
      {report && (
        <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-100 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-gray-900">Use Tax Accruals</h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Tax owed on items we <em>purchased</em> (import-use, inventory withdrawals, differential). Added to Part A Line 5 on the ST-3.
              </p>
            </div>
            <a
              href="/admin/use-tax"
              className="text-xs text-emerald-700 hover:underline"
            >
              Manage accruals →
            </a>
          </div>
          {report.use_tax.length === 0 ? (
            <div className="px-4 py-6 text-sm text-gray-400 text-center">
              No use-tax accruals for this period.
            </div>
          ) : (
            <table className="min-w-full text-sm">
              <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
                <tr>
                  <th className="px-4 py-2 text-left font-semibold">Jurisdiction</th>
                  <th className="px-4 py-2 text-left font-semibold">Reason</th>
                  <th className="px-4 py-2 text-left font-semibold">Location STN</th>
                  <th className="px-4 py-2 text-right font-semibold">Base</th>
                  <th className="px-4 py-2 text-right font-semibold">Rate</th>
                  <th className="px-4 py-2 text-right font-semibold">Tax</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {report.use_tax.map((u, i) => (
                  <tr key={`${u.jurisdiction_code}-${u.reason_code}-${i}`}>
                    <td className="px-4 py-2 font-mono text-xs text-gray-700">{u.jurisdiction_code}</td>
                    <td className="px-4 py-2 text-gray-700">
                      <span className="font-mono text-xs text-gray-500 mr-2">{u.reason_code}</span>
                      {USE_TAX_REASONS[u.reason_code]}
                    </td>
                    <td className="px-4 py-2 text-xs text-gray-500 font-mono">{u.location_stn ?? '—'}</td>
                    <td className="px-4 py-2 text-right font-mono text-gray-700">{formatMoney(u.taxable_base)}</td>
                    <td className="px-4 py-2 text-right font-mono text-xs text-gray-500">{formatPct(u.tax_rate)}</td>
                    <td className="px-4 py-2 text-right font-mono font-semibold text-amber-700">{formatMoney(u.tax_amount)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-gray-50 border-t-2 border-gray-200">
                <tr>
                  <td className="px-4 py-2 font-bold text-gray-900" colSpan={5}>TOTAL USE TAX</td>
                  <td className="px-4 py-2 text-right font-mono font-bold text-amber-700">{formatMoney(report.totals.total_use_tax)}</td>
                </tr>
              </tfoot>
            </table>
          )}
        </div>
      )}
    </div>
  );
}

function Card({ label, value, highlight = false }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className={`bg-white border rounded-2xl p-4 ${highlight ? 'border-emerald-300 bg-emerald-50' : 'border-gray-200'}`}>
      <div className="text-xs text-gray-500 uppercase tracking-wide">{label}</div>
      <div className={`text-lg font-bold mt-1 ${highlight ? 'text-emerald-700' : 'text-gray-900'}`}>{value}</div>
    </div>
  );
}

function CalibrationBanner({
  report,
  onEdit,
  onCleared,
}: {
  report: Report;
  onEdit: () => void;
  onCleared: () => void;
}) {
  const cal = report.calibration;

  const clearCalibration = async () => {
    if (!confirm('Remove the NetSuite calibration for this period? The ST-3 XML will revert to computed totals.')) return;
    const params = new URLSearchParams({ state: report.state, from: report.period_start, to: report.period_end });
    const res = await fetch(`/api/erp/sales-tax/calibrations?${params}`, { method: 'DELETE' });
    if (res.ok) onCleared();
  };

  if (!cal) {
    return (
      <div className="flex items-start gap-3 bg-blue-50 border border-blue-200 rounded-xl px-4 py-3 text-sm">
        <AlertTriangle className="w-5 h-5 text-blue-600 mt-0.5 shrink-0" />
        <div className="flex-1">
          <div className="font-semibold text-blue-900">Reconcile against NetSuite before filing</div>
          <div className="text-blue-800 mt-0.5">
            Our computed totals come from line-level NetSuite extracts. NetSuite&rsquo;s native Sales Tax Liability report uses internal tax-detail rollups that aren&rsquo;t exposed via SuiteQL — so the two can drift by 1&ndash;2%. Paste in NetSuite&rsquo;s authoritative numbers and the ST-3 XML will use those instead.
          </div>
        </div>
        <button
          type="button"
          onClick={onEdit}
          className="px-3 py-2 text-xs font-semibold text-blue-700 bg-blue-100 rounded-lg hover:bg-blue-200 flex items-center gap-1.5 shrink-0"
        >
          <Edit3 className="w-3.5 h-3.5" /> Enter NetSuite totals
        </button>
      </div>
    );
  }

  const hasVariance = Math.abs(cal.variance.total_sales) > 0.01 || Math.abs(cal.variance.total_tax) > 0.01;
  const fmt = (n: number) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', signDisplay: 'always' }).format(n);

  return (
    <div className="flex items-start gap-3 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 text-sm">
      <CheckCircle2 className="w-5 h-5 text-emerald-600 mt-0.5 shrink-0" />
      <div className="flex-1">
        <div className="font-semibold text-emerald-900">
          Calibrated to NetSuite ({cal.source}) &mdash; ST-3 XML will use these totals
        </div>
        <div className="text-emerald-800 mt-1 grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-1 text-xs">
          <div>
            <span className="text-emerald-700">Total Sales:</span>{' '}
            <span className="font-mono font-semibold">${cal.total_sales.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
            {hasVariance && (
              <span className="text-emerald-600 ml-1">(computed {fmt(cal.variance.total_sales)})</span>
            )}
          </div>
          <div>
            <span className="text-emerald-700">Taxable:</span>{' '}
            <span className="font-mono font-semibold">${cal.taxable_sales.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
            {hasVariance && (
              <span className="text-emerald-600 ml-1">(computed {fmt(cal.variance.taxable_sales)})</span>
            )}
          </div>
          <div>
            <span className="text-emerald-700">Exempt:</span>{' '}
            <span className="font-mono font-semibold">${cal.exempt_sales.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          </div>
          <div>
            <span className="text-emerald-700">Tax Collected:</span>{' '}
            <span className="font-mono font-semibold">${cal.total_tax.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
            {hasVariance && (
              <span className="text-emerald-600 ml-1">(computed {fmt(cal.variance.total_tax)})</span>
            )}
          </div>
        </div>
        {cal.notes && <div className="text-emerald-700 mt-1 italic text-xs">{cal.notes}</div>}
        <div className="text-emerald-600 mt-0.5 text-[11px]">
          Entered {new Date(cal.entered_at).toLocaleString()} {cal.entered_by ? `by user #${cal.entered_by}` : ''}
        </div>
      </div>
      <div className="flex gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onEdit}
          className="px-2.5 py-1.5 text-xs text-emerald-700 bg-white border border-emerald-300 rounded-lg hover:bg-emerald-100 flex items-center gap-1"
        >
          <Edit3 className="w-3.5 h-3.5" /> Edit
        </button>
        <button
          type="button"
          onClick={clearCalibration}
          className="px-2.5 py-1.5 text-xs text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 flex items-center gap-1"
        >
          <Trash2 className="w-3.5 h-3.5" /> Clear
        </button>
      </div>
    </div>
  );
}

function CalibrationModal({
  report,
  onClose,
  onSaved,
}: {
  report: Report;
  onClose: () => void;
  onSaved: () => void;
}) {
  const existing = report.calibration;
  const [totalSales, setTotalSales] = useState(
    existing ? String(existing.total_sales) : String(report.totals.gross_sales.toFixed(2))
  );
  const [exemptSales, setExemptSales] = useState(
    existing ? String(existing.exempt_sales) : String(report.totals.exempt_sales.toFixed(2))
  );
  const [taxableSales, setTaxableSales] = useState(
    existing ? String(existing.taxable_sales) : String(report.totals.taxable_sales.toFixed(2))
  );
  const [totalTax, setTotalTax] = useState(
    existing ? String(existing.total_tax) : String(report.totals.total_tax_owed.toFixed(2))
  );
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const save = async () => {
    setErr('');
    const body = {
      state: report.state,
      period_start: report.period_start,
      period_end: report.period_end,
      total_sales: Number(totalSales),
      exempt_sales: Number(exemptSales),
      taxable_sales: Number(taxableSales),
      total_tax: Number(totalTax),
      source: 'netsuite_report',
      notes: notes.trim() || undefined,
    };
    for (const f of ['total_sales','exempt_sales','taxable_sales','total_tax'] as const) {
      if (!Number.isFinite(body[f])) { setErr(`${f} must be a number`); return; }
    }
    setSaving(true);
    const res = await fetch('/api/erp/sales-tax/calibrations', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    setSaving(false);
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setErr(d.error || 'Save failed');
      return;
    }
    onSaved();
  };

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-xl max-w-lg w-full p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between mb-4">
          <div>
            <h3 className="text-lg font-bold text-gray-900">NetSuite calibration</h3>
            <p className="text-sm text-gray-500 mt-0.5">
              Paste totals from <em>Reports → Financial → Sales Tax Liability By Tax Agency</em> for {report.period_start} → {report.period_end}.
            </p>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X className="w-5 h-5" /></button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-gray-500 mb-1 uppercase tracking-wide">Total Sales</label>
            <input type="number" step="0.01" value={totalSales} onChange={(e) => setTotalSales(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm font-mono" />
            <div className="text-xs text-gray-400 mt-0.5">Computed: ${report.totals.gross_sales.toLocaleString('en-US', { minimumFractionDigits: 2 })}</div>
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1 uppercase tracking-wide">Exempt Sales</label>
            <input type="number" step="0.01" value={exemptSales} onChange={(e) => setExemptSales(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm font-mono" />
            <div className="text-xs text-gray-400 mt-0.5">Computed: ${report.totals.exempt_sales.toLocaleString('en-US', { minimumFractionDigits: 2 })}</div>
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1 uppercase tracking-wide">Taxable Sales</label>
            <input type="number" step="0.01" value={taxableSales} onChange={(e) => setTaxableSales(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm font-mono" />
            <div className="text-xs text-gray-400 mt-0.5">Computed: ${report.totals.taxable_sales.toLocaleString('en-US', { minimumFractionDigits: 2 })}</div>
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1 uppercase tracking-wide">Tax Collected</label>
            <input type="number" step="0.01" value={totalTax} onChange={(e) => setTotalTax(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm font-mono" />
            <div className="text-xs text-gray-400 mt-0.5">Computed: ${report.totals.total_tax_owed.toLocaleString('en-US', { minimumFractionDigits: 2 })}</div>
          </div>
        </div>

        <div className="mt-3">
          <label className="block text-xs text-gray-500 mb-1 uppercase tracking-wide">Notes (optional)</label>
          <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g. NetSuite report run 5/15/26"
            className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" />
        </div>

        {err && <div className="mt-3 text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{err}</div>}

        <div className="flex gap-2 justify-end mt-5">
          <button onClick={onClose} className="px-4 py-2 text-sm text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200">Cancel</button>
          <button onClick={save} disabled={saving}
            className="px-4 py-2 text-sm text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-50">
            {saving ? 'Saving…' : 'Save calibration'}
          </button>
        </div>
      </div>
    </div>
  );
}
