'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  Activity, ArrowLeft, Loader2, ChevronDown, ChevronUp,
  AlertTriangle, CheckCircle, Edit3, Save, X, RotateCcw, RefreshCw,
} from 'lucide-react';

interface SubContractRow {
  netsuite_internal_id: string;
  type: string;
  type_id: string;
  document_number: string;
  direct_ship: string;
  truck: string;
  truck_id: string;
  sub_truck: string;
  trucking_company: string;
  trucking_company_id: string;
  sub_contract_company: string;
  entity_name: string;
  entity_id: string;
  delivery_date: string;
  approved_sub_rate: string;
  shipping_rate_cls: string;
  ship_address: string;
  has_sub_bill: string;
  cls_bill_number: string;
  ticket_sub: string;
  last_modified: string;
}

interface WeekGroup {
  weekStart: string;
  weekLabel: string;
  rows: SubContractRow[];
  totalApproved: number;
  totalCls: number;
  count: number;
  unbilledCount: number;
}

interface SummaryStats {
  totalTransactions: number;
  unbilled: number;
  billed: number;
  totalApproved: number;
  totalCls: number;
}

interface TruckingVendor {
  name: string;
  id: string;
}

interface ApiResponse {
  success: boolean;
  summary: SummaryStats;
  companies: string[];
  truckingVendors?: TruckingVendor[];
  weeks: WeekGroup[];
  noDateRows: SubContractRow[];
  error?: string;
}

function fmt(val: string | number | null | undefined): string {
  const n = parseFloat(String(val));
  if (isNaN(n)) return '-';
  return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// Unique key for each row — internal_id may repeat across types
function rowKey(row: SubContractRow): string {
  return `${row.netsuite_internal_id}-${row.type_id}-${row.document_number}`;
}

function isBilled(row: SubContractRow): boolean {
  return !!row.cls_bill_number && row.cls_bill_number !== '';
}

function hasRateMismatch(row: SubContractRow): boolean {
  const approved = parseFloat(row.approved_sub_rate);
  const cls = parseFloat(row.shipping_rate_cls);
  if (isNaN(approved) || isNaN(cls)) return false;
  return Math.abs(approved - cls) > 0.01;
}

function getRowStatus(row: SubContractRow): 'billed' | 'mismatch' | 'unbilled' {
  if (isBilled(row)) return 'billed';
  if (hasRateMismatch(row)) return 'mismatch';
  return 'unbilled';
}

function getDefaultRate(row: SubContractRow): number {
  const approved = parseFloat(row.approved_sub_rate);
  if (!isNaN(approved) && approved > 0) return approved;
  const cls = parseFloat(row.shipping_rate_cls);
  if (!isNaN(cls) && cls > 0) return cls;
  return 0;
}

const STATUS_STYLES = {
  billed: { bg: 'bg-green-50', border: 'border-green-200', text: 'text-green-700', dot: 'bg-green-500', label: 'Billed' },
  mismatch: { bg: 'bg-amber-50', border: 'border-amber-200', text: 'text-amber-700', dot: 'bg-amber-500', label: 'Rate Mismatch' },
  unbilled: { bg: 'bg-red-50', border: 'border-red-200', text: 'text-red-700', dot: 'bg-red-500', label: 'Unbilled' },
};

export default function SubcontractorPage() {
  const [data, setData] = useState<ApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [companyFilter, setCompanyFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [expandedWeeks, setExpandedWeeks] = useState<Set<string>>(new Set());

  // Per-row overrides keyed by rowKey()
  const [rateOverrides, setRateOverrides] = useState<Record<string, number>>({});
  const [companyOverrides, setCompanyOverrides] = useState<Record<string, { name: string; id: string }>>({});

  // Row selection: set of rowKey values
  const [selectedRows, setSelectedRows] = useState<Set<string>>(new Set());

  // Single-row editing state
  const [editingRateKey, setEditingRateKey] = useState<string | null>(null);
  const [editRateValue, setEditRateValue] = useState('');
  const [editingCompanyKey, setEditingCompanyKey] = useState<string | null>(null);

  // Bill generation state
  const [generatingBill, setGeneratingBill] = useState<string | null>(null);
  const [billResult, setBillResult] = useState<{ weekStart: string; success: boolean; message: string } | null>(null);

  // Sync state
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<{ success: boolean; message: string } | null>(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (companyFilter) params.set('company', companyFilter);
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (dateFrom) params.set('from', dateFrom);
      if (dateTo) params.set('to', dateTo);

      const res = await fetch(`/api/admin/sub-contract-data?${params.toString()}`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Failed to fetch data');
      setData(json);
      if (json.weeks?.length > 0) {
        setExpandedWeeks(new Set(json.weeks.slice(0, 3).map((w: WeekGroup) => w.weekStart)));
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [companyFilter, statusFilter, dateFrom, dateTo]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const syncFromNetSuite = async () => {
    setSyncing(true);
    setSyncResult(null);
    try {
      const res = await fetch('/api/sync?action=sub_contract');
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Sync failed');
      setSyncResult({
        success: true,
        message: `Synced ${json.inserted ?? json.fetched ?? 0} records from NetSuite`,
      });
      await fetchData();
    } catch (err: any) {
      setSyncResult({ success: false, message: err.message });
    } finally {
      setSyncing(false);
    }
  };

  const toggleWeek = (weekStart: string) => {
    setExpandedWeeks(prev => {
      const next = new Set(prev);
      if (next.has(weekStart)) next.delete(weekStart);
      else next.add(weekStart);
      return next;
    });
  };

  // Build known companies lookup: start with all trucking vendors from API, then add any from data
  const knownCompanies: { name: string; id: string }[] = [];
  const seenCompanies = new Set<string>();
  // Add all known trucking vendors first
  if (data?.truckingVendors) {
    for (const v of data.truckingVendors) {
      if (!seenCompanies.has(v.id)) {
        seenCompanies.add(v.id);
        knownCompanies.push({ name: v.name, id: v.id });
      }
    }
  }
  // Add any additional companies found in data rows
  if (data?.weeks) {
    for (const week of data.weeks) {
      for (const row of week.rows) {
        if (row.trucking_company && row.trucking_company_id && !seenCompanies.has(row.trucking_company_id)) {
          seenCompanies.add(row.trucking_company_id);
          knownCompanies.push({ name: row.trucking_company, id: row.trucking_company_id });
        }
      }
    }
  }
  knownCompanies.sort((a, b) => a.name.localeCompare(b.name));

  const getEffectiveRate = (row: SubContractRow): number => {
    const key = rowKey(row);
    if (rateOverrides[key] !== undefined) return rateOverrides[key];
    return getDefaultRate(row);
  };

  const getEffectiveCompany = (row: SubContractRow): { name: string; id: string } => {
    const key = rowKey(row);
    if (companyOverrides[key]) return companyOverrides[key];
    return { name: row.trucking_company || '', id: row.trucking_company_id || '' };
  };

  const getWeekTotal = (rows: SubContractRow[]): number => {
    return rows.filter(r => !isBilled(r)).reduce((sum, r) => sum + getEffectiveRate(r), 0);
  };

  // Rate editing
  const startEditRate = (key: string, currentRate: number) => {
    setEditingRateKey(key);
    setEditRateValue(currentRate.toString());
  };

  const saveRate = async (nsId?: string) => {
    if (!editingRateKey) return;
    const val = parseFloat(editRateValue);
    if (isNaN(val) || val < 0) {
      setEditingRateKey(null);
      setEditRateValue('');
      return;
    }
    setRateOverrides(prev => ({ ...prev, [editingRateKey]: val }));
    setEditingRateKey(null);
    setEditRateValue('');

    // Persist to database
    if (!nsId) {
      console.warn('[Rate Save] No netsuite_internal_id — rate only saved in memory');
      return;
    }
    try {
      console.log('[Rate Save] Saving:', { nsId, val });
      const res = await fetch('/api/subcontractor/update-rate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ netsuite_internal_id: nsId, approved_rate: val }),
      });
      const json = await res.json();
      console.log('[Rate Save] Response:', json);
      if (!json.success) {
        alert('Failed to save rate: ' + (json.error || 'Unknown error'));
      }
    } catch (err: any) {
      console.error('[Rate Save] Error:', err);
      alert('Failed to save rate: ' + err.message);
    }
  };

  const cancelRate = () => {
    setEditingRateKey(null);
    setEditRateValue('');
  };

  // Company editing
  const startEditCompany = (key: string) => {
    setEditingCompanyKey(key);
  };

  const selectCompany = (key: string, name: string, id: string) => {
    setCompanyOverrides(prev => ({ ...prev, [key]: { name, id } }));
    setEditingCompanyKey(null);
  };

  const cancelCompany = () => {
    setEditingCompanyKey(null);
  };

  const toggleRow = (key: string) => {
    setSelectedRows(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleAllInWeek = (week: WeekGroup) => {
    const unbilledKeys = week.rows.filter(r => !isBilled(r)).map(r => rowKey(r));
    const allSelected = unbilledKeys.every(k => selectedRows.has(k));
    setSelectedRows(prev => {
      const next = new Set(prev);
      if (allSelected) {
        unbilledKeys.forEach(k => next.delete(k));
      } else {
        unbilledKeys.forEach(k => next.add(k));
      }
      return next;
    });
  };

  const undoBill = async (nsId: string, billNumber: string) => {
    if (!confirm(`Undo billed status for this record?\n\nBill: ${billNumber}`)) return;
    try {
      const res = await fetch('/api/subcontractor/undo-bill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ netsuite_internal_id: nsId }),
      });
      const json = await res.json();
      if (json.success) {
        // Update local state
        if (data) {
          const updated = { ...data };
          updated.weeks = updated.weeks.map(w => ({
            ...w,
            rows: w.rows.map(r =>
              r.netsuite_internal_id === nsId ? { ...r, cls_bill_number: '', has_sub_bill: '' } : r
            ),
          }));
          setData(updated);
        }
      } else {
        alert('Failed: ' + (json.error || 'Unknown error'));
      }
    } catch (err: any) {
      alert('Error: ' + err.message);
    }
  };

  const getSelectedUnbilledRows = (week: WeekGroup): SubContractRow[] => {
    const unbilled = week.rows.filter(r => !isBilled(r));
    const selected = unbilled.filter(r => selectedRows.has(rowKey(r)));
    // If none selected, use all unbilled (backward compat)
    return selected.length > 0 ? selected : unbilled;
  };

  const generateBill = async (week: WeekGroup) => {
    const unbilledRows = getSelectedUnbilledRows(week);
    if (unbilledRows.length === 0) return;

    // Group by effective trucking company
    const byCompany: Record<string, { rows: SubContractRow[]; vendorId: string }> = {};
    for (const row of unbilledRows) {
      const ec = getEffectiveCompany(row);
      const company = ec.name || 'Unknown';
      if (!byCompany[company]) byCompany[company] = { rows: [], vendorId: ec.id };
      byCompany[company].rows.push(row);
      if (ec.id) byCompany[company].vendorId = ec.id;
    }

    setGeneratingBill(week.weekStart);
    setBillResult(null);

    try {
      const results: string[] = [];

      for (const [company, { rows, vendorId }] of Object.entries(byCompany)) {
        if (!vendorId) {
          results.push(`${company}: No vendor ID - assign a trucking company first`);
          continue;
        }

        const lines = rows.map(row => {
          const rate = getEffectiveRate(row);
          const typeLabel = row.type || 'Transaction';
          const fmtDate = row.delivery_date ? new Date(row.delivery_date).toLocaleDateString('en-US') : '';
          const desc = `${typeLabel} ${row.document_number} | ${row.entity_name || ''} | ${fmtDate} | Tkt: ${row.ticket_sub || 'N/A'}`;
          return { rate, description: desc, type_id: row.type_id };
        });

        const transactionIds = rows.map(row => ({
          id: row.netsuite_internal_id,
          type_id: row.type_id,
        }));

        // Generate bill number: "Vendor Name WE M/D/YYYY" (week ending = Sunday)
        const now = new Date();
        const weekEnd = new Date(week.weekStart + 'T00:00:00Z');
        weekEnd.setUTCDate(weekEnd.getUTCDate() + 6); // Sunday
        const weDate = `${weekEnd.getUTCMonth()+1}/${weekEnd.getUTCDate()}/${weekEnd.getUTCFullYear()}`;
        const billNumber = `${company} WE ${weDate}`;

        const res = await fetch('/api/subcontractor/generate-bill', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            vendor_id: vendorId,
            vendor_name: company,
            transaction_ids: transactionIds,
            lines,
            bill_date: now.toISOString(),
            bill_number: billNumber,
            memo: `${billNumber} - ${company} - Week of ${week.weekLabel}`,
          }),
        });

        const data = await res.json();
        if (data.success) {
          results.push(`${company}: Bill #${data.bill_number} created (${data.transactions_marked} records marked)`);
        } else {
          results.push(`${company}: Failed - ${data.error}`);
        }
      }

      setBillResult({
        weekStart: week.weekStart,
        success: results.every(r => !r.includes('Failed') && !r.includes('No vendor ID')),
        message: results.join('\n'),
      });

      setTimeout(() => fetchData(), 2000);
    } catch (err: any) {
      setBillResult({
        weekStart: week.weekStart,
        success: false,
        message: err.message,
      });
    } finally {
      setGeneratingBill(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Link href="/command-center" className="text-gray-400 hover:text-cls-navy transition-colors">
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-amber-100 rounded-xl flex items-center justify-center">
              <Activity className="w-5 h-5 text-amber-600" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-cls-navy">Subcontractor Billing</h1>
              <p className="text-sm text-gray-500">Manage sub trucking bills - ADR, TQL, and more</p>
            </div>
          </div>
        </div>
      </div>

      {/* Summary Cards */}
      {data?.summary && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
          <div className="bg-white rounded-xl border border-gray-200 p-4">
            <p className="text-xs text-gray-500 uppercase tracking-wider">Total Transactions</p>
            <p className="text-2xl font-bold text-cls-navy mt-1">{data.summary.totalTransactions}</p>
          </div>
          <div className="bg-white rounded-xl border border-red-200 p-4">
            <p className="text-xs text-red-500 uppercase tracking-wider">Unbilled</p>
            <p className="text-2xl font-bold text-red-700 mt-1">{data.summary.unbilled}</p>
          </div>
          <div className="bg-white rounded-xl border border-green-200 p-4">
            <p className="text-xs text-green-600 uppercase tracking-wider">Billed</p>
            <p className="text-2xl font-bold text-green-700 mt-1">{data.summary.billed}</p>
          </div>
          <div className="bg-white rounded-xl border border-gray-200 p-4">
            <p className="text-xs text-gray-500 uppercase tracking-wider">Total Approved</p>
            <p className="text-2xl font-bold text-cls-navy mt-1">{fmt(data.summary.totalApproved)}</p>
          </div>
          <div className="bg-white rounded-xl border border-gray-200 p-4">
            <p className="text-xs text-gray-500 uppercase tracking-wider">Total CLS Rate</p>
            <p className="text-2xl font-bold text-cls-navy mt-1">{fmt(data.summary.totalCls)}</p>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="bg-white rounded-xl border border-gray-200 p-4">
        <div className="flex flex-wrap gap-4 items-end">
          <div>
            <label className="block text-xs font-medium text-gray-500 mb-1">Trucking Company</label>
            <select
              value={companyFilter}
              onChange={e => setCompanyFilter(e.target.value)}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm min-w-[200px]"
            >
              <option value="">All Companies</option>
              {data?.companies?.map(c => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-500 mb-1">Status</label>
            <select
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value)}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm"
            >
              <option value="all">All</option>
              <option value="unbilled">Unbilled</option>
              <option value="billed">Billed</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-500 mb-1">From</label>
            <input
              type="date"
              value={dateFrom}
              onChange={e => setDateFrom(e.target.value)}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-500 mb-1">To</label>
            <input
              type="date"
              value={dateTo}
              onChange={e => setDateTo(e.target.value)}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm"
            />
          </div>
          <div className="ml-auto">
            <label className="block text-xs font-medium text-gray-500 mb-1">&nbsp;</label>
            <button
              onClick={syncFromNetSuite}
              disabled={syncing}
              className="flex items-center gap-2 bg-cls-blue text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-blue-700 disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? 'Syncing...' : 'Re-sync NetSuite'}
            </button>
          </div>
        </div>
        {syncResult && (
          <div className={`mt-3 flex items-center gap-2 text-sm ${syncResult.success ? 'text-green-700' : 'text-red-700'}`}>
            {syncResult.success ? <CheckCircle className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
            {syncResult.message}
          </div>
        )}
      </div>

      {/* Loading */}
      {loading && (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="w-8 h-8 animate-spin text-cls-blue" />
          <span className="ml-3 text-gray-500">Loading subcontractor data...</span>
        </div>
      )}

      {/* Error */}
      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-red-700">
          <p className="font-medium">Error loading data</p>
          <p className="text-sm mt-1">{error}</p>
        </div>
      )}

      {/* Week Groups */}
      {!loading && !error && data?.weeks && (
        <div className="space-y-4">
          {data.weeks.length === 0 && (
            <div className="bg-white rounded-xl border border-gray-200 p-12 text-center text-gray-500">
              No transactions found for the selected filters.
            </div>
          )}

          {data.weeks.map(week => {
            const isExpanded = expandedWeeks.has(week.weekStart);
            const unbilledRows = week.rows.filter(r => !isBilled(r));
            const unbilledKeys = unbilledRows.map(r => rowKey(r));
            const selectedInWeek = unbilledKeys.filter(k => selectedRows.has(k)).length;
            const allSelectedInWeek = unbilledKeys.length > 0 && unbilledKeys.every(k => selectedRows.has(k));
            const billableRows = getSelectedUnbilledRows(week);
            const weekBillTotal = billableRows.reduce((sum, r) => sum + getEffectiveRate(r), 0);
            const isGenerating = generatingBill === week.weekStart;
            const result = billResult?.weekStart === week.weekStart ? billResult : null;

            return (
              <div key={week.weekStart} className="bg-white rounded-xl border border-gray-200 overflow-hidden">
                {/* Week Header */}
                <div className="flex items-center justify-between px-5 py-4 hover:bg-gray-50 transition-colors">
                  <button
                    onClick={() => toggleWeek(week.weekStart)}
                    className="flex items-center gap-4 flex-1"
                  >
                    {isExpanded
                      ? <ChevronUp className="w-5 h-5 text-gray-400" />
                      : <ChevronDown className="w-5 h-5 text-gray-400" />
                    }
                    <div className="text-left">
                      <h3 className="font-semibold text-cls-navy">Week of {week.weekLabel}</h3>
                      <p className="text-xs text-gray-500 mt-0.5">
                        {week.count} transaction{week.count !== 1 ? 's' : ''}
                        {week.unbilledCount > 0 && (
                          <span className="text-red-600 ml-2">{week.unbilledCount} unbilled</span>
                        )}
                      </p>
                    </div>
                  </button>
                  <div className="flex items-center gap-6">
                    <div className="text-right">
                      <p className="text-xs text-gray-500">Bill Total</p>
                      <p className="font-semibold text-cls-navy">{fmt(weekBillTotal)}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-xs text-gray-500">CLS Rate</p>
                      <p className="font-semibold text-cls-navy">{fmt(week.totalCls)}</p>
                    </div>
                    {unbilledRows.length > 0 && (
                      <button
                        onClick={(e) => { e.stopPropagation(); generateBill(week); }}
                        disabled={isGenerating}
                        className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                          isGenerating
                            ? 'bg-gray-100 text-gray-400 cursor-not-allowed'
                            : 'bg-amber-500 hover:bg-amber-600 text-white'
                        }`}
                      >
                        {isGenerating ? (
                          <span className="flex items-center gap-2">
                            <Loader2 className="w-4 h-4 animate-spin" />
                            Creating...
                          </span>
                        ) : (
                          `Generate Bill (${selectedInWeek > 0 ? selectedInWeek : unbilledRows.length})`
                        )}
                      </button>
                    )}
                  </div>
                </div>

                {/* Bill Result */}
                {result && (
                  <div className={`mx-5 mb-3 p-3 rounded-lg text-sm ${
                    result.success ? 'bg-green-50 border border-green-200 text-green-700' : 'bg-red-50 border border-red-200 text-red-700'
                  }`}>
                    <p className="font-medium">{result.success ? 'Bill Created' : 'Error'}</p>
                    <p className="whitespace-pre-line mt-1">{result.message}</p>
                  </div>
                )}

                {/* Bulk Assign Trucking Company */}
                {isExpanded && selectedInWeek > 0 && (
                  <div className="mx-5 mb-3 mt-1 flex items-center gap-3 p-3 bg-blue-50 border border-blue-200 rounded-lg">
                    <span className="text-sm font-medium text-blue-800">
                      Assign trucking company to {selectedInWeek} selected row{selectedInWeek !== 1 ? 's' : ''}:
                    </span>
                    <select
                      className="border border-blue-300 rounded-lg px-3 py-1.5 text-sm bg-white min-w-[200px]"
                      defaultValue=""
                      onChange={(e) => {
                        const selected = knownCompanies.find(c => c.id === e.target.value);
                        if (!selected) return;
                        const newOverrides = { ...companyOverrides };
                        for (const row of unbilledRows) {
                          if (selectedRows.has(rowKey(row))) {
                            newOverrides[rowKey(row)] = { name: selected.name, id: selected.id };
                          }
                        }
                        setCompanyOverrides(newOverrides);
                        e.target.value = '';
                      }}
                    >
                      <option value="">-- Select Company --</option>
                      {knownCompanies.map(c => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Week Table */}
                {isExpanded && (
                  <div className="border-t border-gray-200">
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm min-w-[1100px]">
                        <thead>
                          <tr className="bg-gray-50 text-left">
                            <th className="px-3 py-2 w-[40px]">
                              <input
                                type="checkbox"
                                checked={allSelectedInWeek}
                                onChange={() => toggleAllInWeek(week)}
                                className="rounded border-gray-300"
                                title="Select all unbilled"
                              />
                            </th>
                            <th className="px-3 py-2 text-xs font-medium text-gray-500 uppercase w-[85px]">Date</th>
                            <th className="px-3 py-2 text-xs font-medium text-gray-500 uppercase w-[100px]">Type</th>
                            <th className="px-3 py-2 text-xs font-medium text-gray-500 uppercase w-[60px]">Doc #</th>
                            <th className="px-3 py-2 text-xs font-medium text-gray-500 uppercase w-[130px]">Truck</th>
                            <th className="px-3 py-2 text-xs font-medium text-gray-500 uppercase w-[160px]">Trucking Co</th>
                            <th className="px-3 py-2 text-xs font-medium text-gray-500 uppercase">Vendor/Customer</th>
                            <th className="px-3 py-2 text-xs font-medium text-gray-500 uppercase w-[70px]">Ticket</th>
                            <th className="px-3 py-2 text-xs font-medium text-gray-500 uppercase text-right w-[120px]">Approved Rate</th>
                            <th className="px-3 py-2 text-xs font-medium text-gray-500 uppercase text-right w-[80px]">CLS Rate</th>
                            <th className="px-3 py-2 text-xs font-medium text-gray-500 uppercase text-center w-[100px]">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                          {week.rows.map((row, idx) => {
                            const key = rowKey(row);
                            const status = getRowStatus(row);
                            const style = STATUS_STYLES[status];
                            const mismatch = hasRateMismatch(row);
                            const effectiveRate = getEffectiveRate(row);
                            const effectiveCompany = getEffectiveCompany(row);
                            const isEditingThisRate = editingRateKey === key;
                            const isEditingThisCompany = editingCompanyKey === key;
                            const hasRateOverride = rateOverrides[key] !== undefined;
                            const hasCompanyOverride = companyOverrides[key] !== undefined;
                            const rowIsBilled = isBilled(row);

                            return (
                              <tr key={`${key}-${idx}`} className={`${style.bg} hover:brightness-95 transition-colors`}>
                                <td className="px-3 py-2.5">
                                  {!rowIsBilled && (
                                    <input
                                      type="checkbox"
                                      checked={selectedRows.has(key)}
                                      onChange={() => toggleRow(key)}
                                      className="rounded border-gray-300"
                                    />
                                  )}
                                </td>
                                <td className="px-3 py-2.5 text-gray-700 text-xs">{row.delivery_date ? new Date(row.delivery_date).toLocaleDateString('en-US', { year: 'numeric', month: '2-digit', day: '2-digit' }) : '-'}</td>
                                <td className="px-3 py-2.5 text-gray-700 text-xs">{row.type || '-'}</td>
                                <td className="px-3 py-2.5 font-medium text-cls-navy text-xs">{row.document_number || '-'}</td>
                                <td className="px-3 py-2.5 text-gray-700 text-xs truncate">{row.truck || row.sub_truck || '-'}</td>

                                {/* Editable Trucking Company */}
                                <td className="px-3 py-2.5 text-xs">
                                  {rowIsBilled ? (
                                    <span className="text-gray-400">{effectiveCompany.name || '-'}</span>
                                  ) : isEditingThisCompany ? (
                                    <div className="flex flex-col gap-1">
                                      <select
                                        className="border border-blue-300 rounded px-1.5 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-blue-400"
                                        value={effectiveCompany.id}
                                        onChange={e => {
                                          const selected = knownCompanies.find(c => c.id === e.target.value);
                                          if (selected) selectCompany(key, selected.name, selected.id);
                                        }}
                                        autoFocus
                                      >
                                        <option value="">-- Select --</option>
                                        {knownCompanies.map(c => (
                                          <option key={c.id} value={c.id}>{c.name}</option>
                                        ))}
                                      </select>
                                      <button
                                        onClick={() => cancelCompany()}
                                        className="text-gray-400 hover:text-gray-600 text-[10px]"
                                      >
                                        Cancel
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      onClick={() => startEditCompany(key)}
                                      className={`inline-flex items-center gap-1 truncate max-w-full ${
                                        hasCompanyOverride ? 'text-blue-700 font-semibold' : effectiveCompany.name ? 'text-gray-700' : 'text-red-400 italic'
                                      } hover:text-blue-600`}
                                      title="Click to change trucking company"
                                    >
                                      {effectiveCompany.name || 'Assign'}
                                      <Edit3 className="w-3 h-3 text-gray-400 shrink-0" />
                                    </button>
                                  )}
                                </td>

                                <td className="px-3 py-2.5 text-gray-700 text-xs truncate">{row.entity_name || '-'}</td>
                                <td className="px-3 py-2.5 text-gray-600 text-xs">{row.ticket_sub || '-'}</td>

                                {/* Editable Approved Rate */}
                                <td className="px-3 py-2.5 text-right">
                                  {rowIsBilled ? (
                                    <span className="font-mono text-gray-400 text-xs">{fmt(effectiveRate)}</span>
                                  ) : isEditingThisRate ? (
                                    <div className="flex items-center justify-end gap-1">
                                      <span className="text-gray-400 text-xs">$</span>
                                      <input
                                        type="number"
                                        value={editRateValue}
                                        onChange={e => setEditRateValue(e.target.value)}
                                        onKeyDown={e => {
                                          if (e.key === 'Enter') saveRate(row.netsuite_internal_id);
                                          if (e.key === 'Escape') cancelRate();
                                        }}
                                        className="w-20 px-1.5 py-0.5 border border-blue-300 rounded text-right text-xs font-mono focus:outline-none focus:ring-1 focus:ring-blue-400"
                                        autoFocus
                                      />
                                      <button onClick={() => saveRate(row.netsuite_internal_id)} className="text-green-600 hover:text-green-700">
                                        <Save className="w-3.5 h-3.5" />
                                      </button>
                                      <button onClick={cancelRate} className="text-gray-400 hover:text-gray-600">
                                        <X className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      onClick={() => startEditRate(key, effectiveRate)}
                                      className={`inline-flex items-center gap-1 font-mono text-xs ${
                                        hasRateOverride ? 'text-blue-700 font-semibold' : 'text-gray-700'
                                      } hover:text-blue-600`}
                                      title="Click to edit rate"
                                    >
                                      {fmt(effectiveRate)}
                                      <Edit3 className="w-3 h-3 text-gray-400" />
                                    </button>
                                  )}
                                </td>

                                <td className={`px-3 py-2.5 text-right font-mono text-xs ${mismatch ? 'text-amber-700 font-semibold' : 'text-gray-700'}`}>
                                  {fmt(row.shipping_rate_cls)}
                                </td>

                                <td className="px-3 py-2.5 text-center">
                                  {rowIsBilled ? (
                                    <div className="flex items-center justify-center gap-1">
                                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium text-green-700 bg-green-50 border border-green-200" title={row.cls_bill_number}>
                                        <span className="w-1.5 h-1.5 rounded-full bg-green-500" />
                                        {row.cls_bill_number}
                                      </span>
                                      <button
                                        onClick={() => undoBill(row.netsuite_internal_id, row.cls_bill_number)}
                                        title="Undo billed status"
                                        className="text-gray-400 hover:text-red-500 ml-1"
                                      >
                                        <RotateCcw className="w-3 h-3" />
                                      </button>
                                    </div>
                                  ) : mismatch ? (
                                    <span className="inline-flex items-center gap-1 text-amber-600">
                                      <AlertTriangle className="w-3.5 h-3.5" />
                                      <span className="text-[11px] font-medium">Mismatch</span>
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium text-red-700 bg-red-50 border border-red-200">
                                      <span className="w-1.5 h-1.5 rounded-full bg-red-500" />
                                      Unbilled
                                    </span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
