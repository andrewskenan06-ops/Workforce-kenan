'use client';

import { useState, useEffect, useRef, useMemo } from 'react';
import Link from 'next/link';
import {
  FileText, ArrowLeft, Loader2, RefreshCw, ChevronDown, ChevronRight,
  DollarSign, Send, MessageSquare, Banknote, Download,
  Building2, Search, ArrowUpDown,
} from 'lucide-react';

// ============================================================
// Types
// ============================================================

interface Bill {
  netsuite_internal_id: string;
  bill_id?: string;
  vendor_name: string;
  vendor_id: string;
  trandate: string;
  due_date: string;
  document_number: string;
  amount: string | number;
  status: string;
  memo: string;
  created_from_doc_number: string;
  ticket_number: string;
  line_count: number;
  days_overdue?: number;
}

interface VendorGroup {
  vendor_name: string;
  vendor_id: string;
  bills: Bill[];
  total: number;
  overdue_total: number;
  bill_count: number;
  oldest_due: string | null;
}

interface AgingSummary {
  current: number;
  days_1_30: number;
  days_31_60: number;
  days_61_90: number;
  days_90_plus: number;
  total: number;
  count: number;
}

interface MercuryBalance {
  accountId: string;
  name: string;
  available: number;
  current: number;
}

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

// ============================================================
// Helpers
// ============================================================

function fmtCurrency(val: number | string | null) {
  if (val === null || val === undefined || val === '') return '$0.00';
  const n = typeof val === 'string' ? parseFloat(val) : val;
  if (isNaN(n)) return '$0.00';
  return '$' + Math.abs(n).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function fmtDate(dateStr: string | null) {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function daysOverdue(dateStr: string | null): number {
  if (!dateStr) return 0;
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return 0;
  const diff = Math.floor((Date.now() - d.getTime()) / (1000 * 60 * 60 * 24));
  return diff > 0 ? diff : 0;
}

function agingBucket(dateStr: string | null): string {
  const days = daysOverdue(dateStr);
  if (days === 0) return 'current';
  if (days <= 30) return '1-30';
  if (days <= 60) return '31-60';
  if (days <= 90) return '61-90';
  return '90+';
}

// ============================================================
// Component
// ============================================================

export default function OpenBillsPage() {
  // Data state
  const [bills, setBills] = useState<Bill[]>([]);
  const [aging, setAging] = useState<AgingSummary | null>(null);
  const [mercuryBalance, setMercuryBalance] = useState<MercuryBalance | null>(null);
  const [loading, setLoading] = useState(true);
  const [mercuryLoading, setMercuryLoading] = useState(false);

  // Filters
  const [filter, setFilter] = useState<'all' | 'overdue' | 'current'>('all');
  const [vendorFilter, setVendorFilter] = useState('');
  const [agingFilter, setAgingFilter] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<'due_date' | 'amount' | 'vendor' | 'overdue'>('due_date');
  const [view, setView] = useState<'vendor' | 'flat'>('vendor');

  // Selection
  const [selectedBills, setSelectedBills] = useState<Set<string>>(new Set());
  const [expandedVendors, setExpandedVendors] = useState<Set<string>>(new Set());

  // Sync
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<string | null>(null);

  // Payment
  const [paying, setPaying] = useState(false);
  const [paymentResult, setPaymentResult] = useState<string | null>(null);

  // Chat
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [budget, setBudget] = useState('');
  const [chatOpen, setChatOpen] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  // ============================================================
  // Data fetching
  // ============================================================

  async function fetchBills() {
    setLoading(true);
    try {
      const res = await fetch('/api/ap-management?action=vendor_bills&days=365&limit=500');
      const data = await res.json();
      if (data.success) {
        setBills(data.bills || []);
        calculateAging(data.bills || []);
      }
    } catch (err) {
      console.error('Failed to fetch bills:', err);
    }
    setLoading(false);
  }

  async function fetchMercuryBalance() {
    setMercuryLoading(true);
    try {
      const res = await fetch('/api/mercury?action=balance');
      const data = await res.json();
      if (data.success) {
        setMercuryBalance(data);
      }
    } catch (err) {
      console.error('Mercury balance error:', err);
    }
    setMercuryLoading(false);
  }

  async function syncBills() {
    setSyncing(true); setSyncResult(null);
    try {
      const res = await fetch('/api/sync?action=vendor_bills');
      const json = await res.json();
      if (json.success) {
        setSyncResult(`Synced ${json.inserted || json.fetched || 0} bills`);
        await fetchBills();
      } else {
        setSyncResult(`Sync failed: ${json.error || 'Unknown error'}`);
      }
    } catch (err) {
      setSyncResult(`Sync error: ${err instanceof Error ? err.message : 'Failed'}`);
    } finally {
      setSyncing(false);
    }
  }

  function calculateAging(billList: Bill[]) {
    const today = new Date();
    let current = 0, d1_30 = 0, d31_60 = 0, d61_90 = 0, d90plus = 0;
    for (const b of billList) {
      const amt = Math.abs(parseFloat(String(b.amount || '0')));
      const due = b.due_date ? new Date(b.due_date) : null;
      if (!due || due >= today) { current += amt; }
      else {
        const days = Math.floor((today.getTime() - due.getTime()) / (1000 * 60 * 60 * 24));
        if (days <= 30) d1_30 += amt;
        else if (days <= 60) d31_60 += amt;
        else if (days <= 90) d61_90 += amt;
        else d90plus += amt;
      }
    }
    setAging({
      current, days_1_30: d1_30, days_31_60: d31_60,
      days_61_90: d61_90, days_90_plus: d90plus,
      total: current + d1_30 + d31_60 + d61_90 + d90plus,
      count: billList.length,
    });
  }

  useEffect(() => {
    fetchBills();
    fetchMercuryBalance();
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // ============================================================
  // Filtering, sorting, grouping
  // ============================================================

  const filtered = useMemo(() => {
    const today = new Date();
    return bills.filter(b => {
      if (vendorFilter && !b.vendor_name?.toLowerCase().includes(vendorFilter.toLowerCase())) return false;
      if (filter === 'overdue') {
        const due = b.due_date ? new Date(b.due_date) : null;
        return due && due < today;
      }
      if (filter === 'current') {
        const due = b.due_date ? new Date(b.due_date) : null;
        return !due || due >= today;
      }
      if (agingFilter) {
        return agingBucket(b.due_date) === agingFilter;
      }
      return true;
    }).sort((a, b) => {
      if (sortBy === 'due_date') return (a.due_date || '9999').localeCompare(b.due_date || '9999');
      if (sortBy === 'amount') return Math.abs(parseFloat(String(b.amount || '0'))) - Math.abs(parseFloat(String(a.amount || '0')));
      if (sortBy === 'overdue') return daysOverdue(b.due_date) - daysOverdue(a.due_date);
      return (a.vendor_name || '').localeCompare(b.vendor_name || '');
    });
  }, [bills, vendorFilter, filter, agingFilter, sortBy]);

  const vendorGroups = useMemo(() => {
    const groups: Record<string, VendorGroup> = {};
    for (const b of filtered) {
      const key = b.vendor_name || 'Unknown';
      if (!groups[key]) {
        groups[key] = { vendor_name: key, vendor_id: b.vendor_id, bills: [], total: 0, overdue_total: 0, bill_count: 0, oldest_due: null };
      }
      const amt = Math.abs(parseFloat(String(b.amount || '0')));
      groups[key].bills.push(b);
      groups[key].total += amt;
      groups[key].bill_count++;
      if (daysOverdue(b.due_date) > 0) groups[key].overdue_total += amt;
      if (b.due_date && (!groups[key].oldest_due || b.due_date < groups[key].oldest_due)) {
        groups[key].oldest_due = b.due_date;
      }
    }
    // Sort bills within each group by due date (oldest first)
    for (const g of Object.values(groups)) {
      g.bills.sort((a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999'));
    }
    // Sort vendor groups by oldest due date (oldest first), then by secondary sort
    return Object.values(groups).sort((a, b) => {
      // Primary: always sort vendors by oldest due date
      const dateCompare = (a.oldest_due || '9999').localeCompare(b.oldest_due || '9999');
      if (dateCompare !== 0) return dateCompare;
      // Secondary: by selected sort
      if (sortBy === 'amount') return b.total - a.total;
      return a.vendor_name.localeCompare(b.vendor_name);
    });
  }, [filtered, sortBy]);

  // ============================================================
  // Selection
  // ============================================================

  function toggleBill(billKey: string) {
    setSelectedBills(prev => {
      const next = new Set(prev);
      if (next.has(billKey)) next.delete(billKey); else next.add(billKey);
      return next;
    });
  }

  function toggleVendor(vendorName: string) {
    const group = vendorGroups.find(g => g.vendor_name === vendorName);
    if (!group) return;
    const billKeys = group.bills.map(b => b.document_number || b.netsuite_internal_id);
    const allSelected = billKeys.every(k => selectedBills.has(k));
    setSelectedBills(prev => {
      const next = new Set(prev);
      if (allSelected) billKeys.forEach(k => next.delete(k));
      else billKeys.forEach(k => next.add(k));
      return next;
    });
  }

  function selectAll() {
    if (selectedBills.size === filtered.length) {
      setSelectedBills(new Set());
    } else {
      setSelectedBills(new Set(filtered.map(b => b.document_number || b.netsuite_internal_id)));
    }
  }

  function toggleExpand(vendorName: string) {
    setExpandedVendors(prev => {
      const next = new Set(prev);
      if (next.has(vendorName)) next.delete(vendorName); else next.add(vendorName);
      return next;
    });
  }

  const selectedTotal = useMemo(() => {
    return filtered
      .filter(b => selectedBills.has(b.document_number || b.netsuite_internal_id))
      .reduce((sum, b) => sum + Math.abs(parseFloat(String(b.amount || '0'))), 0);
  }, [filtered, selectedBills]);

  // ============================================================
  // Chat
  // ============================================================

  async function sendMessage(text?: string) {
    const msg = text || chatInput.trim();
    if (!msg) return;
    setMessages(prev => [...prev, { role: 'user', content: msg }]);
    setChatInput('');
    setChatLoading(true);
    try {
      const res = await fetch('/api/agent/ap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: msg, budget: budget || undefined }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      setMessages(prev => [...prev, { role: 'assistant', content: data.answer }]);
    } catch (err: any) {
      setMessages(prev => [...prev, { role: 'assistant', content: `Error: ${err.message}` }]);
    } finally {
      setChatLoading(false);
    }
  }

  const quickQuestions = [
    'What should we pay this week?',
    'Show overdue bills by priority',
    'Which vendors are critical?',
    'Cash vs what we owe',
    'Recommend a $25K payment run',
  ];

  // ============================================================
  // Render
  // ============================================================

  return (
    <div className="space-y-4 max-w-[1400px]">
      {/* Header */}
      <div>
        <Link href="/command-center" className="text-sm text-blue-600 hover:text-blue-800 flex items-center gap-1 mb-2">
          <ArrowLeft className="w-3.5 h-3.5" /> Command Center
        </Link>
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
              <FileText className="w-6 h-6 text-blue-500" /> Accounts Payable
            </h1>
            <p className="text-sm text-gray-500 mt-0.5">{bills.length} open bills {aging ? `— ${fmtCurrency(aging.total)} total` : ''}</p>
          </div>
          <div className="flex items-center gap-2">
            <Link href="/command-center/vendor-payments"
              className="px-3 py-1.5 bg-indigo-50 text-indigo-700 rounded-lg text-xs font-medium hover:bg-indigo-100 flex items-center gap-1">
              <Building2 className="w-3 h-3" /> Vendor Payees
            </Link>
            <button onClick={() => setChatOpen(!chatOpen)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1 ${chatOpen ? 'bg-blue-600 text-white' : 'bg-blue-50 text-blue-700 hover:bg-blue-100'}`}>
              <MessageSquare className="w-3 h-3" /> AP Advisor
            </button>
            <button onClick={syncBills} disabled={syncing}
              className="px-3 py-1.5 bg-gray-800 text-white rounded-lg text-xs font-medium hover:bg-gray-700 disabled:bg-gray-300 flex items-center gap-1">
              {syncing ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />} Sync
            </button>
          </div>
        </div>
      </div>

      {syncResult && (
        <div className={`rounded-lg px-4 py-2 text-xs flex items-center justify-between ${syncResult.includes('fail') || syncResult.includes('error') ? 'bg-red-50 text-red-700' : 'bg-green-50 text-green-700'}`}>
          {syncResult}
          <button onClick={() => setSyncResult(null)} className="ml-2 underline">Dismiss</button>
        </div>
      )}

      {paymentResult && (
        <div className={`rounded-lg px-4 py-2 text-xs flex items-center justify-between ${paymentResult.includes('Error') ? 'bg-red-50 text-red-700' : 'bg-green-50 text-green-700'}`}>
          {paymentResult}
          <button onClick={() => setPaymentResult(null)} className="ml-2 underline">Dismiss</button>
        </div>
      )}

      {/* Top Row: Aging + Mercury Balance */}
      <div className="grid grid-cols-12 gap-3">
        {/* Mercury Balance */}
        <div className="col-span-12 md:col-span-3 bg-gradient-to-br from-indigo-50 to-blue-50 border border-indigo-200 rounded-xl p-4">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] uppercase text-indigo-600 font-medium flex items-center gap-1">
              <Banknote className="w-3 h-3" /> Mercury Balance
            </span>
            <button onClick={fetchMercuryBalance} disabled={mercuryLoading} className="text-indigo-400 hover:text-indigo-600">
              {mercuryLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
            </button>
          </div>
          {mercuryBalance ? (
            <>
              <p className="text-2xl font-bold text-indigo-800">{fmtCurrency(mercuryBalance.available)}</p>
              <p className="text-[10px] text-indigo-500 mt-1">Available for payments</p>
              {selectedBills.size > 0 && (
                <div className="mt-3 pt-3 border-t border-indigo-200 space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-indigo-600">Selected ({selectedBills.size})</span>
                    <span className="font-medium text-indigo-800">{fmtCurrency(selectedTotal)}</span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="text-indigo-600">After payment</span>
                    <span className={`font-medium ${mercuryBalance.available - selectedTotal >= 0 ? 'text-green-700' : 'text-red-700'}`}>
                      {fmtCurrency(mercuryBalance.available - selectedTotal)}
                    </span>
                  </div>
                </div>
              )}
            </>
          ) : (
            <p className="text-sm text-indigo-400 mt-2">
              {mercuryLoading ? 'Loading...' : 'Connect Mercury to see balance'}
            </p>
          )}
        </div>

        {/* Aging Buckets */}
        <div className="col-span-12 md:col-span-9 grid grid-cols-6 gap-2">
          {[
            { key: 'current', label: 'Current', value: aging?.current, bg: 'bg-green-50', border: 'border-green-200', text: 'text-green-700', sub: 'text-green-600' },
            { key: '1-30', label: '1-30 Days', value: aging?.days_1_30, bg: 'bg-yellow-50', border: 'border-yellow-200', text: 'text-yellow-700', sub: 'text-yellow-600' },
            { key: '31-60', label: '31-60 Days', value: aging?.days_31_60, bg: 'bg-orange-50', border: 'border-orange-200', text: 'text-orange-700', sub: 'text-orange-600' },
            { key: '61-90', label: '61-90 Days', value: aging?.days_61_90, bg: 'bg-red-50', border: 'border-red-200', text: 'text-red-700', sub: 'text-red-600' },
            { key: '90+', label: '90+ Days', value: aging?.days_90_plus, bg: 'bg-red-100', border: 'border-red-300', text: 'text-red-800', sub: 'text-red-700' },
            { key: null, label: 'Total', value: aging?.total, bg: 'bg-white', border: 'border-gray-200', text: 'text-gray-800', sub: 'text-gray-500' },
          ].map((bucket) => (
            <button
              key={bucket.label}
              onClick={() => {
                if (bucket.key === null) { setAgingFilter(null); setFilter('all'); }
                else if (agingFilter === bucket.key) { setAgingFilter(null); setFilter('all'); }
                else { setAgingFilter(bucket.key); setFilter('all'); }
              }}
              className={`${bucket.bg} border ${bucket.border} rounded-xl p-3 text-center transition-all ${
                agingFilter === bucket.key ? 'ring-2 ring-blue-500 ring-offset-1' : 'hover:shadow-sm'
              }`}
            >
              <p className={`text-lg font-bold ${bucket.text}`}>{fmtCurrency(bucket.value || 0)}</p>
              <p className={`text-[10px] ${bucket.sub} uppercase`}>{bucket.label}</p>
              {bucket.key === null && aging && (
                <p className={`text-[10px] ${bucket.sub}`}>({aging.count})</p>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* Main content: Bills + Chat sidebar */}
      <div className={`grid gap-4 ${chatOpen ? 'grid-cols-12' : 'grid-cols-1'}`}>
        {/* Bills section */}
        <div className={chatOpen ? 'col-span-8' : 'col-span-1'}>
          {/* Filters + Actions Bar */}
          <div className="flex flex-wrap items-center gap-2 bg-white border border-gray-200 rounded-xl p-3 mb-3">
            <div className="flex gap-1">
              {(['all', 'overdue', 'current'] as const).map(f => (
                <button key={f} onClick={() => { setFilter(f); setAgingFilter(null); }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium ${filter === f && !agingFilter ? 'bg-gray-800 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
                  {f.charAt(0).toUpperCase() + f.slice(1)}
                </button>
              ))}
            </div>
            <div className="flex gap-1 border-l border-gray-200 pl-2">
              <button onClick={() => setView('vendor')}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium ${view === 'vendor' ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
                <Building2 className="w-3 h-3 inline mr-1" />By Vendor
              </button>
              <button onClick={() => setView('flat')}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium ${view === 'flat' ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
                <ArrowUpDown className="w-3 h-3 inline mr-1" />Flat
              </button>
            </div>
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input type="text" placeholder="Search vendors..." value={vendorFilter}
                onChange={e => setVendorFilter(e.target.value)}
                className="w-full border border-gray-300 rounded-lg pl-8 pr-3 py-1.5 text-sm" />
            </div>
            <select value={sortBy} onChange={e => setSortBy(e.target.value as any)}
              className="border border-gray-300 rounded-lg px-3 py-1.5 text-xs">
              <option value="due_date">Sort: Due Date</option>
              <option value="amount">Sort: Amount</option>
              <option value="vendor">Sort: Vendor</option>
              <option value="overdue">Sort: Most Overdue</option>
            </select>
          </div>

          {/* Selection bar */}
          {selectedBills.size > 0 && (
            <div className="flex items-center justify-between bg-blue-50 border border-blue-200 rounded-xl px-4 py-2.5 mb-3">
              <div className="flex items-center gap-3">
                <span className="text-sm font-medium text-blue-800">
                  {selectedBills.size} bills selected — {fmtCurrency(selectedTotal)}
                </span>
                <button onClick={() => setSelectedBills(new Set())} className="text-xs text-blue-600 underline">Clear</button>
              </div>
              <div className="flex items-center gap-2">
                <Link href="/command-center/vendor-payments"
                  className="px-3 py-1.5 bg-white border border-gray-300 text-gray-600 rounded-lg text-xs font-medium hover:bg-gray-50 flex items-center gap-1">
                  <Building2 className="w-3 h-3" /> Manage Payees
                </Link>
                <button
                  onClick={async () => {
                    // Generate South State CSV from selected bills
                    try {
                      const selectedBillData = filtered.filter(b => selectedBills.has(b.document_number || b.netsuite_internal_id));
                      // Build CSV: Payee ID, Amount, Addenda
                      const rows = ['Payee ID,Amount,Addenda'];
                      const skipped: string[] = [];
                      let csvTotal = 0;
                      for (const b of selectedBillData) {
                        // Use vendor name as payee ID lookup — will match South State payee IDs
                        const addenda = `${b.document_number || ''}${b.memo ? ' - ' + b.memo : ''}`.replace(/,/g, ' ').replace(/"/g, "'");
                        // We need to look up the South State payee ID from the mapping table
                        rows.push(`${b.vendor_name},${Math.abs(parseFloat(String(b.amount || '0'))).toFixed(2)},${addenda}`);
                        csvTotal += Math.abs(parseFloat(String(b.amount || '0')));
                      }
                      // Try to get South State payee IDs from the mapping table
                      const recipRes = await fetch('/api/mercury/recipients?action=list');
                      const recipData = await recipRes.json();
                      const payeeMap: Record<string, string> = {};
                      if (recipData.success) {
                        for (const r of recipData.recipients) {
                          if (r.southstate_payee_id) {
                            payeeMap[r.vendor_name.toLowerCase()] = r.southstate_payee_id;
                          }
                        }
                      }
                      // Rebuild CSV with actual payee IDs
                      const finalRows = ['Payee ID,Amount,Addenda'];
                      for (const b of selectedBillData) {
                        const payeeId = payeeMap[(b.vendor_name || '').toLowerCase()] || b.vendor_name;
                        const addenda = `${b.document_number || ''}${b.memo ? ' - ' + b.memo : ''}`.replace(/,/g, ' ').replace(/"/g, "'");
                        finalRows.push(`${payeeId},${Math.abs(parseFloat(String(b.amount || '0'))).toFixed(2)},${addenda}`);
                      }
                      const csv = finalRows.join('\n');
                      const blob = new Blob([csv], { type: 'text/csv' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `ach_southstate_${new Date().toISOString().slice(0, 10)}.csv`;
                      a.click();
                      URL.revokeObjectURL(url);
                      setPaymentResult(`South State CSV exported: ${selectedBillData.length} bills, ${fmtCurrency(csvTotal)}`);
                    } catch (err: any) {
                      setPaymentResult(`CSV export error: ${err.message}`);
                    }
                  }}
                  className="px-3 py-1.5 bg-amber-50 border border-amber-300 text-amber-800 rounded-lg text-xs font-medium hover:bg-amber-100 flex items-center gap-1"
                >
                  <Download className="w-3 h-3" /> South State CSV
                </button>
                {mercuryBalance ? (
                  mercuryBalance.available >= selectedTotal ? (
                  <button
                    disabled={paying}
                    onClick={async () => {
                      setPaying(true);
                      setPaymentResult(null);
                      try {
                        // 1. Look up vendor → Mercury recipient mappings
                        const recipRes = await fetch('/api/mercury/recipients?action=list');
                        const recipData = await recipRes.json();
                        const recipientMap: Record<string, string> = {};
                        if (recipData.success) {
                          for (const r of recipData.recipients) {
                            if (r.mercury_recipient_id && r.status === 'active') {
                              recipientMap[r.vendor_name.toLowerCase()] = r.mercury_recipient_id;
                            }
                          }
                        }

                        // 2. Build payment list, flagging unmapped vendors
                        const selectedBillData = filtered.filter(b => selectedBills.has(b.document_number || b.netsuite_internal_id));
                        const mappedPayments: Array<{ recipientId: string; amount: number; note: string; billId: string }> = [];
                        const unmappedVendors: string[] = [];

                        for (const b of selectedBillData) {
                          const recipientId = recipientMap[(b.vendor_name || '').toLowerCase()];
                          if (recipientId) {
                            mappedPayments.push({
                              recipientId,
                              amount: Math.abs(parseFloat(String(b.amount || '0'))),
                              note: `Bill ${b.document_number} - ${b.vendor_name}`,
                              billId: b.netsuite_internal_id,
                            });
                          } else {
                            if (!unmappedVendors.includes(b.vendor_name)) unmappedVendors.push(b.vendor_name);
                          }
                        }

                        if (unmappedVendors.length > 0) {
                          const proceed = confirm(
                            `${unmappedVendors.length} vendor(s) not set up in Mercury:\n\n${unmappedVendors.join('\n')}\n\n` +
                            `${mappedPayments.length} payments can be sent. Proceed with those?`
                          );
                          if (!proceed) { setPaying(false); return; }
                        } else {
                          if (!confirm(`Send ${mappedPayments.length} ACH payments totaling ${fmtCurrency(selectedTotal)} from Mercury?`)) {
                            setPaying(false); return;
                          }
                        }

                        if (mappedPayments.length === 0) {
                          setPaymentResult('No vendors have Mercury recipients set up. Go to Manage Payees to add them.');
                          setPaying(false);
                          return;
                        }

                        // 3. Send batch payment
                        const res = await fetch('/api/mercury', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ action: 'send_batch', payments: mappedPayments }),
                        });
                        const data = await res.json();
                        if (data.success) {
                          let msg = `Payment batch sent: ${data.succeeded} succeeded, ${data.failed} failed. Total: ${fmtCurrency(data.total_sent)}`;
                          if (unmappedVendors.length > 0) msg += ` (${unmappedVendors.length} vendors skipped — not in Mercury)`;
                          setPaymentResult(msg);
                          setSelectedBills(new Set());
                          fetchMercuryBalance();
                        } else {
                          setPaymentResult(`Error: ${data.error}`);
                        }
                      } catch (err: any) {
                        setPaymentResult(`Error: ${err.message}`);
                      } finally {
                        setPaying(false);
                      }
                    }}
                    className="px-4 py-1.5 bg-green-600 text-white rounded-lg text-xs font-medium hover:bg-green-700 disabled:bg-gray-300 flex items-center gap-1"
                  >
                    {paying ? <Loader2 className="w-3 h-3 animate-spin" /> : <DollarSign className="w-3 h-3" />}
                    Pay via Mercury
                  </button>
                ) : (
                  <span className="text-xs text-red-600 font-medium">
                    Insufficient Mercury balance (need {fmtCurrency(selectedTotal - mercuryBalance.available)} more)
                  </span>
                )) : null}
              </div>
            </div>
          )}

          {/* Bills content */}
          {loading ? (
            <div className="text-center py-12"><Loader2 className="w-8 h-8 text-blue-500 animate-spin mx-auto" /></div>
          ) : filtered.length === 0 ? (
            <div className="text-center py-12 text-gray-400">No bills match your filters</div>
          ) : view === 'vendor' ? (
            /* ── Vendor grouped view ─────────────────────────── */
            <div className="space-y-2">
              <div className="flex items-center justify-between px-2">
                <span className="text-xs text-gray-500">{vendorGroups.length} vendors</span>
                <button onClick={selectAll} className="text-xs text-blue-600 hover:underline">
                  {selectedBills.size === filtered.length ? 'Deselect all' : 'Select all'}
                </button>
              </div>
              {vendorGroups.map(group => {
                const isExpanded = expandedVendors.has(group.vendor_name);
                const groupBillKeys = group.bills.map(b => b.document_number || b.netsuite_internal_id);
                const allGroupSelected = groupBillKeys.every(k => selectedBills.has(k));
                const someGroupSelected = groupBillKeys.some(k => selectedBills.has(k));

                return (
                  <div key={group.vendor_name} className="border border-gray-200 rounded-xl overflow-hidden">
                    {/* Vendor header row */}
                    <div
                      className={`flex items-center gap-2 px-3 py-2.5 cursor-pointer hover:bg-gray-50 ${
                        group.overdue_total > 0 ? 'bg-red-50/40' : 'bg-white'
                      }`}
                      onClick={() => toggleExpand(group.vendor_name)}
                    >
                      <input
                        type="checkbox"
                        checked={allGroupSelected}
                        ref={el => { if (el) el.indeterminate = someGroupSelected && !allGroupSelected; }}
                        onChange={(e) => { e.stopPropagation(); toggleVendor(group.vendor_name); }}
                        onClick={e => e.stopPropagation()}
                        className="rounded border-gray-300"
                      />
                      {isExpanded ? <ChevronDown className="w-3.5 h-3.5 text-gray-400" /> : <ChevronRight className="w-3.5 h-3.5 text-gray-400" />}
                      <span className="font-medium text-sm text-gray-800 flex-1">{group.vendor_name}</span>
                      {group.oldest_due && (
                        <span className={`text-[10px] mr-2 ${daysOverdue(group.oldest_due) > 0 ? 'text-red-600' : 'text-gray-400'}`}>
                          oldest: {fmtDate(group.oldest_due)}{daysOverdue(group.oldest_due) > 0 ? ` (${daysOverdue(group.oldest_due)}d)` : ''}
                        </span>
                      )}
                      <span className="text-xs text-gray-500 mr-2">{group.bill_count} bill{group.bill_count !== 1 ? 's' : ''}</span>
                      {group.overdue_total > 0 && (
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-red-100 text-red-700 mr-2">
                          {fmtCurrency(group.overdue_total)} overdue
                        </span>
                      )}
                      <span className="text-sm font-semibold text-gray-800">{fmtCurrency(group.total)}</span>
                    </div>

                    {/* Expanded bill rows */}
                    {isExpanded && (
                      <div className="border-t border-gray-100">
                        <table className="w-full text-xs">
                          <thead className="bg-gray-50">
                            <tr>
                              <th className="w-8 px-3 py-1.5"></th>
                              <th className="text-left px-2 py-1.5 text-[10px] font-medium text-gray-500">Bill #</th>
                              <th className="text-left px-2 py-1.5 text-[10px] font-medium text-gray-500">Date</th>
                              <th className="text-left px-2 py-1.5 text-[10px] font-medium text-gray-500">Due</th>
                              <th className="text-right px-2 py-1.5 text-[10px] font-medium text-gray-500">Amount</th>
                              <th className="text-center px-2 py-1.5 text-[10px] font-medium text-gray-500">Status</th>
                              <th className="text-left px-2 py-1.5 text-[10px] font-medium text-gray-500">PO / Memo</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-50">
                            {group.bills.map(b => {
                              const key = b.document_number || b.netsuite_internal_id;
                              const overdueDays = daysOverdue(b.due_date);
                              const isDueSoon = b.due_date && !overdueDays && daysOverdue(b.due_date) === 0 &&
                                new Date(b.due_date).getTime() - Date.now() < 7 * 24 * 60 * 60 * 1000;
                              return (
                                <tr key={key} className={`${overdueDays > 0 ? 'bg-red-50/20' : 'hover:bg-gray-50/50'}`}>
                                  <td className="px-3 py-1.5">
                                    <input type="checkbox" checked={selectedBills.has(key)}
                                      onChange={() => toggleBill(key)} className="rounded border-gray-300" />
                                  </td>
                                  <td className="px-2 py-1.5 text-blue-600 font-medium">{b.document_number || '—'}</td>
                                  <td className="px-2 py-1.5 text-gray-500">{fmtDate(b.trandate)}</td>
                                  <td className="px-2 py-1.5">
                                    {b.due_date ? (
                                      <span className={overdueDays > 0 ? 'text-red-600 font-medium' : isDueSoon ? 'text-yellow-600' : 'text-gray-500'}>
                                        {fmtDate(b.due_date)}
                                        {overdueDays > 0 && <span className="ml-1 text-[10px]">({overdueDays}d late)</span>}
                                      </span>
                                    ) : <span className="text-gray-300">—</span>}
                                  </td>
                                  <td className="px-2 py-1.5 text-right font-medium text-gray-700">{fmtCurrency(b.amount)}</td>
                                  <td className="px-2 py-1.5 text-center">
                                    <span className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${
                                      b.status === 'Open' ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-500'
                                    }`}>{b.status || '—'}</span>
                                  </td>
                                  <td className="px-2 py-1.5 text-gray-500 truncate max-w-[180px]">
                                    {b.created_from_doc_number ? `PO ${b.created_from_doc_number}` : b.memo || '—'}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            /* ── Flat table view ─────────────────────────────── */
            <div className="border border-gray-200 rounded-xl overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 border-b border-gray-200">
                  <tr>
                    <th className="w-8 px-3 py-2">
                      <input type="checkbox" checked={selectedBills.size === filtered.length && filtered.length > 0}
                        onChange={selectAll} className="rounded border-gray-300" />
                    </th>
                    <th className="text-left px-3 py-2 text-xs font-medium text-gray-500">Vendor</th>
                    <th className="text-left px-3 py-2 text-xs font-medium text-gray-500">Bill #</th>
                    <th className="text-left px-3 py-2 text-xs font-medium text-gray-500">Date</th>
                    <th className="text-left px-3 py-2 text-xs font-medium text-gray-500">Due</th>
                    <th className="text-right px-3 py-2 text-xs font-medium text-gray-500">Amount</th>
                    <th className="text-center px-3 py-2 text-xs font-medium text-gray-500">Status</th>
                    <th className="text-left px-3 py-2 text-xs font-medium text-gray-500">PO / Memo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filtered.map(b => {
                    const key = b.document_number || b.netsuite_internal_id;
                    const overdueDays = daysOverdue(b.due_date);
                    return (
                      <tr key={key} className={overdueDays > 0 ? 'bg-red-50/30' : 'hover:bg-gray-50'}>
                        <td className="px-3 py-2">
                          <input type="checkbox" checked={selectedBills.has(key)}
                            onChange={() => toggleBill(key)} className="rounded border-gray-300" />
                        </td>
                        <td className="px-3 py-2 text-xs font-medium text-gray-700">{b.vendor_name || '—'}</td>
                        <td className="px-3 py-2 text-xs text-blue-600">{b.document_number || '—'}</td>
                        <td className="px-3 py-2 text-xs text-gray-500">{fmtDate(b.trandate)}</td>
                        <td className="px-3 py-2 text-xs">
                          {b.due_date ? (
                            <span className={overdueDays > 0 ? 'text-red-600 font-medium' : 'text-gray-500'}>
                              {fmtDate(b.due_date)}
                              {overdueDays > 0 && <span className="ml-1 text-[10px]">({overdueDays}d late)</span>}
                            </span>
                          ) : <span className="text-gray-300">—</span>}
                        </td>
                        <td className="px-3 py-2 text-xs text-right font-medium text-gray-700">{fmtCurrency(b.amount)}</td>
                        <td className="px-3 py-2 text-center">
                          <span className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${
                            b.status === 'Open' ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-500'
                          }`}>{b.status || '—'}</span>
                        </td>
                        <td className="px-3 py-2 text-xs text-gray-500 truncate max-w-[200px]">
                          {b.created_from_doc_number ? `PO ${b.created_from_doc_number}` : b.memo || '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Chat sidebar */}
        {chatOpen && (
          <div className="col-span-4 flex flex-col border border-gray-200 rounded-xl bg-white overflow-hidden" style={{ height: 'calc(100vh - 220px)', position: 'sticky', top: '80px' }}>
            <div className="px-4 py-3 border-b border-gray-200 bg-gray-50 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-gray-800 flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-blue-500" /> AP Payment Advisor
              </h2>
              <div className="flex items-center gap-2">
                <label className="text-[10px] text-gray-500">Budget:</label>
                <input type="text" placeholder="e.g. 25000" value={budget}
                  onChange={e => setBudget(e.target.value)}
                  className="w-20 px-2 py-1 text-xs bg-white border border-gray-300 rounded text-gray-700" />
              </div>
            </div>

            {/* Quick questions */}
            <div className="px-3 py-2 border-b border-gray-100 flex flex-wrap gap-1.5">
              {quickQuestions.map((q, i) => (
                <button key={i} onClick={() => sendMessage(q)}
                  className="px-2.5 py-1 text-[10px] bg-gray-100 hover:bg-blue-50 hover:text-blue-700 text-gray-600 rounded-full transition-colors">
                  {q}
                </button>
              ))}
            </div>

            {/* Messages */}
            <div className="flex-1 overflow-y-auto p-3 space-y-3">
              {messages.length === 0 && (
                <div className="text-center text-gray-400 mt-8">
                  <MessageSquare className="w-8 h-8 mx-auto mb-2 opacity-20" />
                  <p className="text-xs">Ask about AP, payments, or cash position</p>
                </div>
              )}
              {messages.map((msg, i) => (
                <div key={i} className={msg.role === 'user' ? 'ml-8' : 'mr-2'}>
                  <div className={`rounded-lg p-2.5 ${
                    msg.role === 'user' ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-700'
                  }`}>
                    <div className="text-xs whitespace-pre-wrap leading-relaxed">{msg.content}</div>
                  </div>
                </div>
              ))}
              {chatLoading && (
                <div className="flex items-center gap-2 text-gray-400 text-xs">
                  <Loader2 className="w-3 h-3 animate-spin" /> Analyzing...
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            {/* Input */}
            <div className="px-3 py-2.5 border-t border-gray-200 flex gap-2">
              <input type="text" value={chatInput}
                onChange={e => setChatInput(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && !e.shiftKey && sendMessage()}
                placeholder="Ask about AP..."
                className="flex-1 px-3 py-1.5 bg-gray-50 border border-gray-300 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                disabled={chatLoading} />
              <button onClick={() => sendMessage()} disabled={chatLoading || !chatInput.trim()}
                className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg disabled:opacity-50">
                <Send className="w-3 h-3" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
