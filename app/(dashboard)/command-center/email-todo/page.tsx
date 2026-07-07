'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  ArrowLeft, Loader2, RefreshCw, CheckCircle2, Circle,
  Mail, FileText, Truck, Users, Paperclip, ChevronDown, ChevronRight,
  AlertTriangle, Search, CheckCheck, Filter, Database,
  Clock, Download, Eye, File, Image, DollarSign,
  Forward, Send, Inbox, MailCheck, MailX, MailQuestion,
  Receipt, ClipboardList, FileCheck, Headphones, ListTodo,
} from 'lucide-react';

// ─── Types ──────────────────────────────────────────────────────
interface EmailItem {
  id: number;
  mailbox: string;
  message_id: string;
  subject: string;
  sender_email: string;
  sender_name: string;
  received_at: string;
  category: string;
  priority: string;
  summary: string;
  key_details: string | null;
  action_taken: string | null;
  dispatched_to: string | null;
  draft_response: string | null;
  has_attachments: boolean;
  processed_at: string;
  resolved: boolean;
  resolved_at: string | null;
  resolved_note: string | null;
}

interface GroupCounts {
  [key: string]: { total: number; pending: number };
}

interface NetsuiteMatch {
  bill_number: string;
  status: string;
  amount: string;
}

interface InboxEmail {
  messageId: string;
  subject: string;
  from: string;
  fromName: string;
  received: string;
  isRead: boolean;
  hasAttachments: boolean;
  importance: string;
  preview: string;
  tracking: {
    todoId: number;
    resolved: boolean;
    category: string;
    summary: string;
  } | null;
}

type GroupKey = 'all' | 'bills' | 'logistics' | 'cases';
type StatusFilter = 'pending' | 'resolved' | 'all';
type ViewMode = 'todo' | 'inbox' | 'actions';

interface ActionItem {
  id: number;
  mailbox: string;
  message_id: string;
  action_type: string;
  subject: string;
  sender_name: string;
  sender_email: string;
  note: string | null;
  created_at: string;
  completed: boolean;
  completed_at: string | null;
}

const ACTION_TYPE_CONFIG: Record<string, { label: string; icon: any; color: string; activeColor: string }> = {
  all:          { label: 'All Actions', icon: ListTodo,      color: 'text-gray-500',   activeColor: 'bg-gray-900 text-white' },
  pay_bill:     { label: 'Pay Bill',    icon: Receipt,       color: 'text-emerald-600', activeColor: 'bg-emerald-600 text-white' },
  bill_po:      { label: 'Bill PO',     icon: ClipboardList, color: 'text-blue-600',   activeColor: 'bg-blue-600 text-white' },
  invoice_po:   { label: 'Invoice PO',  icon: FileCheck,     color: 'text-purple-600', activeColor: 'bg-purple-600 text-white' },
  create_case:  { label: 'Create Case', icon: Headphones,    color: 'text-orange-600', activeColor: 'bg-orange-600 text-white' },
};

// ─── Constants ──────────────────────────────────────────────────
const GROUP_CONFIG: Record<GroupKey, { label: string; icon: any; color: string; activeColor: string; description: string }> = {
  all:       { label: 'All Emails',  icon: Mail,     color: 'text-gray-500',  activeColor: 'bg-gray-900 text-white',          description: 'Everything from all mailboxes' },
  bills:     { label: 'Bills',       icon: FileText, color: 'text-emerald-600', activeColor: 'bg-emerald-600 text-white',     description: 'Invoices, bills & weight tickets' },
  logistics: { label: 'Logistics',   icon: Truck,    color: 'text-blue-600',  activeColor: 'bg-blue-600 text-white',           description: 'POs, pickups, confirmations & ops' },
  cases:     { label: 'Cases',       icon: Users,    color: 'text-purple-600', activeColor: 'bg-purple-600 text-white',        description: 'Customer inquiries, sales & vendors' },
};

const PRIORITY_STYLES: Record<string, { bg: string; text: string; dot: string }> = {
  critical: { bg: 'bg-red-50',    text: 'text-red-700',    dot: 'bg-red-500' },
  high:     { bg: 'bg-orange-50', text: 'text-orange-700', dot: 'bg-orange-500' },
  normal:   { bg: 'bg-gray-50',   text: 'text-gray-600',   dot: 'bg-gray-400' },
  low:      { bg: 'bg-gray-50',   text: 'text-gray-400',   dot: 'bg-gray-300' },
};

const CATEGORY_LABELS: Record<string, string> = {
  invoice: 'Invoice',
  bill: 'Bill',
  weight_ticket: 'Weight Ticket',
  pickup_confirmation: 'Pickup',
  order_confirmation: 'Order Confirm',
  po_confirmation: 'PO Confirm',
  purchase_order: 'Purchase Order',
  inventory: 'Inventory',
  operations: 'Operations',
  customer_inquiry: 'Customer',
  sales: 'Sales',
  vendor: 'Vendor',
  internal: 'Internal',
  other: 'Other',
};

const MAILBOXES = [
  { email: 'info@cumminls.com', label: 'Info' },
  { email: 'agibbs@cumminls.com', label: 'Ariel' },
  { email: 'donyal@cumminls.com', label: 'Donyal' },
  { email: 'matthew@cumminls.com', label: 'Matthew' },
];

function timeAgo(dateStr: string) {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(dateStr).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function fmtDate(dateStr: string) {
  return new Date(dateStr).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

// ─── Page ───────────────────────────────────────────────────────
export default function EmailTodoPage() {
  const [items, setItems] = useState<EmailItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [group, setGroup] = useState<GroupKey>('all');
  const [status, setStatus] = useState<StatusFilter>('pending');
  const [groupCounts, setGroupCounts] = useState<GroupCounts>({});
  const [netsuiteMatches, setNetsuiteMatches] = useState<Record<number, NetsuiteMatch>>({});
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [attachments, setAttachments] = useState<Record<number, { id: string; name: string; contentType: string; size: number }[]>>({});
  const [attachmentsLoading, setAttachmentsLoading] = useState<number | null>(null);
  const [togglingId, setTogglingId] = useState<number | null>(null);
  const [forwardingId, setForwardingId] = useState<number | null>(null);
  const [forwardTo, setForwardTo] = useState('');
  const [forwardComment, setForwardComment] = useState('');
  const [forwardSending, setForwardSending] = useState(false);
  const [bulkSelecting, setBulkSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [bulkLoading, setBulkLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<ViewMode>('todo');
  const [selectedMailbox, setSelectedMailbox] = useState(MAILBOXES[0].email);
  const [inboxEmails, setInboxEmails] = useState<InboxEmail[]>([]);
  const [inboxLoading, setInboxLoading] = useState(false);
  const [inboxStats, setInboxStats] = useState({ total: 0, handled: 0, pending: 0, untracked: 0 });

  // ── Actions state ──
  const [actionItems, setActionItems] = useState<ActionItem[]>([]);
  const [actionCounts, setActionCounts] = useState<Record<string, { total: number; pending: number }>>({});
  const [actionsLoading, setActionsLoading] = useState(false);
  const [actionTypeFilter, setActionTypeFilter] = useState<string>('all');
  const [actionStatusFilter, setActionStatusFilter] = useState<'pending' | 'completed'>('pending');
  const [togglingActionId, setTogglingActionId] = useState<number | null>(null);

  // ── Fetch Actions ──
  const fetchActions = useCallback(async () => {
    setActionsLoading(true);
    try {
      const res = await fetch('/api/agent/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'list-actions',
          filter: actionStatusFilter,
          actionType: actionTypeFilter !== 'all' ? actionTypeFilter : undefined,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setActionItems(data.items || []);
        setActionCounts(data.counts || {});
      }
    } catch (err) {
      console.error('Failed to load actions:', err);
    }
    setActionsLoading(false);
  }, [actionStatusFilter, actionTypeFilter]);

  useEffect(() => {
    if (viewMode === 'actions') fetchActions();
  }, [viewMode, fetchActions]);

  const toggleActionComplete = async (id: number, currentlyCompleted: boolean) => {
    setTogglingActionId(id);
    try {
      await fetch('/api/agent/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'complete-action', id, completed: !currentlyCompleted }),
      });
      setActionItems(prev => prev.map(item =>
        item.id === id ? { ...item, completed: !currentlyCompleted, completed_at: !currentlyCompleted ? new Date().toISOString() : null } : item
      ));
    } catch (err) {
      console.error('Toggle action error:', err);
    }
    setTogglingActionId(null);
  };

  // ── Fetch Inbox ──
  const fetchInbox = useCallback(async () => {
    setInboxLoading(true);
    try {
      const res = await fetch(`/api/agent/email?action=inbox-status&mailbox=${encodeURIComponent(selectedMailbox)}&top=30`);
      const data = await res.json();
      if (data.success) {
        setInboxEmails(data.emails || []);
        setInboxStats({ total: data.total, handled: data.handled, pending: data.pending, untracked: data.untracked });
      }
    } catch (err) {
      console.error('Failed to load inbox:', err);
    }
    setInboxLoading(false);
  }, [selectedMailbox]);

  useEffect(() => {
    if (viewMode === 'inbox') fetchInbox();
  }, [viewMode, fetchInbox]);

  // ── Fetch ──
  const fetchItems = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        action: 'checklist',
        limit: '200',
        filter: status,
      });
      if (group !== 'all') params.set('group', group);
      const res = await fetch(`/api/agent/email?${params}`);
      const data = await res.json();
      if (data.success) {
        setItems(data.items || []);
        setGroupCounts(data.groupCounts || {});
        setNetsuiteMatches(data.netsuiteMatches || {});
      }
    } catch (err) {
      console.error('Failed to load email todo:', err);
    }
    setLoading(false);
  }, [group, status]);

  useEffect(() => { fetchItems(); }, [fetchItems]);

  // ── Toggle resolve ──
  const toggleResolve = async (id: number, currentlyResolved: boolean) => {
    setTogglingId(id);
    try {
      const res = await fetch('/api/agent/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'resolve', id, resolved: !currentlyResolved }),
      });
      const data = await res.json();
      if (data.success) {
        setItems(prev => prev.map(item =>
          item.id === id ? { ...item, resolved: !currentlyResolved, resolved_at: !currentlyResolved ? new Date().toISOString() : null } : item
        ));
      }
    } catch (err) {
      console.error('Toggle error:', err);
    }
    setTogglingId(null);
  };

  // ── Expand & fetch attachments ──
  const handleExpand = async (item: EmailItem) => {
    const newId = expandedId === item.id ? null : item.id;
    setExpandedId(newId);
    // Fetch attachments if expanding and has attachments and not already loaded
    if (newId && item.has_attachments && !attachments[item.id]) {
      setAttachmentsLoading(item.id);
      try {
        const res = await fetch(`/api/sync/email?action=read&mailbox=${encodeURIComponent(item.mailbox)}&messageId=${encodeURIComponent(item.message_id)}`);
        const data = await res.json();
        if (data.success && data.email?.attachments) {
          // Filter to only real file attachments (not inline images)
          const fileAttachments = data.email.attachments.filter((a: any) =>
            a.size > 0 && a.name && !a.contentType?.startsWith('image/') || a.size > 10000
          );
          setAttachments(prev => ({ ...prev, [item.id]: fileAttachments.length > 0 ? fileAttachments : data.email.attachments }));
        }
      } catch (err) {
        console.error('Failed to load attachments:', err);
      }
      setAttachmentsLoading(null);
    }
  };

  // ── Forward email ──
  const handleForward = async (item: EmailItem) => {
    if (!forwardTo.trim()) return;
    setForwardSending(true);
    try {
      await fetch('/api/sync/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'forward',
          mailbox: item.mailbox,
          messageId: item.message_id,
          to: forwardTo.trim(),
          comment: forwardComment.trim() || undefined,
        }),
      });
      setForwardingId(null);
      setForwardTo('');
      setForwardComment('');
    } catch (err) {
      console.error('Forward error:', err);
    }
    setForwardSending(false);
  };

  // ── Bulk resolve ──
  const bulkResolve = async (resolved: boolean) => {
    if (selected.size === 0) return;
    setBulkLoading(true);
    try {
      await fetch('/api/agent/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'bulk-resolve', ids: [...selected], resolved }),
      });
      await fetchItems();
      setSelected(new Set());
      setBulkSelecting(false);
    } catch (err) {
      console.error('Bulk resolve error:', err);
    }
    setBulkLoading(false);
  };

  // ── Filter by search ──
  const filtered = searchQuery
    ? items.filter(i =>
        (i.subject || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
        (i.sender_name || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
        (i.sender_email || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
        (i.summary || '').toLowerCase().includes(searchQuery.toLowerCase())
      )
    : items;

  // ── Stats ──
  const totalPending = groupCounts[group]?.pending ?? groupCounts['all']?.pending ?? 0;
  const totalAll = groupCounts[group]?.total ?? groupCounts['all']?.total ?? 0;
  const donePercent = totalAll > 0 ? Math.round(((totalAll - totalPending) / totalAll) * 100) : 0;

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-50 to-gray-100/50">
      <div className="max-w-6xl mx-auto px-4 py-6 space-y-6">

        {/* ── Header ── */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Link href="/command-center" className="p-2 hover:bg-white rounded-xl transition-colors">
              <ArrowLeft className="w-5 h-5 text-gray-400" />
            </Link>
            <div>
              <h1 className="text-2xl font-bold text-gray-900 tracking-tight">Email To-Do</h1>
              <p className="text-sm text-gray-500">Verify every bill, delivery & case has been handled</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {/* View mode toggle */}
            <div className="flex bg-white rounded-xl border border-gray-200 p-1 shadow-sm">
              <button
                onClick={() => setViewMode('todo')}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-lg transition-all ${
                  viewMode === 'todo' ? 'bg-gray-900 text-white shadow-sm' : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                <CheckCheck className="w-3.5 h-3.5" />
                To-Do
              </button>
              <button
                onClick={() => setViewMode('inbox')}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-lg transition-all ${
                  viewMode === 'inbox' ? 'bg-gray-900 text-white shadow-sm' : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                <Inbox className="w-3.5 h-3.5" />
                Inbox
              </button>
              <button
                onClick={() => setViewMode('actions')}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-lg transition-all ${
                  viewMode === 'actions' ? 'bg-gray-900 text-white shadow-sm' : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                <ListTodo className="w-3.5 h-3.5" />
                Actions
              </button>
            </div>
            {viewMode === 'todo' && (
              <button
                onClick={() => { setBulkSelecting(!bulkSelecting); setSelected(new Set()); }}
                className={`px-3 py-2 text-sm rounded-xl border transition-all ${
                  bulkSelecting ? 'bg-blue-50 border-blue-200 text-blue-700' : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'
                }`}
              >
                <CheckCheck className="w-4 h-4 inline mr-1.5" />
                {bulkSelecting ? 'Cancel' : 'Bulk'}
              </button>
            )}
            <button
              onClick={viewMode === 'todo' ? fetchItems : viewMode === 'inbox' ? fetchInbox : fetchActions}
              disabled={loading || inboxLoading}
              className="flex items-center gap-2 px-3 py-2 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 text-sm text-gray-600 transition-all"
            >
              <RefreshCw className={`w-4 h-4 ${(loading || inboxLoading) ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* ══════════════ INBOX VIEW ══════════════ */}
        {viewMode === 'inbox' && (
          <>
            {/* Mailbox selector */}
            <div className="grid grid-cols-4 gap-3">
              {MAILBOXES.map(mb => {
                const isActive = selectedMailbox === mb.email;
                return (
                  <button
                    key={mb.email}
                    onClick={() => setSelectedMailbox(mb.email)}
                    className={`flex flex-col items-center gap-1 py-3 px-3 rounded-2xl border-2 transition-all duration-200 ${
                      isActive
                        ? 'bg-gray-900 text-white border-transparent shadow-lg scale-[1.02]'
                        : 'bg-white border-gray-100 hover:border-gray-200 hover:shadow-md text-gray-600'
                    }`}
                  >
                    <Mail className={`w-4 h-4 ${isActive ? 'text-white/90' : 'text-gray-400'}`} />
                    <span className={`text-sm font-semibold ${isActive ? '' : 'text-gray-700'}`}>{mb.label}</span>
                    <span className={`text-[10px] ${isActive ? 'text-white/70' : 'text-gray-400'}`}>{mb.email.split('@')[0]}</span>
                  </button>
                );
              })}
            </div>

            {/* Inbox progress bar */}
            <div className="bg-white rounded-2xl border border-gray-200 p-4 shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <span className="text-sm font-medium text-gray-700">
                  {inboxStats.handled} of {inboxStats.total} handled
                </span>
                <div className="flex items-center gap-3 text-xs">
                  {inboxStats.pending > 0 && (
                    <span className="flex items-center gap-1 text-amber-600 font-medium">
                      <Clock className="w-3 h-3" /> {inboxStats.pending} pending
                    </span>
                  )}
                  {inboxStats.untracked > 0 && (
                    <span className="flex items-center gap-1 text-red-500 font-medium">
                      <MailQuestion className="w-3 h-3" /> {inboxStats.untracked} untracked
                    </span>
                  )}
                  {inboxStats.untracked === 0 && inboxStats.pending === 0 && inboxStats.total > 0 && (
                    <span className="flex items-center gap-1 text-emerald-600 font-semibold">
                      <MailCheck className="w-3 h-3" /> All clear
                    </span>
                  )}
                </div>
              </div>
              <div className="h-2.5 bg-gray-100 rounded-full overflow-hidden flex">
                <div
                  className="h-full bg-gradient-to-r from-emerald-400 to-emerald-500 transition-all duration-700"
                  style={{ width: inboxStats.total > 0 ? `${(inboxStats.handled / inboxStats.total) * 100}%` : '0%' }}
                />
                <div
                  className="h-full bg-gradient-to-r from-amber-300 to-amber-400 transition-all duration-700"
                  style={{ width: inboxStats.total > 0 ? `${(inboxStats.pending / inboxStats.total) * 100}%` : '0%' }}
                />
              </div>
              <div className="flex items-center gap-4 mt-2 text-[10px] text-gray-400">
                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-500" /> Handled</span>
                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-400" /> Pending</span>
                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-gray-200" /> Not tracked</span>
              </div>
            </div>

            {/* Inbox email list */}
            <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
              {inboxLoading ? (
                <div className="flex items-center justify-center py-20 text-gray-400">
                  <Loader2 className="w-6 h-6 animate-spin mr-3" />
                  <span className="text-sm">Loading inbox...</span>
                </div>
              ) : inboxEmails.length === 0 ? (
                <div className="text-center py-20">
                  <Inbox className="w-12 h-12 mx-auto mb-3 text-gray-200" />
                  <p className="text-gray-400 font-medium">Inbox is empty</p>
                </div>
              ) : (
                <div className="divide-y divide-gray-100">
                  {inboxEmails.map(email => {
                    const status = email.tracking
                      ? email.tracking.resolved ? 'resolved' : 'pending'
                      : 'untracked';

                    return (
                      <div
                        key={email.messageId}
                        className={`flex items-start gap-3 px-5 py-4 transition-colors ${
                          status === 'resolved' ? 'bg-gray-50/50' : 'hover:bg-gray-50/50'
                        }`}
                      >
                        {/* Status indicator */}
                        <div className="flex-shrink-0 mt-1">
                          {status === 'resolved' ? (
                            <MailCheck className="w-5 h-5 text-emerald-500" />
                          ) : status === 'pending' ? (
                            <Clock className="w-5 h-5 text-amber-500" />
                          ) : (
                            <MailX className="w-5 h-5 text-red-400" />
                          )}
                        </div>

                        {/* Content */}
                        <div className="flex-1 min-w-0">
                          {/* Top badges */}
                          <div className="flex items-center gap-2 mb-1 flex-wrap">
                            <span className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${
                              status === 'resolved' ? 'bg-emerald-50 text-emerald-700'
                              : status === 'pending' ? 'bg-amber-50 text-amber-700'
                              : 'bg-red-50 text-red-600'
                            }`}>
                              {status === 'resolved' ? 'Handled' : status === 'pending' ? 'In Progress' : 'Not Tracked'}
                            </span>
                            {email.tracking?.category && (
                              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">
                                {CATEGORY_LABELS[email.tracking.category] || email.tracking.category}
                              </span>
                            )}
                            {email.hasAttachments && <Paperclip className="w-3 h-3 text-gray-400" />}
                            {!email.isRead && (
                              <span className="w-2 h-2 rounded-full bg-blue-500 flex-shrink-0" title="Unread" />
                            )}
                            {email.importance === 'high' && (
                              <span className="text-[10px] font-bold text-red-600">!</span>
                            )}
                            <span className="text-[10px] text-gray-400 ml-auto flex-shrink-0">
                              {timeAgo(email.received)}
                            </span>
                          </div>

                          {/* Subject */}
                          <p className={`text-sm font-medium leading-snug ${
                            status === 'resolved' ? 'line-through text-gray-400' : 'text-gray-900'
                          }`}>
                            {email.subject || 'No subject'}
                          </p>

                          {/* Preview or AI summary */}
                          <p className={`text-xs mt-0.5 leading-relaxed ${
                            status === 'resolved' ? 'text-gray-300' : 'text-gray-500'
                          }`}>
                            {email.tracking?.summary || email.preview}
                          </p>

                          {/* From */}
                          <span className="text-[11px] text-gray-400 mt-1 block">
                            {email.fromName || email.from}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {!inboxLoading && inboxEmails.length > 0 && (
              <div className="text-center text-xs text-gray-400 pb-4">
                Showing {inboxEmails.length} email{inboxEmails.length !== 1 ? 's' : ''} in {MAILBOXES.find(m => m.email === selectedMailbox)?.label}&apos;s inbox
              </div>
            )}
          </>
        )}

        {/* ══════════════ ACTIONS VIEW ══════════════ */}
        {viewMode === 'actions' && (
          <>
            {/* Action type tabs */}
            <div className="grid grid-cols-5 gap-3">
              {Object.entries(ACTION_TYPE_CONFIG).map(([key, cfg]) => {
                const Icon = cfg.icon;
                const isActive = actionTypeFilter === key;
                const pending = key === 'all'
                  ? Object.values(actionCounts).reduce((s, c) => s + c.pending, 0)
                  : actionCounts[key]?.pending ?? 0;
                return (
                  <button
                    key={key}
                    onClick={() => setActionTypeFilter(key)}
                    className={`relative flex flex-col items-center gap-1.5 py-3 px-2 rounded-2xl border-2 transition-all duration-200 ${
                      isActive
                        ? `${cfg.activeColor} border-transparent shadow-lg scale-[1.02]`
                        : 'bg-white border-gray-100 hover:border-gray-200 hover:shadow-md text-gray-600'
                    }`}
                  >
                    <Icon className={`w-5 h-5 ${isActive ? 'text-white/90' : cfg.color}`} />
                    <span className={`text-xs font-semibold ${isActive ? '' : 'text-gray-700'}`}>{cfg.label}</span>
                    {pending > 0 && !isActive && (
                      <span className="absolute -top-1.5 -right-1.5 min-w-[20px] h-5 flex items-center justify-center px-1.5 rounded-full bg-red-500 text-white text-[10px] font-bold shadow-sm">
                        {pending}
                      </span>
                    )}
                    {isActive && <span className="text-[11px] opacity-80">{pending} pending</span>}
                  </button>
                );
              })}
            </div>

            {/* Status filter */}
            <div className="flex items-center gap-3">
              <div className="flex bg-white rounded-xl border border-gray-200 p-1 shadow-sm">
                <button
                  onClick={() => setActionStatusFilter('pending')}
                  className={`flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg transition-all ${
                    actionStatusFilter === 'pending' ? 'bg-gray-900 text-white shadow-sm' : 'text-gray-500 hover:text-gray-700 hover:bg-gray-50'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5" /> To Do
                </button>
                <button
                  onClick={() => setActionStatusFilter('completed')}
                  className={`flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg transition-all ${
                    actionStatusFilter === 'completed' ? 'bg-gray-900 text-white shadow-sm' : 'text-gray-500 hover:text-gray-700 hover:bg-gray-50'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" /> Done
                </button>
              </div>
              <button
                onClick={fetchActions}
                disabled={actionsLoading}
                className="p-2 hover:bg-white rounded-xl border border-gray-200 transition-all"
              >
                <RefreshCw className={`w-4 h-4 text-gray-500 ${actionsLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>

            {/* Action items list */}
            <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
              {actionsLoading ? (
                <div className="flex items-center justify-center py-20 text-gray-400">
                  <Loader2 className="w-6 h-6 animate-spin mr-3" />
                  <span className="text-sm">Loading actions...</span>
                </div>
              ) : actionItems.length === 0 ? (
                <div className="text-center py-20">
                  <ListTodo className="w-12 h-12 mx-auto mb-3 text-gray-200" />
                  <p className="text-gray-400 font-medium">
                    {actionStatusFilter === 'pending' ? 'No pending actions' : 'No completed actions'}
                  </p>
                  <p className="text-xs text-gray-300 mt-1">
                    Assign actions from the <a href="/command-center/email" className="text-blue-500 hover:underline">Email</a> page
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-gray-100">
                  {actionItems.map(item => {
                    const cfg = ACTION_TYPE_CONFIG[item.action_type] || ACTION_TYPE_CONFIG.all;
                    const Icon = cfg.icon;
                    return (
                      <div
                        key={item.id}
                        className={`flex items-start gap-3 px-5 py-4 transition-colors ${
                          item.completed ? 'bg-gray-50/50' : 'hover:bg-gray-50/50'
                        }`}
                      >
                        {/* Toggle complete */}
                        <button
                          onClick={() => toggleActionComplete(item.id, item.completed)}
                          disabled={togglingActionId === item.id}
                          className="flex-shrink-0 mt-1 transition-transform hover:scale-110"
                        >
                          {togglingActionId === item.id ? (
                            <Loader2 className="w-5 h-5 animate-spin text-gray-400" />
                          ) : item.completed ? (
                            <CheckCircle2 className="w-5 h-5 text-emerald-500" />
                          ) : (
                            <Circle className="w-5 h-5 text-gray-300 hover:text-gray-400" />
                          )}
                        </button>

                        {/* Content */}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 mb-1 flex-wrap">
                            <span className={`inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border ${cfg.color} ${
                              item.action_type === 'pay_bill' ? 'bg-emerald-50 border-emerald-200' :
                              item.action_type === 'bill_po' ? 'bg-blue-50 border-blue-200' :
                              item.action_type === 'invoice_po' ? 'bg-purple-50 border-purple-200' :
                              item.action_type === 'create_case' ? 'bg-orange-50 border-orange-200' :
                              'bg-gray-50 border-gray-200'
                            }`}>
                              <Icon className="w-3 h-3" />
                              {cfg.label}
                            </span>
                            <span className="text-[10px] text-gray-400">
                              {timeAgo(item.created_at)}
                            </span>
                          </div>
                          <p className={`text-sm font-medium leading-snug ${
                            item.completed ? 'line-through text-gray-400' : 'text-gray-900'
                          }`}>
                            {item.subject || 'No subject'}
                          </p>
                          <div className="flex items-center gap-2 mt-1">
                            <span className="text-[11px] text-gray-400">
                              {item.sender_name || item.sender_email}
                            </span>
                            <span className="text-[10px] text-gray-300">{item.mailbox}</span>
                            <div className="flex items-center gap-2 ml-auto">
                              <Link
                                href={`/command-center/create-bill?email_id=${item.id}&vendor=${encodeURIComponent(item.sender_name || item.sender_email || '')}&subject=${encodeURIComponent(item.subject || '')}&mailbox=${encodeURIComponent(item.mailbox)}&messageId=${encodeURIComponent(item.message_id)}`}
                                className="text-[10px] text-emerald-600 hover:text-emerald-800 font-medium flex items-center gap-0.5 px-2 py-0.5 bg-emerald-50 rounded-md hover:bg-emerald-100"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <DollarSign className="w-3 h-3" /> Create Bill
                              </Link>
                              <Link
                                href={`/command-center/email?mailbox=${encodeURIComponent(item.mailbox)}&messageId=${encodeURIComponent(item.message_id)}`}
                                className="text-[10px] text-blue-600 hover:text-blue-800 font-medium flex items-center gap-0.5"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <Mail className="w-3 h-3" /> Open Email
                              </Link>
                            </div>
                            {item.completed && item.completed_at && (
                              <span className="text-[10px] text-emerald-500">
                                Done {timeAgo(item.completed_at)}
                              </span>
                            )}
                          </div>
                          {item.note && (
                            <p className="text-xs text-gray-500 mt-1 italic">{item.note}</p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {!actionsLoading && actionItems.length > 0 && (
              <div className="text-center text-xs text-gray-400 pb-4">
                Showing {actionItems.length} action{actionItems.length !== 1 ? 's' : ''}
              </div>
            )}
          </>
        )}

        {/* ══════════════ TODO VIEW ══════════════ */}
        {viewMode === 'todo' && <>
        {/* ── Progress bar ── */}
        <div className="bg-white rounded-2xl border border-gray-200 p-4 shadow-sm">
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm font-medium text-gray-700">
              {totalAll - totalPending} of {totalAll} handled
            </span>
            <span className="text-sm font-semibold text-gray-900">{donePercent}%</span>
          </div>
          <div className="h-2.5 bg-gray-100 rounded-full overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-700 ease-out bg-gradient-to-r from-emerald-400 to-emerald-500"
              style={{ width: `${donePercent}%` }}
            />
          </div>
          {totalPending > 0 && (
            <p className="text-xs text-gray-400 mt-2">
              <span className="text-amber-600 font-medium">{totalPending}</span> items still need attention
            </p>
          )}
        </div>

        {/* ── Group tabs ── */}
        <div className="grid grid-cols-4 gap-3">
          {(Object.keys(GROUP_CONFIG) as GroupKey[]).map(key => {
            const cfg = GROUP_CONFIG[key];
            const Icon = cfg.icon;
            const isActive = group === key;
            const pending = groupCounts[key]?.pending ?? 0;
            return (
              <button
                key={key}
                onClick={() => { setGroup(key); setSelected(new Set()); }}
                className={`relative flex flex-col items-center gap-1.5 py-4 px-3 rounded-2xl border-2 transition-all duration-200 ${
                  isActive
                    ? `${cfg.activeColor} border-transparent shadow-lg scale-[1.02]`
                    : 'bg-white border-gray-100 hover:border-gray-200 hover:shadow-md text-gray-600'
                }`}
              >
                <Icon className={`w-5 h-5 ${isActive ? 'text-white/90' : cfg.color}`} />
                <span className={`text-sm font-semibold ${isActive ? '' : 'text-gray-700'}`}>{cfg.label}</span>
                {pending > 0 && !isActive && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[20px] h-5 flex items-center justify-center px-1.5 rounded-full bg-red-500 text-white text-[10px] font-bold shadow-sm">
                    {pending}
                  </span>
                )}
                {isActive && (
                  <span className="text-[11px] opacity-80">{pending} pending</span>
                )}
              </button>
            );
          })}
        </div>

        {/* ── Status filter + search ── */}
        <div className="flex items-center gap-3">
          <div className="flex bg-white rounded-xl border border-gray-200 p-1 shadow-sm">
            {([
              { key: 'pending' as StatusFilter, label: 'To Do', icon: Clock },
              { key: 'all' as StatusFilter, label: 'All', icon: Filter },
              { key: 'resolved' as StatusFilter, label: 'Done', icon: CheckCircle2 },
            ]).map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                onClick={() => setStatus(key)}
                className={`flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg transition-all ${
                  status === key
                    ? 'bg-gray-900 text-white shadow-sm'
                    : 'text-gray-500 hover:text-gray-700 hover:bg-gray-50'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </button>
            ))}
          </div>
          <div className="flex-1 relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input
              type="text"
              placeholder="Search subject, sender, summary..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 bg-white border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-300 transition-all"
            />
          </div>
        </div>

        {/* ── Bulk actions bar ── */}
        {bulkSelecting && selected.size > 0 && (
          <div className="flex items-center gap-3 bg-blue-50 border border-blue-200 rounded-xl px-4 py-3 shadow-sm animate-in slide-in-from-top-2">
            <span className="text-sm font-medium text-blue-700">
              {selected.size} selected
            </span>
            <div className="flex-1" />
            <button
              onClick={() => bulkResolve(true)}
              disabled={bulkLoading}
              className="px-4 py-1.5 bg-emerald-600 text-white text-sm font-medium rounded-lg hover:bg-emerald-700 disabled:opacity-50 transition-colors"
            >
              {bulkLoading ? 'Saving...' : 'Mark Done'}
            </button>
            <button
              onClick={() => bulkResolve(false)}
              disabled={bulkLoading}
              className="px-4 py-1.5 bg-white border border-gray-300 text-gray-700 text-sm font-medium rounded-lg hover:bg-gray-50 disabled:opacity-50 transition-colors"
            >
              Mark Pending
            </button>
          </div>
        )}

        {/* ── Items list ── */}
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
          {loading ? (
            <div className="flex items-center justify-center py-20 text-gray-400">
              <Loader2 className="w-6 h-6 animate-spin mr-3" />
              <span className="text-sm">Loading emails...</span>
            </div>
          ) : filtered.length === 0 ? (
            <div className="text-center py-20">
              <Mail className="w-12 h-12 mx-auto mb-3 text-gray-200" />
              <p className="text-gray-400 font-medium">
                {searchQuery ? 'No emails match your search' : status === 'pending' ? 'All caught up!' : status === 'resolved' ? 'No completed items' : 'No emails found'}
              </p>
              <p className="text-xs text-gray-300 mt-1">
                {status === 'pending' && !searchQuery && 'Every email has been handled'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-gray-100">
              {filtered.map(item => {
                const pri = PRIORITY_STYLES[item.priority] || PRIORITY_STYLES.normal;
                const isExpanded = expandedId === item.id;
                const nsMatch = netsuiteMatches[item.id];
                const isSelected = selected.has(item.id);

                return (
                  <div
                    key={item.id}
                    className={`group transition-all duration-150 ${
                      item.resolved ? 'bg-gray-50/50' : 'hover:bg-gray-50/50'
                    } ${isSelected ? 'bg-blue-50/50' : ''}`}
                  >
                    <div className="flex items-start gap-3 px-5 py-4">
                      {/* Checkbox / Select */}
                      {bulkSelecting ? (
                        <button
                          onClick={() => {
                            const next = new Set(selected);
                            if (isSelected) next.delete(item.id); else next.add(item.id);
                            setSelected(next);
                          }}
                          className="flex-shrink-0 mt-1"
                        >
                          {isSelected ? (
                            <CheckCircle2 className="w-5 h-5 text-blue-600" />
                          ) : (
                            <Circle className="w-5 h-5 text-gray-300 hover:text-blue-400" />
                          )}
                        </button>
                      ) : (
                        <button
                          onClick={() => toggleResolve(item.id, item.resolved)}
                          disabled={togglingId === item.id}
                          className="flex-shrink-0 mt-1 transition-transform hover:scale-110"
                        >
                          {togglingId === item.id ? (
                            <Loader2 className="w-5 h-5 animate-spin text-gray-400" />
                          ) : item.resolved ? (
                            <CheckCircle2 className="w-5 h-5 text-emerald-500" />
                          ) : (
                            <Circle className="w-5 h-5 text-gray-300 group-hover:text-gray-400" />
                          )}
                        </button>
                      )}

                      {/* Content */}
                      <div
                        className="flex-1 min-w-0 cursor-pointer"
                        onClick={() => handleExpand(item)}
                      >
                        {/* Top row: badges */}
                        <div className="flex items-center gap-2 mb-1 flex-wrap">
                          {/* Priority dot */}
                          <span className={`w-2 h-2 rounded-full ${pri.dot} flex-shrink-0`} />
                          {/* Priority label (only for high/critical) */}
                          {(item.priority === 'critical' || item.priority === 'high') && (
                            <span className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${pri.bg} ${pri.text}`}>
                              {item.priority}
                            </span>
                          )}
                          {/* Category badge */}
                          <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                            group === 'bills' || ['invoice', 'bill', 'weight_ticket'].includes(item.category)
                              ? 'bg-emerald-100 text-emerald-700'
                              : group === 'logistics' || ['pickup_confirmation', 'order_confirmation', 'po_confirmation', 'purchase_order', 'inventory', 'operations'].includes(item.category)
                              ? 'bg-blue-100 text-blue-700'
                              : group === 'cases' || ['customer_inquiry', 'sales', 'vendor'].includes(item.category)
                              ? 'bg-purple-100 text-purple-700'
                              : 'bg-gray-100 text-gray-600'
                          }`}>
                            {CATEGORY_LABELS[item.category] || item.category?.replace(/_/g, ' ')}
                          </span>
                          {/* Attachment */}
                          {item.has_attachments && (
                            <Paperclip className="w-3 h-3 text-gray-400" />
                          )}
                          {/* NetSuite match indicator */}
                          {nsMatch && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-green-100 text-green-700 border border-green-200">
                              <Database className="w-2.5 h-2.5" />
                              In NetSuite
                            </span>
                          )}
                          {/* Bill items without NS match */}
                          {!nsMatch && ['invoice', 'bill'].includes(item.category) && !item.resolved && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 border border-amber-200">
                              <AlertTriangle className="w-2.5 h-2.5" />
                              Not in NetSuite
                            </span>
                          )}
                          {/* Time */}
                          <span className="text-[10px] text-gray-400 ml-auto flex-shrink-0">
                            {item.processed_at ? timeAgo(item.processed_at) : ''}
                          </span>
                        </div>

                        {/* Subject */}
                        <p className={`text-sm font-medium leading-snug ${
                          item.resolved ? 'line-through text-gray-400' : 'text-gray-900'
                        }`}>
                          {item.subject || 'No subject'}
                        </p>

                        {/* Summary */}
                        <p className={`text-xs mt-0.5 leading-relaxed ${
                          item.resolved ? 'text-gray-300' : 'text-gray-500'
                        }`}>
                          {item.summary}
                        </p>

                        {/* From line */}
                        <div className="flex items-center gap-2 mt-1.5">
                          <span className="text-[11px] text-gray-400">
                            {item.sender_name || item.sender_email}
                          </span>
                          {item.dispatched_to && (
                            <span className="text-[11px] text-blue-500 font-medium">
                              &rarr; {item.dispatched_to}
                            </span>
                          )}
                          {item.resolved_at && (
                            <span className="text-[10px] text-emerald-500 ml-auto">
                              Done {timeAgo(item.resolved_at)}
                            </span>
                          )}
                        </div>

                        {/* Expanded details */}
                        {isExpanded && (
                          <div className="mt-3 p-4 bg-gray-50 rounded-xl border border-gray-200 space-y-3 text-xs">
                            {item.key_details && (
                              <div>
                                <span className="font-semibold text-gray-700 text-xs uppercase tracking-wide">Key Details</span>
                                <p className="text-gray-600 whitespace-pre-line mt-1 leading-relaxed">{item.key_details}</p>
                              </div>
                            )}
                            {item.action_taken && (
                              <div>
                                <span className="font-semibold text-gray-700 text-xs uppercase tracking-wide">Suggested Action</span>
                                <p className="text-gray-600 mt-1">{item.action_taken}</p>
                              </div>
                            )}
                            {item.draft_response && (
                              <div>
                                <span className="font-semibold text-gray-700 text-xs uppercase tracking-wide">Draft Response</span>
                                <div className="mt-1 p-3 bg-white rounded-lg border border-emerald-100 text-gray-600">{item.draft_response}</div>
                              </div>
                            )}
                            {/* Attachments */}
                            {item.has_attachments && (
                              <div>
                                <span className="font-semibold text-gray-700 text-xs uppercase tracking-wide flex items-center gap-1.5">
                                  <Paperclip className="w-3 h-3" /> Attachments
                                </span>
                                {attachmentsLoading === item.id ? (
                                  <div className="flex items-center gap-2 mt-2 text-gray-400">
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading attachments...
                                  </div>
                                ) : attachments[item.id]?.length ? (
                                  <div className="mt-2 space-y-1.5">
                                    {attachments[item.id].map((att) => {
                                      const isPdf = att.contentType === 'application/pdf';
                                      const isImage = att.contentType?.startsWith('image/');
                                      const AttIcon = isPdf ? FileText : isImage ? Image : File;
                                      const sizeKb = att.size ? Math.round(att.size / 1024) : 0;
                                      const viewUrl = `/api/email/attachment?mailbox=${encodeURIComponent(item.mailbox)}&messageId=${encodeURIComponent(item.message_id)}&attachmentId=${encodeURIComponent(att.id)}&name=${encodeURIComponent(att.name)}`;
                                      return (
                                        <div key={att.id} className="flex items-center gap-2 p-2 bg-white rounded-lg border border-gray-200 hover:border-blue-300 transition-colors">
                                          <AttIcon className={`w-4 h-4 flex-shrink-0 ${isPdf ? 'text-red-500' : isImage ? 'text-blue-500' : 'text-gray-400'}`} />
                                          <div className="flex-1 min-w-0">
                                            <p className="text-xs font-medium text-gray-700 truncate">{att.name}</p>
                                            <p className="text-[10px] text-gray-400">{att.contentType} {sizeKb > 0 && `· ${sizeKb} KB`}</p>
                                          </div>
                                          <button
                                            className="flex items-center gap-1 px-2.5 py-1 text-[10px] font-semibold rounded-md bg-blue-50 text-blue-700 hover:bg-blue-100 transition-colors"
                                            onClick={(e) => { e.stopPropagation(); window.open(viewUrl, '_blank'); }}
                                          >
                                            {isPdf || isImage ? <Eye className="w-3 h-3" /> : <Download className="w-3 h-3" />}
                                            {isPdf || isImage ? 'View' : 'Download'}
                                          </button>
                                        </div>
                                      );
                                    })}
                                  </div>
                                ) : (
                                  <p className="text-gray-400 mt-1">No viewable attachments found</p>
                                )}
                              </div>
                            )}
                            {nsMatch && (
                              <div className="flex items-center gap-4 p-3 bg-green-50 rounded-lg border border-green-200">
                                <Database className="w-4 h-4 text-green-600 flex-shrink-0" />
                                <div>
                                  <span className="font-semibold text-green-800">Found in NetSuite</span>
                                  <p className="text-green-700 mt-0.5">
                                    Bill #{nsMatch.bill_number} &middot; {nsMatch.status} &middot; ${parseFloat(nsMatch.amount || '0').toLocaleString('en-US', { minimumFractionDigits: 2 })}
                                  </p>
                                </div>
                              </div>
                            )}
                            {/* Forward */}
                            <div className="pt-1 border-t border-gray-200">
                              {forwardingId === item.id ? (
                                <div className="space-y-2">
                                  <div className="flex gap-2">
                                    <input
                                      type="email"
                                      placeholder="Forward to email address..."
                                      value={forwardTo}
                                      onChange={(e) => setForwardTo(e.target.value)}
                                      className="flex-1 px-2.5 py-1.5 border border-gray-300 rounded-lg text-xs focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                                      onClick={(e) => e.stopPropagation()}
                                    />
                                    <button
                                      onClick={(e) => { e.stopPropagation(); handleForward(item); }}
                                      disabled={forwardSending || !forwardTo.trim()}
                                      className="px-3 py-1.5 bg-blue-600 text-white text-xs font-medium rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center gap-1"
                                    >
                                      {forwardSending ? <Loader2 className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3" />}
                                      Send
                                    </button>
                                    <button
                                      onClick={(e) => { e.stopPropagation(); setForwardingId(null); }}
                                      className="px-2 py-1.5 text-xs text-gray-500 hover:text-gray-700"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                  <input
                                    type="text"
                                    placeholder="Add a comment (optional)..."
                                    value={forwardComment}
                                    onChange={(e) => setForwardComment(e.target.value)}
                                    className="w-full px-2.5 py-1.5 border border-gray-300 rounded-lg text-xs focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                                    onClick={(e) => e.stopPropagation()}
                                  />
                                </div>
                              ) : (
                                <button
                                  onClick={(e) => { e.stopPropagation(); setForwardingId(item.id); setForwardTo(''); setForwardComment(''); }}
                                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                                >
                                  <Forward className="w-3.5 h-3.5" /> Forward Email
                                </button>
                              )}
                            </div>
                            <div className="flex items-center gap-4 text-gray-400 pt-1 border-t border-gray-200">
                              <span>Mailbox: {item.mailbox}</span>
                              <span>Received: {item.received_at ? fmtDate(item.received_at) : '—'}</span>
                              {item.resolved_at && <span>Resolved: {fmtDate(item.resolved_at)}</span>}
                              {['invoice', 'bill'].includes(item.category) && (
                                <Link
                                  href={`/command-center/create-bill?email_id=${item.id}&vendor=${encodeURIComponent(item.sender_name || item.sender_email || '')}&subject=${encodeURIComponent(item.subject || '')}&mailbox=${encodeURIComponent(item.mailbox)}&messageId=${encodeURIComponent(item.message_id)}`}
                                  className="text-emerald-600 hover:text-emerald-800 font-medium flex items-center gap-0.5 ml-auto px-2 py-0.5 bg-emerald-50 rounded-md hover:bg-emerald-100"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <DollarSign className="w-3 h-3" /> Create Bill
                                </Link>
                              )}
                              <Link
                                href={`/command-center/email?mailbox=${encodeURIComponent(item.mailbox)}&messageId=${encodeURIComponent(item.message_id)}`}
                                className={`text-blue-600 hover:text-blue-800 font-medium flex items-center gap-0.5 ${!['invoice', 'bill'].includes(item.category) ? 'ml-auto' : ''}`}
                                onClick={(e) => e.stopPropagation()}
                              >
                                <Mail className="w-3 h-3" /> Open Email
                              </Link>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Expand chevron */}
                      <button
                        onClick={() => handleExpand(item)}
                        className="flex-shrink-0 mt-1 p-1 rounded-lg hover:bg-gray-100 transition-colors"
                      >
                        {isExpanded ? (
                          <ChevronDown className="w-4 h-4 text-gray-400" />
                        ) : (
                          <ChevronRight className="w-4 h-4 text-gray-300 group-hover:text-gray-400" />
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* ── Footer count ── */}
        {!loading && filtered.length > 0 && (
          <div className="text-center text-xs text-gray-400 pb-4">
            Showing {filtered.length} email{filtered.length !== 1 ? 's' : ''}
            {searchQuery && ` matching "${searchQuery}"`}
          </div>
        )}
        </>}
      </div>
    </div>
  );
}
