'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  CheckCircle, AlertTriangle, XCircle, Clock, Database,
  Loader2, RefreshCw, TrendingUp, DollarSign, Target,
  BarChart3, ShoppingCart, ArrowUpRight,
  Activity, Zap, AlertCircle, Mail, Paperclip, Eye,
  Bot, Send, Forward, FileWarning, Tag, Volume2, VolumeX, Trash2, Square, CheckSquare, Search,
  Truck, MapPin, Package, AlertOctagon,
  FolderOpen, Inbox, ChevronDown, ListChecks, Flag,
} from 'lucide-react';

// ─── Types ───────────────────────────────────────────────────────
interface SyncTable {
  group: string;
  label: string;
  table: string;
  status: 'OK' | 'STALE' | 'EMPTY' | 'MISSING' | 'ERROR' | 'WARN';
  totalRows: number;
  latestRecord: string | null;
  daysSinceLatest: number | null;
  rows7d?: number;
  rowsToday: number;
  schedule: { frequency: string; method: string; cron?: string };
  error?: string;
  lastSync?: {
    syncedAt: string;
    success: boolean;
    fetched: number;
    inserted: number;
    errors: number;
    errorMessage: string | null;
    durationMs: number;
    triggeredBy: string;
  } | null;
}

interface TrendingProduct {
  item: string;
  category: string;
  revenue: number;
  grossProfit: number;
  quantity: number;
  lineCount: number;
  marginPct: number;
}

interface MarginClass {
  className: string;
  revenue: number;
  cogs: number;
  grossProfit: number;
  marginPct: number;
  itemCount: number;
  txnCount: number;
}

interface EmailMessage {
  id: string;
  subject: string;
  from: string;
  fromName: string;
  received: string;
  isRead: boolean;
  hasAttachments: boolean;
  importance: string;
  preview: string;
}

interface MailboxSummary {
  mailbox: string;
  total: number;
  unread: number;
  emails: EmailMessage[];
}

interface AgentEmail {
  id: number;
  mailbox: string;
  messageId: string;
  subject: string;
  from: string;
  fromName: string;
  receivedAt: string;
  category: string;
  priority: string;
  summary: string;
  keyDetails: string;
  actionTaken: string;
  dispatchedTo: string | null;
  draftResponse: string | null;
  hasAttachments: boolean;
  processedAt: string;
}

interface AgentSummaryData {
  overview: {
    total: number;
    critical: number;
    high: number;
    categories: Record<string, number>;
  };
  alerts: AgentEmail[];
  emails: AgentEmail[];
}

interface DispatchStop {
  docNumber: string;
  customer: string;
  address: string;
  city: string;
  zip: string;
  route: string;
  zone: string;
  items: Array<{ item: string; qty: number; uom: string; itemClass: string }>;
}

interface DispatchTruck {
  truck: string;
  type: 'dump' | 'flatbed' | 'other';
  totalStops: number;
  stops: DispatchStop[];
}

interface BackorderItem {
  docNumber: string;
  customer: string;
  item: string;
  itemClass: string;
  orderedQty: number;
  expectedDelivery: string;
  truck: string;
  orderDate: string;
  daysOverdue: number;
}

interface DispatchData {
  date: string;
  summary: {
    totalTrucks: number;
    totalStops: number;
    dumpTrucks: number;
    flatbedTrucks: number;
    backorderCount: number;
    inventoryPOs7d: number;
    inventoryItems7d: number;
    inventoryQty7d: number;
    inventoryCost7d: number;
    vendorCount7d: number;
  };
  dumpTrucks: DispatchTruck[];
  flatbedTrucks: DispatchTruck[];
  otherTrucks: DispatchTruck[];
  backorders: BackorderItem[];
  inventory: {
    summary: { totalPOs: number; uniqueItems: number; totalQty: number; totalCost: number; vendorCount: number };
    recentItems: Array<{ item: string; totalQty: number; receiptCount: number; lastReceived: string; vendors: string; totalLandedCost: number }>;
  };
}

interface CommandCenterData {
  success: boolean;
  period: { startDate: string; endDate: string; label: string };
  syncReport: {
    summary: { total: number; ok: number; warn: number; stale: number; empty: number; missing: number; error: number };
    tables: SyncTable[];
    cronSchedule: string;
    lastChecked: string;
  };
  keyMetrics: {
    revenue: number;
    cogs: number;
    grossProfit: number;
    grossMarginPct: number;
    opex: number;
    netIncome: number;
    netMarginPct: number;
    ebitda: number;
    transactionCount: number;
  };
  trendingProducts: TrendingProduct[];
  grossMarginByClass: {
    summary: { revenue: number; cogs: number; grossProfit: number; marginPct: number };
    classes: MarginClass[];
  };
}

// ─── Helpers ─────────────────────────────────────────────────────
const fmt$ = (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(n);
const fmt$K = (n: number) => Math.abs(n) >= 1_000_000 ? `$${(n / 1_000_000).toFixed(1)}M` : Math.abs(n) >= 1_000 ? `$${(n / 1_000).toFixed(0)}K` : fmt$(n);
const fmtPct = (n: number) => `${n.toFixed(1)}%`;
const fmtNum = (n: number) => n.toLocaleString();

const STATUS_CFG: Record<string, { label: string; icon: typeof CheckCircle; cls: string; bg: string; dot: string }> = {
  OK:      { label: 'Syncing',  icon: CheckCircle,   cls: 'text-emerald-600', bg: 'bg-emerald-50 border-emerald-200', dot: 'bg-emerald-500' },
  WARN:    { label: 'Slow',     icon: AlertTriangle,  cls: 'text-amber-500',   bg: 'bg-amber-50 border-amber-200',    dot: 'bg-amber-400' },
  STALE:   { label: 'Stale',    icon: Clock,          cls: 'text-orange-500',  bg: 'bg-orange-50 border-orange-200',  dot: 'bg-orange-400' },
  EMPTY:   { label: 'Empty',    icon: Database,       cls: 'text-blue-500',    bg: 'bg-blue-50 border-blue-200',      dot: 'bg-blue-400' },
  MISSING: { label: 'Missing',  icon: XCircle,        cls: 'text-red-600',     bg: 'bg-red-50 border-red-200',        dot: 'bg-red-500' },
  ERROR:   { label: 'Error',    icon: XCircle,        cls: 'text-red-600',     bg: 'bg-red-50 border-red-200',        dot: 'bg-red-500' },
};

const PERIOD_OPTIONS = [
  { value: 'ytd',           label: 'Year to Date' },
  { value: 'mtd',           label: 'Month to Date' },
  { value: 'qtd',           label: 'Quarter to Date' },
  { value: 'last30',        label: 'Last 30 Days' },
  { value: 'last90',        label: 'Last 90 Days' },
  { value: 'last12months',  label: 'Last 12 Months' },
  { value: 'lastYear',      label: 'Last Year' },
];

const WORKFLOWS = [
  { id: 'bills', name: 'Bill Entry & Verification', status: 'active', statusText: 'Email pipeline live', color: 'green', icon: DollarSign },
  { id: 'receiving', name: 'Receiving', status: 'pending', statusText: 'Framework ready', color: 'amber', icon: CheckCircle },
  { id: 'email_orders', name: 'Email → Orders', status: 'active', statusText: 'AI agent processing', color: 'green', icon: Mail },
  { id: 'landed_cost', name: 'Landed Cost Check', status: 'scheduled', statusText: 'Coming soon', color: 'gray', icon: Target },
  { id: 'subcontractor', name: 'Subcontractor Costs', status: 'scheduled', statusText: 'Coming soon', color: 'gray', icon: Activity },
  { id: 'employee_time', name: 'Employee Time Review', status: 'scheduled', statusText: 'Coming soon', color: 'gray', icon: Clock },
  { id: 'payroll', name: 'Payroll', status: 'scheduled', statusText: 'Coming soon', color: 'gray', icon: DollarSign },
  { id: 'fraud', name: 'Fraud Review', status: 'scheduled', statusText: 'Coming soon', color: 'gray', icon: AlertTriangle },
  { id: 'customer_verify', name: 'Customer Verification', status: 'scheduled', statusText: 'Coming soon', color: 'gray', icon: CheckCircle },
  { id: 'vendor_verify', name: 'Vendor Verification', status: 'scheduled', statusText: 'Coming soon', color: 'gray', icon: CheckCircle },
  { id: 'ap_dashboard', name: 'Accounts Payable', status: 'active', statusText: 'AI advisor live', color: 'green', icon: DollarSign },
  { id: 'ach_export', name: 'ACH Export — South State', status: 'active', statusText: 'Live', color: 'green', icon: DollarSign },
  { id: 'deposits', name: 'Deposits', status: 'scheduled', statusText: 'Coming soon', color: 'gray', icon: DollarSign },
  { id: 'inventory', name: 'Inventory Orders', status: 'scheduled', statusText: 'Coming soon', color: 'gray', icon: Database },
  { id: 'schedule', name: 'Schedule', status: 'scheduled', statusText: 'Coming soon', color: 'gray', icon: Clock },
  { id: 'reports', name: 'Reports & Financials', status: 'active', statusText: 'CFO module live', color: 'green', icon: BarChart3 },
];

// ─── Margin bar component ────────────────────────────────────────
function MarginBar({ pct, size = 'md' }: { pct: number; size?: 'sm' | 'md' }) {
  const color = pct >= 50 ? 'bg-emerald-500' : pct >= 35 ? 'bg-cls-blue' : pct >= 20 ? 'bg-amber-400' : 'bg-red-400';
  const h = size === 'sm' ? 'h-1.5' : 'h-2';
  return (
    <div className={`w-full bg-gray-100 rounded-full ${h}`}>
      <div className={`${h} rounded-full ${color} transition-all`} style={{ width: `${Math.min(Math.max(pct, 0), 100)}%` }} />
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════
// MAIN COMPONENT
// ═══════════════════════════════════════════════════════════════════
export default function CommandCenterPage() {
  const [data, setData] = useState<CommandCenterData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [period, setPeriod] = useState('ytd');
  const [syncExpanded, setSyncExpanded] = useState(false);
  const [emailData, setEmailData] = useState<MailboxSummary[] | null>(null);
  const [emailLoading, setEmailLoading] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [selectedEmail, setSelectedEmail] = useState<{ mailbox: string; id: string; subject: string } | null>(null);
  const [emailDetail, setEmailDetail] = useState<any>(null);
  const [emailDetailLoading, setEmailDetailLoading] = useState(false);
  const [agentData, setAgentData] = useState<AgentSummaryData | null>(null);
  const [agentLoading, setAgentLoading] = useState(false);
  const [agentProcessing, setAgentProcessing] = useState(false);
  const [agentError, setAgentError] = useState<string | null>(null);
  const [selectedAgentEmail, setSelectedAgentEmail] = useState<AgentEmail | null>(null);
  const [dispatchData, setDispatchData] = useState<DispatchData | null>(null);
  const [dispatchLoading, setDispatchLoading] = useState(false);
  const [dispatchError, setDispatchError] = useState<string | null>(null);
  const [dispatchSpeaking, setDispatchSpeaking] = useState(false);
  const [dispatchBriefText, setDispatchBriefText] = useState('');
  const [expandedTruck, setExpandedTruck] = useState<string | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [briefingText, setBriefingText] = useState<string | null>(null);
  const [briefingLoading, setBriefingLoading] = useState(false);
  const [processingAttachment, setProcessingAttachment] = useState<string | null>(null);
  const [processResult, setProcessResult] = useState<Array<{
    success: boolean;
    attachment: string;
    actionTaken?: string;
    suggestedAction?: string;
    extracted?: {
      document_type: string;
      vendor_name: string;
      document_number: string;
      po_reference: string | null;
      total: number;
    };
    error?: string;
  }> | null>(null);
  const [selectedEmailIds, setSelectedEmailIds] = useState<Set<string>>(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkArchiving, setBulkArchiving] = useState(false);
  const [doneEmailIds, setDoneEmailIds] = useState<Set<string>>(new Set());
  const [flaggedEmailIds, setFlaggedEmailIds] = useState<Set<string>>(new Set());
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [replySending, setReplySending] = useState(false);
  // PO activity state removed — merged into billTrackerData
  const [pendingApprovals, setPendingApprovals] = useState<any[]>([]);
  const [pendingLoading, setPendingLoading] = useState(false);
  const [approvingId, setApprovingId] = useState<number | null>(null);
  const [purchasingTab, setPurchasingTab] = useState<'pos' | 'bills' | 'receipts'>('pos');
  const [deliverySearch, setDeliverySearch] = useState('');
  const [deliveryResults, setDeliveryResults] = useState<any[]>([]);
  const [deliveryLoading, setDeliveryLoading] = useState(false);
  const [deliveryFilter, setDeliveryFilter] = useState('all');

  // ── Email folders ──
  const [emailFolders, setEmailFolders] = useState<Record<string, Array<{ id: string; name: string; unreadCount: number; totalCount: number }>>>({});
  const [selectedFolder, setSelectedFolder] = useState<Record<string, string>>({});
  const [folderDropdown, setFolderDropdown] = useState<string | null>(null);

  // ── Bill Tracker ──
  const [billTrackerData, setBillTrackerData] = useState<any[]>([]);
  const [billTrackerLoading, setBillTrackerLoading] = useState(false);
  const [billTrackerFilter, setBillTrackerFilter] = useState<'all' | 'unreviewed' | 'reviewed'>('all');
  const [togglingReview, setTogglingReview] = useState<number | null>(null);

  // ── Email To-Do Checklist ──
  const [emailChecklist, setEmailChecklist] = useState<any[]>([]);
  const [emailChecklistLoading, setEmailChecklistLoading] = useState(false);
  const [emailChecklistFilter, setEmailChecklistFilter] = useState<'all' | 'pending' | 'resolved'>('pending');
  const [emailChecklistGroup, setEmailChecklistGroup] = useState<'all' | 'bills' | 'logistics' | 'cases'>('bills');
  const [emailGroupCounts, setEmailGroupCounts] = useState<Record<string, { total: number; pending: number }>>({});
  const [togglingResolve, setTogglingResolve] = useState<number | null>(null);
  const [expandedChecklistItem, setExpandedChecklistItem] = useState<number | null>(null);

  // Load email data
  const loadEmails = useCallback(async () => {
    setEmailLoading(true);
    setEmailError(null);
    try {
      const res = await fetch('/api/sync/email?action=check&top=50');
      const json = await res.json();
      if (json.success) {
        setEmailData(json.mailboxes);
        // Auto-load folders for all mailboxes
        for (const mb of json.mailboxes || []) {
          if (!emailFolders[mb.mailbox]) {
            loadFolders(mb.mailbox);
          }
        }
      } else {
        setEmailError(json.error || 'Failed to load emails');
      }
    } catch (err: any) {
      setEmailError(err.message);
    } finally {
      setEmailLoading(false);
    }
  }, []);

  // Load flagged emails
  const loadFlags = useCallback(async () => {
    try {
      const res = await fetch('/api/agent/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'list-flags' }),
      });
      const json = await res.json();
      if (json.success) {
        setFlaggedEmailIds(new Set(json.flags.map((f: any) => `${f.mailbox}|||${f.messageId}`)));
      }
    } catch (err) {
      console.error('Load flags error:', err);
    }
  }, []);

  // Toggle flag on an email
  const handleToggleFlag = useCallback(async (mailbox: string, messageId: string) => {
    const key = `${mailbox}|||${messageId}`;
    const isFlagged = flaggedEmailIds.has(key);
    // Optimistic update
    setFlaggedEmailIds(prev => {
      const next = new Set(prev);
      if (isFlagged) next.delete(key); else next.add(key);
      return next;
    });
    try {
      await fetch('/api/agent/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'flag', mailbox, messageId, flagged: !isFlagged }),
      });
    } catch (err) {
      console.error('Toggle flag error:', err);
      // Revert on error
      setFlaggedEmailIds(prev => {
        const next = new Set(prev);
        if (isFlagged) next.add(key); else next.delete(key);
        return next;
      });
    }
  }, [flaggedEmailIds]);

  // Load single email detail
  const loadEmailDetail = useCallback(async (mailbox: string, messageId: string) => {
    setEmailDetailLoading(true);
    try {
      const res = await fetch(`/api/sync/email?action=read&mailbox=${encodeURIComponent(mailbox)}&messageId=${encodeURIComponent(messageId)}`);
      const json = await res.json();
      if (json.success) setEmailDetail(json.email);
    } catch (err: any) {
      console.error('Email detail error:', err);
    } finally {
      setEmailDetailLoading(false);
    }
  }, []);

  // Mark email as read
  const handleMarkRead = useCallback(async (mailbox: string, messageId: string) => {
    await fetch(`/api/sync/email?action=markRead&mailbox=${encodeURIComponent(mailbox)}&messageId=${encodeURIComponent(messageId)}`);
    loadEmails(); // refresh
  }, [loadEmails]);

  // Delete email (callers should confirm before calling)
  const handleDeleteEmail = useCallback(async (mailbox: string, messageId: string) => {
    try {
      await fetch('/api/sync/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete', mailbox, messageId }),
      });
      setSelectedEmail(null);
      setEmailDetail(null);
      loadEmails();
    } catch (err: any) {
      console.error('Delete email error:', err);
    }
  }, [loadEmails]);

  // Bulk delete selected emails
  const handleBulkDelete = useCallback(async () => {
    if (selectedEmailIds.size === 0) return;
    if (!confirm(`Delete ${selectedEmailIds.size} selected email(s) permanently?`)) return;
    setBulkDeleting(true);
    try {
      const entries = Array.from(selectedEmailIds).map(key => {
        const [mailbox, id] = key.split('|||');
        return { mailbox, id };
      });
      await Promise.all(
        entries.map(({ mailbox, id }) =>
          fetch('/api/sync/email', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'delete', mailbox, messageId: id }),
          })
        )
      );
      setSelectedEmailIds(new Set());
      loadEmails();
    } catch (err: any) {
      console.error('Bulk delete error:', err);
    } finally {
      setBulkDeleting(false);
    }
  }, [selectedEmailIds, loadEmails]);

  // Archive email (move to archive folder)
  const handleArchiveEmail = useCallback(async (mailbox: string, messageId: string) => {
    try {
      await fetch('/api/sync/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'move', mailbox, messageId, folder: 'archive' }),
      });
      setSelectedEmail(null);
      setEmailDetail(null);
      loadEmails();
    } catch (err: any) {
      console.error('Archive email error:', err);
    }
  }, [loadEmails]);

  // Bulk archive selected emails
  const handleBulkArchive = useCallback(async () => {
    if (selectedEmailIds.size === 0) return;
    setBulkArchiving(true);
    try {
      const entries = Array.from(selectedEmailIds).map(key => {
        const [mailbox, id] = key.split('|||');
        return { mailbox, id };
      });
      await Promise.all(
        entries.map(({ mailbox, id }) =>
          fetch('/api/sync/email', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'move', mailbox, messageId: id, folder: 'archive' }),
          })
        )
      );
      setSelectedEmailIds(new Set());
      loadEmails();
    } catch (err: any) {
      console.error('Bulk archive error:', err);
    } finally {
      setBulkArchiving(false);
    }
  }, [selectedEmailIds, loadEmails]);

  const toggleEmailSelection = useCallback((mailbox: string, emailId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const key = `${mailbox}|||${emailId}`;
    setSelectedEmailIds(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  // Load pending approvals
  const loadPendingApprovals = useCallback(async () => {
    setPendingLoading(true);
    try {
      const res = await fetch('/api/agent/email-bills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'pending' }),
      });
      const json = await res.json();
      if (json.success) setPendingApprovals(json.records || []);
    } catch (err) {
      console.error('Pending approvals load error:', err);
    } finally {
      setPendingLoading(false);
    }
  }, []);

  // Process email attachment through PO verification pipeline
  const handleProcessAttachment = useCallback(async (mailbox: string, messageId: string) => {
    setProcessingAttachment(messageId);
    setProcessResult(null);
    try {
      const res = await fetch('/api/agent/email-bills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'process-email', mailbox, messageId }),
      });
      const json = await res.json();
      if (json.success && json.results?.length > 0) {
        setProcessResult(json.results.map((r: any) => ({
          success: !r.error,
          attachment: r.attachment,
          actionTaken: r.actionTaken,
          suggestedAction: r.suggestedAction,
          error: r.error,
          extracted: r.extracted ? {
            document_type: r.extracted.document_type,
            vendor_name: r.extracted.vendor_name,
            document_number: r.extracted.document_number,
            po_reference: r.extracted.po_reference,
            total: r.extracted.total,
          } : undefined,
        })));
        // Reload pending approvals — failed/no-PO results get queued there
        loadPendingApprovals();
      } else {
        setProcessResult([{
          success: false,
          attachment: '',
          error: json.error || 'No processable attachments found',
        }]);
      }
    } catch (err: any) {
      setProcessResult([{ success: false, attachment: '', error: err.message }]);
    } finally {
      setProcessingAttachment(null);
    }
  }, [loadPendingApprovals]);

  // Load bill tracker data
  const loadBillTracker = useCallback(async () => {
    setBillTrackerLoading(true);
    try {
      const res = await fetch('/api/agent/email-bills?action=all-bills&limit=100');
      const json = await res.json();
      if (json.success) setBillTrackerData(json.records || []);
    } catch (err) {
      console.error('Bill tracker load error:', err);
    } finally {
      setBillTrackerLoading(false);
    }
  }, []);

  // Approve a pending bill
  const handleApprove = useCallback(async (recordId: number, approvalType: 'create_po_and_bill' | 'standalone_bill') => {
    setApprovingId(recordId);
    try {
      const res = await fetch('/api/agent/email-bills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'approve', recordId, approvalType }),
      });
      const json = await res.json();
      if (json.success) {
        loadPendingApprovals();
        loadBillTracker();
      }
    } catch (err) {
      console.error('Approve error:', err);
    } finally {
      setApprovingId(null);
    }
  }, [loadPendingApprovals, loadBillTracker]);

  // Reject a pending bill
  const handleReject = useCallback(async (recordId: number) => {
    setApprovingId(recordId);
    try {
      const res = await fetch('/api/agent/email-bills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reject', recordId, reason: 'Rejected from Command Center' }),
      });
      const json = await res.json();
      if (json.success) {
        loadPendingApprovals();
        loadBillTracker();
      }
    } catch (err) {
      console.error('Reject error:', err);
    } finally {
      setApprovingId(null);
    }
  }, [loadPendingApprovals, loadBillTracker]);

  // Load email folders for a mailbox
  const loadFolders = useCallback(async (mailbox: string) => {
    try {
      const res = await fetch(`/api/sync/email?action=folders&mailbox=${encodeURIComponent(mailbox)}`);
      const json = await res.json();
      if (json.success) {
        setEmailFolders(prev => ({ ...prev, [mailbox]: json.folders }));
      }
    } catch (err) {
      console.error('Folder load error:', err);
    }
  }, []);

  // Load emails for a specific folder
  const loadEmailsForFolder = useCallback(async (mailbox: string, folderId: string) => {
    setSelectedFolder(prev => ({ ...prev, [mailbox]: folderId }));
    setFolderDropdown(null);
    setEmailLoading(true);
    try {
      const res = await fetch(`/api/sync/email?action=inbox&mailbox=${encodeURIComponent(mailbox)}&folder=${encodeURIComponent(folderId)}&top=50`);
      const json = await res.json();
      if (json.success && emailData) {
        setEmailData(emailData.map(mb =>
          mb.mailbox === mailbox
            ? { ...mb, emails: json.emails || [], total: json.total, unread: (json.emails || []).filter((e: any) => !e.isRead).length }
            : mb
        ));
      }
    } catch (err) {
      console.error('Folder email load error:', err);
    } finally {
      setEmailLoading(false);
    }
  }, [emailData]);

  // Toggle reviewed status on a bill
  const toggleBillReviewed = useCallback(async (recordId: number, currentlyReviewed: boolean) => {
    setTogglingReview(recordId);
    try {
      const res = await fetch('/api/agent/email-bills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'mark-reviewed', recordId, reviewed: !currentlyReviewed }),
      });
      const json = await res.json();
      if (json.success) {
        setBillTrackerData(prev => prev.map(b =>
          b.id === recordId ? { ...b, reviewed: !currentlyReviewed, reviewed_at: !currentlyReviewed ? new Date().toISOString() : null } : b
        ));
      }
    } catch (err) {
      console.error('Toggle review error:', err);
    } finally {
      setTogglingReview(null);
    }
  }, []);

  // Load email checklist
  const loadEmailChecklist = useCallback(async () => {
    setEmailChecklistLoading(true);
    try {
      const groupParam = emailChecklistGroup !== 'all' ? `&group=${emailChecklistGroup}` : '';
      const res = await fetch(`/api/agent/email?action=checklist&limit=200&filter=${emailChecklistFilter}${groupParam}`);
      const json = await res.json();
      if (json.success) {
        setEmailChecklist(json.items || []);
        if (json.groupCounts) setEmailGroupCounts(json.groupCounts);
      }
    } catch (err) {
      console.error('Email checklist load error:', err);
    } finally {
      setEmailChecklistLoading(false);
    }
  }, [emailChecklistFilter, emailChecklistGroup]);

  // Toggle email checklist item resolved
  const toggleEmailResolved = useCallback(async (id: number, currentlyResolved: boolean) => {
    setTogglingResolve(id);
    try {
      const res = await fetch('/api/agent/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'resolve', id, resolved: !currentlyResolved }),
      });
      const json = await res.json();
      if (json.success) {
        setEmailChecklist(prev => prev.map(item =>
          item.id === id ? { ...item, resolved: !currentlyResolved, resolved_at: !currentlyResolved ? new Date().toISOString() : null } : item
        ));
      }
    } catch (err) {
      console.error('Toggle resolve error:', err);
    } finally {
      setTogglingResolve(null);
    }
  }, []);

  // Mark email as done (resolve in todo system + mark read)
  const handleDoneEmail = useCallback(async (mailbox: string, messageId: string) => {
    try {
      setDoneEmailIds(prev => new Set(prev).add(`${mailbox}|||${messageId}`));
      await Promise.all([
        fetch(`/api/sync/email?action=markRead&mailbox=${encodeURIComponent(mailbox)}&messageId=${encodeURIComponent(messageId)}`),
        fetch('/api/agent/email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'resolve-by-message', mailbox, messageId, resolved: true }),
        }),
      ]);
      loadEmailChecklist();
    } catch (err: any) {
      console.error('Done email error:', err);
    }
  }, [loadEmailChecklist]);

  // Reply to email
  const handleReplyEmail = useCallback(async (mailbox: string, messageId: string, body: string) => {
    setReplySending(true);
    try {
      await fetch('/api/sync/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reply', mailbox, messageId, content: body }),
      });
      setReplyOpen(false);
      setReplyText('');
    } catch (err: any) {
      console.error('Reply error:', err);
    } finally {
      setReplySending(false);
    }
  }, []);

  // Load AI agent summaries
  const loadAgentSummaries = useCallback(async () => {
    setAgentLoading(true);
    setAgentError(null);
    try {
      const res = await fetch('/api/agent/email?action=summaries&limit=30');
      const json = await res.json();
      if (json.success) {
        setAgentData(json);
      } else {
        setAgentError(json.error || 'Failed to load agent data');
      }
    } catch (err: any) {
      setAgentError(err.message);
    } finally {
      setAgentLoading(false);
    }
  }, []);

  // Run agent to process unread emails
  const runAgent = useCallback(async () => {
    setAgentProcessing(true);
    setAgentError(null);
    try {
      const res = await fetch('/api/agent/email?action=process&max=50');
      const json = await res.json();
      if (json.success) {
        // Refresh summaries, emails, and checklist after processing
        loadAgentSummaries();
        loadEmails();
        loadEmailChecklist();
      } else {
        setAgentError(json.error || 'Agent processing failed');
      }
    } catch (err: any) {
      setAgentError(err.message);
    } finally {
      setAgentProcessing(false);
    }
  }, [loadAgentSummaries, loadEmails, loadEmailChecklist]);

  // Send an AI-drafted response
  const sendDraft = useCallback(async (mailbox: string, messageId: string, content: string) => {
    try {
      const res = await fetch('/api/agent/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'send-draft', mailbox, messageId, content }),
      });
      const json = await res.json();
      if (json.success) {
        loadAgentSummaries();
      }
      return json.success;
    } catch {
      return false;
    }
  }, [loadAgentSummaries]);

  // Generate a spoken briefing from AI summaries
  const generateBriefing = useCallback(async () => {
    if (!agentData || agentData.emails.length === 0) {
      // No agent data yet — run the agent first, then brief
      setBriefingLoading(true);
      try {
        const res = await fetch('/api/agent/email?action=process&max=10');
        const json = await res.json();
        if (json.success) {
          await loadAgentSummaries();
        }
      } catch { /* ignore */ }
      setBriefingLoading(false);
      return;
    }

    setBriefingLoading(true);

    // Build the briefing script from agent data
    const critical = agentData.emails.filter(e => e.priority === 'critical');
    const high = agentData.emails.filter(e => e.priority === 'high');
    const normal = agentData.emails.filter(e => e.priority === 'normal');

    const lines: string[] = [];
    lines.push(`Good ${new Date().getHours() < 12 ? 'morning' : 'afternoon'}, here's your email briefing.`);
    lines.push(`You have ${agentData.overview.total} emails processed by the AI agent.`);

    if (critical.length > 0) {
      lines.push(`There ${critical.length === 1 ? 'is' : 'are'} ${critical.length} critical item${critical.length > 1 ? 's' : ''} that need your immediate attention.`);
      critical.forEach((e, i) => {
        lines.push(`Critical ${i + 1}: From ${e.fromName || e.from}. ${e.summary}`);
        if (e.dispatchedTo) lines.push(`This has been forwarded to ${e.dispatchedTo.split('@')[0]}.`);
      });
    }

    if (high.length > 0) {
      lines.push(`There ${high.length === 1 ? 'is' : 'are'} ${high.length} high priority item${high.length > 1 ? 's' : ''}.`);
      high.forEach((e, i) => {
        lines.push(`High priority ${i + 1}: From ${e.fromName || e.from}. ${e.summary}`);
        if (e.dispatchedTo) lines.push(`Forwarded to ${e.dispatchedTo.split('@')[0]}.`);
      });
    }

    if (normal.length > 0) {
      lines.push(`There are also ${normal.length} normal priority emails including:`);
      // Just summarize first few
      normal.slice(0, 5).forEach(e => {
        lines.push(`${e.category} from ${e.fromName || e.from}: ${e.summary}`);
      });
      if (normal.length > 5) {
        lines.push(`And ${normal.length - 5} more routine emails.`);
      }
    }

    // Category breakdown
    const cats = Object.entries(agentData.overview.categories);
    if (cats.length > 0) {
      lines.push(`By category: ${cats.map(([cat, count]) => `${count} ${cat}`).join(', ')}.`);
    }

    lines.push(`That's the end of your briefing.`);

    const script = lines.join(' ');
    setBriefingText(script);
    setBriefingLoading(false);

    // Speak it
    speakText(script);
  }, [agentData, loadAgentSummaries]);

  // Text-to-speech using browser SpeechSynthesis API
  const speakText = useCallback((text: string) => {
    if (typeof window === 'undefined' || !window.speechSynthesis) return;

    // Stop any current speech
    window.speechSynthesis.cancel();

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1.0;
    utterance.pitch = 1.0;
    utterance.volume = 1.0;

    // Try to pick a good English voice
    const voices = window.speechSynthesis.getVoices();
    const preferred = voices.find(v => v.name.includes('Google') && v.lang.startsWith('en'))
      || voices.find(v => v.lang.startsWith('en-US'))
      || voices.find(v => v.lang.startsWith('en'));
    if (preferred) utterance.voice = preferred;

    utterance.onstart = () => setIsSpeaking(true);
    utterance.onend = () => setIsSpeaking(false);
    utterance.onerror = () => setIsSpeaking(false);

    window.speechSynthesis.speak(utterance);
  }, []);

  const stopSpeaking = useCallback(() => {
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
  }, []);

  // Load dispatch briefing data
  const loadDispatch = useCallback(async () => {
    setDispatchLoading(true);
    setDispatchError(null);
    try {
      const res = await fetch('/api/agent/dispatch?action=briefing');
      const json = await res.json();
      if (json.success) {
        setDispatchData(json);
      } else {
        setDispatchError(json.error || 'Failed to load dispatch data');
      }
    } catch (err: any) {
      setDispatchError(err.message);
    } finally {
      setDispatchLoading(false);
    }
  }, []);

  // Generate spoken dispatch briefing
  const generateDispatchBrief = useCallback(() => {
    if (!dispatchData) return;
    const s = dispatchData.summary;
    const lines: string[] = [];
    const timeGreet = new Date().getHours() < 12 ? 'morning' : 'afternoon';
    lines.push(`Good ${timeGreet}. Here's today's delivery schedule for ${dispatchData.date}.`);
    lines.push(`You have ${s.totalTrucks} trucks going out with ${s.totalStops} total stops.`);

    if (s.dumpTrucks > 0) {
      lines.push(`Dump trucks: ${s.dumpTrucks} trucks.`);
      dispatchData.dumpTrucks.forEach(t => {
        lines.push(`${t.truck} has ${t.totalStops} stop${t.totalStops !== 1 ? 's' : ''}.`);
        t.stops.slice(0, 3).forEach(stop => {
          const itemSummary = stop.items.slice(0, 2).map(i => `${i.qty} ${i.uom || 'units'} of ${i.item}`).join(' and ');
          lines.push(`Delivering to ${stop.customer} in ${stop.city || 'unknown city'}. ${itemSummary}.`);
        });
        if (t.totalStops > 3) lines.push(`Plus ${t.totalStops - 3} more stops.`);
      });
    }

    if (s.flatbedTrucks > 0) {
      lines.push(`Flatbed trucks: ${s.flatbedTrucks} trucks.`);
      dispatchData.flatbedTrucks.forEach(t => {
        lines.push(`${t.truck} has ${t.totalStops} stop${t.totalStops !== 1 ? 's' : ''}.`);
        const routes = [...new Set(t.stops.map(s => s.route).filter(Boolean))];
        if (routes.length > 0) lines.push(`Routes: ${routes.join(', ')}.`);
        t.stops.slice(0, 3).forEach(stop => {
          const itemSummary = stop.items.slice(0, 2).map(i => `${i.qty} ${i.uom || 'units'} of ${i.item}`).join(' and ');
          lines.push(`Stop at ${stop.customer} in ${stop.city || 'unknown city'}. ${itemSummary}.`);
        });
        if (t.totalStops > 3) lines.push(`Plus ${t.totalStops - 3} more stops.`);
      });
    }

    if (s.backorderCount > 0) {
      lines.push(`Backorder alert: ${s.backorderCount} items are overdue.`);
      dispatchData.backorders.slice(0, 3).forEach(b => {
        lines.push(`${b.item} for ${b.customer}, ${b.daysOverdue} days overdue.`);
      });
    }

    lines.push(`Inventory update: ${s.inventoryPOs7d} purchase orders received this week, ${s.inventoryItems7d} unique items, total value ${Math.round(s.inventoryCost7d).toLocaleString()} dollars.`);
    lines.push(`That's the end of your dispatch briefing.`);

    const script = lines.join(' ');
    setDispatchBriefText(script);

    // Speak it
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(script);
      utterance.rate = 1.0;
      utterance.pitch = 1.0;
      const voices = window.speechSynthesis.getVoices();
      const preferred = voices.find(v => v.name.includes('Google') && v.lang.startsWith('en'))
        || voices.find(v => v.lang.startsWith('en-US'))
        || voices.find(v => v.lang.startsWith('en'));
      if (preferred) utterance.voice = preferred;
      utterance.onstart = () => setDispatchSpeaking(true);
      utterance.onend = () => setDispatchSpeaking(false);
      utterance.onerror = () => setDispatchSpeaking(false);
      window.speechSynthesis.speak(utterance);
    }
  }, [dispatchData]);

  const stopDispatchSpeaking = useCallback(() => {
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    setDispatchSpeaking(false);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/metrics/command-center?period=${period}`);
      const json = await res.json();
      if (json.success) {
        setData(json);
      } else {
        setError(json.error || 'Failed to load');
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [period]);

  useEffect(() => { load(); loadEmails(); loadFlags(); loadAgentSummaries(); loadBillTracker(); loadDispatch(); loadPendingApprovals(); loadEmailChecklist(); }, [load, loadEmails, loadFlags, loadAgentSummaries, loadBillTracker, loadDispatch, loadPendingApprovals, loadEmailChecklist]);

  // Loading state
  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="w-8 h-8 text-cls-blue animate-spin" />
        <span className="ml-3 text-gray-500">Loading Command Center...</span>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-6 bg-red-50 rounded-lg border border-red-200">
        <h3 className="text-red-800 font-medium">Error loading Command Center</h3>
        <p className="text-red-600 text-sm mt-1">{error || 'No data available'}</p>
        <button onClick={load} className="mt-3 text-sm text-blue-600 hover:underline">Retry</button>
      </div>
    );
  }

  const { syncReport, keyMetrics, trendingProducts, grossMarginByClass } = data;
  const { summary: syncSum, tables: syncTables } = syncReport;

  // Group sync tables
  const grouped: Record<string, SyncTable[]> = {};
  for (const t of syncTables) {
    if (!grouped[t.group]) grouped[t.group] = [];
    grouped[t.group].push(t);
  }

  const healthPct = syncSum.total > 0 ? Math.round((syncSum.ok / syncSum.total) * 100) : 0;

  return (
    <div className="space-y-8 max-w-7xl">
      {/* ─── Header ─────────────────────────────────────────── */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-cls-navy flex items-center gap-2">
            <Activity className="w-6 h-6 text-cls-blue" />
            Command Center
          </h1>
          <p className="text-sm text-gray-500 mt-0.5">
            Sync health, key metrics, trending products, and product margins
          </p>
        </div>
        <div className="flex items-center gap-3">
          <select
            value={period}
            onChange={e => setPeriod(e.target.value)}
            className="px-3 py-1.5 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-cls-blue focus:border-cls-blue"
          >
            {PERIOD_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          <button
            onClick={load}
            className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-white border border-gray-300 rounded-lg hover:bg-gray-50"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
      </div>

      {/* ═══════════════════════════════════════════════════════ */}
      {/* SECTION 1: SYNC STATUS (compact link)                  */}
      {/* ═══════════════════════════════════════════════════════ */}
      {(syncSum.stale + syncSum.missing + syncSum.error) > 0 ? (
        <Link href="/admin/sync" className="flex items-center justify-between bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 hover:bg-amber-100/50 transition-colors">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-amber-600" />
            <span className="text-sm font-medium text-amber-700">
              {syncSum.stale + syncSum.missing + syncSum.error} table(s) need attention
            </span>
            <span className="text-xs text-amber-500">({healthPct}% healthy)</span>
          </div>
          <span className="text-xs text-amber-600 font-medium flex items-center gap-1">
            View Sync Status <ArrowUpRight className="w-3 h-3" />
          </span>
        </Link>
      ) : (
        <Link href="/admin/sync" className="flex items-center justify-between bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 hover:bg-emerald-100/50 transition-colors">
          <div className="flex items-center gap-2">
            <Zap className="w-4 h-4 text-emerald-500" />
            <span className="text-sm font-medium text-emerald-700">All {syncTables.length} tables syncing</span>
            <span className="text-xs text-emerald-500">({healthPct}% healthy)</span>
          </div>
          <span className="text-xs text-emerald-600 font-medium flex items-center gap-1">
            View Sync Status <ArrowUpRight className="w-3 h-3" />
          </span>
        </Link>
      )}

      {/* ═══════════════════════════════════════════════════════ */}
      {/* SECTION 1B: EMAIL INBOX                                */}
      {/* ═══════════════════════════════════════════════════════ */}
      <section>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-cls-navy flex items-center gap-2">
            <Mail className="w-5 h-5 text-blue-500" />
            Email Inbox
            {emailData && (
              <span className="text-sm font-normal text-gray-400 ml-2">
                {emailData.reduce((sum, mb) => sum + mb.unread, 0)} unread
              </span>
            )}
          </h2>
          <div className="flex items-center gap-2">
            {selectedEmailIds.size > 0 && (
              <>
              <button
                onClick={handleBulkArchive}
                disabled={bulkArchiving}
                className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-blue-50 border border-blue-300 text-blue-600 rounded-lg hover:bg-blue-100 disabled:opacity-50"
              >
                {bulkArchiving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FolderOpen className="w-3.5 h-3.5" />}
                Archive ({selectedEmailIds.size})
              </button>
              <button
                onClick={handleBulkDelete}
                disabled={bulkDeleting}
                className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-red-50 border border-red-300 text-red-600 rounded-lg hover:bg-red-100 disabled:opacity-50"
              >
                {bulkDeleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                Delete ({selectedEmailIds.size})
              </button>
              </>
            )}
            <button
              onClick={loadEmails}
              disabled={emailLoading}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-white border border-gray-300 rounded-lg hover:bg-gray-50"
            >
              {emailLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              Refresh
            </button>
          </div>
        </div>

        {emailError && (
          <div className="bg-red-50 border border-red-200 rounded-lg p-3 mb-4 text-sm text-red-700">
            {emailError}
          </div>
        )}

        {emailLoading && !emailData ? (
          <div className="flex items-center gap-2 text-gray-500 text-sm p-4">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading emails...
          </div>
        ) : emailData ? (
          <div className="space-y-4">
            {emailData.map(mb => (
              <div key={mb.mailbox} className="border border-gray-200 rounded-lg overflow-hidden">
                {/* Mailbox header */}
                <div className="bg-gray-50 px-4 py-2.5 flex items-center justify-between border-b border-gray-200">
                  <div className="flex items-center gap-2">
                    <Mail className="w-4 h-4 text-gray-400" />
                    <span className="text-sm font-medium text-gray-700">{mb.mailbox}</span>
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <span className="text-gray-400">{mb.total} shown</span>
                    {mb.unread > 0 && (
                      <span className="bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full font-medium">
                        {mb.unread} unread
                      </span>
                    )}
                  </div>
                </div>

                {/* Folder tabs */}
                {emailFolders[mb.mailbox] && (
                  <div className="flex items-center gap-1 px-3 py-2 bg-white border-b border-gray-100 overflow-x-auto">
                    <button
                      onClick={() => { setSelectedFolder(prev => { const n = {...prev}; delete n[mb.mailbox]; return n; }); loadEmails(); }}
                      className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                        !selectedFolder[mb.mailbox] ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                      }`}
                    >
                      <Inbox className="w-3 h-3" /> Inbox
                    </button>
                    {emailFolders[mb.mailbox]
                      .filter(f => f.totalCount > 0 || f.unreadCount > 0)
                      .map(folder => (
                      <button
                        key={folder.id}
                        onClick={() => loadEmailsForFolder(mb.mailbox, folder.id)}
                        className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                          selectedFolder[mb.mailbox] === folder.id ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                        }`}
                      >
                        {folder.name}
                        {folder.unreadCount > 0 && (
                          <span className={`min-w-[16px] h-4 flex items-center justify-center px-1 rounded-full text-[10px] font-bold ${
                            selectedFolder[mb.mailbox] === folder.id ? 'bg-white/20 text-white' : 'bg-blue-100 text-blue-700'
                          }`}>
                            {folder.unreadCount}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                )}

                {/* Email list */}
                {mb.emails.length === 0 ? (
                  <div className="p-4 text-sm text-gray-400 text-center">No emails</div>
                ) : (
                  <div className="divide-y divide-gray-100 max-h-[600px] overflow-y-auto">
                    {mb.emails.map(email => {
                      const isDone = doneEmailIds.has(`${mb.mailbox}|||${email.id}`);
                      const isFlagged = flaggedEmailIds.has(`${mb.mailbox}|||${email.id}`);
                      return (
                      <div
                        key={email.id}
                        className={`px-4 py-3 hover:bg-gray-50 cursor-pointer transition-colors ${isFlagged ? 'bg-yellow-50 border-l-4 border-l-yellow-400' : isDone ? 'bg-emerald-50/50' : !email.isRead ? 'bg-blue-50/50' : ''} ${selectedEmailIds.has(`${mb.mailbox}|||${email.id}`) ? 'bg-blue-100/70' : ''}`}
                        onClick={() => {
                          setSelectedEmail({ mailbox: mb.mailbox, id: email.id, subject: email.subject });
                          setProcessResult(null);
                          setReplyOpen(false);
                          setReplyText('');
                          loadEmailDetail(mb.mailbox, email.id);
                        }}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div
                            className="flex-shrink-0 pt-0.5 cursor-pointer"
                            onClick={(e) => toggleEmailSelection(mb.mailbox, email.id, e)}
                          >
                            {selectedEmailIds.has(`${mb.mailbox}|||${email.id}`) ? (
                              <CheckSquare className="w-4 h-4 text-blue-600" />
                            ) : (
                              <Square className="w-4 h-4 text-gray-300 hover:text-gray-500" />
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 mb-0.5">
                              {isDone ? (
                                <CheckCircle className="w-3.5 h-3.5 text-emerald-500 flex-shrink-0" />
                              ) : !email.isRead ? (
                                <span className="w-2 h-2 rounded-full bg-blue-500 flex-shrink-0" />
                              ) : null}
                              {isDone && <span className="text-[10px] font-bold uppercase text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded flex-shrink-0">Done</span>}
                              {isFlagged && <span className="text-[10px] font-bold uppercase text-yellow-700 bg-yellow-100 px-1.5 py-0.5 rounded flex-shrink-0">Flagged</span>}
                              <span className={`text-sm truncate ${isDone ? 'text-gray-400' : !email.isRead ? 'font-semibold text-gray-900' : 'text-gray-700'}`}>
                                {email.fromName || email.from}
                              </span>
                              {email.hasAttachments && <Paperclip className="w-3 h-3 text-gray-400 flex-shrink-0" />}
                              {email.importance === 'high' && <AlertCircle className="w-3 h-3 text-red-500 flex-shrink-0" />}
                            </div>
                            <p className={`text-sm truncate ${isDone ? 'line-through text-gray-400' : !email.isRead ? 'font-medium text-gray-800' : 'text-gray-600'}`}>
                              {email.subject}
                            </p>
                            <p className={`text-xs mt-0.5 truncate ${isDone ? 'text-gray-300' : 'text-gray-400'}`}>{email.preview}</p>
                          </div>
                          <div className="flex items-center gap-2 flex-shrink-0">
                            {/* Inline action buttons - always visible */}
                            <div className="flex items-center gap-1">
                              <button
                                onClick={(e) => { e.stopPropagation(); handleToggleFlag(mb.mailbox, email.id); }}
                                className={`p-1.5 rounded-md transition-colors ${isFlagged ? 'bg-yellow-100 text-yellow-600 hover:bg-yellow-200' : 'bg-gray-50 text-gray-400 hover:bg-yellow-50 hover:text-yellow-500'}`}
                                title={isFlagged ? 'Unflag' : 'Flag'}
                              >
                                <Flag className={`w-3.5 h-3.5 ${isFlagged ? 'fill-yellow-400' : ''}`} />
                              </button>
                              {!isDone && (
                                <button
                                  onClick={(e) => { e.stopPropagation(); handleDoneEmail(mb.mailbox, email.id); }}
                                  className="p-1.5 rounded-md bg-emerald-50 text-emerald-600 hover:bg-emerald-100 transition-colors"
                                  title="Done"
                                >
                                  <CheckCircle className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                onClick={(e) => { e.stopPropagation(); handleArchiveEmail(mb.mailbox, email.id); }}
                                className="p-1.5 rounded-md bg-amber-50 text-amber-600 hover:bg-amber-100 transition-colors"
                                title="Archive"
                              >
                                <FolderOpen className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={(e) => { e.stopPropagation(); if (confirm('Delete this email permanently?')) { handleDeleteEmail(mb.mailbox, email.id); } }}
                                className="p-1.5 rounded-md bg-red-50 text-red-500 hover:bg-red-100 transition-colors"
                                title="Delete"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            <div className="flex flex-col items-end gap-1">
                              <span className="text-xs text-gray-400 whitespace-nowrap">
                                {new Date(email.received).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                              </span>
                              <span className="text-xs text-gray-300">
                                {new Date(email.received).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : null}

        {/* Email detail modal */}
        {selectedEmail && (
          <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={() => { setSelectedEmail(null); setEmailDetail(null); }}>
            <div className="bg-white rounded-xl shadow-2xl max-w-3xl w-full max-h-[80vh] overflow-hidden" onClick={e => e.stopPropagation()}>
              <div className="flex items-center justify-between px-5 py-3 border-b border-gray-200 bg-gray-50">
                <h3 className="font-semibold text-gray-800 truncate pr-4">{selectedEmail.subject}</h3>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => { handleDoneEmail(selectedEmail.mailbox, selectedEmail.id); setSelectedEmail(null); setEmailDetail(null); }}
                    className="text-xs px-2.5 py-1 bg-emerald-50 text-emerald-600 rounded hover:bg-emerald-100 flex items-center gap-1"
                  >
                    <CheckCircle className="w-3 h-3" /> Done
                  </button>
                  <button
                    onClick={() => { setReplyOpen(!replyOpen); }}
                    className="text-xs px-2.5 py-1 bg-green-50 text-green-600 rounded hover:bg-green-100 flex items-center gap-1"
                  >
                    <Send className="w-3 h-3" /> Reply
                  </button>
                  <button
                    onClick={() => { handleArchiveEmail(selectedEmail.mailbox, selectedEmail.id); }}
                    className="text-xs px-2.5 py-1 bg-amber-50 text-amber-600 rounded hover:bg-amber-100 flex items-center gap-1"
                  >
                    <FolderOpen className="w-3 h-3" /> Archive
                  </button>
                  <button
                    onClick={() => { if (confirm('Delete this email permanently?')) handleDeleteEmail(selectedEmail.mailbox, selectedEmail.id); }}
                    className="text-xs px-2.5 py-1 bg-red-50 text-red-600 rounded hover:bg-red-100 flex items-center gap-1"
                  >
                    <XCircle className="w-3 h-3" /> Delete
                  </button>
                  <button onClick={() => { setSelectedEmail(null); setEmailDetail(null); }} className="text-gray-400 hover:text-gray-600 text-lg px-1">&times;</button>
                </div>
              </div>
              <div className="p-5 overflow-y-auto max-h-[70vh]">
                {emailDetailLoading ? (
                  <div className="flex items-center gap-2 text-gray-500 text-sm">
                    <Loader2 className="w-4 h-4 animate-spin" /> Loading email...
                  </div>
                ) : emailDetail ? (
                  <div>
                    <div className="text-sm text-gray-500 mb-3 space-y-1">
                      <p><span className="font-medium text-gray-700">From:</span> {emailDetail.from?.name} &lt;{emailDetail.from?.address}&gt;</p>
                      <p><span className="font-medium text-gray-700">To:</span> {emailDetail.to?.map((t: any) => t.address).join(', ')}</p>
                      {emailDetail.cc?.length > 0 && <p><span className="font-medium text-gray-700">CC:</span> {emailDetail.cc.map((c: any) => c.address).join(', ')}</p>}
                      <p><span className="font-medium text-gray-700">Date:</span> {new Date(emailDetail.received).toLocaleString()}</p>
                      {emailDetail.attachments?.length > 0 && (
                        <div className="mt-3 space-y-2">
                          <div className="flex items-center gap-2">
                            <Paperclip className="w-3.5 h-3.5 text-gray-400" />
                            <span className="text-xs font-medium text-gray-500">Attachments</span>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {emailDetail.attachments.map((a: any, i: number) => (
                              <button
                                key={i}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (!a.id) return;
                                  const url = `/api/email/attachment?mailbox=${encodeURIComponent(selectedEmail!.mailbox)}&messageId=${encodeURIComponent(selectedEmail!.id)}&attachmentId=${encodeURIComponent(a.id)}&name=${encodeURIComponent(a.name)}`;
                                  window.open(url, '_blank');
                                }}
                                className="text-xs bg-gray-100 px-2.5 py-1.5 rounded-lg border border-gray-200 flex items-center gap-1.5 hover:bg-blue-50 hover:border-blue-300 hover:text-blue-700 cursor-pointer transition-colors"
                                title="Click to view attachment"
                              >
                                <Paperclip className="w-3 h-3" />
                                {a.name} ({(a.size / 1024).toFixed(0)}KB)
                                <Eye className="w-3 h-3 opacity-50" />
                              </button>
                            ))}
                          </div>
                          {/* Process through PO Verification button - only show for PDF/image attachments */}
                          {emailDetail.attachments?.some((a: any) => /\.(pdf|png|jpg|jpeg|tif|tiff)$/i.test(a.name)) && (
                            <>
                              <button
                                onClick={() => selectedEmail && handleProcessAttachment(selectedEmail.mailbox, selectedEmail.id)}
                                disabled={processingAttachment === selectedEmail?.id}
                                className="mt-2 flex items-center gap-2 px-4 py-2 text-sm font-medium bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:bg-gray-300 disabled:text-gray-500 transition-colors"
                              >
                                {processingAttachment === selectedEmail?.id ? (
                                  <>
                                    <Loader2 className="w-4 h-4 animate-spin" />
                                    Scanning &amp; matching PO...
                                  </>
                                ) : (
                                  <>
                                    <Zap className="w-4 h-4" />
                                    Process through PO Verification
                                  </>
                                )}
                              </button>

                              {/* Processing results — one card per attachment */}
                              {processResult && processResult.map((pr, pri) => (
                                <div key={pri} className={`mt-3 p-4 rounded-lg border ${
                                  pr.success && pr.actionTaken?.includes('Created')
                                    ? 'bg-green-50 border-green-200'
                                    : pr.success && pr.actionTaken?.includes('Flagged')
                                    ? 'bg-amber-50 border-amber-200'
                                    : pr.success
                                    ? 'bg-blue-50 border-blue-200'
                                    : 'bg-red-50 border-red-200'
                                }`}>
                                  {processResult.length > 1 && (
                                    <p className="text-xs text-gray-400 mb-1.5 font-medium">{pr.attachment}</p>
                                  )}
                                  {pr.extracted && (
                                    <div className="mb-2 grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
                                      <div>
                                        <span className="text-gray-500">Type:</span>{' '}
                                        <span className="font-medium capitalize">{pr.extracted.document_type}</span>
                                      </div>
                                      <div>
                                        <span className="text-gray-500">Vendor:</span>{' '}
                                        <span className="font-medium">{pr.extracted.vendor_name}</span>
                                      </div>
                                      <div>
                                        <span className="text-gray-500">Doc #:</span>{' '}
                                        <span className="font-medium">{pr.extracted.document_number}</span>
                                      </div>
                                      {pr.extracted.po_reference && (
                                        <div>
                                          <span className="text-gray-500">PO:</span>{' '}
                                          <span className="font-medium text-blue-600">{pr.extracted.po_reference}</span>
                                        </div>
                                      )}
                                      <div>
                                        <span className="text-gray-500">Total:</span>{' '}
                                        <span className="font-bold">${pr.extracted.total?.toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>
                                      </div>
                                    </div>
                                  )}
                                  <p className="text-sm font-medium">
                                    {pr.actionTaken || pr.error}
                                  </p>
                                  {/* Show action buttons when processing failed or needs approval */}
                                  {(!pr.success || pr.suggestedAction === 'pending_approval') && (
                                    <div className="mt-2 flex items-center gap-2">
                                      <button
                                        onClick={() => selectedEmail && handleProcessAttachment(selectedEmail.mailbox, selectedEmail.id)}
                                        className="flex items-center gap-1 px-3 py-1.5 text-xs bg-gray-100 text-gray-700 border border-gray-200 rounded-lg hover:bg-gray-200"
                                      >
                                        <RefreshCw className="w-3 h-3" />
                                        Retry
                                      </button>
                                      <span className="text-xs text-gray-400">or check Pending Approvals below for standalone bill option</span>
                                    </div>
                                  )}
                                </div>
                              ))}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                    {/* Reply box */}
                    {replyOpen && (
                      <div className="mt-3 border border-green-200 rounded-lg p-3 bg-green-50/50">
                        <textarea
                          value={replyText}
                          onChange={(e) => setReplyText(e.target.value)}
                          placeholder="Type your reply..."
                          className="w-full h-32 p-3 text-sm border border-gray-300 rounded-lg resize-y focus:ring-2 focus:ring-green-300 focus:border-green-400"
                        />
                        <div className="flex items-center justify-between mt-2">
                          <span className="text-xs text-gray-400">Replying to {emailDetail.from?.address}</span>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => { setReplyOpen(false); setReplyText(''); }}
                              className="text-xs px-3 py-1.5 text-gray-500 hover:text-gray-700"
                            >
                              Cancel
                            </button>
                            <button
                              onClick={() => selectedEmail && handleReplyEmail(selectedEmail.mailbox, selectedEmail.id, replyText)}
                              disabled={replySending || !replyText.trim()}
                              className="text-xs px-4 py-1.5 bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:bg-gray-300 disabled:text-gray-500 flex items-center gap-1"
                            >
                              {replySending ? <Loader2 className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3" />}
                              Send Reply
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                    <hr className="my-3" />
                    <div className="prose prose-sm max-w-none text-gray-700" dangerouslySetInnerHTML={{ __html: emailDetail.body || '' }} />
                  </div>
                ) : (
                  <p className="text-gray-400 text-sm">Could not load email</p>
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* ═══════════════════════════════════════════════════════ */}
      {/* SECTION 1B⅛: EMAIL TO-DO CHECKLIST                     */}
      {/* ═══════════════════════════════════════════════════════ */}
      <section>
        {/* Header */}
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-cls-navy flex items-center gap-2">
            <ListChecks className="w-5 h-5 text-blue-500" />
            Email To-Do
            {emailChecklist.length > 0 && (
              <span className="text-sm font-normal text-gray-400 ml-2">
                {emailChecklist.filter(i => !i.resolved).length} pending
              </span>
            )}
          </h2>
          <div className="flex items-center gap-2">
            <Link
              href="/command-center/email-todo"
              className="flex items-center gap-1.5 px-3 py-1 text-xs rounded-full border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 font-medium transition-colors"
            >
              Full View
              <ArrowUpRight className="w-3 h-3" />
            </Link>
            <button
              onClick={loadEmailChecklist}
              disabled={emailChecklistLoading}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-gray-100 hover:bg-gray-200 rounded-lg disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${emailChecklistLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Group tabs: Bills / Logistics / Cases / All */}
        <div className="flex gap-2 mb-3">
          {([
            { key: 'bills' as const, label: 'Bills', emoji: '💰', color: 'emerald' },
            { key: 'logistics' as const, label: 'Logistics', emoji: '🚛', color: 'blue' },
            { key: 'cases' as const, label: 'Cases', emoji: '👥', color: 'purple' },
            { key: 'all' as const, label: 'All', emoji: '📧', color: 'gray' },
          ]).map(({ key, label, emoji, color }) => {
            const isActive = emailChecklistGroup === key;
            const pending = emailGroupCounts[key]?.pending ?? 0;
            return (
              <button
                key={key}
                onClick={() => setEmailChecklistGroup(key)}
                className={`relative flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold border-2 transition-all ${
                  isActive
                    ? `bg-${color}-600 border-${color}-600 text-white shadow-sm`
                    : `bg-white border-gray-200 text-gray-600 hover:border-${color}-300 hover:bg-${color}-50`
                }`}
                style={isActive ? {
                  backgroundColor: color === 'emerald' ? '#059669' : color === 'blue' ? '#2563eb' : color === 'purple' ? '#9333ea' : '#374151',
                  borderColor: color === 'emerald' ? '#059669' : color === 'blue' ? '#2563eb' : color === 'purple' ? '#9333ea' : '#374151',
                  color: 'white',
                } : {}}
              >
                <span>{emoji}</span>
                {label}
                {pending > 0 && !isActive && (
                  <span className="ml-1 min-w-[18px] h-[18px] flex items-center justify-center px-1 rounded-full bg-red-500 text-white text-[10px] font-bold">
                    {pending}
                  </span>
                )}
                {isActive && pending > 0 && (
                  <span className="ml-1 text-white/80">{pending}</span>
                )}
              </button>
            );
          })}
        </div>

        {/* Status filter row */}
        <div className="flex gap-1.5 mb-3">
          {(['pending', 'all', 'resolved'] as const).map(f => (
            <button
              key={f}
              onClick={() => setEmailChecklistFilter(f)}
              className={`px-3 py-1 text-xs rounded-full border transition-colors ${
                emailChecklistFilter === f
                  ? f === 'pending' ? 'bg-amber-100 border-amber-300 text-amber-700 font-medium'
                    : f === 'resolved' ? 'bg-green-100 border-green-300 text-green-700 font-medium'
                    : 'bg-blue-100 border-blue-300 text-blue-700 font-medium'
                  : 'bg-white border-gray-200 text-gray-500 hover:bg-gray-50'
              }`}
            >
              {f === 'pending' ? 'To Do' : f === 'resolved' ? 'Done' : 'All'}
            </button>
          ))}
        </div>

        {/* Progress bar */}
        {emailChecklist.length > 0 && (() => {
          const done = emailChecklist.filter(i => i.resolved).length;
          const total = emailChecklist.length;
          const pct = total > 0 ? Math.round((done / total) * 100) : 0;
          return (
            <div className="mb-3 flex items-center gap-3">
              <div className="flex-1 bg-gray-200 rounded-full h-2 overflow-hidden">
                <div className="bg-emerald-500 h-2 rounded-full transition-all duration-500" style={{ width: `${pct}%` }} />
              </div>
              <span className="text-xs font-medium text-gray-500 whitespace-nowrap">{done}/{total} ({pct}%)</span>
            </div>
          );
        })()}

        {/* Items list */}
        <div className="bg-white border border-gray-200 rounded-xl overflow-hidden shadow-sm">
          {emailChecklistLoading && emailChecklist.length === 0 ? (
            <div className="flex items-center justify-center py-10 text-gray-400">
              <Loader2 className="w-5 h-5 animate-spin mr-2" /> Loading...
            </div>
          ) : emailChecklist.length === 0 ? (
            <div className="text-center py-10 text-gray-400 text-sm">
              {emailChecklistFilter === 'pending' ? '✓ All caught up! No pending items.' : emailChecklistFilter === 'resolved' ? 'No resolved items yet.' : 'No emails processed yet.'}
            </div>
          ) : (
            <div className="max-h-[600px] overflow-y-auto divide-y divide-gray-100">
              {emailChecklist.map(item => (
                <div
                  key={item.id}
                  className={`flex items-start gap-3 px-4 py-3 transition-colors ${
                    item.resolved ? 'bg-gray-50/50 opacity-60' : 'hover:bg-blue-50/30'
                  }`}
                >
                  {/* Checkbox */}
                  <button
                    onClick={() => toggleEmailResolved(item.id, item.resolved)}
                    disabled={togglingResolve === item.id}
                    className="flex-shrink-0 mt-0.5 focus:outline-none transition-transform hover:scale-110"
                  >
                    {togglingResolve === item.id ? (
                      <Loader2 className="w-5 h-5 animate-spin text-gray-400" />
                    ) : item.resolved ? (
                      <CheckSquare className="w-5 h-5 text-emerald-500 hover:text-emerald-600" />
                    ) : (
                      <Square className="w-5 h-5 text-gray-300 hover:text-emerald-400" />
                    )}
                  </button>

                  {/* Content */}
                  <div className="flex-1 min-w-0 cursor-pointer" onClick={() => setExpandedChecklistItem(expandedChecklistItem === item.id ? null : item.id)}>
                    <div className="flex items-center gap-2 mb-0.5 flex-wrap">
                      {/* Priority dot */}
                      {(item.priority === 'critical' || item.priority === 'high') && (
                        <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                          item.priority === 'critical' ? 'bg-red-100 text-red-700' : 'bg-orange-100 text-orange-700'
                        }`}>
                          {item.priority}
                        </span>
                      )}
                      {/* Category badge */}
                      <span className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                        ['invoice', 'bill', 'weight_ticket'].includes(item.category)
                          ? 'bg-emerald-100 text-emerald-700'
                          : ['pickup_confirmation', 'order_confirmation', 'po_confirmation', 'purchase_order', 'inventory', 'operations'].includes(item.category)
                          ? 'bg-blue-100 text-blue-700'
                          : ['customer_inquiry', 'sales', 'vendor'].includes(item.category)
                          ? 'bg-purple-100 text-purple-700'
                          : 'bg-gray-100 text-gray-600'
                      }`}>
                        {item.category?.replace(/_/g, ' ')}
                      </span>
                      {item.has_attachments && <Paperclip className="w-3 h-3 text-gray-400" />}
                      <span className="text-[10px] text-gray-400 ml-auto whitespace-nowrap">
                        {item.processed_at ? new Date(item.processed_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : ''}
                      </span>
                    </div>

                    {/* Subject */}
                    <p className={`text-sm font-medium leading-snug ${item.resolved ? 'line-through text-gray-400' : 'text-gray-800'}`}>
                      {item.subject || 'No subject'}
                    </p>
                    <p className="text-xs text-gray-500 mt-0.5">{item.summary}</p>

                    {/* From + dispatch */}
                    <div className="flex items-center gap-2 mt-1">
                      <span className="text-[10px] text-gray-400">
                        {item.sender_name || item.sender_email}
                      </span>
                      {item.dispatched_to && (
                        <span className="text-[10px] text-blue-500 font-medium">→ {item.dispatched_to}</span>
                      )}
                      {item.resolved_at && (
                        <span className="text-[10px] text-emerald-500 ml-auto">
                          ✓ {new Date(item.resolved_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                        </span>
                      )}
                    </div>

                    {/* Expanded details */}
                    {expandedChecklistItem === item.id && (
                      <div className="mt-2 p-3 bg-gray-50 border border-gray-200 rounded-lg text-xs space-y-2">
                        {item.key_details && (
                          <div>
                            <span className="font-semibold text-gray-700 uppercase text-[10px] tracking-wide">Key Details</span>
                            <p className="text-gray-600 whitespace-pre-line mt-0.5">{item.key_details}</p>
                          </div>
                        )}
                        {item.action_taken && (
                          <div>
                            <span className="font-semibold text-gray-700 uppercase text-[10px] tracking-wide">Suggested Action</span>
                            <p className="text-gray-600 mt-0.5">{item.action_taken}</p>
                          </div>
                        )}
                        {item.draft_response && (
                          <div>
                            <span className="font-semibold text-gray-700 uppercase text-[10px] tracking-wide">Draft Response</span>
                            <p className="text-gray-600 mt-0.5 bg-white p-2 rounded border border-green-100">{item.draft_response}</p>
                          </div>
                        )}
                        <div className="flex items-center gap-3 text-gray-400 pt-1 border-t border-gray-200">
                          <span>Mailbox: {item.mailbox}</span>
                          {item.resolved_at && <span>Resolved: {new Date(item.resolved_at).toLocaleString()}</span>}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* ═══════════════════════════════════════════════════════ */}
      {/* SECTION 1B¼: PENDING BILL APPROVALS                    */}
      {/* ═══════════════════════════════════════════════════════ */}
      {pendingApprovals.length > 0 && (
        <section>
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-semibold text-cls-navy flex items-center gap-2">
              <AlertOctagon className="w-5 h-5 text-red-500" />
              Pending Bill Approvals
              <span className="text-sm font-normal bg-red-100 text-red-700 px-2 py-0.5 rounded-full ml-2">
                {pendingApprovals.length} awaiting
              </span>
            </h2>
            <button
              onClick={loadPendingApprovals}
              disabled={pendingLoading}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-gray-100 hover:bg-gray-200 rounded-lg disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${pendingLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="space-y-3">
            {pendingApprovals.map((rec: any) => {
              const actionResult = typeof rec.action_result === 'string' ? (() => { try { return JSON.parse(rec.action_result); } catch { return null; } })() : rec.action_result;
              const hasRateDiff = actionResult?.discrepancies?.some((d: any) => d.field === 'rate') || rec.action_taken?.includes('RATE DIFF');
              const invoiceLines = actionResult?.invoice_lines || [];
              const hasPo = !!(actionResult?.po_id || rec.po_id || rec.po_tranid);
              return (
              <div key={rec.id} className="bg-amber-50 border border-amber-200 rounded-lg p-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="text-xs px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 font-medium">
                        NEEDS APPROVAL
                      </span>
                      {hasRateDiff && (
                        <span className="text-xs px-1.5 py-0.5 rounded bg-red-100 text-red-600 font-medium">
                          Rate Difference
                        </span>
                      )}
                      {rec.attachment_name === '(email body)' && (
                        <span className="text-xs px-1.5 py-0.5 rounded bg-blue-100 text-blue-600 font-medium">
                          Body Invoice
                        </span>
                      )}
                      <span className="text-xs text-gray-400">
                        {rec.processed_at ? new Date(rec.processed_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''}
                      </span>
                    </div>
                    <p className="text-sm font-medium text-gray-800">{rec.subject || 'No subject'}</p>
                    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
                      {rec.vendor_name && <span><strong>Vendor:</strong> {rec.vendor_name}</span>}
                      {rec.document_number && <span><strong>Invoice #:</strong> {rec.document_number}</span>}
                      {rec.extracted_total != null && <span><strong>Amount:</strong> ${Number(rec.extracted_total).toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>}
                      {(rec.po_tranid || rec.po_reference) && <span><strong>PO:</strong> {rec.po_tranid || rec.po_reference}</span>}
                      <span><strong>From:</strong> {rec.sender_email}</span>
                    </div>
                    <p className="text-xs text-amber-700 mt-1.5">{rec.action_taken}</p>

                    {/* Rate difference detail table */}
                    {invoiceLines.length > 0 && invoiceLines.some((l: any) => l.rate_diff && Math.abs(l.rate_diff) > 0.001) && (
                      <div className="mt-2 bg-white/60 border border-amber-200 rounded-lg overflow-hidden">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="bg-amber-100/50 text-amber-800">
                              <th className="text-left py-1.5 px-2 font-medium">Item</th>
                              <th className="text-right py-1.5 px-2 font-medium">PO Rate</th>
                              <th className="text-right py-1.5 px-2 font-medium">Invoice Rate</th>
                              <th className="text-right py-1.5 px-2 font-medium">Diff</th>
                              <th className="text-right py-1.5 px-2 font-medium">Qty</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-amber-100">
                            {invoiceLines.filter((l: any) => l.item_id).map((l: any, i: number) => (
                              <tr key={i} className={Math.abs(l.rate_diff || 0) > 0.001 ? 'bg-red-50/50' : ''}>
                                <td className="py-1 px-2 text-gray-700 truncate max-w-[160px]">{l.item_name || l.item_id}</td>
                                <td className="py-1 px-2 text-right text-gray-500">${(l.po_rate || 0).toFixed(2)}</td>
                                <td className="py-1 px-2 text-right font-medium text-gray-800">${(l.invoice_rate || 0).toFixed(2)}</td>
                                <td className={`py-1 px-2 text-right font-medium ${Math.abs(l.rate_diff || 0) > 0.001 ? 'text-red-600' : 'text-green-600'}`}>
                                  {l.rate_diff > 0 ? '+' : ''}{(l.rate_diff || 0).toFixed(2)}
                                </td>
                                <td className="py-1 px-2 text-right text-gray-500">{l.invoice_qty ?? l.po_qty ?? '—'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-col gap-2 flex-shrink-0">
                    {/* Show "Approve with Invoice Rate" when there's a PO and rate diff */}
                    {hasPo && hasRateDiff && (
                      <button
                        onClick={() => handleApprove(rec.id, 'approve_with_invoice_rate' as any)}
                        disabled={approvingId === rec.id}
                        className="flex items-center gap-1 px-3 py-1.5 text-xs bg-amber-600 text-white rounded-lg hover:bg-amber-700 disabled:opacity-50 whitespace-nowrap"
                      >
                        {approvingId === rec.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <CheckCircle className="w-3 h-3" />}
                        Approve Invoice Rate
                      </button>
                    )}
                    <button
                      onClick={() => handleApprove(rec.id, 'create_po_and_bill')}
                      disabled={approvingId === rec.id}
                      className="flex items-center gap-1 px-3 py-1.5 text-xs bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
                    >
                      {approvingId === rec.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <CheckCircle className="w-3 h-3" />}
                      Create PO & Bill
                    </button>
                    <button
                      onClick={() => handleApprove(rec.id, 'standalone_bill')}
                      disabled={approvingId === rec.id}
                      className="flex items-center gap-1 px-3 py-1.5 text-xs bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
                    >
                      {approvingId === rec.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <DollarSign className="w-3 h-3" />}
                      Standalone Bill
                    </button>
                    <button
                      onClick={() => handleReject(rec.id)}
                      disabled={approvingId === rec.id}
                      className="flex items-center gap-1 px-3 py-1.5 text-xs bg-white text-red-600 border border-red-200 rounded-lg hover:bg-red-50 disabled:opacity-50 whitespace-nowrap"
                    >
                      <XCircle className="w-3 h-3" />
                      Reject
                    </button>
                  </div>
                </div>
              </div>
              );
            })}
          </div>
        </section>
      )}

      {/* ═══════════════════════════════════════════════════════ */}
      {/* SECTION 1B½: BILL & PO VERIFICATION TRACKER (merged)    */}
      {/* ═══════════════════════════════════════════════════════ */}
      <section>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-cls-navy flex items-center gap-2">
            <FileWarning className="w-5 h-5 text-amber-500" />
            Bill & PO Tracker
            {billTrackerData.length > 0 && (
              <span className="text-sm font-normal text-gray-400 ml-2">
                {billTrackerData.filter(b => !b.reviewed).length} pending review
              </span>
            )}
          </h2>
          <div className="flex items-center gap-2">
            {(['all', 'unreviewed', 'reviewed'] as const).map(f => (
              <button
                key={f}
                onClick={() => setBillTrackerFilter(f)}
                className={`px-3 py-1 text-xs rounded-full border transition-colors ${
                  billTrackerFilter === f
                    ? f === 'unreviewed' ? 'bg-amber-100 border-amber-300 text-amber-700 font-medium'
                      : f === 'reviewed' ? 'bg-green-100 border-green-300 text-green-700 font-medium'
                      : 'bg-blue-100 border-blue-300 text-blue-700 font-medium'
                    : 'bg-white border-gray-200 text-gray-500 hover:bg-gray-50'
                }`}
              >
                {f === 'all' ? `All (${billTrackerData.length})` : f === 'unreviewed' ? `Unreviewed (${billTrackerData.filter(b => !b.reviewed).length})` : `Reviewed (${billTrackerData.filter(b => b.reviewed).length})`}
              </button>
            ))}
            <button
              onClick={loadBillTracker}
              disabled={billTrackerLoading}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-gray-100 hover:bg-gray-200 rounded-lg disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${billTrackerLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Stat pills */}
        {billTrackerData.length > 0 && (() => {
          const billCount = billTrackerData.filter(r => r.action_taken?.toLowerCase().includes('bill')).length;
          const receiptCount = billTrackerData.filter(r => r.action_taken?.toLowerCase().includes('receipt')).length;
          const flaggedCount = billTrackerData.filter(r => r.status === 'flagged' || r.action_taken?.toLowerCase().includes('flag')).length;
          const manualCount = billTrackerData.filter(r => r.status === 'manual_review' || r.action_taken?.toLowerCase().includes('manual')).length;
          return (
            <div className="flex gap-3 mb-3 flex-wrap">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-green-50 text-green-700 border border-green-200">
                <DollarSign className="w-3 h-3" /> Bills: {billCount}
              </span>
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-blue-50 text-blue-700 border border-blue-200">
                <CheckCircle className="w-3 h-3" /> Receipts: {receiptCount}
              </span>
              {flaggedCount > 0 && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-amber-50 text-amber-700 border border-amber-200">
                  <AlertTriangle className="w-3 h-3" /> Flagged: {flaggedCount}
                </span>
              )}
              {manualCount > 0 && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-purple-50 text-purple-700 border border-purple-200">
                  <Eye className="w-3 h-3" /> Manual Review: {manualCount}
                </span>
              )}
            </div>
          );
        })()}

        {/* Review progress bar */}
        {billTrackerData.length > 0 && (() => {
          const reviewed = billTrackerData.filter(b => b.reviewed).length;
          const total = billTrackerData.length;
          const pct = total > 0 ? Math.round((reviewed / total) * 100) : 0;
          return (
            <div className="mb-3 flex items-center gap-3">
              <div className="flex-1 bg-gray-200 rounded-full h-2.5 overflow-hidden">
                <div className="bg-emerald-500 h-2.5 rounded-full transition-all duration-500" style={{ width: `${pct}%` }} />
              </div>
              <span className="text-xs font-medium text-gray-500 whitespace-nowrap">
                {reviewed}/{total} reviewed ({pct}%)
              </span>
            </div>
          );
        })()}

        <div className="bg-gray-50 border border-gray-200 rounded-xl overflow-hidden">
          {billTrackerLoading && billTrackerData.length === 0 ? (
            <div className="flex items-center justify-center py-8 text-gray-400">
              <Loader2 className="w-5 h-5 animate-spin mr-2" /> Loading bills...
            </div>
          ) : billTrackerData.length === 0 ? (
            <div className="text-center py-8 text-gray-400 text-sm">
              No bills processed yet. Process invoice attachments from the email inbox above.
            </div>
          ) : (
            <div className="max-h-[400px] overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-100 sticky top-0">
                  <tr className="text-left text-xs text-gray-500 uppercase tracking-wider">
                    <th className="py-2 px-3 w-10 text-center">
                      <CheckSquare className="w-3.5 h-3.5 inline-block text-gray-400" />
                    </th>
                    <th className="py-2 px-3">Date</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3">Vendor</th>
                    <th className="py-2 px-3">Doc #</th>
                    <th className="py-2 px-3">PO #</th>
                    <th className="py-2 px-3 text-right">Amount</th>
                    <th className="py-2 px-3">Action</th>
                    <th className="py-2 px-3 text-center">Type</th>
                    <th className="py-2 px-3">From</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {billTrackerData
                    .filter(b => billTrackerFilter === 'all' ? true : billTrackerFilter === 'reviewed' ? b.reviewed : !b.reviewed)
                    .map((row) => (
                    <tr key={row.id} className={`hover:bg-gray-50 transition-colors ${row.reviewed ? 'opacity-60' : ''}`}>
                      <td className="py-2 px-3 text-center">
                        <button
                          onClick={() => toggleBillReviewed(row.id, row.reviewed)}
                          disabled={togglingReview === row.id}
                          className="focus:outline-none"
                        >
                          {togglingReview === row.id ? (
                            <Loader2 className="w-4 h-4 animate-spin text-gray-400" />
                          ) : row.reviewed ? (
                            <CheckSquare className="w-4 h-4 text-emerald-500 hover:text-emerald-600" />
                          ) : (
                            <Square className="w-4 h-4 text-gray-300 hover:text-emerald-400" />
                          )}
                        </button>
                      </td>
                      <td className="py-2 px-3 text-gray-500 whitespace-nowrap text-xs">
                        {row.processed_at ? new Date(row.processed_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '—'}
                        <br />
                        <span className="text-gray-400">{row.processed_at ? new Date(row.processed_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : ''}</span>
                      </td>
                      <td className="py-2 px-3">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${
                          row.status === 'processed' ? 'bg-green-100 text-green-700' :
                          row.status === 'approved' ? 'bg-emerald-100 text-emerald-700' :
                          row.status === 'rejected' ? 'bg-gray-100 text-gray-500' :
                          row.status === 'error' ? 'bg-red-100 text-red-700' :
                          'bg-amber-100 text-amber-700'
                        }`}>
                          {row.status || 'pending'}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-cls-navy font-medium truncate max-w-[140px]">{row.vendor_name || '—'}</td>
                      <td className="py-2 px-3 text-gray-600 truncate max-w-[100px]">{row.document_number || '—'}</td>
                      <td className="py-2 px-3">
                        {row.po_tranid ? (
                          <span className="text-blue-600 font-medium">{row.po_tranid}</span>
                        ) : row.po_reference ? (
                          <span className="text-blue-400">{row.po_reference}</span>
                        ) : (
                          <span className="text-gray-400">—</span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-right font-mono text-gray-700">
                        {row.extracted_total != null ? `$${Number(row.extracted_total).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'}
                      </td>
                      <td className="py-2 px-3 text-gray-600 truncate max-w-[150px]" title={row.action_taken || ''}>
                        {row.action_taken ? (row.action_taken.length > 25 ? row.action_taken.slice(0, 25) + '...' : row.action_taken) : '—'}
                      </td>
                      <td className="py-2 px-3 text-center">
                        {row.action_taken?.toLowerCase().includes('bill') ? (
                          <span title="Bill"><DollarSign className="w-4 h-4 text-green-500 inline-block" /></span>
                        ) : row.action_taken?.toLowerCase().includes('receipt') ? (
                          <span title="Receipt"><CheckCircle className="w-4 h-4 text-blue-500 inline-block" /></span>
                        ) : (
                          <span title="Flagged"><AlertTriangle className="w-4 h-4 text-amber-500 inline-block" /></span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-xs text-gray-400 truncate max-w-[140px]" title={row.sender_email || ''}>
                        {row.sender_email || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* ═══════════════════════════════════════════════════════ */}
      {/* SECTION 2A: WORKFLOW STATUS PANEL                      */}
      {/* ═══════════════════════════════════════════════════════ */}
      <section>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-cls-navy flex items-center gap-2">
            <Activity className="w-5 h-5 text-blue-500" />
            Workflow Status
          </h2>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
          {WORKFLOWS.map((wf) => {
            const Icon = wf.icon;
            const dotColor =
              wf.color === 'green' ? 'bg-emerald-500' :
              wf.color === 'amber' ? 'bg-amber-400' :
              wf.color === 'red' ? 'bg-red-500' :
              'bg-gray-400';
            return (
              <div
                key={wf.id}
                className="bg-white border border-gray-200 rounded-lg p-3 hover:border-gray-300 hover:shadow-sm transition-all cursor-pointer"
              >
                <div className="flex items-start gap-2">
                  <span className={`mt-1.5 w-2 h-2 rounded-full ${dotColor} flex-shrink-0`} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 mb-0.5">
                      <Icon className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />
                      <span className="text-sm font-medium text-cls-navy truncate">{wf.name}</span>
                    </div>
                    <p className="text-xs text-gray-500">{wf.statusText}</p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* ═══════════════════════════════════════════════════════ */}
      {/* SECTION 2B: PURCHASING PIPELINE                        */}
      {/* ═══════════════════════════════════════════════════════ */}
      <section>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-cls-navy flex items-center gap-2">
            <ShoppingCart className="w-5 h-5 text-blue-500" />
            Purchasing Pipeline
          </h2>
        </div>
        <div className="grid grid-cols-3 gap-4 mb-4">
          <div className="bg-white border border-gray-200 rounded-lg p-4 text-center">
            <p className="text-2xl font-bold text-cls-navy">{billTrackerData.length || '—'}</p>
            <p className="text-xs text-gray-500 mt-1">Open POs</p>
          </div>
          <div className="bg-white border border-gray-200 rounded-lg p-4 text-center">
            <p className="text-2xl font-bold text-cls-navy">
              {billTrackerData.filter(r => r.action_taken?.toLowerCase().includes('bill')).length || '—'}
            </p>
            <p className="text-xs text-gray-500 mt-1">Pending Bills</p>
          </div>
          <div className="bg-white border border-gray-200 rounded-lg p-4 text-center">
            <p className="text-2xl font-bold text-cls-navy">
              {billTrackerData.filter(r => r.action_taken?.toLowerCase().includes('receipt')).length || '—'}
            </p>
            <p className="text-xs text-gray-500 mt-1">Recent Receipts</p>
          </div>
        </div>
        <div className="flex gap-1 mb-3">
          {([['pos', 'Open POs'], ['bills', 'Pending Bills'], ['receipts', 'Recent Receipts']] as const).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setPurchasingTab(key)}
              className={`px-4 py-1.5 text-sm rounded-lg font-medium transition-colors ${
                purchasingTab === key
                  ? 'bg-cls-navy text-white'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="bg-gray-50 border border-gray-200 rounded-xl p-6 text-center text-sm text-gray-500">
          {purchasingTab === 'pos' && (
            <p>{billTrackerData.length || 0} open PO lines synced from NetSuite. Full purchasing pipeline dashboard coming soon.</p>
          )}
          {purchasingTab === 'bills' && (
            <p>{billTrackerData.filter(r => r.action_taken?.toLowerCase().includes('bill')).length || 0} pending bills tracked. Full bill management coming soon.</p>
          )}
          {purchasingTab === 'receipts' && (
            <p>{billTrackerData.filter(r => r.action_taken?.toLowerCase().includes('receipt')).length || 0} recent receipts logged. Full receiving dashboard coming soon.</p>
          )}
        </div>
      </section>

      {/* ═══════════════════════════════════════════════════════ */}
      {/* SECTION 2C: ACTION QUEUE                               */}
      {/* ═══════════════════════════════════════════════════════ */}
      <section>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-cls-navy flex items-center gap-2">
            <AlertCircle className="w-5 h-5 text-red-500" />
            Action Queue
          </h2>
        </div>
        {(() => {
          const errorCount = billTrackerData.filter(r => r.status === 'error').length;
          const manualCount = billTrackerData.filter(r => r.action_taken?.toLowerCase().includes('manual review')).length;
          const noPOCount = billTrackerData.filter(r => r.action_taken?.toLowerCase().includes('no po')).length;

          const actions: { label: string; count: number; dotColor: string }[] = [];
          if (errorCount > 0) actions.push({ label: 'Failed verifications need review', count: errorCount, dotColor: 'bg-red-500' });
          if (manualCount > 0) actions.push({ label: 'Documents pending manual review', count: manualCount, dotColor: 'bg-amber-400' });
          if (noPOCount > 0) actions.push({ label: 'Documents without PO reference', count: noPOCount, dotColor: 'bg-amber-400' });

          if (actions.length === 0) {
            return (
              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-6 text-center">
                <div className="flex items-center justify-center gap-2 text-emerald-700">
                  <CheckCircle className="w-5 h-5" />
                  <span className="text-sm font-medium">All clear — no items need attention</span>
                </div>
              </div>
            );
          }

          return (
            <div className="bg-gray-50 border border-gray-200 rounded-xl divide-y divide-gray-200 overflow-hidden">
              {actions.map((item, idx) => (
                <div key={idx} className="flex items-center justify-between px-4 py-3">
                  <div className="flex items-center gap-3">
                    <span className={`w-2.5 h-2.5 rounded-full ${item.dotColor} flex-shrink-0`} />
                    <span className="text-sm text-cls-navy">{item.label}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-gray-200 text-gray-700">
                      {item.count}
                    </span>
                    <button className="text-xs text-blue-600 hover:text-blue-800 font-medium">
                      View
                    </button>
                  </div>
                </div>
              ))}
            </div>
          );
        })()}
      </section>

      {/* ═══════════════════════════════════════════════════════ */}
      {/* CUSTOMER DELIVERY LOOKUP                                */}
      {/* ═══════════════════════════════════════════════════════ */}
      <section>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-cls-navy flex items-center gap-2">
            <ShoppingCart className="w-5 h-5 text-blue-500" />
            Customer Delivery Lookup
          </h2>
        </div>

        <div className="flex gap-2 mb-4">
          <input
            type="text"
            placeholder="Search by customer name, phone, order #, or zip..."
            value={deliverySearch}
            onChange={(e) => setDeliverySearch(e.target.value)}
            onKeyDown={async (e) => {
              if (e.key === 'Enter' && deliverySearch.trim()) {
                setDeliveryLoading(true);
                try {
                  const isPhone = /^\d{3}[\s-]?\d{3}[\s-]?\d{4}$/.test(deliverySearch.trim());
                  const isZip = /^\d{5}$/.test(deliverySearch.trim());
                  const isOrder = /^\d+$/.test(deliverySearch.trim()) && deliverySearch.trim().length < 8;
                  const param = isPhone ? 'phone' : isZip ? 'zip' : isOrder ? 'order' : 'customer';
                  const res = await fetch(`/api/customer/delivery-lookup?${param}=${encodeURIComponent(deliverySearch.trim())}&status=${deliveryFilter}`);
                  const json = await res.json();
                  setDeliveryResults(json.results || []);
                } catch (err) { console.error(err); }
                finally { setDeliveryLoading(false); }
              }
            }}
            className="flex-1 px-4 py-2 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-300 focus:border-blue-400"
          />
          <select
            value={deliveryFilter}
            onChange={(e) => setDeliveryFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-gray-300 rounded-lg bg-white"
          >
            <option value="all">All Status</option>
            <option value="pending">Pending</option>
            <option value="shipped">Shipped</option>
          </select>
          <button
            disabled={deliveryLoading || !deliverySearch.trim()}
            onClick={async () => {
              setDeliveryLoading(true);
              try {
                const isPhone = /^\d{3}[\s-]?\d{3}[\s-]?\d{4}$/.test(deliverySearch.trim());
                const isZip = /^\d{5}$/.test(deliverySearch.trim());
                const isOrder = /^\d+$/.test(deliverySearch.trim()) && deliverySearch.trim().length < 8;
                const param = isPhone ? 'phone' : isZip ? 'zip' : isOrder ? 'order' : 'customer';
                const res = await fetch(`/api/customer/delivery-lookup?${param}=${encodeURIComponent(deliverySearch.trim())}&status=${deliveryFilter}`);
                const json = await res.json();
                setDeliveryResults(json.results || []);
              } catch (err) { console.error(err); }
              finally { setDeliveryLoading(false); }
            }}
            className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:bg-gray-300 flex items-center gap-1.5"
          >
            {deliveryLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            Search
          </button>
        </div>

        {deliveryResults.length > 0 ? (
          <div className="border border-gray-200 rounded-xl overflow-hidden">
            <div className="max-h-[400px] overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 border-b border-gray-200 sticky top-0">
                  <tr>
                    <th className="text-left px-3 py-2.5 text-xs font-medium text-gray-500">Status</th>
                    <th className="text-left px-3 py-2.5 text-xs font-medium text-gray-500">Order #</th>
                    <th className="text-left px-3 py-2.5 text-xs font-medium text-gray-500">Customer</th>
                    <th className="text-left px-3 py-2.5 text-xs font-medium text-gray-500">Item</th>
                    <th className="text-right px-3 py-2.5 text-xs font-medium text-gray-500">Qty</th>
                    <th className="text-left px-3 py-2.5 text-xs font-medium text-gray-500">Delivery Date</th>
                    <th className="text-left px-3 py-2.5 text-xs font-medium text-gray-500">Truck</th>
                    <th className="text-left px-3 py-2.5 text-xs font-medium text-gray-500">Address</th>
                    <th className="text-left px-3 py-2.5 text-xs font-medium text-gray-500">Phone</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {deliveryResults.map((r: any, i: number) => (
                    <tr key={i} className={`hover:bg-gray-50 ${r.source === 'pending_order' ? 'bg-amber-50/30' : r.source === 'shipped' ? 'bg-green-50/30' : ''}`}>
                      <td className="px-3 py-2.5">
                        <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                          r.status?.includes('Shipped') ? 'bg-green-100 text-green-700' :
                          r.status?.includes('Pending') ? 'bg-amber-100 text-amber-700' :
                          r.status?.includes('Picked') ? 'bg-blue-100 text-blue-700' :
                          'bg-gray-100 text-gray-600'
                        }`}>
                          {r.status || 'Unknown'}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-xs font-medium text-blue-600">{r.order_number || '-'}</td>
                      <td className="px-3 py-2.5 text-xs text-gray-700 truncate max-w-[150px]">{r.customer || '-'}</td>
                      <td className="px-3 py-2.5 text-xs text-gray-600 truncate max-w-[150px]">{r.item || '-'}</td>
                      <td className="px-3 py-2.5 text-xs text-right text-gray-600">{r.quantity || '-'}</td>
                      <td className="px-3 py-2.5 text-xs text-gray-600">{r.delivery_date || 'Not scheduled'}</td>
                      <td className="px-3 py-2.5 text-xs text-gray-600">{r.truck || '-'}</td>
                      <td className="px-3 py-2.5 text-xs text-gray-500 truncate max-w-[180px]">{r.address || '-'}</td>
                      <td className="px-3 py-2.5 text-xs text-gray-500">{r.phone || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="bg-gray-50 px-4 py-2 text-xs text-gray-500 border-t border-gray-200">
              {deliveryResults.length} result(s) found
            </div>
          </div>
        ) : deliverySearch && !deliveryLoading ? (
          <div className="text-center py-8 text-sm text-gray-400">No deliveries found. Try a different search term.</div>
        ) : !deliverySearch ? (
          <div className="text-center py-8 text-sm text-gray-400">Search by customer name, phone number, order number, or zip code</div>
        ) : null}
      </section>

      {/* ═══════════════════════════════════════════════════════ */}
      {/* SECTION 1C: AI EMAIL AGENT                             */}
      {/* ═══════════════════════════════════════════════════════ */}
      <section>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-cls-navy flex items-center gap-2">
            <Bot className="w-5 h-5 text-purple-500" />
            AI Email Agent
            {agentData && agentData.overview.total > 0 && (
              <span className="text-sm font-normal text-gray-400 ml-2">
                {agentData.overview.total} processed
              </span>
            )}
          </h2>
          <div className="flex items-center gap-2">
            <button
              onClick={isSpeaking ? stopSpeaking : generateBriefing}
              disabled={briefingLoading}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-lg ${
                isSpeaking
                  ? 'bg-red-500 text-white hover:bg-red-600'
                  : 'bg-gradient-to-r from-blue-600 to-purple-600 text-white hover:from-blue-700 hover:to-purple-700'
              } disabled:opacity-50`}
            >
              {briefingLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : isSpeaking ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              {briefingLoading ? 'Preparing...' : isSpeaking ? 'Stop' : 'Daily Brief'}
            </button>
            <button
              onClick={runAgent}
              disabled={agentProcessing}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-purple-600 text-white rounded-lg hover:bg-purple-700 disabled:opacity-50"
            >
              {agentProcessing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
              {agentProcessing ? 'Processing...' : 'Run Agent'}
            </button>
            <button
              onClick={loadAgentSummaries}
              disabled={agentLoading}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-white border border-gray-300 rounded-lg hover:bg-gray-50"
            >
              {agentLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {agentError && (
          <div className="bg-red-50 border border-red-200 rounded-lg p-3 mb-4 text-sm text-red-700">{agentError}</div>
        )}

        {agentProcessing && (
          <div className="bg-purple-50 border border-purple-200 rounded-lg p-4 mb-4 flex items-center gap-3">
            <Loader2 className="w-5 h-5 text-purple-500 animate-spin" />
            <div>
              <p className="text-sm font-medium text-purple-800">Agent is reading and analyzing emails...</p>
              <p className="text-xs text-purple-600">Categorizing, summarizing, and dispatching to team members</p>
            </div>
          </div>
        )}

        {/* Speaking indicator */}
        {isSpeaking && briefingText && (
          <div className="bg-gradient-to-r from-blue-50 to-purple-50 border border-blue-200 rounded-lg p-4 mb-4">
            <div className="flex items-start gap-3">
              <div className="flex-shrink-0 mt-0.5">
                <div className="flex items-center gap-1">
                  <span className="w-1 h-4 bg-blue-500 rounded-full animate-pulse" />
                  <span className="w-1 h-6 bg-purple-500 rounded-full animate-pulse" style={{ animationDelay: '0.15s' }} />
                  <span className="w-1 h-3 bg-blue-500 rounded-full animate-pulse" style={{ animationDelay: '0.3s' }} />
                  <span className="w-1 h-5 bg-purple-500 rounded-full animate-pulse" style={{ animationDelay: '0.45s' }} />
                </div>
              </div>
              <div className="flex-1">
                <p className="text-sm font-medium text-blue-800 mb-1">Speaking your briefing...</p>
                <p className="text-xs text-gray-600 leading-relaxed">{briefingText}</p>
              </div>
              <button onClick={stopSpeaking} className="text-red-400 hover:text-red-600 flex-shrink-0">
                <VolumeX className="w-5 h-5" />
              </button>
            </div>
          </div>
        )}

        {/* Critical / High priority alerts */}
        {agentData && agentData.alerts.length > 0 && (
          <div className="bg-red-50 border border-red-200 rounded-lg p-4 mb-4">
            <div className="flex items-center gap-2 mb-3">
              <FileWarning className="w-4 h-4 text-red-600" />
              <span className="text-sm font-semibold text-red-700">
                {agentData.overview.critical} critical, {agentData.overview.high} high priority
              </span>
            </div>
            <div className="space-y-2">
              {agentData.alerts.slice(0, 5).map(alert => (
                <div
                  key={alert.id}
                  className="bg-white rounded-lg border border-red-100 p-3 cursor-pointer hover:border-red-300 transition-colors"
                  onClick={() => setSelectedAgentEmail(alert)}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <span className={`text-xs px-1.5 py-0.5 rounded font-medium ${
                          alert.priority === 'critical' ? 'bg-red-100 text-red-700' : 'bg-orange-100 text-orange-700'
                        }`}>
                          {alert.priority.toUpperCase()}
                        </span>
                        <span className="text-xs px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 flex items-center gap-1">
                          <Tag className="w-3 h-3" /> {alert.category}
                        </span>
                      </div>
                      <p className="text-sm font-medium text-gray-800 truncate">{alert.subject}</p>
                      <p className="text-xs text-gray-500 mt-0.5">{alert.summary}</p>
                    </div>
                    <div className="flex flex-col items-end gap-1 flex-shrink-0 text-xs text-gray-400">
                      <span>{alert.fromName || alert.from}</span>
                      {alert.dispatchedTo && (
                        <span className="flex items-center gap-1 text-blue-500">
                          <Forward className="w-3 h-3" /> {alert.dispatchedTo}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Category overview + recent emails */}
        {agentData && agentData.emails.length > 0 && (
          <div>
            {/* Category pills */}
            <div className="flex flex-wrap gap-2 mb-4">
              {Object.entries(agentData.overview.categories).map(([cat, count]) => (
                <span key={cat} className="text-xs px-2.5 py-1 rounded-full bg-gray-100 text-gray-600 font-medium">
                  {cat} <span className="text-gray-400 ml-1">{count}</span>
                </span>
              ))}
            </div>

            {/* Recent processed emails table */}
            <div className="border border-gray-200 rounded-lg overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-[#023F62] text-white text-xs">
                      <th className="px-4 py-2.5 text-center font-medium w-20">Priority</th>
                      <th className="px-4 py-2.5 text-left font-medium w-24">Category</th>
                      <th className="px-4 py-2.5 text-left font-medium">From</th>
                      <th className="px-4 py-2.5 text-left font-medium">Summary</th>
                      <th className="px-4 py-2.5 text-left font-medium w-28">Dispatched</th>
                      <th className="px-4 py-2.5 text-left font-medium w-20">Draft</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {agentData.emails.slice(0, 20).map(em => (
                      <tr
                        key={em.id}
                        className="hover:bg-gray-50 cursor-pointer"
                        onClick={() => setSelectedAgentEmail(em)}
                      >
                        <td className="px-4 py-2.5 text-center">
                          <span className={`text-xs px-1.5 py-0.5 rounded font-medium ${
                            em.priority === 'critical' ? 'bg-red-100 text-red-700' :
                            em.priority === 'high' ? 'bg-orange-100 text-orange-700' :
                            em.priority === 'low' ? 'bg-gray-100 text-gray-500' :
                            'bg-blue-50 text-blue-600'
                          }`}>
                            {em.priority}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-xs text-gray-500">{em.category}</td>
                        <td className="px-4 py-2.5 text-gray-700 truncate max-w-[150px]">{em.fromName || em.from}</td>
                        <td className="px-4 py-2.5 text-gray-600 truncate max-w-[300px]">{em.summary}</td>
                        <td className="px-4 py-2.5">
                          {em.dispatchedTo ? (
                            <span className="text-xs text-blue-600 flex items-center gap-1">
                              <Forward className="w-3 h-3" /> {em.dispatchedTo.split('@')[0]}
                            </span>
                          ) : <span className="text-xs text-gray-300">—</span>}
                        </td>
                        <td className="px-4 py-2.5">
                          {em.draftResponse ? (
                            <span className="text-xs text-green-600 flex items-center gap-1">
                              <Send className="w-3 h-3" /> Ready
                            </span>
                          ) : <span className="text-xs text-gray-300">—</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {agentLoading && !agentData && (
          <div className="flex items-center gap-2 text-gray-500 text-sm p-4">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading agent data...
          </div>
        )}

        {!agentLoading && agentData && agentData.emails.length === 0 && !agentProcessing && (
          <div className="bg-gray-50 border border-gray-200 rounded-lg p-6 text-center">
            <Bot className="w-8 h-8 text-gray-300 mx-auto mb-2" />
            <p className="text-sm text-gray-500">No emails processed yet. Click <strong>Run Agent</strong> to analyze unread emails.</p>
          </div>
        )}

        {/* Agent email detail modal */}
        {selectedAgentEmail && (
          <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={() => setSelectedAgentEmail(null)}>
            <div className="bg-white rounded-xl shadow-2xl max-w-2xl w-full max-h-[80vh] overflow-hidden" onClick={e => e.stopPropagation()}>
              <div className="flex items-center justify-between px-5 py-3 border-b border-gray-200 bg-gray-50">
                <div className="flex items-center gap-2">
                  <span className={`text-xs px-1.5 py-0.5 rounded font-medium ${
                    selectedAgentEmail.priority === 'critical' ? 'bg-red-100 text-red-700' :
                    selectedAgentEmail.priority === 'high' ? 'bg-orange-100 text-orange-700' :
                    'bg-blue-50 text-blue-600'
                  }`}>
                    {selectedAgentEmail.priority.toUpperCase()}
                  </span>
                  <h3 className="font-semibold text-gray-800 truncate">{selectedAgentEmail.subject}</h3>
                </div>
                <button onClick={() => setSelectedAgentEmail(null)} className="text-gray-400 hover:text-gray-600 text-lg px-1">&times;</button>
              </div>
              <div className="p-5 overflow-y-auto max-h-[70vh] space-y-4">
                {/* Meta info */}
                <div className="text-sm text-gray-500 space-y-1">
                  <p><span className="font-medium text-gray-700">From:</span> {selectedAgentEmail.fromName} &lt;{selectedAgentEmail.from}&gt;</p>
                  <p><span className="font-medium text-gray-700">Category:</span> <span className="px-1.5 py-0.5 rounded bg-gray-100 text-xs">{selectedAgentEmail.category}</span></p>
                  <p><span className="font-medium text-gray-700">Mailbox:</span> {selectedAgentEmail.mailbox}</p>
                  {selectedAgentEmail.dispatchedTo && (
                    <p><span className="font-medium text-gray-700">Dispatched to:</span> <span className="text-blue-600">{selectedAgentEmail.dispatchedTo}</span></p>
                  )}
                </div>

                {/* AI Summary */}
                <div className="bg-purple-50 border border-purple-200 rounded-lg p-4">
                  <h4 className="text-sm font-semibold text-purple-800 mb-1 flex items-center gap-1">
                    <Bot className="w-4 h-4" /> AI Summary
                  </h4>
                  <p className="text-sm text-purple-900">{selectedAgentEmail.summary}</p>
                </div>

                {/* Key Details */}
                {selectedAgentEmail.keyDetails && (
                  <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                    <h4 className="text-sm font-semibold text-blue-800 mb-1">Key Details</h4>
                    <p className="text-sm text-blue-900 whitespace-pre-line">{selectedAgentEmail.keyDetails}</p>
                  </div>
                )}

                {/* Suggested Action */}
                {selectedAgentEmail.actionTaken && (
                  <div className="bg-amber-50 border border-amber-200 rounded-lg p-4">
                    <h4 className="text-sm font-semibold text-amber-800 mb-1">Suggested Action</h4>
                    <p className="text-sm text-amber-900">{selectedAgentEmail.actionTaken}</p>
                  </div>
                )}

                {/* Draft Response */}
                {selectedAgentEmail.draftResponse && (
                  <div className="bg-green-50 border border-green-200 rounded-lg p-4">
                    <h4 className="text-sm font-semibold text-green-800 mb-2 flex items-center gap-1">
                      <Send className="w-4 h-4" /> Draft Response
                    </h4>
                    <p className="text-sm text-green-900 whitespace-pre-line mb-3">{selectedAgentEmail.draftResponse}</p>
                    <button
                      onClick={async () => {
                        const ok = await sendDraft(selectedAgentEmail.mailbox, selectedAgentEmail.messageId, selectedAgentEmail.draftResponse!);
                        if (ok) setSelectedAgentEmail(null);
                      }}
                      className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-green-600 text-white rounded-lg hover:bg-green-700"
                    >
                      <Send className="w-3.5 h-3.5" /> Send This Response
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* ═══════════════════════════════════════════════════════ */}
      {/* SECTION 1D: DISPATCH & LOGISTICS                       */}
      {/* ═══════════════════════════════════════════════════════ */}
      <section>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-cls-navy flex items-center gap-2">
            <Truck className="w-5 h-5 text-orange-500" />
            Dispatch & Logistics
            {dispatchData && (
              <span className="text-sm font-normal text-gray-400 ml-2">
                {dispatchData.date} &middot; {dispatchData.summary.totalStops} stops
              </span>
            )}
          </h2>
          <div className="flex items-center gap-2">
            <button
              onClick={dispatchSpeaking ? stopDispatchSpeaking : generateDispatchBrief}
              disabled={dispatchLoading || !dispatchData}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-lg ${
                dispatchSpeaking
                  ? 'bg-red-500 text-white hover:bg-red-600'
                  : 'bg-gradient-to-r from-orange-500 to-amber-500 text-white hover:from-orange-600 hover:to-amber-600'
              } disabled:opacity-50`}
            >
              {dispatchSpeaking ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              {dispatchSpeaking ? 'Stop' : 'Dispatch Brief'}
            </button>
            <button
              onClick={loadDispatch}
              disabled={dispatchLoading}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-white border border-gray-300 rounded-lg hover:bg-gray-50"
            >
              {dispatchLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {dispatchError && (
          <div className="bg-red-50 border border-red-200 rounded-lg p-3 mb-4 text-sm text-red-700">{dispatchError}</div>
        )}

        {/* Speaking indicator */}
        {dispatchSpeaking && dispatchBriefText && (
          <div className="bg-gradient-to-r from-orange-50 to-amber-50 border border-orange-200 rounded-lg p-4 mb-4">
            <div className="flex items-start gap-3">
              <div className="flex-shrink-0 mt-0.5">
                <div className="flex items-center gap-1">
                  <span className="w-1 h-4 bg-orange-500 rounded-full animate-pulse" />
                  <span className="w-1 h-6 bg-amber-500 rounded-full animate-pulse" style={{ animationDelay: '0.15s' }} />
                  <span className="w-1 h-3 bg-orange-500 rounded-full animate-pulse" style={{ animationDelay: '0.3s' }} />
                  <span className="w-1 h-5 bg-amber-500 rounded-full animate-pulse" style={{ animationDelay: '0.45s' }} />
                </div>
              </div>
              <div className="flex-1">
                <p className="text-sm font-medium text-orange-800 mb-1">Speaking dispatch briefing...</p>
                <p className="text-xs text-gray-600 leading-relaxed">{dispatchBriefText}</p>
              </div>
              <button onClick={stopDispatchSpeaking} className="text-red-400 hover:text-red-600 flex-shrink-0">
                <VolumeX className="w-5 h-5" />
              </button>
            </div>
          </div>
        )}

        {dispatchLoading && !dispatchData ? (
          <div className="flex items-center gap-2 text-gray-500 text-sm p-4">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading dispatch data...
          </div>
        ) : dispatchData ? (
          <div className="space-y-4">
            {/* Summary cards */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              <div className="bg-orange-50 border border-orange-200 rounded-lg p-3">
                <p className="text-xl font-bold text-orange-700">{dispatchData.summary.dumpTrucks}</p>
                <p className="text-xs text-gray-500 font-medium">Dump Trucks</p>
              </div>
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-3">
                <p className="text-xl font-bold text-blue-700">{dispatchData.summary.flatbedTrucks}</p>
                <p className="text-xs text-gray-500 font-medium">Flatbed Trucks</p>
              </div>
              <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3">
                <p className="text-xl font-bold text-emerald-700">{dispatchData.summary.totalStops}</p>
                <p className="text-xs text-gray-500 font-medium">Total Stops</p>
              </div>
              <div className={`rounded-lg p-3 border ${dispatchData.summary.backorderCount > 0 ? 'bg-red-50 border-red-200' : 'bg-gray-50 border-gray-200'}`}>
                <p className={`text-xl font-bold ${dispatchData.summary.backorderCount > 0 ? 'text-red-700' : 'text-gray-400'}`}>{dispatchData.summary.backorderCount}</p>
                <p className="text-xs text-gray-500 font-medium">Backorders</p>
              </div>
              <div className="bg-purple-50 border border-purple-200 rounded-lg p-3">
                <p className="text-xl font-bold text-purple-700">{dispatchData.summary.inventoryPOs7d}</p>
                <p className="text-xs text-gray-500 font-medium">POs (7d)</p>
              </div>
            </div>

            {/* Dump Trucks */}
            {dispatchData.dumpTrucks.length > 0 && (
              <div>
                <h3 className="text-sm font-semibold text-orange-700 mb-2 flex items-center gap-1.5">
                  <Truck className="w-4 h-4" /> Dump Trucks — {dispatchData.dumpTrucks.reduce((s, t) => s + t.totalStops, 0)} stops
                </h3>
                <div className="space-y-2">
                  {dispatchData.dumpTrucks.map(truck => (
                    <div key={truck.truck} className="border border-gray-200 rounded-lg overflow-hidden">
                      <button
                        className="w-full flex items-center justify-between px-4 py-2.5 bg-orange-50 hover:bg-orange-100 transition-colors text-left"
                        onClick={() => setExpandedTruck(expandedTruck === truck.truck ? null : truck.truck)}
                      >
                        <div className="flex items-center gap-2">
                          <Truck className="w-4 h-4 text-orange-500" />
                          <span className="font-medium text-gray-800">{truck.truck}</span>
                          <span className="text-xs bg-orange-100 text-orange-700 px-2 py-0.5 rounded-full">{truck.totalStops} stops</span>
                        </div>
                        <ArrowUpRight className={`w-4 h-4 text-gray-400 transition-transform ${expandedTruck === truck.truck ? 'rotate-90' : ''}`} />
                      </button>
                      {expandedTruck === truck.truck && (
                        <div className="divide-y divide-gray-100">
                          {truck.stops.map((stop, si) => (
                            <div key={`${stop.docNumber}-${si}`} className="px-4 py-3">
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <div className="flex items-center gap-2 mb-1">
                                    <MapPin className="w-3.5 h-3.5 text-gray-400" />
                                    <span className="text-sm font-medium text-gray-800">{stop.customer}</span>
                                    <span className="text-xs text-gray-400">#{stop.docNumber}</span>
                                  </div>
                                  <p className="text-xs text-gray-500 ml-5">
                                    {[stop.address, stop.city, stop.zip].filter(Boolean).join(', ')}
                                    {stop.route && <span className="ml-2 text-blue-500">Route: {stop.route}</span>}
                                  </p>
                                </div>
                                {stop.zone && <span className="text-xs bg-gray-100 text-gray-500 px-2 py-0.5 rounded">{stop.zone}</span>}
                              </div>
                              <div className="mt-2 ml-5 flex flex-wrap gap-1.5">
                                {stop.items.map((item, ii) => (
                                  <span key={ii} className="text-xs bg-gray-50 border border-gray-200 px-2 py-0.5 rounded">
                                    <Package className="w-3 h-3 inline mr-1 text-gray-400" />
                                    {item.qty} {item.uom} {item.item}
                                  </span>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Flatbed Trucks */}
            {dispatchData.flatbedTrucks.length > 0 && (
              <div>
                <h3 className="text-sm font-semibold text-blue-700 mb-2 flex items-center gap-1.5">
                  <Truck className="w-4 h-4" /> Flatbed Routes — {dispatchData.flatbedTrucks.reduce((s, t) => s + t.totalStops, 0)} stops
                </h3>
                <div className="space-y-2">
                  {dispatchData.flatbedTrucks.map(truck => {
                    const routes = [...new Set(truck.stops.map(s => s.route).filter(Boolean))];
                    return (
                      <div key={truck.truck} className="border border-gray-200 rounded-lg overflow-hidden">
                        <button
                          className="w-full flex items-center justify-between px-4 py-2.5 bg-blue-50 hover:bg-blue-100 transition-colors text-left"
                          onClick={() => setExpandedTruck(expandedTruck === truck.truck ? null : truck.truck)}
                        >
                          <div className="flex items-center gap-2">
                            <Truck className="w-4 h-4 text-blue-500" />
                            <span className="font-medium text-gray-800">{truck.truck}</span>
                            <span className="text-xs bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full">{truck.totalStops} stops</span>
                            {routes.length > 0 && routes.map(r => (
                              <span key={r} className="text-xs bg-blue-50 text-blue-600 px-1.5 py-0.5 rounded border border-blue-200">{r}</span>
                            ))}
                          </div>
                          <ArrowUpRight className={`w-4 h-4 text-gray-400 transition-transform ${expandedTruck === truck.truck ? 'rotate-90' : ''}`} />
                        </button>
                        {expandedTruck === truck.truck && (
                          <div className="divide-y divide-gray-100">
                            {truck.stops.map((stop, si) => (
                              <div key={`${stop.docNumber}-${si}`} className="px-4 py-3">
                                <div className="flex items-start justify-between gap-2">
                                  <div>
                                    <div className="flex items-center gap-2 mb-1">
                                      <MapPin className="w-3.5 h-3.5 text-gray-400" />
                                      <span className="text-sm font-medium text-gray-800">{stop.customer}</span>
                                      <span className="text-xs text-gray-400">#{stop.docNumber}</span>
                                    </div>
                                    <p className="text-xs text-gray-500 ml-5">
                                      {[stop.address, stop.city, stop.zip].filter(Boolean).join(', ')}
                                      {stop.route && <span className="ml-2 text-blue-500">Route: {stop.route}</span>}
                                    </p>
                                  </div>
                                  {stop.zone && <span className="text-xs bg-gray-100 text-gray-500 px-2 py-0.5 rounded">{stop.zone}</span>}
                                </div>
                                <div className="mt-2 ml-5 flex flex-wrap gap-1.5">
                                  {stop.items.map((item, ii) => (
                                    <span key={ii} className="text-xs bg-gray-50 border border-gray-200 px-2 py-0.5 rounded">
                                      <Package className="w-3 h-3 inline mr-1 text-gray-400" />
                                      {item.qty} {item.uom} {item.item}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Other Trucks */}
            {dispatchData.otherTrucks.length > 0 && (
              <div>
                <h3 className="text-sm font-semibold text-gray-600 mb-2 flex items-center gap-1.5">
                  <Truck className="w-4 h-4" /> Other Trucks — {dispatchData.otherTrucks.reduce((s, t) => s + t.totalStops, 0)} stops
                </h3>
                <div className="space-y-2">
                  {dispatchData.otherTrucks.map(truck => (
                    <div key={truck.truck} className="border border-gray-200 rounded-lg overflow-hidden">
                      <button
                        className="w-full flex items-center justify-between px-4 py-2.5 bg-gray-50 hover:bg-gray-100 transition-colors text-left"
                        onClick={() => setExpandedTruck(expandedTruck === truck.truck ? null : truck.truck)}
                      >
                        <div className="flex items-center gap-2">
                          <Truck className="w-4 h-4 text-gray-400" />
                          <span className="font-medium text-gray-800">{truck.truck}</span>
                          <span className="text-xs bg-gray-100 text-gray-600 px-2 py-0.5 rounded-full">{truck.totalStops} stops</span>
                        </div>
                        <ArrowUpRight className={`w-4 h-4 text-gray-400 transition-transform ${expandedTruck === truck.truck ? 'rotate-90' : ''}`} />
                      </button>
                      {expandedTruck === truck.truck && (
                        <div className="divide-y divide-gray-100">
                          {truck.stops.map((stop, si) => (
                            <div key={`${stop.docNumber}-${si}`} className="px-4 py-3">
                              <div className="flex items-center gap-2 mb-1">
                                <MapPin className="w-3.5 h-3.5 text-gray-400" />
                                <span className="text-sm font-medium text-gray-800">{stop.customer}</span>
                                <span className="text-xs text-gray-400">#{stop.docNumber}</span>
                              </div>
                              <div className="mt-1.5 ml-5 flex flex-wrap gap-1.5">
                                {stop.items.map((item, ii) => (
                                  <span key={ii} className="text-xs bg-gray-50 border border-gray-200 px-2 py-0.5 rounded">
                                    {item.qty} {item.uom} {item.item}
                                  </span>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Backorders */}
            {dispatchData.backorders.length > 0 && (
              <div>
                <h3 className="text-sm font-semibold text-red-700 mb-2 flex items-center gap-1.5">
                  <AlertOctagon className="w-4 h-4" /> Backorder Report — {dispatchData.backorders.length} overdue items
                </h3>
                <div className="border border-red-200 rounded-lg overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="bg-red-50 text-red-800 text-xs">
                          <th className="px-4 py-2 text-left font-medium">Customer</th>
                          <th className="px-4 py-2 text-left font-medium">Item</th>
                          <th className="px-4 py-2 text-right font-medium">Qty</th>
                          <th className="px-4 py-2 text-left font-medium">SO #</th>
                          <th className="px-4 py-2 text-left font-medium">Expected</th>
                          <th className="px-4 py-2 text-center font-medium">Days Late</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-red-100">
                        {dispatchData.backorders.slice(0, 20).map((bo, i) => (
                          <tr key={`${bo.docNumber}-${bo.item}-${i}`} className="hover:bg-red-50/50">
                            <td className="px-4 py-2 text-gray-800 font-medium truncate max-w-[150px]">{bo.customer}</td>
                            <td className="px-4 py-2 text-gray-600 truncate max-w-[200px]">{bo.item}</td>
                            <td className="px-4 py-2 text-right font-mono text-gray-700">{bo.orderedQty}</td>
                            <td className="px-4 py-2 text-gray-500">{bo.docNumber}</td>
                            <td className="px-4 py-2 text-gray-500">{bo.expectedDelivery ? new Date(bo.expectedDelivery).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '—'}</td>
                            <td className="px-4 py-2 text-center">
                              <span className={`text-xs px-1.5 py-0.5 rounded font-medium ${
                                bo.daysOverdue > 7 ? 'bg-red-100 text-red-700' :
                                bo.daysOverdue > 3 ? 'bg-orange-100 text-orange-700' :
                                'bg-amber-100 text-amber-700'
                              }`}>
                                {bo.daysOverdue}d
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* Inventory Summary */}
            <div>
              <h3 className="text-sm font-semibold text-purple-700 mb-2 flex items-center gap-1.5">
                <Package className="w-4 h-4" /> Inventory — Last 7 Days
              </h3>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
                <div className="bg-purple-50 border border-purple-200 rounded-lg p-3">
                  <p className="text-lg font-bold text-purple-700">{dispatchData.inventory.summary.totalPOs}</p>
                  <p className="text-xs text-gray-500">POs Received</p>
                </div>
                <div className="bg-purple-50 border border-purple-200 rounded-lg p-3">
                  <p className="text-lg font-bold text-purple-700">{dispatchData.inventory.summary.uniqueItems}</p>
                  <p className="text-xs text-gray-500">Unique Items</p>
                </div>
                <div className="bg-purple-50 border border-purple-200 rounded-lg p-3">
                  <p className="text-lg font-bold text-purple-700">{fmtNum(Math.round(dispatchData.inventory.summary.totalQty))}</p>
                  <p className="text-xs text-gray-500">Total Qty</p>
                </div>
                <div className="bg-purple-50 border border-purple-200 rounded-lg p-3">
                  <p className="text-lg font-bold text-purple-700">{fmt$(dispatchData.inventory.summary.totalCost)}</p>
                  <p className="text-xs text-gray-500">Landed Cost</p>
                </div>
              </div>
              {dispatchData.inventory.recentItems.length > 0 && (
                <div className="border border-gray-200 rounded-lg overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="bg-[#023F62] text-white text-xs">
                          <th className="px-4 py-2.5 text-left font-medium">Item</th>
                          <th className="px-4 py-2.5 text-right font-medium">Qty Received</th>
                          <th className="px-4 py-2.5 text-right font-medium">Receipts</th>
                          <th className="px-4 py-2.5 text-left font-medium">Vendors</th>
                          <th className="px-4 py-2.5 text-right font-medium">Landed Cost</th>
                          <th className="px-4 py-2.5 text-left font-medium">Last Received</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {dispatchData.inventory.recentItems.slice(0, 15).map((item, i) => (
                          <tr key={`${item.item}-${i}`} className="hover:bg-gray-50">
                            <td className="px-4 py-2 font-medium text-gray-800 truncate max-w-[200px]">{item.item}</td>
                            <td className="px-4 py-2 text-right font-mono text-gray-700">{fmtNum(Math.round(item.totalQty))}</td>
                            <td className="px-4 py-2 text-right font-mono text-gray-500">{item.receiptCount}</td>
                            <td className="px-4 py-2 text-gray-500 truncate max-w-[150px]">{item.vendors}</td>
                            <td className="px-4 py-2 text-right font-mono text-gray-700">{fmt$(item.totalLandedCost)}</td>
                            <td className="px-4 py-2 text-gray-500">{item.lastReceived ? new Date(item.lastReceived).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            {/* No deliveries today */}
            {dispatchData.summary.totalStops === 0 && dispatchData.backorders.length === 0 && (
              <div className="bg-gray-50 border border-gray-200 rounded-lg p-6 text-center">
                <Truck className="w-8 h-8 text-gray-300 mx-auto mb-2" />
                <p className="text-sm text-gray-500">No deliveries scheduled for {dispatchData.date}. Backorder report and inventory are up to date.</p>
              </div>
            )}
          </div>
        ) : null}
      </section>

      {/* ═══════════════════════════════════════════════════════ */}
      {/* SECTION 2: KEY METRICS                                 */}
      {/* ═══════════════════════════════════════════════════════ */}
      <section>
        <h2 className="text-lg font-semibold text-cls-navy flex items-center gap-2 mb-4">
          <BarChart3 className="w-5 h-5 text-cls-blue" />
          Key Metrics
          <span className="text-sm font-normal text-gray-400 ml-2">
            {PERIOD_OPTIONS.find(o => o.value === period)?.label}
          </span>
        </h2>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Revenue */}
          <div className="bg-white rounded-lg border border-gray-200 p-5 shadow-sm">
            <div className="flex items-center justify-between mb-1">
              <span className="text-sm font-medium text-gray-500">Revenue</span>
              <DollarSign className="w-4 h-4 text-cls-blue" />
            </div>
            <p className="text-2xl font-bold text-cls-navy">{fmt$K(keyMetrics.revenue)}</p>
            <p className="text-xs text-gray-400 mt-1">{fmtNum(keyMetrics.transactionCount)} transactions</p>
          </div>

          {/* Gross Profit */}
          <div className="bg-white rounded-lg border border-gray-200 p-5 shadow-sm">
            <div className="flex items-center justify-between mb-1">
              <span className="text-sm font-medium text-gray-500">Gross Profit</span>
              <TrendingUp className="w-4 h-4 text-emerald-500" />
            </div>
            <p className="text-2xl font-bold text-cls-navy">{fmt$K(keyMetrics.grossProfit)}</p>
            <p className={`text-xs mt-1 font-medium ${keyMetrics.grossMarginPct >= 35 ? 'text-emerald-600' : 'text-amber-600'}`}>
              {fmtPct(keyMetrics.grossMarginPct)} margin
            </p>
          </div>

          {/* Net Income */}
          <div className="bg-white rounded-lg border border-gray-200 p-5 shadow-sm">
            <div className="flex items-center justify-between mb-1">
              <span className="text-sm font-medium text-gray-500">Net Income</span>
              <Target className="w-4 h-4 text-purple-500" />
            </div>
            <p className={`text-2xl font-bold ${keyMetrics.netIncome >= 0 ? 'text-cls-navy' : 'text-red-600'}`}>
              {fmt$K(keyMetrics.netIncome)}
            </p>
            <p className={`text-xs mt-1 font-medium ${keyMetrics.netMarginPct >= 10 ? 'text-emerald-600' : keyMetrics.netMarginPct >= 5 ? 'text-amber-600' : 'text-red-500'}`}>
              {fmtPct(keyMetrics.netMarginPct)} margin
            </p>
          </div>

          {/* EBITDA */}
          <div className="bg-white rounded-lg border border-gray-200 p-5 shadow-sm">
            <div className="flex items-center justify-between mb-1">
              <span className="text-sm font-medium text-gray-500">EBITDA</span>
              <Activity className="w-4 h-4 text-amber-500" />
            </div>
            <p className="text-2xl font-bold text-cls-navy">{fmt$K(keyMetrics.ebitda)}</p>
            <div className="mt-2">
              <div className="flex items-center justify-between text-xs text-gray-400 mb-0.5">
                <span>Target: $650K - $1M</span>
                <span>{Math.round((keyMetrics.ebitda / 650000) * 100)}%</span>
              </div>
              <div className="w-full bg-gray-100 rounded-full h-1.5">
                <div
                  className={`h-1.5 rounded-full transition-all ${keyMetrics.ebitda >= 650000 ? 'bg-emerald-500' : keyMetrics.ebitda >= 400000 ? 'bg-amber-400' : 'bg-red-400'}`}
                  style={{ width: `${Math.min((keyMetrics.ebitda / 1000000) * 100, 100)}%` }}
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ═══════════════════════════════════════════════════════ */}
      {/* SECTION 3: TRENDING PRODUCTS ONLINE                    */}
      {/* ═══════════════════════════════════════════════════════ */}
      <section>
        <h2 className="text-lg font-semibold text-cls-navy flex items-center gap-2 mb-4">
          <ShoppingCart className="w-5 h-5 text-purple-500" />
          Trending Products Online
          <span className="text-sm font-normal text-gray-400 ml-2">Top 20 by revenue</span>
        </h2>

        {trendingProducts.length === 0 ? (
          <div className="bg-gray-50 border border-gray-200 rounded-lg p-6 text-center text-gray-500">
            No online product sales data found for this period. Check that the <code className="bg-gray-100 px-1 rounded">source</code> or <code className="bg-gray-100 px-1 rounded">method_of_placing_order</code> field is being populated for web orders.
          </div>
        ) : (
          <div className="border border-gray-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-[#023F62] text-white text-xs">
                    <th className="px-4 py-2.5 text-left font-medium w-8">#</th>
                    <th className="px-4 py-2.5 text-left font-medium">Product</th>
                    <th className="px-4 py-2.5 text-left font-medium">Category</th>
                    <th className="px-4 py-2.5 text-right font-medium">Revenue</th>
                    <th className="px-4 py-2.5 text-right font-medium">Gross Profit</th>
                    <th className="px-4 py-2.5 text-right font-medium">Margin</th>
                    <th className="px-4 py-2.5 text-right font-medium">Qty Sold</th>
                    <th className="px-4 py-2.5 text-right font-medium">Orders</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {trendingProducts.map((p, i) => (
                    <tr key={`${p.item}-${i}`} className="hover:bg-gray-50">
                      <td className="px-4 py-2.5 text-gray-400 font-mono text-xs">{i + 1}</td>
                      <td className="px-4 py-2.5 font-medium text-gray-800 max-w-[200px] truncate">{p.item}</td>
                      <td className="px-4 py-2.5 text-gray-500">{p.category}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-gray-800">{fmt$(p.revenue)}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-emerald-700">{fmt$(p.grossProfit)}</td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <div className="w-16"><MarginBar pct={p.marginPct} size="sm" /></div>
                          <span className={`font-medium text-xs w-12 text-right ${p.marginPct >= 35 ? 'text-emerald-600' : p.marginPct >= 20 ? 'text-amber-600' : 'text-red-500'}`}>
                            {fmtPct(p.marginPct)}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-gray-700">{fmtNum(Math.round(p.quantity))}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-gray-700">{fmtNum(p.lineCount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* ═══════════════════════════════════════════════════════ */}
      {/* SECTION 4: GROSS MARGIN BY CLASS (excl delivery)       */}
      {/* ═══════════════════════════════════════════════════════ */}
      <section>
        <h2 className="text-lg font-semibold text-cls-navy flex items-center gap-2 mb-2">
          <TrendingUp className="w-5 h-5 text-emerald-500" />
          Product Gross Margin by Class
          <span className="text-sm font-normal text-gray-400 ml-2">From General Ledger (excl. delivery/shipping)</span>
        </h2>
        <p className="text-xs text-gray-400 mb-4">
          Filtered by item class from GL transactions. Excludes delivery, shipping, and freight classes/items so you see true product margin only.
        </p>

        {/* Summary card */}
        <div className="bg-gradient-to-r from-[#023F62] to-[#035a8c] text-white rounded-lg p-5 mb-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
            <div>
              <p className="text-blue-200 text-xs font-medium">Product Revenue</p>
              <p className="text-2xl font-bold mt-0.5">{fmt$K(grossMarginByClass.summary.revenue)}</p>
            </div>
            <div>
              <p className="text-blue-200 text-xs font-medium">Product COGS</p>
              <p className="text-2xl font-bold mt-0.5">{fmt$K(grossMarginByClass.summary.cogs)}</p>
            </div>
            <div>
              <p className="text-blue-200 text-xs font-medium">Product Gross Profit</p>
              <p className="text-2xl font-bold mt-0.5">{fmt$K(grossMarginByClass.summary.grossProfit)}</p>
            </div>
            <div>
              <p className="text-blue-200 text-xs font-medium">Product Margin</p>
              <p className={`text-2xl font-bold mt-0.5 ${grossMarginByClass.summary.marginPct >= 35 ? 'text-emerald-300' : 'text-amber-300'}`}>
                {fmtPct(grossMarginByClass.summary.marginPct)}
              </p>
            </div>
          </div>
        </div>

        {/* Class breakdown table */}
        {grossMarginByClass.classes.length === 0 ? (
          <div className="bg-gray-50 border border-gray-200 rounded-lg p-6 text-center text-gray-500">
            No product class data found. The <code className="bg-gray-100 px-1 rounded">item_class</code> field in the general ledger may not be populated.
          </div>
        ) : (
          <div className="border border-gray-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-[#023F62] text-white text-xs">
                    <th className="px-4 py-2.5 text-left font-medium">Class</th>
                    <th className="px-4 py-2.5 text-right font-medium">Revenue</th>
                    <th className="px-4 py-2.5 text-right font-medium">COGS</th>
                    <th className="px-4 py-2.5 text-right font-medium">Gross Profit</th>
                    <th className="px-4 py-2.5 text-right font-medium">Margin %</th>
                    <th className="px-4 py-2.5 text-right font-medium">Items</th>
                    <th className="px-4 py-2.5 text-right font-medium">Transactions</th>
                    <th className="px-4 py-2.5 text-left font-medium w-32">Margin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {grossMarginByClass.classes.map((c, i) => (
                    <tr key={`${c.className}-${i}`} className="hover:bg-gray-50">
                      <td className="px-4 py-2.5 font-medium text-gray-800">{c.className}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-gray-800">{fmt$(c.revenue)}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-red-600">{fmt$(c.cogs)}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-emerald-700">{fmt$(c.grossProfit)}</td>
                      <td className="px-4 py-2.5 text-right">
                        <span className={`font-semibold ${c.marginPct >= 50 ? 'text-emerald-600' : c.marginPct >= 35 ? 'text-cls-blue' : c.marginPct >= 20 ? 'text-amber-600' : 'text-red-600'}`}>
                          {fmtPct(c.marginPct)}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-gray-600">{c.itemCount}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-gray-600">{fmtNum(c.txnCount)}</td>
                      <td className="px-4 py-2.5">
                        <MarginBar pct={c.marginPct} />
                      </td>
                    </tr>
                  ))}
                </tbody>
                {/* Totals row */}
                <tfoot>
                  <tr className="bg-gray-50 font-semibold border-t-2 border-gray-300">
                    <td className="px-4 py-3 text-gray-800">TOTAL (Products Only)</td>
                    <td className="px-4 py-3 text-right font-mono text-gray-800">{fmt$(grossMarginByClass.summary.revenue)}</td>
                    <td className="px-4 py-3 text-right font-mono text-red-600">{fmt$(grossMarginByClass.summary.cogs)}</td>
                    <td className="px-4 py-3 text-right font-mono text-emerald-700">{fmt$(grossMarginByClass.summary.grossProfit)}</td>
                    <td className="px-4 py-3 text-right">
                      <span className={`${grossMarginByClass.summary.marginPct >= 35 ? 'text-emerald-600' : 'text-amber-600'}`}>
                        {fmtPct(grossMarginByClass.summary.marginPct)}
                      </span>
                    </td>
                    <td className="px-4 py-3" colSpan={3}></td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
