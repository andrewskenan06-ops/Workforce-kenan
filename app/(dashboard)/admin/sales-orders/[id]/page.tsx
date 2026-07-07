'use client';

// Sales Order detail — read-only view.

import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Loader2, ShoppingCart, Truck, FileText } from 'lucide-react';

interface SoHeader {
  id: number;
  so_number: string;
  source: string;
  source_display: string | null;
  ecommerce_order_id: number | null;
  ecommerce_order_number: string | null;
  netsuite_id: string | null;
  netsuite_order_number: string | null;
  customer_name_snap: string | null;
  customer_email_snap: string | null;
  customer_phone_snap: string | null;
  ship_to_name: string | null;
  ship_to_address_line1: string | null;
  ship_to_address_line2: string | null;
  ship_to_city: string | null;
  ship_to_state: string | null;
  ship_to_postal_code: string | null;
  ship_to_delivery_notes: string | null;
  zone_location: string | null;
  order_date: string;
  target_delivery_date: string | null;
  delivery_window_start: string | null;
  delivery_window_end: string | null;
  status: string;
  payment_status: string | null;
  fulfillment_status: string | null;
  subtotal: number;
  tax_total: number;
  shipping_total: number;
  total: number;
  truck_type: string | null;
  pallet_count: number | null;
  total_tsv: number | null;
  memo: string | null;
  dispatch_notes: string | null;
}

interface SoLine {
  id: number;
  line_number: number;
  item_id: number | null;
  item_number: string | null;
  item_name: string | null;
  item_name_snap: string | null;
  item_netsuite_id_snap: string | null;
  description: string | null;
  qty_ordered: number;
  qty_fulfilled: number;
  qty_invoiced: number;
  uom_name: string | null;
  unit_price: number;
  extended: number;
  image_url: string | null;
}

const formatMoney = (n: number | null) =>
  n == null ? '—' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n));

export default function SalesOrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const router = useRouter();
  const { id: idStr } = use(params);
  const id = parseInt(idStr, 10);

  const [header, setHeader] = useState<SoHeader | null>(null);
  const [lines, setLines] = useState<SoLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [invoicing, setInvoicing] = useState(false);
  const [invoiceError, setInvoiceError] = useState('');

  const handleInvoice = async () => {
    if (invoicing) return;
    setInvoicing(true);
    setInvoiceError('');
    try {
      const res = await fetch('/api/erp/ar-invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sales_order_id: id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create invoice');
      router.push(`/admin/ar-invoices/${data.id}`);
    } catch (err: unknown) {
      setInvoiceError(err instanceof Error ? err.message : 'Failed to create invoice');
      setInvoicing(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/erp/sales-orders/${id}`);
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Failed to load sales order');
        }
        const data = await res.json();
        if (cancelled) return;
        setHeader(data.sales_order);
        setLines(data.lines ?? []);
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
        <span className="text-sm">Loading sales order…</span>
      </div>
    );
  }

  if (!header) {
    return (
      <div className="max-w-3xl mx-auto p-8 text-center">
        <p className="text-red-600">{error || 'Sales order not found.'}</p>
        <Link href="/admin/sales-orders" className="text-sm text-violet-700 hover:underline mt-4 inline-block">
          ← Back to sales orders
        </Link>
      </div>
    );
  }

  const canInvoice = !['invoiced', 'closed', 'cancelled', 'voided'].includes(header.status);

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div className="flex-1 min-w-0">
          <Link href="/admin/sales-orders" className="text-sm text-gray-500 hover:text-gray-700 inline-flex items-center gap-1 mb-2">
            <ArrowLeft className="w-3.5 h-3.5" /> Back to sales orders
          </Link>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
            <ShoppingCart className="w-6 h-6 text-violet-600" />
            {header.so_number}
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-violet-100 text-violet-700 border border-violet-200">
              {header.status}
            </span>
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            Source: <span className="font-semibold">{header.source_display ?? header.source}</span>
            {header.ecommerce_order_number && <> • Ecom #{header.ecommerce_order_number}</>}
            {header.netsuite_order_number && <> • NetSuite #{header.netsuite_order_number}</>}
            {' • '}{new Date(header.order_date).toLocaleDateString()}
          </p>
        </div>
        {canInvoice && (
          <button
            onClick={handleInvoice}
            disabled={invoicing}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-teal-600 text-white text-sm font-semibold shadow-sm hover:bg-teal-700 disabled:bg-teal-300 disabled:cursor-not-allowed"
          >
            {invoicing ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
            {invoicing ? 'Creating…' : 'Invoice this SO'}
          </button>
        )}
      </div>
      {invoiceError && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-700">{invoiceError}</div>
      )}

      {/* Customer + ship-to */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
          <h3 className="text-xs uppercase tracking-wide text-gray-500 font-semibold mb-3">Customer</h3>
          <div className="text-sm text-gray-900">{header.customer_name_snap ?? '—'}</div>
          {header.customer_email_snap && <div className="text-xs text-gray-500 mt-1">{header.customer_email_snap}</div>}
          {header.customer_phone_snap && <div className="text-xs text-gray-500">{header.customer_phone_snap}</div>}
        </div>
        <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
          <h3 className="text-xs uppercase tracking-wide text-gray-500 font-semibold mb-3 flex items-center gap-1">
            <Truck className="w-3 h-3" /> Ship to
          </h3>
          <div className="text-sm text-gray-900">{header.ship_to_name ?? header.ship_to_address_line1 ?? '—'}</div>
          {header.ship_to_address_line1 && header.ship_to_name && (
            <div className="text-xs text-gray-500 mt-0.5">{header.ship_to_address_line1}</div>
          )}
          {header.ship_to_city && (
            <div className="text-xs text-gray-500">
              {header.ship_to_city}{header.ship_to_state ? `, ${header.ship_to_state}` : ''} {header.ship_to_postal_code ?? ''}
            </div>
          )}
          {header.zone_location && <div className="text-xs text-gray-400 mt-1">Zone: {header.zone_location}</div>}
          {header.ship_to_delivery_notes && (
            <div className="text-xs text-gray-500 mt-2 italic">{header.ship_to_delivery_notes}</div>
          )}
        </div>
      </div>

      {/* Logistics card */}
      {(header.truck_type || header.pallet_count || header.total_tsv) && (
        <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
          <h3 className="text-xs uppercase tracking-wide text-gray-500 font-semibold mb-3">Logistics</h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <Metric label="Truck type" value={header.truck_type ?? '—'} />
            <Metric label="Pallets" value={header.pallet_count != null ? String(header.pallet_count) : '—'} />
            <Metric label="TSV total" value={header.total_tsv != null ? String(header.total_tsv) : '—'} />
            <Metric
              label="Delivery target"
              value={header.target_delivery_date ? new Date(header.target_delivery_date).toLocaleDateString() : '—'}
            />
          </div>
        </div>
      )}

      {/* Lines */}
      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-100">
          <h3 className="text-sm font-semibold text-gray-700">Line items</h3>
        </div>
        {lines.length === 0 ? (
          <div className="p-8 text-center text-gray-400 text-sm">No lines on this order.</div>
        ) : (
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
              <tr>
                <th className="px-3 py-2 text-left font-semibold w-8">#</th>
                <th className="px-3 py-2 text-left font-semibold">Item</th>
                <th className="px-3 py-2 text-right font-semibold">Qty</th>
                <th className="px-3 py-2 text-left font-semibold">UOM</th>
                <th className="px-3 py-2 text-right font-semibold">Unit price</th>
                <th className="px-3 py-2 text-right font-semibold">Extended</th>
                <th className="px-3 py-2 text-left font-semibold">Resolved</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {lines.map((l) => (
                <tr key={l.id}>
                  <td className="px-3 py-2 text-xs text-gray-400">{l.line_number}</td>
                  <td className="px-3 py-2">
                    {l.item_number && <div className="font-mono text-xs text-gray-500">{l.item_number}</div>}
                    <div className="text-sm text-gray-900">{l.item_name ?? l.item_name_snap ?? l.description ?? '—'}</div>
                    {l.item_netsuite_id_snap && (
                      <div className="text-[10px] text-gray-400">ns:{l.item_netsuite_id_snap}</div>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-xs">{Number(l.qty_ordered)}</td>
                  <td className="px-3 py-2 text-xs text-gray-500">{l.uom_name ?? '—'}</td>
                  <td className="px-3 py-2 text-right font-mono text-xs">{formatMoney(l.unit_price)}</td>
                  <td className="px-3 py-2 text-right font-mono text-xs font-semibold">{formatMoney(l.extended)}</td>
                  <td className="px-3 py-2 text-xs">
                    {l.item_id ? (
                      <span className="text-emerald-600">✓ linked</span>
                    ) : (
                      <span className="text-amber-600">unresolved</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Totals */}
      <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
        <div className="ml-auto max-w-xs space-y-2 text-sm">
          <Row label="Subtotal" value={formatMoney(header.subtotal)} />
          <Row label="Tax" value={formatMoney(header.tax_total)} />
          <Row label="Shipping" value={formatMoney(header.shipping_total)} />
          <div className="border-t border-gray-200 pt-2">
            <Row
              label={<span className="font-semibold text-gray-900">Total</span>}
              value={<span className="font-bold text-lg">{formatMoney(header.total)}</span>}
            />
          </div>
        </div>
      </div>

      {header.memo && (
        <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
          <h3 className="text-xs uppercase tracking-wide text-gray-500 font-semibold mb-2">Notes</h3>
          <p className="text-sm text-gray-700 whitespace-pre-wrap">{header.memo}</p>
        </div>
      )}
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[10px] uppercase text-gray-400 tracking-wide font-semibold">{label}</div>
      <div className="text-sm font-semibold text-gray-900 mt-0.5">{value}</div>
    </div>
  );
}

function Row({ label, value }: { label: React.ReactNode; value: React.ReactNode }) {
  return (
    <div className="flex justify-between items-center">
      <span className="text-gray-500">{label}</span>
      <span className="font-mono text-gray-900">{value}</span>
    </div>
  );
}
