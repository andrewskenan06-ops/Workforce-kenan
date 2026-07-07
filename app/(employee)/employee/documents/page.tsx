'use client';

import { useState, useEffect } from 'react';
import {
  FileText, Download, CheckCircle, Loader2, FolderOpen,
  Landmark, ClipboardCheck, X, ShieldCheck,
} from 'lucide-react';
import { cn } from '@/lib/utils';

interface Document {
  id: number;
  title: string;
  category: string;
  description: string | null;
  file_url: string;
  file_name: string | null;
  visible_to_employees: boolean;
  requires_ack: boolean;
  acknowledged: boolean;
  version: number;
  created_at: string;
}

interface PayrollSubmission {
  id: number;
  form_type: 'w4' | 'direct_deposit';
  status: 'pending' | 'applied' | 'rejected';
  data_summary: Record<string, unknown>;
  submitted_at: string;
  reviewed_at: string | null;
  reviewer_notes: string | null;
}

const categoryLabels: Record<string, string> = {
  policy: 'Company Policies',
  handbook: 'Employee Handbook',
  offer_letter: 'Offer Letters',
  tax_form: 'Tax Forms',
  other: 'Other',
};

export default function DocumentsPage() {
  const [documents, setDocuments] = useState<Document[]>([]);
  const [submissions, setSubmissions] = useState<PayrollSubmission[]>([]);
  const [loading, setLoading] = useState(true);
  const [openForm, setOpenForm] = useState<'w4' | 'direct_deposit' | null>(null);

  async function refresh() {
    const [docsRes, subsRes] = await Promise.all([
      fetch('/api/workforce/documents').then((r) => r.ok ? r.json() : { documents: [] }).catch(() => ({ documents: [] })),
      fetch('/api/workforce/payroll-submissions').then((r) => r.ok ? r.json() : { submissions: [] }).catch(() => ({ submissions: [] })),
    ]);
    setDocuments(docsRes.documents ?? []);
    setSubmissions(subsRes.submissions ?? []);
    setLoading(false);
  }

  useEffect(() => { refresh(); }, []);

  if (loading) {
    return <div className="flex items-center justify-center py-20"><Loader2 className="w-6 h-6 animate-spin text-teal-600" /></div>;
  }

  const w4 = submissions.find((s) => s.form_type === 'w4') ?? null;
  const dd = submissions.find((s) => s.form_type === 'direct_deposit') ?? null;

  const grouped = documents.reduce((acc, doc) => {
    const cat = doc.category || 'other';
    if (!acc[cat]) acc[cat] = [];
    acc[cat].push(doc);
    return acc;
  }, {} as Record<string, Document[]>);

  const needsAck = documents.filter((d) => d.requires_ack && !d.acknowledged);

  return (
    <div className="space-y-4 pb-20 lg:pb-0">
      <h1 className="text-lg font-bold text-gray-900">Documents</h1>

      {needsAck.length > 0 && (
        <div className="bg-amber-50 border-2 border-amber-300 rounded-xl p-4">
          <p className="font-semibold text-sm text-amber-800">
            {needsAck.length} document(s) require your acknowledgment
          </p>
        </div>
      )}

      {/* Payroll Forms — employees submit W-4 + direct deposit for admin review */}
      <div>
        <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wider mb-2">
          Payroll Forms
        </h2>
        <div className="space-y-2">
          <PayrollFormCard
            icon={<ClipboardCheck className="w-5 h-5 text-teal-600" />}
            title="W-4 — Federal Withholding"
            sub="Update your tax withholding selections."
            submission={w4}
            onUpdate={() => setOpenForm('w4')}
            renderSummary={(s) => {
              const fs = String(s.filing_status ?? '').replaceAll('_', ' ');
              const last4 = s.ssn_last4 ? ` · SSN ••${s.ssn_last4}` : '';
              return `${fs}${last4}`;
            }}
          />
          <PayrollFormCard
            icon={<Landmark className="w-5 h-5 text-teal-600" />}
            title="Direct Deposit"
            sub="Where your paycheck is sent."
            submission={dd}
            onUpdate={() => setOpenForm('direct_deposit')}
            renderSummary={(s) =>
              `${String(s.account_type ?? '')} ${s.bank_name ? `· ${s.bank_name} ` : ''}· acct ••${s.account_last4 ?? ''}`
            }
          />
        </div>
      </div>

      {documents.length > 0 ? (
        Object.entries(grouped).map(([cat, docs]) => (
          <div key={cat}>
            <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wider mb-2">
              {categoryLabels[cat] ?? cat}
            </h2>
            <div className="space-y-2">
              {docs.map((doc) => (
                <div key={doc.id} className="bg-white rounded-xl border border-gray-200 p-4 flex items-center gap-3">
                  <FileText className="w-5 h-5 text-gray-400 flex-shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-sm text-gray-900 truncate">{doc.title}</p>
                    {doc.description && <p className="text-xs text-gray-500 truncate">{doc.description}</p>}
                    <p className="text-[10px] text-gray-400 mt-0.5">
                      v{doc.version} · {new Date(doc.created_at).toLocaleDateString()}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    {doc.requires_ack && (
                      doc.acknowledged
                        ? <CheckCircle className="w-4 h-4 text-green-500" />
                        : <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700 font-medium">Ack Required</span>
                    )}
                    <a href={doc.file_url} target="_blank" rel="noreferrer" className="p-1.5 hover:bg-gray-100 rounded-lg transition-colors">
                      <Download className="w-4 h-4 text-teal-600" />
                    </a>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))
      ) : (
        <div className="text-center py-16 text-gray-500">
          <FolderOpen className="w-10 h-10 mx-auto mb-3 opacity-40" />
          <p className="font-medium">No documents available</p>
          <p className="text-sm mt-1">Company policies and your documents will appear here.</p>
        </div>
      )}

      {openForm === 'w4' && (
        <W4FormModal onClose={() => setOpenForm(null)} onSubmitted={() => { setOpenForm(null); refresh(); }} />
      )}
      {openForm === 'direct_deposit' && (
        <DirectDepositModal onClose={() => setOpenForm(null)} onSubmitted={() => { setOpenForm(null); refresh(); }} />
      )}
    </div>
  );
}

// ── Sub-components ─────────────────────────────────────────────────

function PayrollFormCard({
  icon, title, sub, submission, onUpdate, renderSummary,
}: {
  icon: React.ReactNode;
  title: string;
  sub: string;
  submission: PayrollSubmission | null;
  onUpdate: () => void;
  renderSummary: (s: Record<string, unknown>) => string;
}) {
  return (
    <button
      type="button"
      onClick={onUpdate}
      className="w-full text-left bg-white rounded-xl border border-gray-200 p-4 flex items-center gap-3 hover:border-teal-300 hover:bg-teal-50/40 active:scale-[0.99] transition-all focus:outline-none focus:ring-2 focus:ring-teal-400/40"
    >
      <div className="w-9 h-9 rounded-lg bg-teal-50 flex items-center justify-center flex-shrink-0">{icon}</div>
      <div className="flex-1 min-w-0">
        <p className="font-medium text-sm text-gray-900 truncate">{title}</p>
        {submission ? (
          <>
            <p className="text-xs text-gray-500 truncate">{renderSummary(submission.data_summary)}</p>
            <div className="mt-1 flex items-center gap-2">
              <StatusBadge status={submission.status} />
              <span className="text-[10px] text-gray-400">
                Submitted {new Date(submission.submitted_at).toLocaleDateString()}
              </span>
            </div>
          </>
        ) : (
          <p className="text-xs text-gray-500 truncate">{sub}</p>
        )}
      </div>
      <span className="flex-shrink-0 text-xs font-semibold px-3 py-1.5 rounded-lg bg-teal-600 text-white">
        {submission ? 'Update' : 'Fill In'}
      </span>
    </button>
  );
}

function StatusBadge({ status }: { status: PayrollSubmission['status'] }) {
  const styles =
    status === 'applied' ? 'bg-teal-100 text-teal-700' :
    status === 'rejected' ? 'bg-red-100 text-red-700' :
    'bg-amber-100 text-amber-700';
  const label = status === 'applied' ? 'Applied' : status === 'rejected' ? 'Needs changes' : 'Pending review';
  return (
    <span className={cn('text-[10px] font-semibold px-1.5 py-0.5 rounded-full', styles)}>
      {label}
    </span>
  );
}

function ModalShell({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="relative w-full sm:max-w-md sm:mx-4 bg-white rounded-t-2xl sm:rounded-2xl shadow-xl max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-3 border-b border-gray-200">
          <h2 className="text-base font-semibold text-gray-900">{title}</h2>
          <button onClick={onClose} className="p-1.5 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg" aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
      </div>
    </div>
  );
}

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="block text-xs font-semibold text-gray-700 mb-1">{label}</span>
      {children}
      {hint && <span className="block text-[10px] text-gray-400 mt-0.5">{hint}</span>}
    </label>
  );
}

const inputCls = 'w-full px-3 py-2 rounded-lg border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-teal-400/40 focus:border-teal-400';

function SecurityNote() {
  return (
    <div className="flex items-start gap-2 text-[11px] text-gray-500 bg-gray-50 rounded-lg p-2.5">
      <ShieldCheck className="w-3.5 h-3.5 text-teal-600 flex-shrink-0 mt-0.5" />
      <span>Sensitive fields are encrypted at rest. Your submission goes to payroll for review.</span>
    </div>
  );
}

function W4FormModal({ onClose, onSubmitted }: { onClose: () => void; onSubmitted: () => void }) {
  const [legal_name, setLegalName] = useState('');
  const [address, setAddress] = useState('');
  const [ssn, setSsn] = useState('');
  const [filing_status, setFilingStatus] = useState<'single' | 'married_jointly' | 'head_of_household'>('single');
  const [multiple_jobs, setMultipleJobs] = useState(false);
  const [dependents_amount, setDependents] = useState('');
  const [other_income, setOtherIncome] = useState('');
  const [deductions, setDeductions] = useState('');
  const [extra_withholding, setExtraWith] = useState('');
  const [signature_name, setSignature] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/workforce/payroll-submissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          form_type: 'w4',
          signature_name,
          data: {
            legal_name, address, ssn, filing_status, multiple_jobs,
            dependents_amount, other_income, deductions, extra_withholding,
          },
        }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error ?? 'Failed to submit');
      }
      onSubmitted();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to submit');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ModalShell title="W-4 — Federal Withholding" onClose={onClose}>
      <div className="space-y-3">
        <Field label="Legal name">
          <input className={inputCls} value={legal_name} onChange={(e) => setLegalName(e.target.value)} />
        </Field>
        <Field label="Address" hint="Street, city, state, ZIP">
          <input className={inputCls} value={address} onChange={(e) => setAddress(e.target.value)} />
        </Field>
        <Field label="Social Security Number" hint="9 digits — encrypted on submit">
          <input
            className={inputCls}
            value={ssn}
            onChange={(e) => setSsn(e.target.value)}
            inputMode="numeric"
            autoComplete="off"
            placeholder="123-45-6789"
          />
        </Field>
        <Field label="Filing status">
          <select className={inputCls} value={filing_status} onChange={(e) => setFilingStatus(e.target.value as 'single' | 'married_jointly' | 'head_of_household')}>
            <option value="single">Single or Married filing separately</option>
            <option value="married_jointly">Married filing jointly</option>
            <option value="head_of_household">Head of household</option>
          </select>
        </Field>
        <label className="flex items-start gap-2 text-xs text-gray-700">
          <input type="checkbox" className="mt-0.5" checked={multiple_jobs} onChange={(e) => setMultipleJobs(e.target.checked)} />
          <span>Step 2(c) — I have more than one job, or my spouse also works</span>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Dependents ($)" hint="Step 3 total">
            <input className={inputCls} value={dependents_amount} onChange={(e) => setDependents(e.target.value)} inputMode="decimal" />
          </Field>
          <Field label="Other income ($)" hint="Step 4(a)">
            <input className={inputCls} value={other_income} onChange={(e) => setOtherIncome(e.target.value)} inputMode="decimal" />
          </Field>
          <Field label="Deductions ($)" hint="Step 4(b)">
            <input className={inputCls} value={deductions} onChange={(e) => setDeductions(e.target.value)} inputMode="decimal" />
          </Field>
          <Field label="Extra withholding ($)" hint="Step 4(c) per check">
            <input className={inputCls} value={extra_withholding} onChange={(e) => setExtraWith(e.target.value)} inputMode="decimal" />
          </Field>
        </div>
        <Field label="Type your full legal name to sign">
          <input className={inputCls} value={signature_name} onChange={(e) => setSignature(e.target.value)} placeholder="Your full name" />
        </Field>
        <SecurityNote />
        {error && <p className="text-xs text-red-600">{error}</p>}
        <div className="flex gap-2 pt-1">
          <button onClick={onClose} className="flex-1 px-3 py-2 rounded-lg border border-gray-200 text-sm font-medium text-gray-700 hover:bg-gray-50">
            Cancel
          </button>
          <button
            onClick={submit}
            disabled={submitting || !signature_name.trim()}
            className="flex-1 px-3 py-2 rounded-lg bg-teal-600 text-white text-sm font-semibold hover:bg-teal-700 disabled:opacity-60 inline-flex items-center justify-center gap-1.5"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            Submit for review
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

function DirectDepositModal({ onClose, onSubmitted }: { onClose: () => void; onSubmitted: () => void }) {
  const [account_type, setAccountType] = useState<'checking' | 'savings'>('checking');
  const [bank_name, setBankName] = useState('');
  const [routing_number, setRouting] = useState('');
  const [account_number, setAccountNumber] = useState('');
  const [confirm_account, setConfirmAccount] = useState('');
  const [signature_name, setSignature] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const accountsMatch = account_number && account_number === confirm_account;

  async function submit() {
    setError(null);
    if (!accountsMatch) { setError('Account numbers do not match'); return; }
    setSubmitting(true);
    try {
      const res = await fetch('/api/workforce/payroll-submissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          form_type: 'direct_deposit',
          signature_name,
          data: { account_type, bank_name, routing_number, account_number },
        }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error ?? 'Failed to submit');
      }
      onSubmitted();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to submit');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ModalShell title="Direct Deposit" onClose={onClose}>
      <div className="space-y-3">
        <Field label="Account type">
          <div className="flex gap-2">
            {(['checking', 'savings'] as const).map((t) => (
              <button
                key={t}
                onClick={() => setAccountType(t)}
                className={cn(
                  'flex-1 px-3 py-2 rounded-lg border text-sm font-medium capitalize transition-colors',
                  account_type === t ? 'border-teal-500 bg-teal-50 text-teal-700' : 'border-gray-200 text-gray-700 hover:bg-gray-50',
                )}
              >
                {t}
              </button>
            ))}
          </div>
        </Field>
        <Field label="Bank name (optional)">
          <input className={inputCls} value={bank_name} onChange={(e) => setBankName(e.target.value)} placeholder="e.g. Wells Fargo" />
        </Field>
        <Field label="Routing number" hint="9 digits — the leftmost number on a check">
          <input className={inputCls} value={routing_number} onChange={(e) => setRouting(e.target.value)} inputMode="numeric" autoComplete="off" />
        </Field>
        <Field label="Account number">
          <input className={inputCls} value={account_number} onChange={(e) => setAccountNumber(e.target.value)} inputMode="numeric" autoComplete="off" />
        </Field>
        <Field label="Confirm account number">
          <input className={inputCls} value={confirm_account} onChange={(e) => setConfirmAccount(e.target.value)} inputMode="numeric" autoComplete="off" />
          {confirm_account && !accountsMatch && (
            <span className="block text-[10px] text-red-600 mt-0.5">Account numbers don't match</span>
          )}
        </Field>
        <Field label="Type your full legal name to authorize">
          <input className={inputCls} value={signature_name} onChange={(e) => setSignature(e.target.value)} placeholder="Your full name" />
        </Field>
        <p className="text-[11px] text-gray-500 leading-relaxed">
          By submitting, you authorize Cummin Landscape Supply to deposit your net pay to
          this account. This will take effect on the next pay period after payroll approval.
        </p>
        <SecurityNote />
        {error && <p className="text-xs text-red-600">{error}</p>}
        <div className="flex gap-2 pt-1">
          <button onClick={onClose} className="flex-1 px-3 py-2 rounded-lg border border-gray-200 text-sm font-medium text-gray-700 hover:bg-gray-50">
            Cancel
          </button>
          <button
            onClick={submit}
            disabled={submitting || !signature_name.trim() || !accountsMatch}
            className="flex-1 px-3 py-2 rounded-lg bg-teal-600 text-white text-sm font-semibold hover:bg-teal-700 disabled:opacity-60 inline-flex items-center justify-center gap-1.5"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            Submit for review
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
