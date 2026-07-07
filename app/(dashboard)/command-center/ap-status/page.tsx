'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  ArrowLeft, Loader2, RefreshCw, Search, CheckCircle2, AlertTriangle,
  Clock, XCircle, FileText, Mail, Database, DollarSign, Filter,
  ChevronDown, ChevronRight, ExternalLink,
} from 'lucide-react';

// ─── Types ──────────────────────────────────────────────────────
interface APItem {
  // From email_agent_log
  email_id: number;
  mailbox: string;
  message_id: string;
  subject: string;
  sender_email: string;
  sender_name: string;
  received_at: string;
  category: string;
  summary: string;
  resolved: boolean;
  resolved_at: string | null;
  // From email_bill_processing (if processed)
  processing_id: number | null;
  document_number: string | null;
  vendor_name: string | null;
  extracted_total: number | null;
  po_tranid: string | null;
  suggested_action: string | null;
  action_taken: string | null;
  processing_status: string | null;
  reviewed: boolean;
  // From vendor_bills (if in NetSuite)
  netsuite_bill_number: string | null;
  netsuite_status: string | null;
  netsuite_amount: number | null;
  netsuite_due_date: string | null;
}

type StatusFilter = 'all' | 'missing' | 'pending' | 'in_netsuite' | 'paid';

const STATUS_CONFIG: Record<string, { label: string; icon: any; color: string; bg: string }> = {
  in_netsuite:  { label: 'In NetSuite',   icon: CheckCircle2,  color: 'text-emerald-700', bg: 'bg-emerald-100' },
  pending:      { label: 'Processing',    icon: Clock,         color: 'text-amber-700',   bg: 'bg-amber-100' },
  missing:      { label: 'Not Entered',   icon: XCircle,       color: 'text-red-700',     bg: 'bg-red-100' },
  paid:         { label: 'Paid',          icon: DollarSign,    color: 'text-blue-700',    bg: 'bg-blue-100' },
};

function fmtCurrency(v: number | null) {
  if (v === null || v === undefined) return '—';
  return '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function timeAgo(d: string) {
  const diff = Date.now() - new Date(d).getTime();
  const days = Math.floor(diff / 86400000);
  if (days < 1) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days}d ago`;
  return new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export default function APStatusPage() {
  const [items, setItems] = useState<APItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [counts, setCounts] = useState({ all: 0, missing: 0, pending: 0, in_netsuite: 0, paid: 0 });

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ action: 'ap-status' });
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (searchQuery) params.set('search', searchQuery);
      const res = await fetch(`/api/ap-management?${params}`);
      const data = await res.json();
      if (data.success) {
        setItems(data.items || []);
        setCounts(data.counts || { all: 0, missing: 0, pending: 0, in_netsuite: 0, paid: 0 });
      }
    } catch (err) {
      console.error('AP status error:', err);
    }
    setLoading(false);
  }, [statusFilter, searchQuery]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const getItemStatus = (item: APItem): string => {
    if (item.netsuite_status?.toLowerCase() === 'paid in full') return 'paid';
    if (item.netsuite_bill_number) return 'in_netsuite';
    if (item.processing_id) return 'pending';
    return 'missing';
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div>
        <Link href="/command-center" className="text-sm text-blue-600 hover:text-blue-800 flex items-center gap-1 mb-2">
          <ArrowLeft className="w-3.5 h-3.5" /> Command Center
        </Link>
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
              <div className="w-10 h-10 bg-blue-100 rounded-xl flex items-center justify-center">
                <Database className="w-5 h-5 text-blue-600" />
              </div>
              AP Status Board
            </h1>
            <p className="text-sm text-gray-500 mt-1">Track every billing email from inbox to NetSuite</p>
          </div>
          <button onClick={fetchData} disabled={loading}
            className="flex items-center gap-2 px-3 py-2 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 text-sm text-gray-600">
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {/* Status summary cards */}
      <div className="grid grid-cols-5 gap-3">
        {([
          { key: 'all' as StatusFilter, label: 'All', color: 'gray', count: counts.all },
          { key: 'missing' as StatusFilter, label: 'Not Entered', color: 'red', count: counts.missing },
          { key: 'pending' as StatusFilter, label: 'Processing', color: 'amber', count: counts.pending },
          { key: 'in_netsuite' as StatusFilter, label: 'In NetSuite', color: 'emerald', count: counts.in_netsuite },
          { key: 'paid' as StatusFilter, label: 'Paid', color: 'blue', count: counts.paid },
        ]).map(({ key, label, color, count }) => (
          <button key={key}
            onClick={() => setStatusFilter(key)}
            className={`p-4 rounded-2xl border-2 transition-all text-center ${
              statusFilter === key
                ? `border-${color}-500 bg-${color}-50 shadow-sm`
                : 'border-gray-100 bg-white hover:border-gray-200'
            }`}
            style={statusFilter === key ? {
              borderColor: color === 'red' ? '#ef4444' : color === 'amber' ? '#f59e0b' : color === 'emerald' ? '#10b981' : color === 'blue' ? '#3b82f6' : '#6b7280',
              backgroundColor: color === 'red' ? '#fef2f2' : color === 'amber' ? '#fffbeb' : color === 'emerald' ? '#ecfdf5' : color === 'blue' ? '#eff6ff' : '#f9fafb',
            } : {}}
          >
            <p className="text-2xl font-bold text-gray-900">{count}</p>
            <p className="text-xs text-gray-500 font-medium">{label}</p>
          </button>
        ))}
      </div>

      {/* Search */}
      <div className="relative">
        <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
        <input
          type="text"
          placeholder="Search by vendor, subject, invoice #..."
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          className="w-full pl-11 pr-4 py-3 bg-white border border-gray-200 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-300"
        />
      </div>

      {/* Items */}
      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center py-16 text-gray-400">
            <Loader2 className="w-6 h-6 animate-spin mr-3" /> Loading AP status...
          </div>
        ) : items.length === 0 ? (
          <div className="text-center py-16 text-gray-400">
            <Database className="w-10 h-10 mx-auto mb-3 opacity-30" />
            <p className="font-medium">No billing emails found</p>
          </div>
        ) : (
          <div className="divide-y divide-gray-100">
            {items.map(item => {
              const status = getItemStatus(item);
              const cfg = STATUS_CONFIG[status] || STATUS_CONFIG.missing;
              const Icon = cfg.icon;
              const isExpanded = expandedId === item.email_id;

              return (
                <div key={item.email_id}
                  className="hover:bg-gray-50/50 transition-colors cursor-pointer"
                  onClick={() => setExpandedId(isExpanded ? null : item.email_id)}
                >
                  <div className="flex items-center gap-4 px-5 py-4">
                    {/* Status icon */}
                    <div className={`w-8 h-8 rounded-full ${cfg.bg} flex items-center justify-center flex-shrink-0`}>
                      <Icon className={`w-4 h-4 ${cfg.color}`} />
                    </div>

                    {/* Main content */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-0.5">
                        <span className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${cfg.bg} ${cfg.color}`}>
                          {cfg.label}
                        </span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-gray-100 text-gray-600 font-medium">
                          {item.category?.replace(/_/g, ' ')}
                        </span>
                        {item.document_number && (
                          <span className="text-[10px] text-gray-400 font-mono">#{item.document_number}</span>
                        )}
                      </div>
                      <p className="text-sm font-medium text-gray-900 truncate">{item.subject || 'No subject'}</p>
                      <div className="flex items-center gap-3 mt-0.5">
                        <span className="text-xs text-gray-500">{item.vendor_name || item.sender_name || item.sender_email}</span>
                        {item.extracted_total && (
                          <span className="text-xs font-medium text-gray-700">{fmtCurrency(item.extracted_total)}</span>
                        )}
                      </div>
                    </div>

                    {/* Right side */}
                    <div className="text-right flex-shrink-0">
                      <p className="text-xs text-gray-400">{item.received_at ? timeAgo(item.received_at) : ''}</p>
                      {item.netsuite_bill_number && (
                        <p className="text-xs text-emerald-600 font-medium mt-0.5">Bill #{item.netsuite_bill_number}</p>
                      )}
                      {item.netsuite_amount && (
                        <p className="text-xs text-gray-500">{fmtCurrency(item.netsuite_amount)}</p>
                      )}
                    </div>

                    {isExpanded ? <ChevronDown className="w-4 h-4 text-gray-300" /> : <ChevronRight className="w-4 h-4 text-gray-300" />}
                  </div>

                  {/* Expanded details */}
                  {isExpanded && (
                    <div className="px-5 pb-4">
                      <div className="ml-12 p-4 bg-gray-50 rounded-xl border border-gray-200 space-y-3 text-xs">
                        {/* Pipeline status */}
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-gray-700 uppercase tracking-wide">Pipeline:</span>
                          <div className="flex items-center gap-1">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${item.resolved ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}>
                              Email {item.resolved ? '✓ Resolved' : 'Pending'}
                            </span>
                            <span className="text-gray-300">→</span>
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              item.processing_id ? (item.reviewed ? 'bg-emerald-100 text-emerald-700' : 'bg-blue-100 text-blue-700') : 'bg-gray-100 text-gray-400'
                            }`}>
                              {item.processing_id ? (item.reviewed ? 'Processed ✓' : 'Processed') : 'Not Processed'}
                            </span>
                            <span className="text-gray-300">→</span>
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              item.netsuite_bill_number ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-400'
                            }`}>
                              {item.netsuite_bill_number ? `NetSuite #${item.netsuite_bill_number}` : 'Not in NetSuite'}
                            </span>
                          </div>
                        </div>

                        {item.summary && (
                          <div>
                            <span className="font-semibold text-gray-700 uppercase tracking-wide">Summary:</span>
                            <p className="text-gray-600 mt-0.5">{item.summary}</p>
                          </div>
                        )}
                        {item.action_taken && (
                          <div>
                            <span className="font-semibold text-gray-700 uppercase tracking-wide">Action:</span>
                            <p className="text-gray-600 mt-0.5">{item.action_taken}</p>
                          </div>
                        )}
                        <div className="flex items-center gap-4 text-gray-400 pt-2 border-t border-gray-200">
                          <span>From: {item.sender_email}</span>
                          <span>Mailbox: {item.mailbox}</span>
                          {item.po_tranid && <span>PO: {item.po_tranid}</span>}
                          <Link
                            href={`/command-center/email?mailbox=${encodeURIComponent(item.mailbox)}&messageId=${encodeURIComponent(item.message_id)}`}
                            className="text-blue-600 hover:text-blue-800 font-medium flex items-center gap-0.5 ml-auto"
                            onClick={e => e.stopPropagation()}
                          >
                            <Mail className="w-3 h-3" /> Open Email
                          </Link>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {!loading && items.length > 0 && (
        <div className="text-center text-xs text-gray-400 pb-4">
          Showing {items.length} billing email{items.length !== 1 ? 's' : ''}
        </div>
      )}
    </div>
  );
}
