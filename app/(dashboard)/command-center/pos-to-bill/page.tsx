'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import {
  ClipboardList, ArrowLeft, Loader2, RefreshCw, Search,
  ChevronDown, ChevronUp, ExternalLink,
} from 'lucide-react';

interface PendingBillReceipt {
  netsuite_internal_id: string;
  document_number: string;
  receive_date: string;
  po_number: string;
  po_date: string;
  po_internal_id: string;
  vendor_name: string;
  vendor_internal_id: string;
  amount: string;
  po_amount: string;
  truck: string;
  ticket_number: string;
  shipping_rate_cls: string;
  trucking_company: string;
  sub_truck: string;
  total_landed_cost: string;
  memo: string;
  ordered_by: string;
  created_by: string;
}

interface VendorSummary {
  vendor_name: string;
  receipt_count: string;
  total_receipt_amount: number;
  total_po_amount: number;
  total_shipping: number;
  total_landed_cost: number;
}

interface ApiResponse {
  success: boolean;
  error?: string;
  source_table: string;
  receipts: PendingBillReceipt[];
  summary: VendorSummary[];
  totals: {
    count: number;
    receipt_amount: number;
    po_amount: number;
  };
}

function fmtDate(d: string | null | undefined): string {
  if (!d) return '-';
  try {
    return new Date(d).toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' });
  } catch { return d; }
}

function fmtCurrency(v: string | number | null | undefined): string {
  const n = parseFloat(String(v || '0'));
  if (isNaN(n) || n === 0) return '-';
  return n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

export default function POsToBillPage() {
  const [data, setData] = useState<ApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [vendorFilter, setVendorFilter] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<{ success: boolean; message: string } | null>(null);
  const [expandedVendor, setExpandedVendor] = useState<string | 'all' | null>('all');
  const [limit, setLimit] = useState(200);

  const fetchData = (vendor?: string) => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ action: 'pos_pending_bills', limit: String(limit) });
    if (vendor) params.set('vendor', vendor);
    fetch(`/api/ap-management?${params}`)
      .then(res => res.json())
      .then(json => {
        if (json.success) {
          setData(json);
        } else {
          setError(json.error || 'Failed to load data');
        }
      })
      .catch(err => setError(err.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => { fetchData(); }, []);

  const handleSearch = () => {
    fetchData(vendorFilter);
  };

  const handleSync = async () => {
    setSyncing(true);
    setSyncResult(null);
    try {
      const res = await fetch('/api/sync?action=po_pending_bills&source=manual');
      const json = await res.json();
      if (json.success) {
        setSyncResult({ success: true, message: `Synced ${json.fetched || 0} records` });
        fetchData(vendorFilter);
      } else {
        setSyncResult({ success: false, message: json.error || 'Sync failed' });
      }
    } catch (err: any) {
      setSyncResult({ success: false, message: err.message });
    } finally {
      setSyncing(false);
      setTimeout(() => setSyncResult(null), 6000);
    }
  };

  // Group receipts by vendor
  const receiptsByVendor: Record<string, PendingBillReceipt[]> = {};
  if (data?.receipts) {
    for (const r of data.receipts) {
      const vendor = r.vendor_name || 'Unknown';
      if (!receiptsByVendor[vendor]) receiptsByVendor[vendor] = [];
      receiptsByVendor[vendor].push(r);
    }
  }

  const vendorNames = Object.keys(receiptsByVendor).sort();

  return (
    <div className="max-w-[1400px] mx-auto px-6 py-6">
      {/* Header */}
      <Link href="/command-center" className="text-blue-600 hover:underline text-sm flex items-center gap-1 mb-3">
        <ArrowLeft className="w-4 h-4" /> Back to Command Center
      </Link>

      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-amber-100 flex items-center justify-center">
            <ClipboardList className="w-5 h-5 text-amber-600" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-gray-900">POs to Bill</h1>
            <p className="text-sm text-gray-500">Item receipts awaiting vendor bills</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          {syncResult && (
            <span className={`text-sm ${syncResult.success ? 'text-green-600' : 'text-red-600'}`}>
              {syncResult.message}
            </span>
          )}
          <button
            onClick={handleSync}
            disabled={syncing}
            className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 text-sm"
          >
            {syncing ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            Sync from NetSuite
          </button>
        </div>
      </div>

      {/* Error */}
      {error && (
        <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-red-700 text-sm">{error}</div>
      )}

      {/* Summary Cards */}
      {data && (
        <div className="grid grid-cols-4 gap-4 mb-6">
          <div className="bg-white rounded-xl border p-4">
            <div className="text-3xl font-bold text-gray-900">{data.totals.count}</div>
            <div className="text-sm text-gray-500">Receipts Pending Bill</div>
          </div>
          <div className="bg-white rounded-xl border p-4">
            <div className="text-3xl font-bold text-blue-600">{vendorNames.length}</div>
            <div className="text-sm text-gray-500">Vendors</div>
          </div>
          <div className="bg-white rounded-xl border p-4">
            <div className="text-3xl font-bold text-green-600">{fmtCurrency(data.totals.receipt_amount)}</div>
            <div className="text-sm text-gray-500">Receipt Total</div>
          </div>
          <div className="bg-white rounded-xl border p-4">
            <div className="text-3xl font-bold text-amber-600">{fmtCurrency(data.totals.po_amount)}</div>
            <div className="text-sm text-gray-500">PO Total</div>
          </div>
        </div>
      )}

      {/* Search */}
      <div className="flex items-center gap-2 mb-4">
        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            placeholder="Filter by vendor..."
            value={vendorFilter}
            onChange={e => setVendorFilter(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && handleSearch()}
            className="w-full pl-9 pr-3 py-2 border rounded-lg text-sm"
          />
        </div>
        <button
          onClick={handleSearch}
          className="px-4 py-2 bg-gray-100 rounded-lg hover:bg-gray-200 text-sm"
        >
          Search
        </button>
      </div>

      {/* Loading */}
      {loading && (
        <div className="flex items-center justify-center py-20 text-gray-400">
          <Loader2 className="w-6 h-6 animate-spin mr-2" /> Loading...
        </div>
      )}

      {/* Vendor Groups */}
      {!loading && data && vendorNames.length === 0 && (
        <div className="text-center py-16 text-gray-400">No pending bills found</div>
      )}

      {!loading && vendorNames.map(vendor => {
        const receipts = receiptsByVendor[vendor];
        const isExpanded = expandedVendor === 'all' || expandedVendor === vendor;
        const vendorTotal = receipts.reduce((s, r) => s + (parseFloat(r.amount || '0') || 0), 0);
        const poTotal = receipts.reduce((s, r) => s + (parseFloat(r.po_amount || '0') || 0), 0);

        return (
          <div key={vendor} className="mb-3">
            {/* Vendor Header */}
            <button
              onClick={() => setExpandedVendor(isExpanded && expandedVendor !== 'all' ? null : vendor)}
              className="w-full flex items-center justify-between bg-white border rounded-xl px-5 py-3 hover:bg-gray-50 transition-colors"
            >
              <div className="flex items-center gap-3">
                {isExpanded ? <ChevronUp className="w-4 h-4 text-gray-400" /> : <ChevronDown className="w-4 h-4 text-gray-400" />}
                <span className="font-semibold text-gray-900">{vendor}</span>
                <span className="text-xs bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full">{receipts.length} receipts</span>
              </div>
              <div className="flex items-center gap-6 text-sm">
                <span className="text-gray-500">Receipt: <span className="font-medium text-gray-900">{fmtCurrency(vendorTotal)}</span></span>
                <span className="text-gray-500">PO: <span className="font-medium text-gray-900">{fmtCurrency(poTotal)}</span></span>
              </div>
            </button>

            {/* Receipts Table */}
            {isExpanded && (
              <div className="border border-t-0 rounded-b-xl overflow-hidden">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-gray-50 text-left">
                      <th className="px-4 py-2 text-xs font-medium text-gray-500 uppercase">Receipt Date</th>
                      <th className="px-4 py-2 text-xs font-medium text-gray-500 uppercase">Receipt #</th>
                      <th className="px-4 py-2 text-xs font-medium text-gray-500 uppercase">PO #</th>
                      <th className="px-4 py-2 text-xs font-medium text-gray-500 uppercase">PO Date</th>
                      <th className="px-4 py-2 text-xs font-medium text-gray-500 uppercase">Truck</th>
                      <th className="px-4 py-2 text-xs font-medium text-gray-500 uppercase">Ticket</th>
                      <th className="px-4 py-2 text-xs font-medium text-gray-500 uppercase text-right">Amount</th>
                      <th className="px-4 py-2 text-xs font-medium text-gray-500 uppercase text-right">Shipping</th>
                      <th className="px-4 py-2 text-xs font-medium text-gray-500 uppercase text-right">Landed Cost</th>
                      <th className="px-4 py-2 text-xs font-medium text-gray-500 uppercase">Ordered By</th>
                    </tr>
                  </thead>
                  <tbody>
                    {receipts.map((r, idx) => (
                      <tr key={`${r.netsuite_internal_id}-${idx}`} className="border-t hover:bg-gray-50">
                        <td className="px-4 py-2 text-gray-700">{fmtDate(r.receive_date)}</td>
                        <td className="px-4 py-2 font-medium text-blue-700">{r.document_number || '-'}</td>
                        <td className="px-4 py-2 text-gray-700">{r.po_number || '-'}</td>
                        <td className="px-4 py-2 text-gray-700">{fmtDate(r.po_date)}</td>
                        <td className="px-4 py-2 text-gray-700 truncate max-w-[120px]">{r.truck || r.sub_truck || '-'}</td>
                        <td className="px-4 py-2 text-gray-700">{r.ticket_number || '-'}</td>
                        <td className="px-4 py-2 text-right text-gray-900">{fmtCurrency(r.amount)}</td>
                        <td className="px-4 py-2 text-right text-gray-700">{fmtCurrency(r.shipping_rate_cls)}</td>
                        <td className="px-4 py-2 text-right text-gray-700">{fmtCurrency(r.total_landed_cost)}</td>
                        <td className="px-4 py-2 text-gray-500 text-xs truncate max-w-[100px]">{r.ordered_by || r.created_by || '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
