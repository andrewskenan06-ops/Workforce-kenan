'use client';

// Sales Tax Management — ledger, payments, adjustments, payment plans.
// The operational workbench for running the sales tax process end-to-end.

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  RefreshCw, Plus, Trash2, X, AlertTriangle,
  DollarSign, Scale, BookOpen, CreditCard, ExternalLink,
} from 'lucide-react';

type Tab = 'ledger' | 'payments' | 'adjustments' | 'plans';

const formatMoney = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n));

function firstOfYear(): string { return `${new Date().getFullYear()}-01-01`; }
function todayIso(): string { return new Date().toISOString().slice(0, 10); }

interface LedgerRow {
  date: string; type: string; description: string; ref_id: number | null;
  delta: number; balance: number;
}
interface Ledger {
  state: string; period_start: string; period_end: string;
  opening_balance: number; total_assessed: number; total_paid: number;
  total_fees_and_interest: number; closing_balance: number;
  payment_plan: {
    plan_id: number; original_balance: number; total_paid_to_date: number;
    remaining_balance: number; status: string;
  } | null;
  rows: LedgerRow[];
}
interface Payment {
  id: number; payment_date: string; amount: number; payment_type: string;
  filing_period_id: number | null; payment_plan_id: number | null; method: string;
  confirmation_number: string | null; description: string | null;
  journal_entry_id: number | null;
}
interface Adjustment {
  id: number; adjustment_date: string; amount: number; adjustment_type: string;
  jurisdiction_code: string | null; reason: string; description: string | null;
  journal_entry_id: number | null;
}
interface Plan {
  id: number; plan_number: string | null; start_date: string;
  expected_end_date: string | null; original_balance: number;
  monthly_installment: number | null; status: string;
  total_paid: number; remaining_balance: number; notes: string | null;
}

export default function SalesTaxManagementPage() {
  const defaults = useMemo(() => ({ from: firstOfYear(), to: todayIso() }), []);
  const [state, setSt] = useState('GA');
  const [from, setFrom] = useState(defaults.from);
  const [to, setTo] = useState(defaults.to);
  const [tab, setTab] = useState<Tab>('ledger');
  const [error, setError] = useState('');

  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [adjustments, setAdjustments] = useState<Adjustment[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [loading, setLoading] = useState(true);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const q = new URLSearchParams({ state, from, to });
      const [l, p, a, pp] = await Promise.all([
        fetch(`/api/erp/sales-tax/ledger?${q}`).then((r) => r.json()),
        fetch(`/api/erp/sales-tax/payments?${q}`).then((r) => r.json()),
        fetch(`/api/erp/sales-tax/adjustments?${q}`).then((r) => r.json()),
        fetch(`/api/erp/sales-tax/payment-plans?state=${state}`).then((r) => r.json()),
      ]);
      if (l.error) setError(l.error);
      else setLedger(l);
      setPayments(p.payments ?? []);
      setAdjustments(a.adjustments ?? []);
      setPlans(pp.plans ?? []);
    } catch {
      setError('Network error');
    }
    setLoading(false);
  }, [state, from, to]);

  useEffect(() => { loadAll(); }, [loadAll]);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
            <div className="w-10 h-10 bg-emerald-100 rounded-xl flex items-center justify-center">
              <Scale className="w-5 h-5 text-emerald-600" />
            </div>
            Sales Tax Management
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            Running liability, payments, adjustments, and DOR payment plans — one state at a time.
          </p>
        </div>
        <div className="flex gap-2">
          <a href="/admin/sales-tax-liability" className="px-3 py-2 text-sm text-gray-700 bg-gray-100 rounded-xl hover:bg-gray-200 flex items-center gap-2">
            Liability report <ExternalLink className="w-3 h-3" />
          </a>
          <a href="/admin/sales-tax-settings" className="px-3 py-2 text-sm text-gray-700 bg-gray-100 rounded-xl hover:bg-gray-200 flex items-center gap-2">
            Settings <ExternalLink className="w-3 h-3" />
          </a>
        </div>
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
          <input type="text" maxLength={2} value={state} onChange={(e) => setSt(e.target.value.toUpperCase())}
            className="w-20 px-3 py-2 border border-gray-300 rounded-lg text-sm font-mono uppercase" />
        </div>
        <div>
          <label className="block text-xs text-gray-500 mb-1 uppercase tracking-wide">From</label>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="px-3 py-2 border border-gray-300 rounded-lg text-sm" />
        </div>
        <div>
          <label className="block text-xs text-gray-500 mb-1 uppercase tracking-wide">To</label>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="px-3 py-2 border border-gray-300 rounded-lg text-sm" />
        </div>
        <button type="button" onClick={loadAll} className="px-4 py-2 text-sm text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 flex items-center gap-2">
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {/* Summary cards */}
      {ledger && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <Card label="Opening" value={formatMoney(ledger.opening_balance)} />
          <Card label="New liability" value={formatMoney(ledger.total_assessed)} />
          <Card label="Paid" value={formatMoney(ledger.total_paid)} />
          <Card label="Fees/interest" value={formatMoney(ledger.total_fees_and_interest)} />
          <Card label="Closing" value={formatMoney(ledger.closing_balance)} highlight />
        </div>
      )}

      {ledger?.payment_plan && (
        <div className="bg-indigo-50 border border-indigo-200 rounded-2xl p-4 flex items-center justify-between">
          <div>
            <div className="text-xs text-indigo-700 uppercase tracking-wide font-semibold">Active payment plan</div>
            <div className="text-sm text-indigo-900 mt-1">
              ${ledger.payment_plan.total_paid_to_date.toLocaleString()} paid of ${ledger.payment_plan.original_balance.toLocaleString()} —
              <span className="font-bold"> ${ledger.payment_plan.remaining_balance.toLocaleString()} remaining</span>
            </div>
          </div>
          <button type="button" onClick={() => setTab('plans')} className="text-xs text-indigo-700 hover:underline">Manage plan →</button>
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-1 border-b border-gray-200">
        {([
          ['ledger',      'Ledger',       <BookOpen key="b" className="w-4 h-4" />],
          ['payments',    'Payments',     <DollarSign key="d" className="w-4 h-4" />],
          ['adjustments', 'Adjustments',  <Scale key="s" className="w-4 h-4" />],
          ['plans',       'Payment plans',<CreditCard key="c" className="w-4 h-4" />],
        ] as const).map(([k, label, icon]) => (
          <button key={k} type="button" onClick={() => setTab(k)}
            className={`px-4 py-2 text-sm flex items-center gap-2 border-b-2 -mb-px ${
              tab === k ? 'border-emerald-600 text-emerald-700 font-semibold' : 'border-transparent text-gray-600 hover:text-gray-900'}`}>
            {icon} {label}
          </button>
        ))}
      </div>

      {tab === 'ledger' && <LedgerTab ledger={ledger} loading={loading} />}
      {tab === 'payments' && (
        <PaymentsTab payments={payments} plans={plans} state={state} onChange={loadAll} setError={setError} />
      )}
      {tab === 'adjustments' && (
        <AdjustmentsTab adjustments={adjustments} state={state} onChange={loadAll} setError={setError} />
      )}
      {tab === 'plans' && (
        <PlansTab plans={plans} state={state} onChange={loadAll} setError={setError} />
      )}
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────────
// Tabs
// ────────────────────────────────────────────────────────────────────────

function LedgerTab({ ledger, loading }: { ledger: Ledger | null; loading: boolean }) {
  if (loading || !ledger) {
    return <div className="bg-white border border-gray-200 rounded-2xl p-12 text-center text-gray-400"><RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2" /> Loading…</div>;
  }
  if (ledger.rows.length === 0) {
    return <div className="bg-white border border-gray-200 rounded-2xl p-12 text-center text-gray-400">No activity in this period.</div>;
  }
  return (
    <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden">
      <table className="min-w-full text-sm">
        <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
          <tr>
            <th className="px-4 py-2 text-left">Date</th>
            <th className="px-4 py-2 text-left">Type</th>
            <th className="px-4 py-2 text-left">Description</th>
            <th className="px-4 py-2 text-right">Change</th>
            <th className="px-4 py-2 text-right">Balance</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          <tr className="bg-gray-50/50">
            <td className="px-4 py-2 font-mono text-xs">{ledger.period_start}</td>
            <td colSpan={2} className="px-4 py-2 font-semibold">Opening balance</td>
            <td className="px-4 py-2 text-right font-mono">—</td>
            <td className="px-4 py-2 text-right font-mono font-bold">{formatMoney(ledger.opening_balance)}</td>
          </tr>
          {ledger.rows.map((r, i) => (
            <tr key={i}>
              <td className="px-4 py-2 font-mono text-xs text-gray-700">{r.date}</td>
              <td className="px-4 py-2">
                <span className={`px-2 py-0.5 rounded text-xs font-mono ${typeBadgeClass(r.type)}`}>{r.type}</span>
              </td>
              <td className="px-4 py-2 text-gray-700 max-w-md truncate" title={r.description}>{r.description}</td>
              <td className={`px-4 py-2 text-right font-mono ${r.delta >= 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                {r.delta >= 0 ? '+' : ''}{formatMoney(r.delta)}
              </td>
              <td className="px-4 py-2 text-right font-mono">{formatMoney(r.balance)}</td>
            </tr>
          ))}
          <tr className="bg-gray-50 border-t-2 border-gray-200">
            <td className="px-4 py-2 font-mono text-xs">{ledger.period_end}</td>
            <td colSpan={3} className="px-4 py-2 font-bold">Closing balance</td>
            <td className="px-4 py-2 text-right font-mono font-bold text-emerald-700">{formatMoney(ledger.closing_balance)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function PaymentsTab({ payments, plans, state, onChange, setError }: {
  payments: Payment[]; plans: Plan[]; state: string; onChange: () => void; setError: (s: string) => void;
}) {
  const [form, setForm] = useState({
    payment_date: todayIso(),
    amount: '',
    payment_type: 'return' as Payment['payment_type'] | string,
    method: 'ach_debit' as Payment['method'] | string,
    confirmation_number: '',
    bank_account_last4: '',
    payment_plan_id: '' as string | '',
    description: '',
    post_to_gl: true,
  });
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const body: Record<string, unknown> = {
        state,
        payment_date: form.payment_date,
        amount: parseFloat(form.amount),
        payment_type: form.payment_type,
        method: form.method,
        confirmation_number: form.confirmation_number || undefined,
        bank_account_last4: form.bank_account_last4 || undefined,
        description: form.description || undefined,
        post_to_gl: form.post_to_gl,
      };
      if (form.payment_type === 'payment_plan' && form.payment_plan_id) body.payment_plan_id = Number(form.payment_plan_id);
      const res = await fetch('/api/erp/sales-tax/payments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json();
      if (!res.ok) setError(data.error ?? 'Save failed');
      else {
        setForm({ ...form, amount: '', confirmation_number: '', description: '' });
        onChange();
      }
    } catch {
      setError('Network error');
    }
    setSaving(false);
  };

  const remove = async (id: number) => {
    if (!confirm('Delete this payment?')) return;
    const res = await fetch(`/api/erp/sales-tax/payments?id=${id}`, { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) setError(data.error ?? 'Delete failed');
    else onChange();
  };

  return (
    <div className="space-y-4">
      {/* New payment */}
      <div className="bg-white border border-gray-200 rounded-2xl p-4">
        <h2 className="text-sm font-semibold text-gray-900 mb-3 flex items-center gap-2"><Plus className="w-4 h-4 text-emerald-600" /> New payment</h2>
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
          <div>
            <label className="block text-xs text-gray-500 mb-1">Date</label>
            <input type="date" value={form.payment_date} onChange={(e) => setForm({ ...form, payment_date: e.target.value })} className={input} />
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Type</label>
            <select value={form.payment_type} onChange={(e) => setForm({ ...form, payment_type: e.target.value })} className={input}>
              <option value="return">Return remittance</option>
              <option value="prepayment">Monthly prepayment</option>
              <option value="payment_plan">Payment plan installment</option>
              <option value="interest">Interest</option>
              <option value="late_fee">Late fee</option>
              <option value="amendment">Amendment</option>
              <option value="adjustment">Adjustment</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Amount</label>
            <input type="number" step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} className={input + ' text-right font-mono'} />
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Method</label>
            <select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })} className={input}>
              <option value="ach_debit">ACH debit (GTC)</option>
              <option value="ach_credit">ACH credit</option>
              <option value="check">Check</option>
              <option value="wire">Wire</option>
              <option value="credit_card">Credit card</option>
              <option value="other">Other</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Conf #</label>
            <input value={form.confirmation_number} onChange={(e) => setForm({ ...form, confirmation_number: e.target.value })} className={input + ' font-mono'} />
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Acct last4</label>
            <input maxLength={4} value={form.bank_account_last4} onChange={(e) => setForm({ ...form, bank_account_last4: e.target.value.replace(/\D/g, '') })} className={input + ' font-mono'} />
          </div>
          <div className="flex items-end">
            <button type="button" onClick={save} disabled={saving || !form.amount}
              className="w-full px-3 py-2 text-sm text-white bg-emerald-600 rounded hover:bg-emerald-700 disabled:opacity-50">
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
          {form.payment_type === 'payment_plan' && (
            <div>
              <label className="block text-xs text-gray-500 mb-1">Payment plan</label>
              <select value={form.payment_plan_id} onChange={(e) => setForm({ ...form, payment_plan_id: e.target.value })} className={input}>
                <option value="">Select plan…</option>
                {plans.filter(p => p.status === 'active').map((p) => (
                  <option key={p.id} value={p.id}>#{p.id} {p.plan_number ?? ''} — ${p.remaining_balance.toFixed(2)} left</option>
                ))}
              </select>
            </div>
          )}
          <div className="col-span-full">
            <label className="block text-xs text-gray-500 mb-1">Description</label>
            <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={input} placeholder="e.g. 'March 2026 ST-3 remittance — GTC conf 8421'" />
          </div>
          <label className="col-span-full flex items-center gap-2 text-xs text-gray-600">
            <input type="checkbox" checked={form.post_to_gl} onChange={(e) => setForm({ ...form, post_to_gl: e.target.checked })} />
            Post journal entry: Dr Sales Tax Payable / Cr Cash (Dr Tax Expense for interest/late fees)
          </label>
        </div>
      </div>

      {/* Payments list */}
      <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden">
        {payments.length === 0 ? (
          <div className="p-12 text-center text-gray-400">No payments in this period.</div>
        ) : (
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
              <tr>
                <th className="px-4 py-2 text-left">Date</th>
                <th className="px-4 py-2 text-left">Type</th>
                <th className="px-4 py-2 text-right">Amount</th>
                <th className="px-4 py-2 text-left">Method</th>
                <th className="px-4 py-2 text-left">Conf #</th>
                <th className="px-4 py-2 text-left">Description</th>
                <th className="px-4 py-2 text-center">JE</th>
                <th className="px-4 py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {payments.map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-2 font-mono text-xs">{p.payment_date}</td>
                  <td className="px-4 py-2"><span className={`px-2 py-0.5 rounded text-xs font-mono ${typeBadgeClass(p.payment_type)}`}>{p.payment_type}</span></td>
                  <td className="px-4 py-2 text-right font-mono font-semibold text-emerald-700">{formatMoney(p.amount)}</td>
                  <td className="px-4 py-2 text-xs text-gray-600">{p.method}</td>
                  <td className="px-4 py-2 font-mono text-xs">{p.confirmation_number ?? '—'}</td>
                  <td className="px-4 py-2 text-gray-700 max-w-xs truncate" title={p.description ?? ''}>{p.description ?? '—'}</td>
                  <td className="px-4 py-2 text-center text-xs">{p.journal_entry_id ? <span className="text-emerald-700">#{p.journal_entry_id}</span> : <span className="text-gray-400">—</span>}</td>
                  <td className="px-4 py-2 text-right">
                    {!p.journal_entry_id && (
                      <button onClick={() => remove(p.id)} className="p-1 text-gray-400 hover:text-red-600"><Trash2 className="w-4 h-4" /></button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function AdjustmentsTab({ adjustments, state, onChange, setError }: {
  adjustments: Adjustment[]; state: string; onChange: () => void; setError: (s: string) => void;
}) {
  const [form, setForm] = useState({
    adjustment_date: todayIso(),
    amount: '',
    adjustment_type: 'amendment' as string,
    jurisdiction_code: '',
    reason: '',
    description: '',
    post_to_gl: true,
  });
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const res = await fetch('/api/erp/sales-tax/adjustments', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          state, adjustment_date: form.adjustment_date,
          amount: parseFloat(form.amount),
          adjustment_type: form.adjustment_type,
          jurisdiction_code: form.jurisdiction_code || undefined,
          reason: form.reason,
          description: form.description || undefined,
          post_to_gl: form.post_to_gl,
        }),
      });
      const data = await res.json();
      if (!res.ok) setError(data.error ?? 'Save failed');
      else {
        setForm({ ...form, amount: '', jurisdiction_code: '', reason: '', description: '' });
        onChange();
      }
    } catch { setError('Network error'); }
    setSaving(false);
  };

  const remove = async (id: number) => {
    if (!confirm('Delete this adjustment?')) return;
    const res = await fetch(`/api/erp/sales-tax/adjustments?id=${id}`, { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) setError(data.error ?? 'Delete failed');
    else onChange();
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-gray-200 rounded-2xl p-4">
        <h2 className="text-sm font-semibold text-gray-900 mb-3 flex items-center gap-2"><Plus className="w-4 h-4 text-emerald-600" /> New adjustment</h2>
        <div className="flex items-start gap-2 mb-3 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-3">
          <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
          Positive amounts increase liability (we owe more). Negative amounts decrease it (credit to us).
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
          <div>
            <label className="block text-xs text-gray-500 mb-1">Date</label>
            <input type="date" value={form.adjustment_date} onChange={(e) => setForm({ ...form, adjustment_date: e.target.value })} className={input} />
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Type</label>
            <select value={form.adjustment_type} onChange={(e) => setForm({ ...form, adjustment_type: e.target.value })} className={input}>
              <option value="amendment">Amendment</option>
              <option value="rate_correction">Rate correction</option>
              <option value="reclassification">Reclassification</option>
              <option value="writeoff">Write-off</option>
              <option value="credit">Credit</option>
              <option value="other">Other</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Amount (signed)</label>
            <input type="number" step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} className={input + ' text-right font-mono'} />
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Jurisdiction</label>
            <input value={form.jurisdiction_code} onChange={(e) => setForm({ ...form, jurisdiction_code: e.target.value.toUpperCase() })} className={input + ' font-mono uppercase'} placeholder="060A" />
          </div>
          <div className="col-span-2">
            <label className="block text-xs text-gray-500 mb-1">Reason (required)</label>
            <input value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} className={input} />
          </div>
          <div className="col-span-full">
            <label className="block text-xs text-gray-500 mb-1">Description</label>
            <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={input} />
          </div>
          <label className="col-span-full flex items-center gap-2 text-xs text-gray-600">
            <input type="checkbox" checked={form.post_to_gl} onChange={(e) => setForm({ ...form, post_to_gl: e.target.checked })} />
            Post journal entry (auto-balanced)
          </label>
          <div className="col-span-full flex justify-end">
            <button type="button" onClick={save} disabled={saving || !form.amount || !form.reason}
              className="px-4 py-2 text-sm text-white bg-emerald-600 rounded-xl hover:bg-emerald-700 disabled:opacity-50">
              {saving ? 'Saving…' : 'Save adjustment'}
            </button>
          </div>
        </div>
      </div>

      <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden">
        {adjustments.length === 0 ? (
          <div className="p-12 text-center text-gray-400">No adjustments in this period.</div>
        ) : (
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
              <tr>
                <th className="px-4 py-2 text-left">Date</th>
                <th className="px-4 py-2 text-left">Type</th>
                <th className="px-4 py-2 text-left">Jurisdiction</th>
                <th className="px-4 py-2 text-right">Amount</th>
                <th className="px-4 py-2 text-left">Reason</th>
                <th className="px-4 py-2 text-center">JE</th>
                <th className="px-4 py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {adjustments.map((a) => (
                <tr key={a.id}>
                  <td className="px-4 py-2 font-mono text-xs">{a.adjustment_date}</td>
                  <td className="px-4 py-2"><span className="px-2 py-0.5 rounded bg-gray-100 text-xs font-mono">{a.adjustment_type}</span></td>
                  <td className="px-4 py-2 font-mono text-xs">{a.jurisdiction_code ?? '—'}</td>
                  <td className={`px-4 py-2 text-right font-mono ${a.amount >= 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                    {a.amount >= 0 ? '+' : ''}{formatMoney(a.amount)}
                  </td>
                  <td className="px-4 py-2 text-gray-700 max-w-md truncate" title={a.reason}>{a.reason}</td>
                  <td className="px-4 py-2 text-center text-xs">{a.journal_entry_id ? <span className="text-emerald-700">#{a.journal_entry_id}</span> : '—'}</td>
                  <td className="px-4 py-2 text-right">
                    {!a.journal_entry_id && (
                      <button onClick={() => remove(a.id)} className="p-1 text-gray-400 hover:text-red-600"><Trash2 className="w-4 h-4" /></button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function PlansTab({ plans, state, onChange, setError }: {
  plans: Plan[]; state: string; onChange: () => void; setError: (s: string) => void;
}) {
  const [form, setForm] = useState({
    start_date: todayIso(),
    original_balance: '',
    monthly_installment: '',
    expected_end_date: '',
    plan_number: '',
    source_return: '',
    notes: '',
  });
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true); setError('');
    try {
      const body: Record<string, unknown> = {
        state, start_date: form.start_date,
        original_balance: parseFloat(form.original_balance),
        monthly_installment: form.monthly_installment ? parseFloat(form.monthly_installment) : null,
        expected_end_date: form.expected_end_date || null,
        plan_number: form.plan_number || null,
        source_return: form.source_return || null,
        notes: form.notes || null,
      };
      const res = await fetch('/api/erp/sales-tax/payment-plans', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json();
      if (!res.ok) setError(data.error ?? 'Save failed');
      else { setForm({ start_date: todayIso(), original_balance: '', monthly_installment: '', expected_end_date: '', plan_number: '', source_return: '', notes: '' }); onChange(); }
    } catch { setError('Network error'); }
    setSaving(false);
  };

  const updateStatus = async (id: number, status: string) => {
    const res = await fetch(`/api/erp/sales-tax/payment-plans?id=${id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }),
    });
    const data = await res.json();
    if (!res.ok) setError(data.error ?? 'Update failed');
    else onChange();
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-gray-200 rounded-2xl p-4">
        <h2 className="text-sm font-semibold text-gray-900 mb-3 flex items-center gap-2"><Plus className="w-4 h-4 text-emerald-600" /> New payment plan</h2>
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
          <div>
            <label className="block text-xs text-gray-500 mb-1">Start date</label>
            <input type="date" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} className={input} />
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Original balance</label>
            <input type="number" step="0.01" value={form.original_balance} onChange={(e) => setForm({ ...form, original_balance: e.target.value })} className={input + ' text-right font-mono'} />
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Monthly installment</label>
            <input type="number" step="0.01" value={form.monthly_installment} onChange={(e) => setForm({ ...form, monthly_installment: e.target.value })} className={input + ' text-right font-mono'} />
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Expected end</label>
            <input type="date" value={form.expected_end_date} onChange={(e) => setForm({ ...form, expected_end_date: e.target.value })} className={input} />
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Plan # (DOR)</label>
            <input value={form.plan_number} onChange={(e) => setForm({ ...form, plan_number: e.target.value })} className={input + ' font-mono'} />
          </div>
          <div className="flex items-end">
            <button type="button" onClick={save} disabled={saving || !form.original_balance}
              className="w-full px-3 py-2 text-sm text-white bg-emerald-600 rounded hover:bg-emerald-700 disabled:opacity-50">
              {saving ? 'Saving…' : 'Save plan'}
            </button>
          </div>
          <div className="col-span-full">
            <label className="block text-xs text-gray-500 mb-1">Source / notes</label>
            <input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={input} placeholder="e.g. 'Back-tax plan for amended 2024 returns, set up 2026-01'" />
          </div>
        </div>
      </div>

      <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden">
        {plans.length === 0 ? (
          <div className="p-12 text-center text-gray-400">No payment plans.</div>
        ) : (
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
              <tr>
                <th className="px-4 py-2 text-left">Plan #</th>
                <th className="px-4 py-2 text-left">Start</th>
                <th className="px-4 py-2 text-left">End</th>
                <th className="px-4 py-2 text-right">Original</th>
                <th className="px-4 py-2 text-right">Monthly</th>
                <th className="px-4 py-2 text-right">Paid</th>
                <th className="px-4 py-2 text-right">Remaining</th>
                <th className="px-4 py-2 text-left">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {plans.map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-2 font-mono text-xs">{p.plan_number ?? `#${p.id}`}</td>
                  <td className="px-4 py-2 font-mono text-xs">{p.start_date}</td>
                  <td className="px-4 py-2 font-mono text-xs">{p.expected_end_date ?? '—'}</td>
                  <td className="px-4 py-2 text-right font-mono">{formatMoney(p.original_balance)}</td>
                  <td className="px-4 py-2 text-right font-mono">{p.monthly_installment ? formatMoney(p.monthly_installment) : '—'}</td>
                  <td className="px-4 py-2 text-right font-mono text-emerald-700">{formatMoney(p.total_paid)}</td>
                  <td className="px-4 py-2 text-right font-mono font-semibold text-amber-700">{formatMoney(p.remaining_balance)}</td>
                  <td className="px-4 py-2">
                    <select value={p.status} onChange={(e) => updateStatus(p.id, e.target.value)}
                      className="text-xs border border-gray-300 rounded px-2 py-1">
                      <option value="active">active</option>
                      <option value="completed">completed</option>
                      <option value="defaulted">defaulted</option>
                      <option value="renegotiated">renegotiated</option>
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────────
// Helpers
// ────────────────────────────────────────────────────────────────────────

const input = 'w-full px-2 py-2 border border-gray-300 rounded text-sm';

function Card({ label, value, highlight = false }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className={`bg-white border rounded-2xl p-4 ${highlight ? 'border-emerald-300 bg-emerald-50' : 'border-gray-200'}`}>
      <div className="text-xs text-gray-500 uppercase tracking-wide">{label}</div>
      <div className={`text-lg font-bold mt-1 ${highlight ? 'text-emerald-700' : 'text-gray-900'}`}>{value}</div>
    </div>
  );
}

function typeBadgeClass(t: string): string {
  if (t === 'payment' || t === 'prepayment') return 'bg-emerald-100 text-emerald-700';
  if (t === 'invoice_tax') return 'bg-blue-100 text-blue-700';
  if (t === 'use_tax') return 'bg-indigo-100 text-indigo-700';
  if (t === 'adjustment') return 'bg-amber-100 text-amber-700';
  if (t === 'fee' || t === 'interest' || t === 'late_fee') return 'bg-red-100 text-red-700';
  return 'bg-gray-100 text-gray-700';
}
