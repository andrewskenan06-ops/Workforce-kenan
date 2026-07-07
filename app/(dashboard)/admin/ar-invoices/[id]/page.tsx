'use client';

// AR Invoice detail — read-only.

import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, FileText, Loader2, ShoppingCart } from 'lucide-react';

interface InvoiceHeader {
  id: number;
  invoice_number: string;
  document_type: string;
  sales_order_id: number | null;
  sales_order_number: string | null;
  ecommerce_order_id: number | null;
  customer_id: number | null;
  customer_name_snap: string | null;
  customer_email_snap: string | null;
  customer_phone_snap: string | null;
  ship_to_address_line1: string | null;
  ship_to_city: string | null;
  ship_to_state: string | null;
  ship_to_postal_code: string | null;
  invoice_date: string;
  due_date: string | null;
  status: string;
  subtotal: number;
  tax_total: number;
  shipping_total: number;
  discount_total: number;
  total: number;
  paid_amount: number;
  balance: number;
  total_cogs: number;
  ar_account_name: string | null;
  journal_entry_id: number | null;
  journal_entry_number: string | null;
  memo: string | null;
  posted_at: string | null;
}

interface InvoiceLine {
  id: number;
  line_number: number;
  item_id: number | null;
  item_number: string | null;
  item_name: string | null;
  item_name_snap: string | null;
  description: string | null;
  qty: number;
  uom_name: string | null;
  unit_price: number;
  extended: number;
  unit_cost: number | null;
  extended_cost: number | null;
  revenue_account_name: string | null;
  cogs_account_name: string | null;
}

interface PaymentApp {
  payment_id: number;
  payment_number: string;
  payment_date: string;
  payment_method: string;
  amount_applied: number;
  discount_taken: number;
}

const formatMoney = (n: number | null) =>
  n == null ? '—' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n));

export default function ArInvoiceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: idStr } = use(params);
  const id = parseInt(idStr, 10);

  const [header, setHeader] = useState<InvoiceHeader | null>(null);
  const [lines, setLines] = useState<InvoiceLine[]>([]);
  const [payments, setPayments] = useState<PaymentApp[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/erp/ar-invoices/${id}`);
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Failed to load invoice');
        }
        const data = await res.json();
        if (cancelled) return;
        setHeader(data.ar_invoice);
        setLines(data.lines ?? []);
        setPayments(data.payments ?? []);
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
        <span className="text-sm">Loading invoice…</span>
      </div>
    );
  }

  if (!header) {
    return (
      <div className="max-w-3xl mx-auto p-8 text-center">
        <p className="text-red-600">{error || 'Invoice not found.'}</p>
        <Link href="/admin/ar-invoices" className="text-sm text-teal-700 hover:underline mt-4 inline-block">
          ← Back to invoices
        </Link>
      </div>
    );
  }

  const grossMargin = Number(header.subtotal) - Number(header.total_cogs);
  const gmPct = Number(header.subtotal) > 0 ? (grossMargin / Number(header.subtotal)) * 100 : 0;

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div>
        <Link href="/admin/ar-invoices" className="text-sm text-gray-500 hover:text-gray-700 inline-flex items-center gap-1 mb-2">
          <ArrowLeft className="w-3.5 h-3.5" /> Back to invoices
        </Link>
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
          <FileText className="w-6 h-6 text-teal-600" />
          {header.invoice_number}
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-teal-100 text-teal-700 border border-teal-200">
            {header.status}
          </span>
        </h1>
        <p className="text-sm text-gray-500 mt-1">
          {header.customer_name_snap ?? '—'} • {new Date(header.invoice_date).toLocaleDateString()}
          {header.sales_order_id && (
            <> • <Link href={`/admin/sales-orders/${header.sales_order_id}`} className="text-violet-700 hover:underline">
              <ShoppingCart className="w-3 h-3 inline" /> {header.sales_order_number}
            </Link></>
          )}
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <Card label="Subtotal" value={formatMoney(header.subtotal)} />
        <Card label="Total" value={formatMoney(header.total)} highlight />
        <Card label="Balance" value={formatMoney(header.balance)} highlight={Number(header.balance) > 0} />
        <Card label="Gross margin" value={`${formatMoney(grossMargin)} (${gmPct.toFixed(1)}%)`} />
      </div>

      {/* Lines */}
      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-100">
          <h3 className="text-sm font-semibold text-gray-700">Line items</h3>
        </div>
        <table className="min-w-full text-sm">
          <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
            <tr>
              <th className="px-3 py-2 text-left font-semibold">#</th>
              <th className="px-3 py-2 text-left font-semibold">Item</th>
              <th className="px-3 py-2 text-right font-semibold">Qty</th>
              <th className="px-3 py-2 text-right font-semibold">Unit price</th>
              <th className="px-3 py-2 text-right font-semibold">Extended</th>
              <th className="px-3 py-2 text-right font-semibold">Unit cost</th>
              <th className="px-3 py-2 text-right font-semibold">COGS</th>
              <th className="px-3 py-2 text-right font-semibold">Margin</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {lines.map((l) => {
              const lineMargin = Number(l.extended) - Number(l.extended_cost ?? 0);
              const lineMarginPct = Number(l.extended) > 0 ? (lineMargin / Number(l.extended)) * 100 : 0;
              return (
                <tr key={l.id}>
                  <td className="px-3 py-2 text-xs text-gray-400">{l.line_number}</td>
                  <td className="px-3 py-2">
                    {l.item_number && <div className="font-mono text-xs text-gray-500">{l.item_number}</div>}
                    <div className="text-sm text-gray-900">{l.item_name ?? l.item_name_snap ?? l.description ?? '—'}</div>
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-xs">{Number(l.qty)} {l.uom_name ?? ''}</td>
                  <td className="px-3 py-2 text-right font-mono text-xs">{formatMoney(l.unit_price)}</td>
                  <td className="px-3 py-2 text-right font-mono text-xs font-semibold">{formatMoney(l.extended)}</td>
                  <td className="px-3 py-2 text-right font-mono text-xs text-gray-500">{formatMoney(l.unit_cost)}</td>
                  <td className="px-3 py-2 text-right font-mono text-xs text-gray-500">{formatMoney(l.extended_cost)}</td>
                  <td className="px-3 py-2 text-right font-mono text-xs font-semibold">
                    <span className={lineMargin >= 0 ? 'text-emerald-700' : 'text-red-600'}>
                      {formatMoney(lineMargin)} ({lineMarginPct.toFixed(0)}%)
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot className="bg-gray-50 border-t-2 border-gray-200">
            <tr>
              <td colSpan={4} className="px-3 py-3 text-right text-xs uppercase text-gray-500 font-semibold">Totals</td>
              <td className="px-3 py-3 text-right font-mono font-bold">{formatMoney(header.subtotal)}</td>
              <td></td>
              <td className="px-3 py-3 text-right font-mono font-bold">{formatMoney(header.total_cogs)}</td>
              <td className="px-3 py-3 text-right font-mono font-bold">
                <span className={grossMargin >= 0 ? 'text-emerald-700' : 'text-red-600'}>
                  {formatMoney(grossMargin)} ({gmPct.toFixed(1)}%)
                </span>
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Payments */}
      {payments.length > 0 && (
        <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-100">
            <h3 className="text-sm font-semibold text-gray-700">Payments applied</h3>
          </div>
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
              <tr>
                <th className="px-4 py-2 text-left font-semibold">Payment #</th>
                <th className="px-4 py-2 text-left font-semibold">Date</th>
                <th className="px-4 py-2 text-left font-semibold">Method</th>
                <th className="px-4 py-2 text-right font-semibold">Amount applied</th>
                <th className="px-4 py-2 text-right font-semibold">Discount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {payments.map((p) => (
                <tr key={p.payment_id}>
                  <td className="px-4 py-2">
                    <Link href={`/admin/customer-payments/${p.payment_id}`} className="font-mono text-xs text-green-700 hover:underline">
                      {p.payment_number}
                    </Link>
                  </td>
                  <td className="px-4 py-2 text-xs text-gray-500">{new Date(p.payment_date).toLocaleDateString()}</td>
                  <td className="px-4 py-2 text-xs uppercase text-gray-500">{p.payment_method}</td>
                  <td className="px-4 py-2 text-right font-mono">{formatMoney(p.amount_applied)}</td>
                  <td className="px-4 py-2 text-right font-mono text-xs text-gray-500">
                    {Number(p.discount_taken) > 0 ? formatMoney(p.discount_taken) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* JE link */}
      {header.journal_entry_id && (
        <Link
          href={`/admin/journal-entries/${header.journal_entry_id}`}
          className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm flex items-center gap-3 hover:bg-gray-50"
        >
          <FileText className="w-5 h-5 text-blue-600" />
          <div className="flex-1">
            <div className="text-sm font-semibold text-gray-900">Journal Entry {header.journal_entry_number}</div>
            <p className="text-xs text-gray-500">
              Posted {header.posted_at ? new Date(header.posted_at).toLocaleString() : ''}
              {header.ar_account_name && <> • Dr {header.ar_account_name} / Cr Revenue + Cr Inventory</>}
            </p>
          </div>
        </Link>
      )}

      {header.memo && (
        <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
          <h3 className="text-xs uppercase tracking-wide text-gray-500 font-semibold mb-2">Memo</h3>
          <p className="text-sm text-gray-700 whitespace-pre-wrap">{header.memo}</p>
        </div>
      )}
    </div>
  );
}

function Card({ label, value, highlight = false }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className={`bg-white border rounded-2xl p-4 ${highlight ? 'border-teal-300 shadow-sm' : 'border-gray-200'}`}>
      <div className="text-xs text-gray-500 uppercase tracking-wide">{label}</div>
      <div className={`text-xl font-bold mt-1 ${highlight ? 'text-teal-700' : 'text-gray-900'}`}>{value}</div>
    </div>
  );
}
