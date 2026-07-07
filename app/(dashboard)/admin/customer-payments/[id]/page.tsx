'use client';

// Customer Payment detail — read-only.

import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Loader2, Banknote, FileText } from 'lucide-react';

interface PaymentHeader {
  id: number;
  payment_number: string;
  customer_id: number;
  customer_name: string | null;
  customer_name_snap: string | null;
  payment_date: string;
  payment_method: string;
  bank_account_name: string | null;
  ar_account_name: string | null;
  amount: number;
  reference_number: string | null;
  status: string;
  memo: string | null;
  posted_at: string | null;
  journal_entry_id: number | null;
  journal_entry_number: string | null;
}

interface Application {
  id: number;
  invoice_id: number;
  invoice_number: string | null;
  invoice_date: string | null;
  amount_applied: number;
  discount_taken: number;
}

const formatMoney = (n: number | null) =>
  n == null ? '—' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n));

export default function CustomerPaymentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: idStr } = use(params);
  const id = parseInt(idStr, 10);

  const [header, setHeader] = useState<PaymentHeader | null>(null);
  const [applications, setApplications] = useState<Application[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/erp/customer-payments/${id}`);
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Failed to load payment');
        }
        const data = await res.json();
        if (cancelled) return;
        setHeader(data.customer_payment);
        setApplications(data.applications ?? []);
      } catch (err: unknown) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load');
      }
      if (!cancelled) setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [id]);

  if (loading) {
    return (
      <div className="p-16 text-center text-gray-400 flex flex-col items-center gap-3">
        <Loader2 className="w-6 h-6 animate-spin" />
        <span className="text-sm">Loading payment…</span>
      </div>
    );
  }
  if (!header) {
    return (
      <div className="max-w-3xl mx-auto p-8 text-center">
        <p className="text-red-600">{error || 'Payment not found.'}</p>
        <Link href="/admin/customer-payments" className="text-sm text-emerald-700 hover:underline mt-4 inline-block">
          ← Back to customer payments
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div>
        <Link href="/admin/customer-payments" className="text-sm text-gray-500 hover:text-gray-700 inline-flex items-center gap-1 mb-2">
          <ArrowLeft className="w-3.5 h-3.5" /> Back to customer payments
        </Link>
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
          <Banknote className="w-6 h-6 text-emerald-600" />
          {header.payment_number}
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-700 border border-emerald-200">
            {header.status}
          </span>
        </h1>
        <p className="text-sm text-gray-500 mt-1">
          {header.customer_name ?? header.customer_name_snap ?? '—'} • {new Date(header.payment_date).toLocaleDateString()}
          {' • '}<span className="uppercase">{header.payment_method}</span>
          {header.reference_number && <> • Ref <span className="font-mono">{header.reference_number}</span></>}
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card label="Amount" value={formatMoney(header.amount)} highlight />
        <Card label="Bank account" value={header.bank_account_name ?? '—'} />
        <Card label="Invoices paid" value={String(applications.length)} />
      </div>

      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-100">
          <h3 className="text-sm font-semibold text-gray-700">Applied to invoices</h3>
        </div>
        <table className="min-w-full text-sm">
          <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
            <tr>
              <th className="px-4 py-3 text-left font-semibold">Invoice #</th>
              <th className="px-4 py-3 text-left font-semibold">Invoice date</th>
              <th className="px-4 py-3 text-right font-semibold">Amount applied</th>
              <th className="px-4 py-3 text-right font-semibold">Discount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {applications.map((a) => (
              <tr key={a.id}>
                <td className="px-4 py-3">
                  <Link href={`/admin/ar-invoices/${a.invoice_id}`} className="font-mono text-xs text-teal-700 hover:underline">
                    {a.invoice_number ?? `#${a.invoice_id}`}
                  </Link>
                </td>
                <td className="px-4 py-3 text-xs text-gray-500">
                  {a.invoice_date ? new Date(a.invoice_date).toLocaleDateString() : '—'}
                </td>
                <td className="px-4 py-3 text-right font-mono font-semibold">{formatMoney(a.amount_applied)}</td>
                <td className="px-4 py-3 text-right font-mono text-xs text-gray-500">
                  {Number(a.discount_taken) > 0 ? formatMoney(a.discount_taken) : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {header.journal_entry_id && (
        <Link
          href={`/admin/journal-entries/${header.journal_entry_id}`}
          className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm flex items-center gap-3 hover:bg-gray-50"
        >
          <FileText className="w-5 h-5 text-blue-600" />
          <div className="flex-1">
            <div className="text-sm font-semibold text-gray-900">Journal Entry {header.journal_entry_number}</div>
            <p className="text-xs text-gray-500">
              Posted {header.posted_at ? new Date(header.posted_at).toLocaleString() : ''}
              {header.bank_account_name && <> • Dr {header.bank_account_name}</>}
              {header.ar_account_name && <> / Cr {header.ar_account_name}</>}
            </p>
          </div>
        </Link>
      )}

      {header.memo && (
        <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
          <h3 className="text-xs uppercase tracking-wide text-gray-500 font-semibold mb-2">Memo</h3>
          <p className="text-sm text-gray-700 whitespace-pre-wrap">{header.memo}</p>
        </div>
      )}
    </div>
  );
}

function Card({ label, value, highlight = false }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className={`bg-white border rounded-2xl p-4 ${highlight ? 'border-emerald-300 shadow-sm' : 'border-gray-200'}`}>
      <div className="text-xs text-gray-500 uppercase tracking-wide">{label}</div>
      <div className={`text-xl font-bold mt-1 ${highlight ? 'text-emerald-700' : 'text-gray-900'}`}>{value}</div>
    </div>
  );
}
