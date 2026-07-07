'use client';

// Customer Payments — list view.

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Banknote, Plus, RefreshCw, X } from 'lucide-react';

interface PaymentRow {
  id: number;
  payment_number: string;
  customer_id: number;
  customer_name_snap: string | null;
  payment_date: string;
  payment_method: string;
  amount: number;
  status: string;
  reference_number: string | null;
  bank_account_name: string | null;
  journal_entry_number: string | null;
}

const METHOD_LABELS: Record<string, string> = {
  check: 'Check',
  ach: 'ACH',
  wire: 'Wire',
  credit_card: 'Card',
  cash: 'Cash',
};

const STATUS_STYLES: Record<string, { label: string; cls: string }> = {
  draft:   { label: 'Draft',   cls: 'bg-gray-100 text-gray-700' },
  cleared: { label: 'Cleared', cls: 'bg-emerald-100 text-emerald-700' },
  voided:  { label: 'Voided',  cls: 'bg-red-100 text-red-700' },
};

const formatMoney = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n));

const formatDate = (d: string | null) =>
  d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';

export default function CustomerPaymentsPage() {
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchPayments = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/erp/customer-payments');
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) setError('You need to sign in.');
        else if (res.status === 403) setError('AR module is not enabled for your tenant.');
        else setError(data.error || 'Failed to load payments');
        setPayments([]);
      } else {
        const data = await res.json();
        setPayments(data.customer_payments ?? []);
      }
    } catch {
      setError('Network error');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchPayments();
  }, [fetchPayments]);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
            <div className="w-10 h-10 bg-emerald-100 rounded-xl flex items-center justify-center">
              <Banknote className="w-5 h-5 text-emerald-600" />
            </div>
            Customer Payments
          </h1>
          <p className="text-sm text-gray-500 mt-1">Apply payments to open AR invoices. Posts Dr Bank / Cr AR.</p>
        </div>
        <Link
          href="/admin/customer-payments/new"
          className="px-4 py-2.5 text-sm text-white bg-emerald-600 rounded-xl hover:bg-emerald-700 flex items-center gap-2 shadow-sm"
        >
          <Plus className="w-4 h-4" /> New payment
        </Link>
      </div>

      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center justify-between">
          {error}
          <button onClick={() => setError('')}><X className="w-4 h-4" /></button>
        </div>
      )}

      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-16 text-center text-gray-400 flex flex-col items-center gap-3">
            <RefreshCw className="w-6 h-6 animate-spin" />
            <span className="text-sm">Loading payments…</span>
          </div>
        ) : payments.length === 0 ? (
          <div className="p-16 text-center text-gray-400">
            <Banknote className="w-10 h-10 mx-auto mb-3 opacity-40" />
            <p className="font-medium">No customer payments yet</p>
            <p className="text-sm mt-1">Click "New payment" to apply a payment against open invoices.</p>
          </div>
        ) : (
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Payment #</th>
                <th className="px-4 py-3 text-left font-semibold">Date</th>
                <th className="px-4 py-3 text-left font-semibold">Customer</th>
                <th className="px-4 py-3 text-left font-semibold">Method</th>
                <th className="px-4 py-3 text-left font-semibold">Bank</th>
                <th className="px-4 py-3 text-left font-semibold">Ref</th>
                <th className="px-4 py-3 text-left font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {payments.map((p) => {
                const status = STATUS_STYLES[p.status] ?? { label: p.status, cls: 'bg-gray-100 text-gray-700' };
                return (
                  <tr key={p.id} className="hover:bg-gray-50/50">
                    <td className="px-4 py-3">
                      <Link href={`/admin/customer-payments/${p.id}`} className="font-mono text-xs text-emerald-700 hover:underline">
                        {p.payment_number}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-gray-500">{formatDate(p.payment_date)}</td>
                    <td className="px-4 py-3 text-gray-900">{p.customer_name_snap ?? '—'}</td>
                    <td className="px-4 py-3 text-xs text-gray-500">{METHOD_LABELS[p.payment_method] ?? p.payment_method}</td>
                    <td className="px-4 py-3 text-xs text-gray-500">{p.bank_account_name ?? '—'}</td>
                    <td className="px-4 py-3 font-mono text-xs text-gray-500">{p.reference_number ?? '—'}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold ${status.cls}`}>
                        {status.label}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-gray-900">{formatMoney(p.amount)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
