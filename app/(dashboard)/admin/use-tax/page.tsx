'use client';

// Use Tax Accruals — record self-assessed use tax so it rolls into the ST-3.
//
// Four reason codes (GA DOR):
//   01  GA Use (local only)       — bought tax-paid in GA, used in higher-rate county
//   02  Withdrawal from inventory — pulled inventory for own use
//   03  Import-Use (state only)   — bought out-of-state; jurisdiction MUST be 000
//   04  Import-Use (local only)   — local portion of import-use, with use-jurisdiction code

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Trash2, RefreshCw, Plus, AlertTriangle, X } from 'lucide-react';

interface UseTaxRow {
  id: number;
  accrual_date: string;
  state: string;
  jurisdiction_code: string;
  reason_code: '01' | '02' | '03' | '04';
  location_id: number | null;
  location_stn: string | null;
  taxable_base: number;
  tax_rate: number;
  tax_amount: number;
  source_type: string | null;
  description: string | null;
  filing_period_id: number | null;
  created_at: string;
}

const REASONS: Record<UseTaxRow['reason_code'], string> = {
  '01': 'GA Use (local differential)',
  '02': 'Withdrawal from inventory',
  '03': 'Import-Use (state only)',
  '04': 'Import-Use (local only)',
};

const formatMoney = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n));

function firstOfCurrentMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export default function UseTaxPage() {
  const defaults = useMemo(() => ({ from: firstOfCurrentMonth(), to: todayIso() }), []);
  const [state, setState] = useState('GA');
  const [from, setFrom] = useState(defaults.from);
  const [to, setTo] = useState(defaults.to);
  const [rows, setRows] = useState<UseTaxRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [unfiledOnly, setUnfiledOnly] = useState(true);

  // New-entry form
  const [form, setForm] = useState({
    accrual_date: todayIso(),
    jurisdiction_code: '000',
    reason_code: '03' as UseTaxRow['reason_code'],
    taxable_base: '',
    tax_rate: '0.04',
    tax_amount: '',
    description: '',
  });
  const [saving, setSaving] = useState(false);

  const fetchRows = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const p = new URLSearchParams({ state, from, to, unfiled: String(unfiledOnly) });
      const res = await fetch(`/api/erp/sales-tax/use-tax?${p}`);
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'Failed to load accruals');
        setRows([]);
      } else {
        setRows(data.accruals);
      }
    } catch {
      setError('Network error');
    }
    setLoading(false);
  }, [state, from, to, unfiledOnly]);

  useEffect(() => {
    fetchRows();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-compute tax_amount if base + rate are set and amount is blank
  useEffect(() => {
    const base = parseFloat(form.taxable_base);
    const rate = parseFloat(form.tax_rate);
    if (Number.isFinite(base) && Number.isFinite(rate) && !form.tax_amount) {
      setForm((f) => ({ ...f, tax_amount: (base * rate).toFixed(2) }));
    }
  }, [form.taxable_base, form.tax_rate, form.tax_amount]);

  const save = async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      const body = {
        accrual_date: form.accrual_date,
        state,
        jurisdiction_code: form.jurisdiction_code.toUpperCase(),
        reason_code: form.reason_code,
        taxable_base: parseFloat(form.taxable_base),
        tax_rate: parseFloat(form.tax_rate),
        tax_amount: parseFloat(form.tax_amount),
        description: form.description || null,
      };
      const res = await fetch('/api/erp/sales-tax/use-tax', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'Save failed');
      } else {
        setForm({
          accrual_date: todayIso(),
          jurisdiction_code: '000',
          reason_code: '03',
          taxable_base: '',
          tax_rate: '0.04',
          tax_amount: '',
          description: '',
        });
        fetchRows();
      }
    } catch {
      setError('Network error');
    }
    setSaving(false);
  };

  const remove = async (id: number) => {
    if (!confirm('Delete this accrual? This cannot be undone.')) return;
    setError('');
    try {
      const res = await fetch(`/api/erp/sales-tax/use-tax?id=${id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setError(data.error ?? 'Delete failed');
      else fetchRows();
    } catch {
      setError('Network error');
    }
  };

  const totalTax = rows.reduce((s, r) => s + Number(r.tax_amount), 0);

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Use Tax Accruals</h1>
        <p className="text-sm text-gray-500 mt-1">
          Self-assessed tax on items the company <em>purchased</em>. Rolls into Part A Line 5 of the ST-3.
        </p>
      </div>

      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center justify-between">
          {error}
          <button onClick={() => setError('')}><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* Filters */}
      <div className="flex gap-3 items-end bg-white border border-gray-200 rounded-2xl p-4 flex-wrap">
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
          <label className="block text-xs text-gray-500 mb-1 uppercase tracking-wide">From</label>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="px-3 py-2 border border-gray-300 rounded-lg text-sm" />
        </div>
        <div>
          <label className="block text-xs text-gray-500 mb-1 uppercase tracking-wide">To</label>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="px-3 py-2 border border-gray-300 rounded-lg text-sm" />
        </div>
        <label className="flex items-center gap-2 text-sm text-gray-700 pb-2">
          <input type="checkbox" checked={unfiledOnly} onChange={(e) => setUnfiledOnly(e.target.checked)} />
          Unfiled only
        </label>
        <button
          type="button"
          onClick={fetchRows}
          className="px-4 py-2 text-sm text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 flex items-center gap-2"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {/* New-entry form */}
      <div className="bg-white border border-gray-200 rounded-2xl p-4">
        <h2 className="text-sm font-semibold text-gray-900 mb-3 flex items-center gap-2">
          <Plus className="w-4 h-4 text-emerald-600" /> New accrual
        </h2>
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
          <div>
            <label className="block text-xs text-gray-500 mb-1">Date</label>
            <input type="date" value={form.accrual_date} onChange={(e) => setForm({ ...form, accrual_date: e.target.value })} className="w-full px-2 py-2 border border-gray-300 rounded text-sm" />
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Reason</label>
            <select value={form.reason_code} onChange={(e) => {
              const rc = e.target.value as UseTaxRow['reason_code'];
              setForm({ ...form, reason_code: rc, jurisdiction_code: rc === '03' ? '000' : form.jurisdiction_code });
            }} className="w-full px-2 py-2 border border-gray-300 rounded text-sm">
              {(['01','02','03','04'] as const).map((c) => (
                <option key={c} value={c}>{c} — {REASONS[c]}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Jurisdiction</label>
            <input
              type="text"
              value={form.jurisdiction_code}
              onChange={(e) => setForm({ ...form, jurisdiction_code: e.target.value.toUpperCase() })}
              disabled={form.reason_code === '03'}
              className="w-full px-2 py-2 border border-gray-300 rounded text-sm font-mono uppercase disabled:bg-gray-50 disabled:text-gray-500"
              placeholder="060A"
            />
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Taxable base</label>
            <input type="number" step="0.01" value={form.taxable_base} onChange={(e) => setForm({ ...form, taxable_base: e.target.value, tax_amount: '' })} className="w-full px-2 py-2 border border-gray-300 rounded text-sm text-right" />
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Rate (0.04)</label>
            <input type="number" step="0.00001" value={form.tax_rate} onChange={(e) => setForm({ ...form, tax_rate: e.target.value, tax_amount: '' })} className="w-full px-2 py-2 border border-gray-300 rounded text-sm text-right" />
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Tax</label>
            <input type="number" step="0.01" value={form.tax_amount} onChange={(e) => setForm({ ...form, tax_amount: e.target.value })} className="w-full px-2 py-2 border border-gray-300 rounded text-sm text-right" />
          </div>
          <div className="flex items-end">
            <button
              type="button"
              onClick={save}
              disabled={saving || !form.taxable_base || !form.tax_amount}
              className="w-full px-3 py-2 text-sm text-white bg-emerald-600 rounded hover:bg-emerald-700 disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
          <div className="col-span-full">
            <label className="block text-xs text-gray-500 mb-1">Description (optional)</label>
            <input type="text" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="w-full px-2 py-2 border border-gray-300 rounded text-sm" placeholder="e.g. 'Used 3 yards mulch from inventory for yard landscaping'" />
          </div>
        </div>
        {form.reason_code === '03' && (
          <div className="mt-3 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
            Reason 03 (Import-Use state) requires jurisdiction <code className="font-mono">000</code>. Locked.
          </div>
        )}
      </div>

      {/* Accruals table */}
      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-12 text-center text-gray-400"><RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2" /> Loading…</div>
        ) : rows.length === 0 ? (
          <div className="p-12 text-center text-gray-400">No accruals in this range.</div>
        ) : (
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Date</th>
                <th className="px-4 py-3 text-left font-semibold">Reason</th>
                <th className="px-4 py-3 text-left font-semibold">Jurisdiction</th>
                <th className="px-4 py-3 text-right font-semibold">Base</th>
                <th className="px-4 py-3 text-right font-semibold">Rate</th>
                <th className="px-4 py-3 text-right font-semibold">Tax</th>
                <th className="px-4 py-3 text-left font-semibold">Description</th>
                <th className="px-4 py-3 text-left font-semibold">Filed</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-2 font-mono text-xs text-gray-700">{r.accrual_date}</td>
                  <td className="px-4 py-2 text-gray-700"><span className="font-mono text-xs text-gray-500 mr-2">{r.reason_code}</span>{REASONS[r.reason_code]}</td>
                  <td className="px-4 py-2 font-mono text-xs">{r.jurisdiction_code}</td>
                  <td className="px-4 py-2 text-right font-mono">{formatMoney(r.taxable_base)}</td>
                  <td className="px-4 py-2 text-right font-mono text-xs text-gray-500">{(Number(r.tax_rate) * 100).toFixed(3)}%</td>
                  <td className="px-4 py-2 text-right font-mono font-semibold text-amber-700">{formatMoney(r.tax_amount)}</td>
                  <td className="px-4 py-2 text-xs text-gray-600 max-w-xs truncate" title={r.description ?? ''}>{r.description ?? '—'}</td>
                  <td className="px-4 py-2 text-xs">
                    {r.filing_period_id
                      ? <span className="text-gray-500">#{r.filing_period_id}</span>
                      : <span className="text-emerald-700">unfiled</span>}
                  </td>
                  <td className="px-4 py-2 text-right">
                    {!r.filing_period_id && (
                      <button
                        onClick={() => remove(r.id)}
                        className="p-1 text-gray-400 hover:text-red-600"
                        title="Delete"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-gray-50 border-t-2 border-gray-200">
              <tr>
                <td colSpan={5} className="px-4 py-2 font-bold text-gray-900 text-right">TOTAL</td>
                <td className="px-4 py-2 text-right font-mono font-bold text-amber-700">{formatMoney(totalTax)}</td>
                <td colSpan={3}></td>
              </tr>
            </tfoot>
          </table>
        )}
      </div>
    </div>
  );
}
