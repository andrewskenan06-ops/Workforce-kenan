'use client';

// Delivery stop detail — read-only for Phase 1. Driver/loader actions
// wire up in Phase 3/4.

import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Loader2, Package, Truck, MapPin, Clock, FileText, Phone } from 'lucide-react';

interface Stop {
  id: number;
  stop_number: string;
  status: string;
  sales_order_id: number | null;
  so_number: string | null;
  route_number: string | null;
  truck_number: string | null;
  truck_name: string | null;
  truck_type_code: string | null;
  sequence: number | null;
  load_number: number | null;
  customer_name_snap: string | null;
  customer_phone_snap: string | null;
  alternate_phone: string | null;
  ship_address: string | null;
  ship_city: string | null;
  ship_state: string | null;
  ship_zip: string | null;
  zone_location: string | null;
  zone: string | null;
  distance_from_fc: number | null;
  delivery_date: string;
  delivery_window: string | null;
  scheduled_time: string | null;
  time_window: string | null;
  total_tsv: number | null;
  pallet_count: number | null;
  cubic_yards: number | null;
  items: unknown;
  drive_to_minutes: number | null;
  load_time_minutes: number | null;
  unload_time_minutes: number | null;
  ready_to_load_at: string | null;
  released_at: string | null;
  loading_started_at: string | null;
  loaded_at: string | null;
  trip_started_at: string | null;
  arrived_at: string | null;
  delivered_at: string | null;
  is_skipped: boolean;
  skipped_at: string | null;
  skip_reason: string | null;
  photo_urls: string[] | null;
  delivery_notes: string | null;
  dispatch_notes: string | null;
  delivery_instructions: string | null;
  material_placement: string | null;
  shipping_fee: number | null;
  invoice_id: number | null;
  invoice_number: string | null;
  source: string;
  legacy_trip_id: number | null;
  created_at: string;
}

const STATUS_STYLES: Record<string, { label: string; cls: string }> = {
  unscheduled: { label: 'Unscheduled', cls: 'bg-gray-100 text-gray-700' },
  scheduled:   { label: 'Scheduled',   cls: 'bg-blue-100 text-blue-700' },
  released:    { label: 'Released',    cls: 'bg-cyan-100 text-cyan-700' },
  loading:     { label: 'Loading',     cls: 'bg-amber-100 text-amber-700' },
  loaded:      { label: 'Loaded',      cls: 'bg-indigo-100 text-indigo-700' },
  in_transit:  { label: 'In transit',  cls: 'bg-violet-100 text-violet-700' },
  arrived:     { label: 'Arrived',     cls: 'bg-purple-100 text-purple-700' },
  delivered:   { label: 'Delivered',   cls: 'bg-emerald-100 text-emerald-700' },
  skipped:     { label: 'Skipped',     cls: 'bg-orange-100 text-orange-700' },
  cancelled:   { label: 'Cancelled',   cls: 'bg-red-100 text-red-700' },
};

const formatMoney = (n: number | null) =>
  n == null ? '—' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n));

export default function DeliveryStopDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: idStr } = use(params);
  const id = parseInt(idStr, 10);

  const [stop, setStop] = useState<Stop | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/erp/logistics/delivery-stops/${id}`);
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Failed to load');
        }
        const data = await res.json();
        if (cancelled) return;
        setStop(data.delivery_stop);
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
        <span className="text-sm">Loading stop…</span>
      </div>
    );
  }
  if (!stop) {
    return (
      <div className="max-w-3xl mx-auto p-8 text-center">
        <p className="text-red-600">{error || 'Stop not found.'}</p>
        <Link href="/admin/logistics/delivery-stops" className="text-sm text-cyan-700 hover:underline mt-4 inline-block">
          ← Back to delivery stops
        </Link>
      </div>
    );
  }

  const status = STATUS_STYLES[stop.status] ?? { label: stop.status, cls: 'bg-gray-100 text-gray-700' };

  // Pull item array if shape is [{...}, ...]
  const itemList = Array.isArray(stop.items) ? (stop.items as Array<Record<string, unknown>>) : [];

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div>
        <Link href="/admin/logistics/delivery-stops" className="text-sm text-gray-500 hover:text-gray-700 inline-flex items-center gap-1 mb-2">
          <ArrowLeft className="w-3.5 h-3.5" /> Back to delivery stops
        </Link>
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
          <Package className="w-6 h-6 text-cyan-600" />
          {stop.stop_number}
          <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold ${status.cls}`}>
            {status.label}
          </span>
        </h1>
        <p className="text-sm text-gray-500 mt-1">
          {new Date(stop.delivery_date).toLocaleDateString()}
          {stop.time_window && <> • {stop.time_window}</>}
          {stop.truck_number && <> • {stop.truck_number}</>}
          {stop.route_number && <> • Route {stop.route_number}</>}
          {stop.source === 'legacy_bridge' && <> • <span className="text-xs italic text-amber-600">mirrored from legacy</span></>}
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {/* Customer */}
        <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
          <h3 className="text-xs uppercase tracking-wide text-gray-500 font-semibold mb-3">Customer</h3>
          <div className="text-sm font-semibold text-gray-900">{stop.customer_name_snap ?? '—'}</div>
          {stop.customer_phone_snap && (
            <div className="flex items-center gap-1.5 text-xs text-gray-500 mt-1">
              <Phone className="w-3 h-3" /> {stop.customer_phone_snap}
            </div>
          )}
          {stop.alternate_phone && (
            <div className="flex items-center gap-1.5 text-xs text-gray-500">
              <Phone className="w-3 h-3" /> {stop.alternate_phone} <span className="text-gray-400">(alt)</span>
            </div>
          )}
        </div>

        {/* Ship-to */}
        <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
          <h3 className="text-xs uppercase tracking-wide text-gray-500 font-semibold mb-3 flex items-center gap-1">
            <MapPin className="w-3 h-3" /> Ship to
          </h3>
          <div className="text-sm text-gray-900">{stop.ship_address ?? '—'}</div>
          {stop.ship_city && (
            <div className="text-xs text-gray-500 mt-0.5">
              {stop.ship_city}{stop.ship_state ? `, ${stop.ship_state}` : ''} {stop.ship_zip ?? ''}
            </div>
          )}
          {stop.zone_location && <div className="text-xs text-gray-400 mt-1">Zone: {stop.zone_location} {stop.zone && `(${stop.zone})`}</div>}
          {stop.distance_from_fc != null && (
            <div className="text-xs text-gray-400">{Number(stop.distance_from_fc).toFixed(1)} mi from FC</div>
          )}
        </div>
      </div>

      {/* Sizing */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <Card label="TSV" value={formatMoney(stop.total_tsv)} />
        <Card label="Pallets" value={stop.pallet_count != null ? Number(stop.pallet_count).toFixed(1) : '—'} />
        <Card label="Cubic yards" value={stop.cubic_yards != null ? Number(stop.cubic_yards).toFixed(1) : '—'} />
        <Card label="Shipping fee" value={formatMoney(stop.shipping_fee)} />
      </div>

      {/* Timeline */}
      <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
        <h3 className="text-xs uppercase tracking-wide text-gray-500 font-semibold mb-4 flex items-center gap-1">
          <Clock className="w-3 h-3" /> Fulfillment timeline
        </h3>
        <div className="space-y-2 text-sm">
          <TimelineRow label="Ready to load" value={stop.ready_to_load_at} />
          <TimelineRow label="Released for loading" value={stop.released_at} />
          <TimelineRow label="Loading started" value={stop.loading_started_at} />
          <TimelineRow label="Loaded" value={stop.loaded_at} />
          <TimelineRow label="Trip started" value={stop.trip_started_at} />
          <TimelineRow label="Arrived" value={stop.arrived_at} />
          <TimelineRow label="Delivered" value={stop.delivered_at} />
          {stop.is_skipped && <TimelineRow label={`Skipped — ${stop.skip_reason ?? ''}`} value={stop.skipped_at} skipped />}
        </div>
      </div>

      {/* Items (from JSONB snapshot) */}
      {itemList.length > 0 && (
        <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-100">
            <h3 className="text-sm font-semibold text-gray-700">Items on this stop</h3>
          </div>
          <pre className="px-6 py-4 text-[11px] font-mono text-gray-600 overflow-auto max-h-64">
            {JSON.stringify(itemList, null, 2)}
          </pre>
        </div>
      )}

      {/* Photos */}
      {stop.photo_urls && stop.photo_urls.length > 0 && (
        <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
          <h3 className="text-xs uppercase tracking-wide text-gray-500 font-semibold mb-3">Proof of delivery</h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {stop.photo_urls.map((url, idx) => (
              <a key={idx} href={url} target="_blank" rel="noopener noreferrer" className="block">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={url} alt={`Delivery photo ${idx + 1}`} className="w-full h-32 object-cover rounded-lg border border-gray-200 hover:opacity-90" />
              </a>
            ))}
          </div>
        </div>
      )}

      {/* Notes */}
      {(stop.delivery_notes || stop.dispatch_notes || stop.material_placement) && (
        <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm space-y-3">
          {stop.delivery_notes && (
            <div>
              <div className="text-xs uppercase tracking-wide text-gray-500 font-semibold mb-1">Delivery notes</div>
              <p className="text-sm text-gray-700 whitespace-pre-wrap">{stop.delivery_notes}</p>
            </div>
          )}
          {stop.dispatch_notes && (
            <div>
              <div className="text-xs uppercase tracking-wide text-gray-500 font-semibold mb-1">Dispatch notes</div>
              <p className="text-sm text-gray-700 whitespace-pre-wrap">{stop.dispatch_notes}</p>
            </div>
          )}
          {stop.material_placement && (
            <div>
              <div className="text-xs uppercase tracking-wide text-gray-500 font-semibold mb-1">Material placement</div>
              <p className="text-sm text-gray-700 whitespace-pre-wrap">{stop.material_placement}</p>
            </div>
          )}
        </div>
      )}

      {/* Invoice link */}
      {stop.invoice_id && (
        <Link
          href={`/admin/ar-invoices/${stop.invoice_id}`}
          className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm flex items-center gap-3 hover:bg-gray-50"
        >
          <FileText className="w-5 h-5 text-teal-600" />
          <div className="flex-1">
            <div className="text-sm font-semibold text-gray-900">Invoice {stop.invoice_number}</div>
            <p className="text-xs text-gray-500">This delivery has been billed.</p>
          </div>
        </Link>
      )}
    </div>
  );
}

function Card({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm">
      <div className="text-xs text-gray-500 uppercase tracking-wide">{label}</div>
      <div className="text-xl font-bold mt-1 text-gray-900">{value}</div>
    </div>
  );
}

function TimelineRow({ label, value, skipped = false }: { label: string; value: string | null; skipped?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <span className={`text-gray-600 ${skipped ? 'text-orange-700 font-semibold' : ''}`}>{label}</span>
      <span className="text-xs font-mono text-gray-500">
        {value ? new Date(value).toLocaleString() : <span className="text-gray-300">—</span>}
      </span>
    </div>
  );
}
