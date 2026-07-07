'use client';

// AR Invoices — list view.

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { FileText, RefreshCw, X, Search } from 'lucide-react';

interface InvoiceRow {
  id: number;
  invoice_number: string;
  document_type: string;
  sales_order_id: number | null;
  ecommerce_order_id: number | null;
  customer_id: number | null;
  customer_name_snap: string | null;
  invoice_date: string;
  due_date: string | null;
  status: string;
  subtotal: number;
  tax_total: number;
  shipping_total: number;
  total: number;
  paid_amount: number;
  balance: number;
  total_cogs: number;
  journal_entry_number: string | null;
}

const STATUS_STYLES: Record<string, { label: string; cls: string }> = {
  draft:   { label: 'Draft',   cls: 'bg-gray-100 text-gray-700' },
  open:    { label: 'Open',    cls: 'bg-blue-100 text-blue-700' },
  partial: { label: 'Partial', cls: 'bg-amber-100 text-amber-700' },
  paid:    { label: 'Paid',    cls: 'bg-emerald-100 text-emerald-700' },
  voided:  { label: 'Voided',  cls: 'bg-red-100 text-red-700' },
};

const STATUS_FILTERS = ['all', 'open', 'partial', 'paid', 'voided'];

const formatMoney = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n));

const formatDate = (d: string | null) =>
  d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';

export default function ArInvoicesPage() {
  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const fetchInvoices = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('q', search.trim());
      if (statusFilter !== 'all') params.set('status', statusFilter);
      const url = `/api/erp/ar-invoices${params.toString() ? '?' + params.toString() : ''}`;
      const res = await fetch(url);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) setError('You need to sign in.');
        else if (res.status === 403) setError('AR module is not enabled for your tenant.');
        else setError(data.error || 'Failed to load invoices');
        setInvoices([]);
      } else {
        const data = await res.json();
        setInvoices(data.ar_invoices ?? []);
      }
    } catch {
      setError('Network error');
    }
    setLoading(false);
  }, [search, statusFilter]);

  useEffect(() => {
    fetchInvoices();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter]);

  // Rollup totals
  const totals = invoices.reduce(
    (acc, r) => {
      acc.total += Number(r.total);
      acc.balance += Number(r.balance);
      acc.cogs += Number(r.total_cogs);
      return acc;
    },
    { total: 0, balance: 0, cogs: 0 }
  );
  const gm = totals.total - totals.cogs;
  const gmPct = totals.total > 0 ? (gm / totals.total) * 100 : 0;

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
            <div className="w-10 h-10 bg-teal-100 rounded-xl flex items-center justify-center">
              <FileText className="w-5 h-5 text-teal-600" />
            </div>
            AR Invoices
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            Customer invoices. Posts Dr AR / Cr Revenue + Dr COGS / Cr Inventory at creation.
          </p>
        </div>
        <Link
          href="/admin/sales-orders"
          className="px-3 py-2 text-sm text-violet-700 bg-violet-50 rounded-xl hover:bg-violet-100 flex items-center gap-2"
        >
          Create from Sales Order
        </Link>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <Card label="Count" value={String(invoices.length)} />
        <Card label="Total" value={formatMoney(totals.total)} />
        <Card label="Open balance" value={formatMoney(totals.balance)} highlight={totals.balance > 0} />
        <Card label="Gross margin" value={`${formatMoney(gm)} (${gmPct.toFixed(1)}%)`} />
      </div>

      {/* Filters */}
      <form onSubmit={(e) => { e.preventDefault(); fetchInvoices(); }} className="flex gap-2 items-center">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text" value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search invoice # or customer"
            className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400"
          />
        </div>
        <button type="submit" className="px-4 py-2 text-sm text-gray-600 bg-gray-100 rounded-xl hover:bg-gray-200">Search</button>
        <div className="flex gap-1.5 ml-auto">
          {STATUS_FILTERS.map(s => (
            <button
              key={s}
              onClick={() => setStatusFilter(s)}
              className={`px-3 py-1 rounded-full text-xs font-medium border ${
                statusFilter === s ? 'bg-teal-600 text-white border-teal-600' : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
              }`}
            >
              {s === 'all' ? 'All' : STATUS_STYLES[s]?.label ?? s}
            </button>
          ))}
        </div>
      </form>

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
            <span className="text-sm">Loading invoices…</span>
          </div>
        ) : invoices.length === 0 ? (
          <div className="p-16 text-center text-gray-400">
            <FileText className="w-10 h-10 mx-auto mb-3 opacity-40" />
            <p className="font-medium">No AR invoices yet</p>
            <p className="text-sm mt-1">Open a sales order and click "Invoice" to create the first one.</p>
          </div>
        ) : (
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Invoice #</th>
                <th className="px-4 py-3 text-left font-semibold">Customer</th>
                <th className="px-4 py-3 text-left font-semibold">Date</th>
                <th className="px-4 py-3 text-left font-semibold">Due</th>
                <th className="px-4 py-3 text-left font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Subtotal</th>
                <th className="px-4 py-3 text-right font-semibold">Total</th>
                <th className="px-4 py-3 text-right font-semibold">Paid</th>
                <th className="px-4 py-3 text-right font-semibold">Balance</th>
                <th className="px-4 py-3 text-right font-semibold">COGS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {invoices.map((r) => {
                const status = STATUS_STYLES[r.status] ?? { label: r.status, cls: 'bg-gray-100 text-gray-700' };
                return (
                  <tr key={r.id} className="hover:bg-gray-50/50">
                    <td className="px-4 py-3">
                      <Link href={`/admin/ar-invoices/${r.id}`} className="font-mono text-xs text-teal-700 hover:underline">
                        {r.invoice_number}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-gray-900 truncate max-w-[180px]">{r.customer_name_snap ?? '—'}</td>
                    <td className="px-4 py-3 text-gray-500 whitespace-nowrap">{formatDate(r.invoice_date)}</td>
                    <td className="px-4 py-3 text-gray-500 whitespace-nowrap">{formatDate(r.due_date)}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold ${status.cls}`}>
                        {status.label}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right text-xs font-mono">{formatMoney(r.subtotal)}</td>
                    <td className="px-4 py-3 text-right font-semibold text-gray-900">{formatMoney(r.total)}</td>
                    <td className="px-4 py-3 text-right text-xs font-mono text-gray-500">{formatMoney(r.paid_amount)}</td>
                    <td className={`px-4 py-3 text-right font-mono ${Number(r.balance) > 0 ? 'text-amber-700 font-semibold' : 'text-gray-400'}`}>
                      {formatMoney(r.balance)}
                    </td>
                    <td className="px-4 py-3 text-right text-xs font-mono text-gray-500">{formatMoney(r.total_cogs)}</td>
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

function Card({ label, value, highlight = false }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className={`bg-white border rounded-2xl p-4 ${highlight ? 'border-amber-300' : 'border-gray-200'}`}>
      <div className="text-xs text-gray-500 uppercase tracking-wide">{label}</div>
      <div className={`text-xl font-bold mt-1 ${highlight ? 'text-amber-700' : 'text-gray-900'}`}>{value}</div>
    </div>
  );
}
