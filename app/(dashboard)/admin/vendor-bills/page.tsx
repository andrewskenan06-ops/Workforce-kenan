'use client';

// Vendor Bills — list view.

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { FileText, Plus, RefreshCw, X } from 'lucide-react';

interface BillRow {
  id: number;
  internal_number: string;
  vendor_bill_number: string | null;
  vendor_id: number;
  vendor_name: string | null;
  bill_date: string;
  due_date: string | null;
  status: string;
  bill_type: string;
  subtotal: number;
  total: number;
  paid_amount: number;
  balance: number;
  posted_at: string | null;
  journal_entry_number: string | null;
}

const STATUS_STYLES: Record<string, { label: string; cls: string }> = {
  draft:            { label: 'Draft',   cls: 'bg-gray-100 text-gray-700' },
  pending_approval: { label: 'Pending', cls: 'bg-amber-100 text-amber-700' },
  open:             { label: 'Open',    cls: 'bg-blue-100 text-blue-700' },
  partial:          { label: 'Partial', cls: 'bg-indigo-100 text-indigo-700' },
  paid:             { label: 'Paid',    cls: 'bg-emerald-100 text-emerald-700' },
  voided:           { label: 'Voided',  cls: 'bg-red-100 text-red-700' },
};

const TYPE_LABELS: Record<string, string> = {
  item:    'Item',
  freight: 'Freight',
  expense: 'Expense',
  mixed:   'Mixed',
};

const formatMoney = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n));

const formatDate = (d: string | null) => {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

export default function VendorBillsPage() {
  const [bills, setBills] = useState<BillRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const fetchBills = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (statusFilter !== 'all') params.set('status', statusFilter);
      const url = `/api/erp/vendor-bills${params.toString() ? '?' + params.toString() : ''}`;
      const res = await fetch(url);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) setError('You need to sign in.');
        else if (res.status === 403) setError('AP module is not enabled for your tenant.');
        else setError(data.error || 'Failed to load bills');
        setBills([]);
      } else {
        const data = await res.json();
        setBills(data.vendor_bills ?? []);
      }
    } catch {
      setError('Network error loading bills');
    }
    setLoading(false);
  }, [statusFilter]);

  useEffect(() => {
    fetchBills();
  }, [fetchBills]);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
            <div className="w-10 h-10 bg-rose-100 rounded-xl flex items-center justify-center">
              <FileText className="w-5 h-5 text-rose-600" />
            </div>
            Vendor Bills
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            3-way match against item receipts and landed costs. Posts to GL automatically.
          </p>
        </div>
        <Link
          href="/admin/vendor-bills/new"
          className="px-4 py-2.5 text-sm text-white bg-rose-600 rounded-xl hover:bg-rose-700 flex items-center gap-2 shadow-sm transition-colors"
        >
          <Plus className="w-4 h-4" /> New bill
        </Link>
      </div>

      <div className="flex gap-1.5">
        {['all', 'open', 'partial', 'paid', 'voided'].map((s) => (
          <button
            key={s}
            onClick={() => setStatusFilter(s)}
            className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
              statusFilter === s
                ? 'bg-rose-600 text-white border-rose-600'
                : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
            }`}
          >
            {s === 'all' ? 'All' : STATUS_STYLES[s]?.label ?? s}
          </button>
        ))}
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
            <span className="text-sm">Loading bills…</span>
          </div>
        ) : bills.length === 0 ? (
          <div className="p-16 text-center text-gray-400">
            <FileText className="w-10 h-10 mx-auto mb-3 opacity-40" />
            <p className="font-medium">No vendor bills</p>
            <p className="text-sm mt-1">Click "New bill" to create one against an item receipt.</p>
          </div>
        ) : (
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Bill #</th>
                <th className="px-4 py-3 text-left font-semibold">Vendor #</th>
                <th className="px-4 py-3 text-left font-semibold">Vendor</th>
                <th className="px-4 py-3 text-left font-semibold">Type</th>
                <th className="px-4 py-3 text-left font-semibold">Bill date</th>
                <th className="px-4 py-3 text-left font-semibold">Due</th>
                <th className="px-4 py-3 text-left font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Total</th>
                <th className="px-4 py-3 text-right font-semibold">Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {bills.map((b) => {
                const status = STATUS_STYLES[b.status] ?? { label: b.status, cls: 'bg-gray-100 text-gray-700' };
                return (
                  <tr key={b.id} className="hover:bg-gray-50/50">
                    <td className="px-4 py-3">
                      <Link href={`/admin/vendor-bills/${b.id}`} className="font-mono text-xs text-rose-700 hover:underline">
                        {b.internal_number}
                      </Link>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-gray-500">{b.vendor_bill_number ?? '—'}</td>
                    <td className="px-4 py-3 text-gray-900">{b.vendor_name ?? '—'}</td>
                    <td className="px-4 py-3 text-xs text-gray-500">{TYPE_LABELS[b.bill_type] ?? b.bill_type}</td>
                    <td className="px-4 py-3 text-gray-500">{formatDate(b.bill_date)}</td>
                    <td className="px-4 py-3 text-gray-500">{formatDate(b.due_date)}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold ${status.cls}`}>
                        {status.label}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right text-gray-700">{formatMoney(b.total)}</td>
                    <td className="px-4 py-3 text-right font-semibold text-gray-900">{formatMoney(b.balance)}</td>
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
