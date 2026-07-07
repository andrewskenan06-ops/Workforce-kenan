'use client';

// Single Purchase Order — view + edit (drafts only) + status actions.

import { useEffect, useState, use } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, CheckCircle, XCircle, Loader2 } from 'lucide-react';
import { PoEditor, type PoFormState } from '@/components/erp/PoEditor';

interface POHeader {
  id: number;
  po_number: string;
  vendor_id: number;
  vendor_name: string | null;
  ship_to_location_id: number | null;
  ship_to_location_name: string | null;
  order_date: string;
  expected_date: string | null;
  status: string;
  payment_terms: string | null;
  subtotal: number;
  freight_estimate: number;
  tax_total: number;
  total: number;
  qty_received_total: number;
  qty_billed_total: number;
  memo: string | null;
  internal_notes: string | null;
  approved_by: string | null;
  approved_at: string | null;
  cancelled_at: string | null;
  cancelled_reason: string | null;
}

interface POLine {
  id: number;
  line_number: number;
  item_id: number | null;
  item_number: string | null;
  item_name: string | null;
  description: string | null;
  qty_ordered: number;
  qty_received: number;
  qty_billed: number;
  unit_cost: number;
  extended: number;
  required_by_date: string | null;
  memo: string | null;
}

const STATUS_STYLES: Record<string, { label: string; cls: string }> = {
  draft:              { label: 'Draft',              cls: 'bg-gray-100 text-gray-700 border-gray-200' },
  pending_approval:   { label: 'Pending approval',   cls: 'bg-amber-100 text-amber-700 border-amber-200' },
  approved:           { label: 'Approved',           cls: 'bg-blue-100 text-blue-700 border-blue-200' },
  partially_received: { label: 'Partially received', cls: 'bg-indigo-100 text-indigo-700 border-indigo-200' },
  received:           { label: 'Received',           cls: 'bg-emerald-100 text-emerald-700 border-emerald-200' },
  closed:             { label: 'Closed',             cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  cancelled:          { label: 'Cancelled',          cls: 'bg-red-100 text-red-700 border-red-200' },
};

export default function PurchaseOrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: idStr } = use(params);
  const id = parseInt(idStr, 10);
  const router = useRouter();

  const [header, setHeader] = useState<POHeader | null>(null);
  const [lines, setLines] = useState<POLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionPending, setActionPending] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/erp/purchase-orders/${id}`);
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Failed to load PO');
        }
        const data = await res.json();
        if (cancelled) return;
        setHeader(data.purchase_order);
        setLines(data.lines ?? []);
      } catch (err: unknown) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load');
      }
      if (!cancelled) setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [id]);

  async function handleAction(action: 'approve' | 'cancel') {
    if (action === 'cancel' && !confirm('Cancel this purchase order? This cannot be undone.')) return;
    setActionPending(true);
    setError('');
    try {
      const body: { action: string; reason?: string } = { action };
      if (action === 'cancel') {
        const reason = prompt('Reason for cancellation? (optional)') || undefined;
        if (reason) body.reason = reason;
      }
      const res = await fetch(`/api/erp/purchase-orders/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Action failed');
      }
      // Re-fetch to refresh
      router.refresh();
      const refresh = await fetch(`/api/erp/purchase-orders/${id}`);
      const data = await refresh.json();
      setHeader(data.purchase_order);
      setLines(data.lines ?? []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Action failed');
    }
    setActionPending(false);
  }

  if (loading) {
    return (
      <div className="p-16 text-center text-gray-400 flex flex-col items-center gap-3">
        <Loader2 className="w-6 h-6 animate-spin" />
        <span className="text-sm">Loading PO…</span>
      </div>
    );
  }

  if (!header) {
    return (
      <div className="max-w-3xl mx-auto p-8 text-center">
        <p className="text-red-600">{error || 'Purchase order not found.'}</p>
        <Link href="/admin/purchase-orders" className="text-sm text-cyan-700 hover:underline mt-4 inline-block">
          ← Back to purchase orders
        </Link>
      </div>
    );
  }

  const statusStyle = STATUS_STYLES[header.status] ?? { label: header.status, cls: 'bg-gray-100 text-gray-700 border-gray-200' };
  const editable = header.status === 'draft';
  const cancellable = header.status !== 'cancelled' && header.status !== 'closed' && header.status !== 'received';
  const approvable = header.status === 'draft' || header.status === 'pending_approval';

  // Build initial form state from loaded data
  const initial: PoFormState = {
    vendor_id: header.vendor_id,
    ship_to_location_id: header.ship_to_location_id,
    order_date: header.order_date.slice(0, 10),
    expected_date: header.expected_date ? header.expected_date.slice(0, 10) : '',
    payment_terms: header.payment_terms ?? '',
    freight_estimate: String(header.freight_estimate ?? 0),
    tax_total: String(header.tax_total ?? 0),
    memo: header.memo ?? '',
    internal_notes: header.internal_notes ?? '',
    lines: lines.map((l) => ({
      id: l.id,
      item_id: l.item_id,
      description: l.description ?? '',
      qty_ordered: String(l.qty_ordered),
      unit_cost: String(l.unit_cost),
      required_by_date: l.required_by_date ? l.required_by_date.slice(0, 10) : '',
      memo: l.memo ?? '',
    })),
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex items-start justify-between">
        <div>
          <Link
            href="/admin/purchase-orders"
            className="text-sm text-gray-500 hover:text-gray-700 inline-flex items-center gap-1 mb-2"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to purchase orders
          </Link>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
            {header.po_number}
            <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${statusStyle.cls}`}>
              {statusStyle.label}
            </span>
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            {header.vendor_name ?? 'Unknown vendor'} • Created {new Date(header.order_date).toLocaleDateString()}
          </p>
        </div>
        <div className="flex gap-2">
          {approvable && (
            <button
              onClick={() => handleAction('approve')}
              disabled={actionPending}
              className="px-4 py-2 text-sm text-white bg-blue-600 rounded-xl hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2 shadow-sm"
            >
              <CheckCircle className="w-4 h-4" /> Approve
            </button>
          )}
          {cancellable && (
            <button
              onClick={() => handleAction('cancel')}
              disabled={actionPending}
              className="px-4 py-2 text-sm text-red-600 bg-red-50 rounded-xl hover:bg-red-100 disabled:opacity-50 flex items-center gap-2"
            >
              <XCircle className="w-4 h-4" /> Cancel
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3">
          {error}
        </div>
      )}

      <PoEditor
        mode="edit"
        poId={id}
        poNumber={header.po_number}
        status={header.status}
        initial={initial}
      />

      {!editable && (
        <p className="text-xs text-gray-400 text-center">
          This PO is {statusStyle.label.toLowerCase()} — fields are read-only. To make changes, create a new PO.
        </p>
      )}
    </div>
  );
}
