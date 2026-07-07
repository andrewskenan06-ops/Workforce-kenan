'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';

interface Borrower {
  id: number;
  name: string;
  borrower_number: string;
}

export default function NewLoanPage() {
  const router = useRouter();
  const [borrowers, setBorrowers] = useState<Borrower[]>([]);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const [form, setForm] = useState({
    borrower_id: '',
    principal_amount: '',
    interest_rate_annual: '',
    term_months: '12',
    amortization_type: 'amortizing',
    payment_frequency: 'monthly',
    balloon_after_months: '',
    origination_date: new Date().toISOString().slice(0, 10),
    first_payment_date: '',
    maturity_date: '',
    purpose: '',
    funded_from_account: '',
    funding_reference: '',
    afr_rate_at_origination: '',
    notes: '',
  });

  useEffect(() => {
    fetch('/api/andco/borrowers?active=true')
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        if (d) setBorrowers(d.borrowers ?? []);
      });
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setErr(null);
    try {
      const body: Record<string, unknown> = {
        borrower_id: Number(form.borrower_id),
        principal_amount: Number(form.principal_amount),
        interest_rate_annual: Number(form.interest_rate_annual) / 100,  // UI entered as percent
        term_months: Number(form.term_months),
        amortization_type: form.amortization_type,
        payment_frequency: form.payment_frequency,
        origination_date: form.origination_date,
      };
      if (form.balloon_after_months) body.balloon_after_months = Number(form.balloon_after_months);
      if (form.first_payment_date) body.first_payment_date = form.first_payment_date;
      if (form.maturity_date) body.maturity_date = form.maturity_date;
      if (form.purpose) body.purpose = form.purpose;
      if (form.funded_from_account) body.funded_from_account = form.funded_from_account;
      if (form.funding_reference) body.funding_reference = form.funding_reference;
      if (form.afr_rate_at_origination) body.afr_rate_at_origination = Number(form.afr_rate_at_origination) / 100;
      if (form.notes) body.notes = form.notes;

      const res = await fetch('/api/andco/loans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create loan');
      router.push(`/andco/loans/${data.loan.id}`);
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Error');
      setSaving(false);
    }
  }

  return (
    <div className="max-w-3xl space-y-4">
      <Link href="/andco/loans" className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-900">
        <ArrowLeft className="w-4 h-4" /> Back to loans
      </Link>
      <h1 className="text-2xl font-semibold text-gray-900">New loan</h1>

      {borrowers.length === 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-sm text-amber-800">
          No borrowers yet. <Link href="/andco/borrowers" className="font-medium underline">Add a borrower</Link> first.
        </div>
      )}

      <form onSubmit={submit} className="bg-white border border-gray-200 rounded-xl p-6 space-y-5">
        {err && <div className="bg-red-50 border border-red-200 rounded px-3 py-2 text-sm text-red-700">{err}</div>}

        <Field label="Borrower *">
          <select
            required
            value={form.borrower_id}
            onChange={e => setForm({ ...form, borrower_id: e.target.value })}
            className="w-full border border-gray-300 rounded px-3 py-2 text-sm"
          >
            <option value="">— select —</option>
            {borrowers.map(b => (
              <option key={b.id} value={b.id}>{b.borrower_number} · {b.name}</option>
            ))}
          </select>
        </Field>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="Principal amount ($) *">
            <input type="number" step="0.01" required value={form.principal_amount}
              onChange={e => setForm({ ...form, principal_amount: e.target.value })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
          </Field>
          <Field label="Interest rate (% per year) *">
            <input type="number" step="0.001" required value={form.interest_rate_annual}
              onChange={e => setForm({ ...form, interest_rate_annual: e.target.value })}
              placeholder="e.g. 6.25"
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
          </Field>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Field label="Term (months) *">
            <input type="number" required value={form.term_months}
              onChange={e => setForm({ ...form, term_months: e.target.value })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
          </Field>
          <Field label="Amortization type">
            <select value={form.amortization_type}
              onChange={e => setForm({ ...form, amortization_type: e.target.value })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm">
              <option value="amortizing">Amortizing (equal payments)</option>
              <option value="interest_only">Interest-only (principal at maturity)</option>
              <option value="balloon">Balloon</option>
            </select>
          </Field>
          <Field label="Payment frequency">
            <select value={form.payment_frequency}
              onChange={e => setForm({ ...form, payment_frequency: e.target.value })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm">
              <option value="monthly">Monthly</option>
              <option value="quarterly">Quarterly</option>
              <option value="semiannual">Semi-annual</option>
              <option value="annual">Annual</option>
              <option value="at_maturity">At maturity</option>
            </select>
          </Field>
        </div>

        {form.amortization_type === 'balloon' && (
          <Field label="Balloon payment after (months) *">
            <input type="number" value={form.balloon_after_months}
              onChange={e => setForm({ ...form, balloon_after_months: e.target.value })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
          </Field>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Field label="Origination date *">
            <input type="date" required value={form.origination_date}
              onChange={e => setForm({ ...form, origination_date: e.target.value })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
          </Field>
          <Field label="First payment date (optional)">
            <input type="date" value={form.first_payment_date}
              onChange={e => setForm({ ...form, first_payment_date: e.target.value })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
          </Field>
          <Field label="Maturity date (optional)">
            <input type="date" value={form.maturity_date}
              onChange={e => setForm({ ...form, maturity_date: e.target.value })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
          </Field>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="Funded from account">
            <input value={form.funded_from_account}
              onChange={e => setForm({ ...form, funded_from_account: e.target.value })}
              placeholder="e.g. Mercury Checking …1234"
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
          </Field>
          <Field label="Funding reference">
            <input value={form.funding_reference}
              onChange={e => setForm({ ...form, funding_reference: e.target.value })}
              placeholder="wire ID, check #, etc"
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
          </Field>
        </div>

        <Field label="AFR rate at origination (%) — for compliance flag">
          <input type="number" step="0.001" value={form.afr_rate_at_origination}
            onChange={e => setForm({ ...form, afr_rate_at_origination: e.target.value })}
            placeholder="e.g. 4.50"
            className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
        </Field>

        <Field label="Purpose">
          <input value={form.purpose}
            onChange={e => setForm({ ...form, purpose: e.target.value })}
            placeholder="e.g. Working capital, equipment purchase"
            className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
        </Field>

        <Field label="Notes">
          <textarea value={form.notes}
            onChange={e => setForm({ ...form, notes: e.target.value })}
            rows={3}
            className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
        </Field>

        <div className="flex justify-end gap-2 pt-2">
          <Link href="/andco/loans" className="px-4 py-2 rounded border border-gray-300 text-sm text-gray-700 hover:bg-gray-50">
            Cancel
          </Link>
          <button type="submit" disabled={saving}
            className="px-4 py-2 rounded bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 disabled:opacity-50">
            {saving ? 'Creating…' : 'Create loan'}
          </button>
        </div>
      </form>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-xs font-medium text-gray-700 mb-1">{label}</span>
      {children}
    </label>
  );
}
