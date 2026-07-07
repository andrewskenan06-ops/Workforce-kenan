'use client';

// Sales Tax Filing Settings — the values that feed the ST-3 XML header,
// totals, and ACH payment block. Required fields are flagged inline;
// missing ones block XML generation at /api/erp/sales-tax/liability?format=xml.

import { useCallback, useEffect, useState } from 'react';
import { Save, RefreshCw, AlertTriangle, X, Settings, ExternalLink } from 'lucide-react';

interface Settings {
  stn?: string;
  name?: string;
  address1?: string;
  address2?: string;
  notification_email?: string;
  is_master?: boolean;
  is_amended?: boolean;
  pre_paid_local_sumf?: number;
  excess_tax?: number;
  total_vendors_comp?: number;
  previous_pre_paid?: number;
  current_pre_paid?: number;
  software_vendor?: string;
  software_product?: string;
  payment?: {
    routing_number?: string;
    account_number?: string;
    account_type?: 'C' | 'S';
    payment_date?: string;
  };
}

export default function SalesTaxSettingsPage() {
  const [s, setS] = useState<Settings>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/erp/sales-tax/settings');
      const data = await res.json();
      if (!res.ok) setError(data.error ?? 'Failed to load');
      else setS(data ?? {});
    } catch {
      setError('Network error');
    }
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const save = async () => {
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      const res = await fetch('/api/erp/sales-tax/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(s),
      });
      const data = await res.json();
      if (!res.ok) setError(data.error ?? 'Save failed');
      else {
        setSaved(true);
        setTimeout(() => setSaved(false), 2500);
      }
    } catch {
      setError('Network error');
    }
    setSaving(false);
  };

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((prev) => ({ ...prev, [k]: v }));
  const setNum = (k: 'pre_paid_local_sumf'|'excess_tax'|'total_vendors_comp'|'previous_pre_paid'|'current_pre_paid', v: string) => {
    const n = parseFloat(v);
    setS((prev) => ({ ...prev, [k]: Number.isFinite(n) ? n : undefined }));
  };
  const setPay = <K extends keyof NonNullable<Settings['payment']>>(k: K, v: NonNullable<Settings['payment']>[K]) =>
    setS((prev) => ({ ...prev, payment: { ...(prev.payment ?? {}), [k]: v } }));

  const missing = [
    !s.stn && 'STN',
    !s.name && 'Business name',
    !s.address1 && 'Address line 1',
    !s.notification_email && 'Notification email',
    !s.payment?.routing_number && 'Routing #',
    !s.payment?.account_number && 'Account #',
  ].filter(Boolean) as string[];

  if (loading) {
    return <div className="max-w-4xl mx-auto p-12 text-center text-gray-400"><RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2" /> Loading…</div>;
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
            <div className="w-10 h-10 bg-emerald-100 rounded-xl flex items-center justify-center">
              <Settings className="w-5 h-5 text-emerald-600" />
            </div>
            Sales Tax Filing Settings
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            These feed the ST-3 XML header + ACH payment block. Verify against your latest ST-3 filing before first automated submission.
          </p>
        </div>
        <a
          href="/admin/sales-tax-liability"
          className="text-xs text-emerald-700 hover:underline flex items-center gap-1"
        >
          Liability report <ExternalLink className="w-3 h-3" />
        </a>
      </div>

      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center justify-between">
          {error}
          <button onClick={() => setError('')}><X className="w-4 h-4" /></button>
        </div>
      )}

      {missing.length > 0 && (
        <div className="flex items-start gap-3 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-sm">
          <AlertTriangle className="w-5 h-5 text-amber-600 mt-0.5" />
          <div>
            <div className="font-semibold text-amber-900">
              Missing required fields — XML generation will be blocked: <span className="font-mono">{missing.join(', ')}</span>
            </div>
          </div>
        </div>
      )}

      {saved && (
        <div className="text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3">Saved.</div>
      )}

      {/* Identity */}
      <Section title="Filer identity">
        <Field label="Sales & Use Tax Number (STN)" required>
          <input value={s.stn ?? ''} onChange={(e) => set('stn', e.target.value)} className={input} placeholder="e.g. 123-4567890" />
        </Field>
        <Field label="Legal business name" required>
          <input value={s.name ?? ''} onChange={(e) => set('name', e.target.value)} className={input} />
        </Field>
        <Field label="Address line 1" required>
          <input value={s.address1 ?? ''} onChange={(e) => set('address1', e.target.value)} className={input} />
        </Field>
        <Field label="Address line 2">
          <input value={s.address2 ?? ''} onChange={(e) => set('address2', e.target.value)} className={input} />
        </Field>
        <Field label="Notification email" required>
          <input type="email" value={s.notification_email ?? ''} onChange={(e) => set('notification_email', e.target.value)} className={input} />
        </Field>
      </Section>

      {/* Filing flags */}
      <Section title="Filing flags">
        <label className="flex items-start gap-3">
          <input type="checkbox" checked={!!s.is_master} onChange={(e) => set('is_master', e.target.checked)} className="mt-1" />
          <div>
            <div className="text-sm font-medium text-gray-900">Master return</div>
            <div className="text-xs text-gray-500">Enable for 4+ locations. Requires per-location STNs in <code>company_locations</code>.</div>
          </div>
        </label>
        <label className="flex items-start gap-3 mt-3">
          <input type="checkbox" checked={!!s.is_amended} onChange={(e) => set('is_amended', e.target.checked)} className="mt-1" />
          <div>
            <div className="text-sm font-medium text-gray-900">Amended return</div>
            <div className="text-xs text-gray-500">Set only when refiling a previously submitted period.</div>
          </div>
        </label>
      </Section>

      {/* ACH payment */}
      <Section title="ACH payment (drafted by GTC)">
        <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-3 mb-3">
          GTC drafts this account on the PaymentDate in the XML. Funds leave this account within 1–2 business days of submission. Double-check before saving.
        </div>
        <Field label="Routing number (9 digits)" required>
          <input
            value={s.payment?.routing_number ?? ''}
            onChange={(e) => setPay('routing_number', e.target.value.replace(/\D/g, '').slice(0, 9))}
            className={input + ' font-mono'}
            placeholder="061000104"
            autoComplete="off"
          />
        </Field>
        <Field label="Account number" required>
          <input
            value={s.payment?.account_number ?? ''}
            onChange={(e) => setPay('account_number', e.target.value.replace(/\D/g, ''))}
            className={input + ' font-mono'}
            autoComplete="off"
          />
        </Field>
        <Field label="Account type">
          <select value={s.payment?.account_type ?? 'C'} onChange={(e) => setPay('account_type', e.target.value as 'C'|'S')} className={input}>
            <option value="C">Checking</option>
            <option value="S">Savings</option>
          </select>
        </Field>
        <Field label="Default payment date (fallback)">
          <input type="date" value={s.payment?.payment_date ?? ''} onChange={(e) => setPay('payment_date', e.target.value)} className={input} />
          <div className="text-xs text-gray-500 mt-1">If blank, uses the period end date on each generation.</div>
        </Field>
      </Section>

      {/* Optional Part A credits */}
      <Section title="Optional Part A credits / pre-payments">
        <div className="text-xs text-gray-500 mb-3">Leave blank if you don't carry these. Most filers don't.</div>
        {([
          ['pre_paid_local_sumf', 'Pre-paid Local Sales/Use/Mixed Fuel (Line 6)'],
          ['excess_tax', 'Excess tax collected (Line 9)'],
          ['total_vendors_comp', "Vendor's compensation (Line 10)"],
          ['previous_pre_paid', 'Previous period pre-paid (Line 11)'],
          ['current_pre_paid', 'Current period pre-paid (Line 12)'],
        ] as const).map(([key, label]) => (
          <Field key={key} label={label}>
            <input
              type="number" step="0.01"
              value={s[key] ?? ''}
              onChange={(e) => setNum(key, e.target.value)}
              className={input + ' font-mono text-right'}
            />
          </Field>
        ))}
      </Section>

      <div className="sticky bottom-4 flex justify-end">
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="px-5 py-2.5 text-sm text-white bg-emerald-600 rounded-xl hover:bg-emerald-700 disabled:opacity-50 flex items-center gap-2 shadow-lg"
        >
          <Save className={`w-4 h-4 ${saving ? 'animate-pulse' : ''}`} />
          {saving ? 'Saving…' : 'Save settings'}
        </button>
      </div>
    </div>
  );
}

const input = 'w-full px-3 py-2 border border-gray-300 rounded-lg text-sm';

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="bg-white border border-gray-200 rounded-2xl p-5 space-y-4">
      <h2 className="text-sm font-semibold text-gray-900">{title}</h2>
      <div className="space-y-3">{children}</div>
    </div>
  );
}

function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs text-gray-600 mb-1">
        {label}{required && <span className="text-red-500 ml-0.5">*</span>}
      </label>
      {children}
    </div>
  );
}
