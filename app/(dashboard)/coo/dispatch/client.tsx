'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  Truck, Package, Clock, AlertTriangle, Search, MapPin,
  ChevronLeft, ChevronRight, Loader2, Users, Calendar,
  AlertCircle, CheckCircle, Box, Phone, Navigation,
} from 'lucide-react';

// ─── Types ───────────────────────────────────────────────────
interface Trip {
  truck_name: string; truck_type: string; stop_number: number;
  customer_name: string; customer_phone: string;
  ship_city: string; ship_zip: string; zone_location: string;
  status: string; loading_status: string;
  total_tsv: number; pallet_count: number; cubic_yards: number;
  time_window: string; delivery_notes: string; dispatch_notes: string;
  route_id: number; distance_from_fulfillment: number; shipping_fee: number;
  items: any; sales_order_netsuite_id: string;
  start_delivery_window: string; end_delivery_window: string;
}

interface Capacity {
  truck_name: string; truck_type: string; stop_count: string;
  used_tsv: string; used_pallets: string;
  tsv_limit: number; pallet_limit: number; pct_tsv_used: string;
}

// ─── Helpers ─────────────────────────────────────────────────
function fmt(v: any): string {
  if (v === null || v === undefined) return '—';
  const n = Number(v);
  if (isNaN(n)) return String(v);
  return n.toLocaleString(undefined, { maximumFractionDigits: 1 });
}

function statusBadge(status: string) {
  const colors: Record<string, string> = {
    assigned: 'bg-blue-100 text-blue-700',
    pending: 'bg-amber-100 text-amber-700',
    loaded: 'bg-green-100 text-green-700',
    in_transit: 'bg-purple-100 text-purple-700',
    completed: 'bg-gray-100 text-gray-500',
    cancelled: 'bg-red-100 text-red-500',
  };
  return colors[status] || 'bg-gray-100 text-gray-600';
}

function truckTypeIcon(name: string) {
  if (name?.startsWith('SA')) return '🔸';
  if (name?.startsWith('TA')) return '🔷';
  if (name?.startsWith('FB') || name?.includes('Flat') || name?.includes('Sub_Flat')) return '📦';
  return '🚛';
}

function formatDate(d: string) {
  if (!d) return '';
  const date = new Date(d + 'T00:00:00');
  return date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

function parseItems(items: any): string[] {
  if (!items) return [];
  try {
    const arr = typeof items === 'string' ? JSON.parse(items) : items;
    if (Array.isArray(arr)) return arr.map((i: any) => `${i.product_name || i.name || '?'} x${i.quantity || ''}`);
  } catch {}
  return [];
}

// ─── Main Component ──────────────────────────────────────────
export default function DispatchClient() {
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [zipInput, setZipInput] = useState('');
  const [zip, setZip] = useState('');
  const [expandedTruck, setExpandedTruck] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ date });
      if (search) params.set('search', search);
      if (zip) params.set('zip', zip);
      const res = await fetch(`/api/logistics/schedule?${params}`);
      const d = await res.json();
      if (d.success) setData(d);
    } catch {} finally { setLoading(false); }
  }, [date, search, zip]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const shiftDate = (days: number) => {
    const d = new Date(date + 'T00:00:00');
    d.setDate(d.getDate() + days);
    setDate(d.toISOString().split('T')[0]);
  };

  // Group schedule by truck
  const truckGroups: Record<string, Trip[]> = {};
  (data?.schedule || []).forEach((t: Trip) => {
    if (!truckGroups[t.truck_name]) truckGroups[t.truck_name] = [];
    truckGroups[t.truck_name].push(t);
  });

  const capacityMap: Record<string, Capacity> = {};
  (data?.capacity || []).forEach((c: Capacity) => { capacityMap[c.truck_name] = c; });

  return (
    <div className="max-w-7xl mx-auto px-4 py-6 space-y-5">
      {/* ═══ HEADER ═══ */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-cls-navy">Dispatch Board</h1>
          <p className="text-sm text-gray-500">Schedule, capacity, and customer lookup</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => shiftDate(-1)} className="p-2 rounded-lg hover:bg-gray-100"><ChevronLeft className="w-4 h-4" /></button>
          <input type="date" value={date} onChange={e => setDate(e.target.value)}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm" />
          <button onClick={() => shiftDate(1)} className="p-2 rounded-lg hover:bg-gray-100"><ChevronRight className="w-4 h-4" /></button>
          <button onClick={() => setDate(new Date().toISOString().split('T')[0])}
            className="px-3 py-1.5 text-xs bg-cls-blue text-white rounded-lg hover:bg-cls-navy">Today</button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20 text-gray-400"><Loader2 className="w-6 h-6 animate-spin mr-2" />Loading...</div>
      ) : !data ? (
        <div className="text-red-500">Failed to load</div>
      ) : (
        <>
          {/* ═══ UPCOMING WEEK BAR ═══ */}
          <div className="flex gap-2 overflow-x-auto pb-2">
            {(data.upcoming || []).map((d: any) => {
              const isSelected = d.date === date;
              return (
                <button key={d.date} onClick={() => setDate(d.date)}
                  className={`flex-shrink-0 text-center px-4 py-3 rounded-xl border transition-colors min-w-[90px] ${
                    isSelected ? 'bg-cls-navy text-white border-cls-navy' : 'bg-white border-gray-200 hover:border-cls-blue'}`}>
                  <div className="text-xs font-medium">{formatDate(d.date)}</div>
                  <div className="text-2xl font-bold">{d.stops}</div>
                  <div className="text-xs opacity-70">{d.trucks} trucks</div>
                  {Number(d.unassigned) > 0 && <div className="text-xs text-amber-500 font-medium mt-0.5">{d.unassigned} open</div>}
                </button>
              );
            })}
          </div>

          {/* ═══ KPI ROW ═══ */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-4">
              <div className="flex items-center gap-2 text-gray-500 text-xs mb-1"><Truck className="w-3.5 h-3.5" />STOPS TODAY</div>
              <div className="text-2xl font-bold text-cls-navy">{data.schedule?.length || 0}</div>
            </div>
            <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-4">
              <div className="flex items-center gap-2 text-gray-500 text-xs mb-1"><Package className="w-3.5 h-3.5" />TRUCKS</div>
              <div className="text-2xl font-bold text-cls-navy">{Object.keys(truckGroups).length}</div>
            </div>
            <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-4">
              <div className="flex items-center gap-2 text-amber-500 text-xs mb-1"><AlertTriangle className="w-3.5 h-3.5" />UNASSIGNED</div>
              <div className="text-2xl font-bold text-amber-600">{data.unassigned?.length || 0}</div>
            </div>
            <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-4">
              <div className="flex items-center gap-2 text-red-500 text-xs mb-1"><AlertCircle className="w-3.5 h-3.5" />OVERDUE ORDERS</div>
              <div className="text-2xl font-bold text-red-600">{data.overdue?.length || 0}</div>
            </div>
          </div>

          {/* ═══ FIRST LOADS (Morning Prep) ═══ */}
          {data.firstLoads?.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
              <h3 className="text-sm font-semibold text-amber-800 mb-3 flex items-center gap-2">
                <Clock className="w-4 h-4" /> First Loads — Get These Ready
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {data.firstLoads.map((t: any) => (
                  <div key={t.truck_name} className="bg-white rounded-lg p-3 border border-amber-100">
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-semibold text-sm">{truckTypeIcon(t.truck_name)} {t.truck_name}</span>
                      <span className={`text-xs px-2 py-0.5 rounded-full ${statusBadge(t.loading_status || 'pending')}`}>
                        {t.loading_status || 'pending'}
                      </span>
                    </div>
                    <div className="text-xs text-gray-600">{t.customer_name} — {t.ship_city} {t.ship_zip}</div>
                    {t.items && <div className="text-xs text-gray-500 mt-1">{parseItems(t.items).join(', ')}</div>}
                    {t.cubic_yards && <div className="text-xs text-gray-400 mt-0.5">{fmt(t.cubic_yards)} cu yd · TSV {fmt(t.total_tsv)}</div>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ═══ TRUCK SCHEDULE + CAPACITY ═══ */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-gray-700">Truck Schedule</h3>
            {Object.entries(truckGroups).map(([truck, trips]) => {
              const cap = capacityMap[truck];
              const isOpen = expandedTruck === truck;
              return (
                <div key={truck} className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
                  <button onClick={() => setExpandedTruck(isOpen ? null : truck)}
                    className="w-full px-5 py-4 flex items-center justify-between hover:bg-gray-50 transition-colors">
                    <div className="flex items-center gap-3">
                      <span className="text-lg">{truckTypeIcon(truck)}</span>
                      <div className="text-left">
                        <div className="font-semibold text-gray-900">{truck}</div>
                        <div className="text-xs text-gray-500">{trips.length} stop{trips.length !== 1 ? 's' : ''}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-4">
                      {cap && (
                        <div className="text-right">
                          <div className="text-xs text-gray-500">Capacity</div>
                          <div className="flex items-center gap-2">
                            <div className="w-24 h-2 bg-gray-200 rounded-full overflow-hidden">
                              <div className={`h-full rounded-full ${Number(cap.pct_tsv_used) > 90 ? 'bg-red-500' : Number(cap.pct_tsv_used) > 70 ? 'bg-amber-500' : 'bg-green-500'}`}
                                style={{ width: `${Math.min(Number(cap.pct_tsv_used) || 0, 100)}%` }} />
                            </div>
                            <span className="text-xs font-medium text-gray-600">{cap.pct_tsv_used || 0}%</span>
                          </div>
                        </div>
                      )}
                      <ChevronRight className={`w-4 h-4 text-gray-400 transition-transform ${isOpen ? 'rotate-90' : ''}`} />
                    </div>
                  </button>
                  {isOpen && (
                    <div className="border-t border-gray-100 divide-y divide-gray-50">
                      {trips.map((t, i) => (
                        <div key={i} className="px-5 py-3 flex items-start gap-4 hover:bg-gray-50">
                          <div className="w-6 h-6 rounded-full bg-gray-100 flex items-center justify-center text-xs font-bold text-gray-500 flex-shrink-0 mt-0.5">
                            {t.stop_number}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-medium text-sm text-gray-900">{t.customer_name}</span>
                              <span className={`text-xs px-1.5 py-0.5 rounded ${statusBadge(t.status)}`}>{t.status}</span>
                            </div>
                            <div className="text-xs text-gray-500 mt-0.5">
                              {t.ship_city} {t.ship_zip} {t.zone_location ? `· ${t.zone_location}` : ''}
                              {t.distance_from_fulfillment ? ` · ${fmt(t.distance_from_fulfillment)} mi` : ''}
                            </div>
                            {t.items && <div className="text-xs text-gray-400 mt-0.5">{parseItems(t.items).join(' · ')}</div>}
                            {t.delivery_notes && <div className="text-xs text-amber-600 mt-0.5">📝 {t.delivery_notes}</div>}
                          </div>
                          <div className="text-right flex-shrink-0">
                            <div className="text-xs font-medium text-gray-700">TSV {fmt(t.total_tsv)}</div>
                            {t.time_window && <div className="text-xs text-gray-400">{t.time_window}</div>}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* ═══ UNASSIGNED STOPS ═══ */}
          {data.unassigned?.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
              <h3 className="text-sm font-semibold text-amber-800 mb-3 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4" /> Unassigned Stops ({data.unassigned.length})
              </h3>
              <div className="space-y-2">
                {data.unassigned.map((t: any, i: number) => (
                  <div key={i} className="bg-white rounded-lg p-3 border border-amber-100 flex items-center justify-between">
                    <div>
                      <div className="font-medium text-sm">{t.customer_name}</div>
                      <div className="text-xs text-gray-500">{t.ship_city} {t.ship_zip} · TSV {fmt(t.total_tsv)}</div>
                      {t.items && <div className="text-xs text-gray-400">{parseItems(t.items).join(', ')}</div>}
                    </div>
                    {t.end_delivery_window && (
                      <div className="text-xs text-gray-500 text-right">
                        Window: {t.start_delivery_window || '?'} – {t.end_delivery_window}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ═══ OVERDUE PENDING ORDERS ═══ */}
          {data.overdue?.length > 0 && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-4">
              <h3 className="text-sm font-semibold text-red-800 mb-3 flex items-center gap-2">
                <AlertCircle className="w-4 h-4" /> Overdue Orders — Past Delivery Window ({data.overdue.length})
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-red-600">
                      <th className="pb-2">Customer</th><th className="pb-2">Item</th><th className="pb-2">Qty</th>
                      <th className="pb-2">Amount</th><th className="pb-2">Window End</th><th className="pb-2">Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-red-100">
                    {data.overdue.map((o: any, i: number) => (
                      <tr key={i}>
                        <td className="py-2 font-medium">{o.entity_name?.split('-')[0]}</td>
                        <td className="py-2 text-gray-600">{o.item_name}</td>
                        <td className="py-2">{fmt(o.quantity)}</td>
                        <td className="py-2">${fmt(o.amount)}</td>
                        <td className="py-2 text-red-600 font-medium">{o.end_delivery_window}</td>
                        <td className="py-2 text-gray-500">{o.why_not_on_schedule || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ═══ CUSTOMER LOOKUP + ZIP AVAILABILITY ═══ */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Customer search */}
            <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-5">
              <h3 className="text-sm font-semibold text-gray-700 mb-3 flex items-center gap-2">
                <Search className="w-4 h-4" /> Customer Lookup
              </h3>
              <form onSubmit={e => { e.preventDefault(); setSearch(searchInput); }} className="flex gap-2 mb-3">
                <input type="text" value={searchInput} onChange={e => setSearchInput(e.target.value)}
                  placeholder="Name, phone, or order #..."
                  className="flex-1 px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-cls-blue" />
                <button type="submit" className="px-4 py-2 bg-cls-blue text-white text-sm rounded-lg hover:bg-cls-navy">Search</button>
              </form>
              {data.customerSearch?.length > 0 ? (
                <div className="space-y-2 max-h-[300px] overflow-y-auto">
                  {data.customerSearch.map((r: any, i: number) => (
                    <div key={i} className="border border-gray-100 rounded-lg p-3">
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-sm">{r.customer_name}</span>
                        <span className={`text-xs px-1.5 py-0.5 rounded ${statusBadge(r.status)}`}>{r.status}</span>
                      </div>
                      <div className="text-xs text-gray-500 mt-1">
                        {formatDate(r.date)} · {r.truck_name || 'No truck'} · Stop #{r.stop_number || '?'} · {r.ship_city} {r.ship_zip}
                      </div>
                      {r.items && <div className="text-xs text-gray-400 mt-0.5">{parseItems(r.items).join(', ')}</div>}
                      {r.customer_phone && <div className="text-xs text-gray-400 mt-0.5 flex items-center gap-1"><Phone className="w-3 h-3" />{r.customer_phone}</div>}
                    </div>
                  ))}
                </div>
              ) : search ? (
                <div className="text-sm text-gray-400 text-center py-4">No results for "{search}"</div>
              ) : (
                <div className="text-sm text-gray-400 text-center py-4">Search by customer name, phone, or order number</div>
              )}
            </div>

            {/* ZIP availability */}
            <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-5">
              <h3 className="text-sm font-semibold text-gray-700 mb-3 flex items-center gap-2">
                <MapPin className="w-4 h-4" /> Delivery Availability by ZIP
              </h3>
              <form onSubmit={e => { e.preventDefault(); setZip(zipInput); }} className="flex gap-2 mb-3">
                <input type="text" value={zipInput} onChange={e => setZipInput(e.target.value)}
                  placeholder="Enter ZIP code..."
                  className="flex-1 px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-cls-blue" maxLength={5} />
                <button type="submit" className="px-4 py-2 bg-cls-blue text-white text-sm rounded-lg hover:bg-cls-navy">Check</button>
              </form>
              {data.availability ? (
                <div className="space-y-3">
                  <div className="text-sm text-gray-600">
                    <span className="font-medium">{data.availability.zone}</span> · {fmt(data.availability.distance)} miles from yard
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    {[
                      { label: 'Single Axle', ...data.availability.singleAxle, icon: '🔸' },
                      { label: 'Tandem', ...data.availability.tandem, icon: '🔷' },
                      { label: 'Flatbed', ...data.availability.flatbed, icon: '📦' },
                    ].map(t => (
                      <div key={t.label} className="border border-gray-200 rounded-lg p-3 text-center">
                        <div className="text-lg mb-1">{t.icon}</div>
                        <div className="text-xs font-medium text-gray-700">{t.label}</div>
                        <div className="text-sm font-bold text-cls-navy mt-1">${fmt(t.rate)}</div>
                        <div className="text-xs text-gray-500">{t.leadDays} day lead</div>
                        <div className="text-xs text-green-600 font-medium mt-1">First: {formatDate(t.firstAvailable)}</div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : zip ? (
                <div className="text-sm text-red-500 text-center py-4">ZIP {zip} not found in delivery zones</div>
              ) : (
                <div className="text-sm text-gray-400 text-center py-4">Enter a ZIP to check rates, lead times, and next available dates</div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
