'use client';

import { useEffect, useState, useCallback, use } from 'react';
import Link from 'next/link';
import { ArrowLeft, Plus, Upload, FileText, DollarSign, Calendar, Coins } from 'lucide-react';

interface Loan {
  id: number;
  loan_number: string;
  borrower_id: number;
  borrower_name: string;
  principal_amount: string;
  interest_rate_annual: string;
  rate_type: string;
  amortization_type: string;
  term_months: number;
  payment_frequency: string;
  origination_date: string;
  first_payment_date: string;
  maturity_date: string;
  current_principal: string;
  total_paid_principal: string;
  total_paid_interest: string;
  status: string;
  purpose: string | null;
  funded_from_account: string | null;
  funding_reference: string | null;
  afr_rate_at_origination: string | null;
  is_below_afr: boolean;
  notes: string | null;
}

interface ScheduleRow {
  id: number;
  installment_number: number;
  due_date: string;
  scheduled_principal: string;
  scheduled_interest: string;
  scheduled_total: string;
  balance_after: string;
  status: string;
  paid_principal: string;
  paid_interest: string;
}

interface Payment {
  id: number;
  payment_date: string;
  amount: string;
  principal_applied: string;
  interest_applied: string;
  fees_applied: string;
  payment_method: string | null;
  reference: string | null;
  notes: string | null;
  reversed_at: string | null;
}

interface Doc {
  id: number;
  document_type: string;
  title: string;
  file_url: string;
  filename: string | null;
  document_date: string | null;
  created_at: string;
}

function money(n: string | number): string {
  return Number(n).toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function pct(n: string | number): string {
  return (Number(n) * 100).toFixed(3) + '%';
}

export default function LoanDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [loan, setLoan] = useState<Loan | null>(null);
  const [schedule, setSchedule] = useState<ScheduleRow[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [documents, setDocuments] = useState<Doc[]>([]);
  const [tab, setTab] = useState<'schedule' | 'payments' | 'documents'>('schedule');
  const [showPay, setShowPay] = useState(false);
  const [showDoc, setShowDoc] = useState(false);

  const load = useCallback(async () => {
    const [l, s, p, d] = await Promise.all([
      fetch(`/api/andco/loans/${id}`).then(r => r.ok ? r.json() : null),
      fetch(`/api/andco/loans/${id}/schedule`).then(r => r.ok ? r.json() : null),
      fetch(`/api/andco/loans/${id}/payments`).then(r => r.ok ? r.json() : null),
      fetch(`/api/andco/loans/${id}/documents`).then(r => r.ok ? r.json() : null),
    ]);
    if (l?.loan) setLoan(l.loan);
    if (s?.schedule) setSchedule(s.schedule);
    if (p?.payments) setPayments(p.payments);
    if (d?.documents) setDocuments(d.documents);
  }, [id]);

  useEffect(() => { load(); }, [load]);

  if (!loan) return <div className="p-6 text-gray-500">Loading…</div>;

  return (
    <div className="space-y-6">
      <Link href="/andco/loans" className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-900">
        <ArrowLeft className="w-4 h-4" /> Back to loans
      </Link>

      <div className="flex items-start justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Coins className="w-5 h-5 text-emerald-600" />
            <h1 className="text-2xl font-semibold text-gray-900">{loan.loan_number}</h1>
            <span className="px-2 py-0.5 rounded text-xs font-medium bg-gray-100 text-gray-600 uppercase">{loan.status}</span>
          </div>
          <p className="text-sm text-gray-500 mt-1">{loan.borrower_name}</p>
        </div>
      </div>

      {/* Summary metrics */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <SummaryCard label="Principal" value={money(loan.principal_amount)} sub={`@ ${pct(loan.interest_rate_annual)}`} />
        <SummaryCard label="Outstanding" value={money(loan.current_principal)} sub={`${loan.amortization_type.replace(/_/g, ' ')} · ${loan.payment_frequency}`} />
        <SummaryCard label="Interest collected" value={money(loan.total_paid_interest)} sub={`${money(loan.total_paid_principal)} principal paid`} />
        <SummaryCard label="Maturity" value={loan.maturity_date} sub={`Originated ${loan.origination_date}`} />
      </div>

      {loan.is_below_afr && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-800">
          ⚠️ This loan's rate ({pct(loan.interest_rate_annual)}) is <strong>below</strong> the AFR at origination ({pct(loan.afr_rate_at_origination ?? '0')}). The IRS may impute interest.
        </div>
      )}

      {(loan.purpose || loan.notes || loan.funded_from_account) && (
        <div className="bg-white border border-gray-200 rounded-xl p-4 text-sm space-y-1">
          {loan.purpose && <p><span className="text-gray-500">Purpose:</span> {loan.purpose}</p>}
          {loan.funded_from_account && <p><span className="text-gray-500">Funded from:</span> {loan.funded_from_account} {loan.funding_reference && <span className="text-gray-400">({loan.funding_reference})</span>}</p>}
          {loan.notes && <p><span className="text-gray-500">Notes:</span> {loan.notes}</p>}
        </div>
      )}

      {/* Tabs */}
      <div className="border-b border-gray-200 flex gap-1">
        {([
          ['schedule', 'Schedule', Calendar],
          ['payments', 'Payments', DollarSign],
          ['documents', 'Documents', FileText],
        ] as const).map(([key, label, Icon]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`flex items-center gap-2 px-4 py-2 text-sm font-medium border-b-2 -mb-px ${
              tab === key ? 'border-emerald-600 text-emerald-700' : 'border-transparent text-gray-500 hover:text-gray-900'
            }`}
          >
            <Icon className="w-4 h-4" /> {label}
          </button>
        ))}
      </div>

      {tab === 'schedule' && (
        <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="text-left px-4 py-2">#</th>
                <th className="text-left px-4 py-2">Due</th>
                <th className="text-right px-4 py-2">Principal</th>
                <th className="text-right px-4 py-2">Interest</th>
                <th className="text-right px-4 py-2">Total</th>
                <th className="text-right px-4 py-2">Balance</th>
                <th className="text-left px-4 py-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {schedule.map(r => (
                <tr key={r.id} className="border-t border-gray-100">
                  <td className="px-4 py-2 text-gray-500">{r.installment_number}</td>
                  <td className="px-4 py-2">{r.due_date}</td>
                  <td className="px-4 py-2 text-right">{money(r.scheduled_principal)}</td>
                  <td className="px-4 py-2 text-right">{money(r.scheduled_interest)}</td>
                  <td className="px-4 py-2 text-right font-medium">{money(r.scheduled_total)}</td>
                  <td className="px-4 py-2 text-right text-gray-500">{money(r.balance_after)}</td>
                  <td className="px-4 py-2">
                    <span className={`px-2 py-0.5 rounded text-xs ${
                      r.status === 'paid' ? 'bg-emerald-50 text-emerald-700' :
                      r.status === 'partial' ? 'bg-blue-50 text-blue-700' :
                      r.status === 'late' ? 'bg-red-50 text-red-700' : 'bg-gray-100 text-gray-600'
                    }`}>{r.status}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'payments' && (
        <div className="space-y-3">
          <div className="flex justify-end">
            <button onClick={() => setShowPay(true)}
              className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700">
              <Plus className="w-4 h-4" /> Record payment
            </button>
          </div>
          <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
            {payments.length === 0 ? (
              <div className="p-10 text-center text-sm text-gray-500">No payments recorded yet.</div>
            ) : (
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                  <tr>
                    <th className="text-left px-4 py-2">Date</th>
                    <th className="text-right px-4 py-2">Amount</th>
                    <th className="text-right px-4 py-2">Principal</th>
                    <th className="text-right px-4 py-2">Interest</th>
                    <th className="text-left px-4 py-2">Method</th>
                    <th className="text-left px-4 py-2">Reference</th>
                  </tr>
                </thead>
                <tbody>
                  {payments.map(p => (
                    <tr key={p.id} className={`border-t border-gray-100 ${p.reversed_at ? 'line-through text-gray-400' : ''}`}>
                      <td className="px-4 py-2">{p.payment_date}</td>
                      <td className="px-4 py-2 text-right font-medium">{money(p.amount)}</td>
                      <td className="px-4 py-2 text-right">{money(p.principal_applied)}</td>
                      <td className="px-4 py-2 text-right">{money(p.interest_applied)}</td>
                      <td className="px-4 py-2 text-gray-600">{p.payment_method ?? '—'}</td>
                      <td className="px-4 py-2 text-gray-600">{p.reference ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {tab === 'documents' && (
        <div className="space-y-3">
          <div className="flex justify-end">
            <button onClick={() => setShowDoc(true)}
              className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700">
              <Upload className="w-4 h-4" /> Add document
            </button>
          </div>
          <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
            {documents.length === 0 ? (
              <div className="p-10 text-center text-sm text-gray-500">No documents attached yet.</div>
            ) : (
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                  <tr>
                    <th className="text-left px-4 py-2">Type</th>
                    <th className="text-left px-4 py-2">Title</th>
                    <th className="text-left px-4 py-2">Date</th>
                    <th className="text-left px-4 py-2">File</th>
                  </tr>
                </thead>
                <tbody>
                  {documents.map(d => (
                    <tr key={d.id} className="border-t border-gray-100">
                      <td className="px-4 py-2 text-gray-600 capitalize">{d.document_type.replace(/_/g, ' ')}</td>
                      <td className="px-4 py-2 font-medium">{d.title}</td>
                      <td className="px-4 py-2 text-gray-500">{d.document_date ?? '—'}</td>
                      <td className="px-4 py-2">
                        <a href={d.file_url} target="_blank" rel="noopener noreferrer" className="text-cls-blue hover:underline">
                          {d.filename ?? 'Open'}
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {showPay && <PaymentModal loanId={id} onClose={() => setShowPay(false)} onSaved={load} />}
      {showDoc && <DocumentModal loanId={id} onClose={() => setShowDoc(false)} onSaved={load} />}
    </div>
  );
}

function SummaryCard({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="bg-white border border-gray-200 rounded-xl p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">{label}</p>
      <p className="text-xl font-semibold text-gray-900 mt-1">{value}</p>
      <p className="text-xs text-gray-500 mt-0.5">{sub}</p>
    </div>
  );
}

function PaymentModal({ loanId, onClose, onSaved }: { loanId: string; onClose: () => void; onSaved: () => void }) {
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [form, setForm] = useState({
    payment_date: new Date().toISOString().slice(0, 10),
    amount: '',
    principal_applied: '',
    interest_applied: '',
    fees_applied: '',
    payment_method: 'ach',
    reference: '',
    deposited_to_account: '',
    notes: '',
    auto_apply: true,
  });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setErr(null);
    try {
      const body: Record<string, unknown> = {
        payment_date: form.payment_date,
        amount: Number(form.amount),
      };
      if (!form.auto_apply) {
        body.principal_applied = Number(form.principal_applied || 0);
        body.interest_applied = Number(form.interest_applied || 0);
      }
      if (form.fees_applied) body.fees_applied = Number(form.fees_applied);
      if (form.payment_method) body.payment_method = form.payment_method;
      if (form.reference) body.reference = form.reference;
      if (form.deposited_to_account) body.deposited_to_account = form.deposited_to_account;
      if (form.notes) body.notes = form.notes;

      const res = await fetch(`/api/andco/loans/${loanId}/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed');
      onSaved();
      onClose();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Error');
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <form onSubmit={submit} className="bg-white rounded-xl max-w-lg w-full p-6 space-y-4">
        <h2 className="text-lg font-semibold">Record payment</h2>
        {err && <div className="bg-red-50 border border-red-200 rounded px-3 py-2 text-sm text-red-700">{err}</div>}
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="block text-xs font-medium text-gray-700 mb-1">Payment date *</span>
            <input type="date" required value={form.payment_date}
              onChange={e => setForm({ ...form, payment_date: e.target.value })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
          </label>
          <label className="block">
            <span className="block text-xs font-medium text-gray-700 mb-1">Amount ($) *</span>
            <input type="number" step="0.01" required value={form.amount}
              onChange={e => setForm({ ...form, amount: e.target.value })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
          </label>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.auto_apply}
            onChange={e => setForm({ ...form, auto_apply: e.target.checked })} />
          Auto-apply against next unpaid installment (interest first)
        </label>
        {!form.auto_apply && (
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="block text-xs font-medium text-gray-700 mb-1">Principal applied</span>
              <input type="number" step="0.01" value={form.principal_applied}
                onChange={e => setForm({ ...form, principal_applied: e.target.value })}
                className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
            </label>
            <label className="block">
              <span className="block text-xs font-medium text-gray-700 mb-1">Interest applied</span>
              <input type="number" step="0.01" value={form.interest_applied}
                onChange={e => setForm({ ...form, interest_applied: e.target.value })}
                className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
            </label>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="block text-xs font-medium text-gray-700 mb-1">Method</span>
            <select value={form.payment_method}
              onChange={e => setForm({ ...form, payment_method: e.target.value })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm">
              <option value="ach">ACH</option>
              <option value="wire">Wire</option>
              <option value="check">Check</option>
              <option value="cash">Cash</option>
              <option value="journal">Journal</option>
            </select>
          </label>
          <label className="block">
            <span className="block text-xs font-medium text-gray-700 mb-1">Reference</span>
            <input value={form.reference}
              onChange={e => setForm({ ...form, reference: e.target.value })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
          </label>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded border border-gray-300 text-sm text-gray-700 hover:bg-gray-50">Cancel</button>
          <button type="submit" disabled={saving} className="px-4 py-2 rounded bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 disabled:opacity-50">
            {saving ? 'Saving…' : 'Record payment'}
          </button>
        </div>
      </form>
    </div>
  );
}

function DocumentModal({ loanId, onClose, onSaved }: { loanId: string; onClose: () => void; onSaved: () => void }) {
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [form, setForm] = useState({
    document_type: 'promissory_note',
    title: '',
    description: '',
    file_url: '',
    filename: '',
    document_date: '',
  });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setErr(null);
    try {
      const res = await fetch(`/api/andco/loans/${loanId}/documents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed');
      onSaved();
      onClose();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Error');
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <form onSubmit={submit} className="bg-white rounded-xl max-w-lg w-full p-6 space-y-4">
        <h2 className="text-lg font-semibold">Add document</h2>
        {err && <div className="bg-red-50 border border-red-200 rounded px-3 py-2 text-sm text-red-700">{err}</div>}
        <label className="block">
          <span className="block text-xs font-medium text-gray-700 mb-1">Type</span>
          <select value={form.document_type}
            onChange={e => setForm({ ...form, document_type: e.target.value })}
            className="w-full border border-gray-300 rounded px-3 py-2 text-sm">
            <option value="promissory_note">Promissory note</option>
            <option value="loan_agreement">Loan agreement</option>
            <option value="amendment">Amendment</option>
            <option value="wire_confirmation">Wire confirmation</option>
            <option value="receipt">Receipt</option>
            <option value="statement">Statement</option>
            <option value="tax_form">Tax form</option>
            <option value="other">Other</option>
          </select>
        </label>
        <label className="block">
          <span className="block text-xs font-medium text-gray-700 mb-1">Title *</span>
          <input required value={form.title}
            onChange={e => setForm({ ...form, title: e.target.value })}
            className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
        </label>
        <label className="block">
          <span className="block text-xs font-medium text-gray-700 mb-1">File URL * (Dropbox / Drive / S3 link)</span>
          <input required value={form.file_url}
            onChange={e => setForm({ ...form, file_url: e.target.value })}
            placeholder="https://..."
            className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="block text-xs font-medium text-gray-700 mb-1">Filename</span>
            <input value={form.filename}
              onChange={e => setForm({ ...form, filename: e.target.value })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
          </label>
          <label className="block">
            <span className="block text-xs font-medium text-gray-700 mb-1">Document date</span>
            <input type="date" value={form.document_date}
              onChange={e => setForm({ ...form, document_date: e.target.value })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
          </label>
        </div>
        <label className="block">
          <span className="block text-xs font-medium text-gray-700 mb-1">Description</span>
          <textarea value={form.description}
            onChange={e => setForm({ ...form, description: e.target.value })}
            rows={2}
            className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
        </label>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded border border-gray-300 text-sm text-gray-700 hover:bg-gray-50">Cancel</button>
          <button type="submit" disabled={saving} className="px-4 py-2 rounded bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 disabled:opacity-50">
            {saving ? 'Saving…' : 'Add'}
          </button>
        </div>
      </form>
    </div>
  );
}
