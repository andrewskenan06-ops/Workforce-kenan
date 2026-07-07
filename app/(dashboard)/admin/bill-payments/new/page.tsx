'use client';

// New Bill Payment — pick vendor, see open bills, check what to pay.
//
// Flow:
//   1. Pick a vendor
//   2. Page loads all open/partial bills for that vendor
//   3. Check the bills you want to pay; default amount_applied = balance
//   4. Pick bank account + method
//   5. Post → JE Dr AP / Cr Bank; bills roll to partial or paid

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Check, Loader2, AlertCircle, Banknote } from 'lucide-react';

interface VendorOption {
  id: number;
  name: string;
}

interface GlAccountOption {
  id: number;
  account_number: string;
  name: string;
  account_type: string;
}

interface OpenBill {
  id: number;
  internal_number: string;
  vendor_bill_number: string | null;
  bill_date: string;
  due_date: string | null;
  total: number;
  paid_amount: number;
  balance: number;
  status: string;
}

interface ApplicationDraft {
  bill_id: number;
  internal_number: string;
  balance: number;
  selected: boolean;
  amount: string;
}

const METHODS = [
  { value: 'ach',         label: 'ACH' },
  { value: 'check',       label: 'Check' },
  { value: 'wire',        label: 'Wire' },
  { value: 'credit_card', label: 'Credit card' },
  { value: 'cash',        label: 'Cash' },
];

const today = () => new Date().toISOString().slice(0, 10);

const formatMoney = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n);

const formatDate = (d: string | null) =>
  d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '—';

export default function NewBillPaymentPage() {
  const router = useRouter();

  const [vendors, setVendors] = useState<VendorOption[]>([]);
  const [glAccounts, setGlAccounts] = useState<GlAccountOption[]>([]);
  const [loadingMasters, setLoadingMasters] = useState(true);

  const [vendorId, setVendorId] = useState<number | null>(null);
  const [openBills, setOpenBills] = useState<OpenBill[]>([]);
  const [loadingBills, setLoadingBills] = useState(false);
  const [applications, setApplications] = useState<ApplicationDraft[]>([]);

  const [paymentDate, setPaymentDate] = useState(today());
  const [method, setMethod] = useState<string>('ach');
  const [bankAccountId, setBankAccountId] = useState<string>('');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [memo, setMemo] = useState('');

  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [vRes, gRes] = await Promise.all([
          fetch('/api/erp/vendors?limit=2000'),
          fetch('/api/erp/gl-accounts?limit=2000'),
        ]);
        if (cancelled) return;
        const vData = vRes.ok ? await vRes.json() : { vendors: [] };
        const gData = gRes.ok ? await gRes.json() : { accounts: [] };
        setVendors(vData.vendors ?? []);
        setGlAccounts(gData.accounts ?? []);
      } catch {
        if (!cancelled) setError('Failed to load vendors / GL accounts');
      } finally {
        if (!cancelled) setLoadingMasters(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // When vendor selected, load open bills
  useEffect(() => {
    if (vendorId == null) {
      setOpenBills([]);
      setApplications([]);
      return;
    }
    let cancelled = false;
    (async () => {
      setLoadingBills(true);
      setError('');
      try {
        const res = await fetch(`/api/erp/vendor-bills?vendor_id=${vendorId}&status=open`);
        const res2 = await fetch(`/api/erp/vendor-bills?vendor_id=${vendorId}&status=partial`);
        if (cancelled) return;
        const data = res.ok ? await res.json() : { vendor_bills: [] };
        const data2 = res2.ok ? await res2.json() : { vendor_bills: [] };
        const all: OpenBill[] = [...(data.vendor_bills ?? []), ...(data2.vendor_bills ?? [])];
        all.sort((a, b) => a.bill_date.localeCompare(b.bill_date));
        setOpenBills(all);
        setApplications(
          all.map((b) => ({
            bill_id: b.id,
            internal_number: b.internal_number,
            balance: Number(b.balance),
            selected: false,
            amount: String(b.balance),
          }))
        );
      } catch {
        if (!cancelled) setError('Failed to load open bills');
      } finally {
        if (!cancelled) setLoadingBills(false);
      }
    })();
    return () => { cancelled = true; };
  }, [vendorId]);

  const totalAmount = useMemo(
    () => applications.filter((a) => a.selected).reduce((s, a) => s + (Number(a.amount) || 0), 0),
    [applications]
  );

  function setApp(idx: number, patch: Partial<ApplicationDraft>) {
    setApplications((apps) => apps.map((a, i) => (i === idx ? { ...a, ...patch } : a)));
  }

  function selectAll() {
    setApplications((apps) => apps.map((a) => ({ ...a, selected: true })));
  }

  function clearAll() {
    setApplications((apps) => apps.map((a) => ({ ...a, selected: false })));
  }

  async function handleSubmit() {
    setError('');
    if (vendorId == null) {
      setError('Pick a vendor first');
      return;
    }
    const selected = applications.filter((a) => a.selected && Number(a.amount) > 0);
    if (selected.length === 0) {
      setError('Select at least one bill to pay');
      return;
    }
    for (const a of selected) {
      if (Number(a.amount) > a.balance + 0.01) {
        setError(`${a.internal_number}: amount exceeds balance ${formatMoney(a.balance)}`);
        return;
      }
    }

    setSaving(true);
    try {
      const payload = {
        vendor_id: vendorId,
        payment_date: paymentDate,
        payment_method: method,
        bank_account_id: bankAccountId ? parseInt(bankAccountId, 10) : null,
        reference_number: referenceNumber || null,
        memo: memo || null,
        applications: selected.map((a) => ({
          bill_id: a.bill_id,
          amount_applied: Number(a.amount),
        })),
      };
      const res = await fetch('/api/erp/bill-payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Payment failed');
      router.push(`/admin/bill-payments/${data.id}`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Payment failed');
      setSaving(false);
    }
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div>
        <Link href="/admin/bill-payments" className="text-sm text-gray-500 hover:text-gray-700 inline-flex items-center gap-1 mb-2">
          <ArrowLeft className="w-3.5 h-3.5" /> Back to payments
        </Link>
        <h1 className="text-2xl font-bold text-gray-900">New Bill Payment</h1>
      </div>

      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Header */}
      <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
        <h2 className="text-lg font-semibold text-gray-900 mb-5">Payment Header</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Vendor" required>
            <select
              value={vendorId ?? ''}
              onChange={(e) => setVendorId(e.target.value ? parseInt(e.target.value, 10) : null)}
              disabled={loadingMasters}
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-green-500/20 focus:border-green-400"
            >
              <option value="">{loadingMasters ? 'Loading…' : '— select vendor —'}</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>{v.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Payment date" required>
            <input
              type="date" value={paymentDate}
              onChange={(e) => setPaymentDate(e.target.value)}
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-green-500/20 focus:border-green-400"
            />
          </Field>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-4">
          <Field label="Method" required>
            <select
              value={method} onChange={(e) => setMethod(e.target.value)}
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-green-500/20 focus:border-green-400"
            >
              {METHODS.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
          </Field>
          <Field label="Bank account">
            <select
              value={bankAccountId}
              onChange={(e) => setBankAccountId(e.target.value)}
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-green-500/20 focus:border-green-400"
            >
              <option value="">— default (resolved server-side) —</option>
              {glAccounts
                .filter((a) => a.account_type === 'asset')
                .map((a) => <option key={a.id} value={a.id}>{a.account_number} — {a.name}</option>)}
            </select>
          </Field>
          <Field label="Reference #">
            <input
              type="text" value={referenceNumber}
              onChange={(e) => setReferenceNumber(e.target.value)}
              placeholder="Check # or confirmation #"
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-green-500/20 focus:border-green-400"
            />
          </Field>
        </div>
      </div>

      {/* Open bills */}
      {vendorId && (
        <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-gray-700">Open bills</h3>
            {applications.length > 0 && (
              <div className="flex gap-2">
                <button onClick={selectAll} className="px-3 py-1 text-xs text-green-700 bg-green-50 rounded-lg hover:bg-green-100">
                  Select all
                </button>
                <button onClick={clearAll} className="px-3 py-1 text-xs text-gray-600 bg-gray-50 rounded-lg hover:bg-gray-100">
                  Clear
                </button>
              </div>
            )}
          </div>
          {loadingBills ? (
            <div className="p-12 text-center text-gray-400 flex flex-col items-center gap-2">
              <Loader2 className="w-6 h-6 animate-spin" />
              <span className="text-sm">Loading open bills…</span>
            </div>
          ) : openBills.length === 0 ? (
            <div className="p-8 text-center text-gray-400 text-sm">
              No open bills for this vendor.
            </div>
          ) : (
            <table className="min-w-full text-sm">
              <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold w-8"></th>
                  <th className="px-3 py-2 text-left font-semibold">Bill #</th>
                  <th className="px-3 py-2 text-left font-semibold">Vendor invoice</th>
                  <th className="px-3 py-2 text-left font-semibold">Bill date</th>
                  <th className="px-3 py-2 text-left font-semibold">Due</th>
                  <th className="px-3 py-2 text-right font-semibold">Total</th>
                  <th className="px-3 py-2 text-right font-semibold">Balance</th>
                  <th className="px-3 py-2 text-right font-semibold w-32">Pay</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {openBills.map((b, idx) => {
                  const app = applications[idx];
                  if (!app) return null;
                  return (
                    <tr key={b.id} className={app.selected ? 'bg-green-50/30' : ''}>
                      <td className="px-3 py-2">
                        <input
                          type="checkbox" checked={app.selected}
                          onChange={(e) => setApp(idx, { selected: e.target.checked })}
                          className="rounded border-gray-300 text-green-600 focus:ring-green-500"
                        />
                      </td>
                      <td className="px-3 py-2 font-mono text-xs text-rose-700">
                        <Link href={`/admin/vendor-bills/${b.id}`} className="hover:underline">
                          {b.internal_number}
                        </Link>
                      </td>
                      <td className="px-3 py-2 font-mono text-xs text-gray-500">{b.vendor_bill_number ?? '—'}</td>
                      <td className="px-3 py-2 text-xs text-gray-500">{formatDate(b.bill_date)}</td>
                      <td className="px-3 py-2 text-xs text-gray-500">{formatDate(b.due_date)}</td>
                      <td className="px-3 py-2 text-right text-xs font-mono">{formatMoney(b.total)}</td>
                      <td className="px-3 py-2 text-right text-xs font-mono font-semibold">{formatMoney(b.balance)}</td>
                      <td className="px-3 py-2">
                        <input
                          type="number" step="0.01" value={app.amount}
                          onChange={(e) => setApp(idx, { amount: e.target.value })}
                          disabled={!app.selected}
                          className="w-full px-2 py-1.5 border border-gray-200 rounded-lg text-xs text-right disabled:bg-gray-50"
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Total + memo + save */}
      {vendorId && applications.length > 0 && (
        <>
          <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Banknote className="w-5 h-5 text-green-600" />
              <span className="text-sm font-semibold text-gray-700">Payment total</span>
            </div>
            <div className="text-2xl font-bold text-green-700 font-mono">{formatMoney(totalAmount)}</div>
          </div>

          <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
            <label className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">Memo</label>
            <textarea
              value={memo} onChange={(e) => setMemo(e.target.value)} rows={2}
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-green-500/20 focus:border-green-400"
            />
          </div>

          <div className="flex gap-3">
            <button
              onClick={handleSubmit} disabled={saving || totalAmount <= 0}
              className="px-5 py-2.5 text-sm text-white bg-green-600 rounded-xl hover:bg-green-700 disabled:opacity-50 flex items-center gap-2 shadow-sm"
            >
              <Check className="w-4 h-4" /> {saving ? 'Posting…' : 'Post payment'}
            </button>
            <button
              type="button"
              onClick={() => router.push('/admin/bill-payments')}
              className="px-5 py-2.5 text-sm text-gray-600 bg-gray-100 rounded-xl hover:bg-gray-200"
            >
              Cancel
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">
        {label}
        {required && <span className="text-red-500 ml-0.5">*</span>}
      </label>
      {children}
    </div>
  );
}
