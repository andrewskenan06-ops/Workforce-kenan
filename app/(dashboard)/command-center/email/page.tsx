'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  ArrowLeft, Loader2, RefreshCw, CheckCircle, Mail, Paperclip,
  AlertCircle, Trash2, FolderOpen, Flag, Eye, Send, XCircle,
  Search, CheckSquare, Square, File, FileText, Image,
  Download, Forward, Inbox, Zap, MoreHorizontal, Receipt, ClipboardList,
  FileCheck, Headphones,
} from 'lucide-react';

// ─── Types ──────────────────────────────────────────────────────
interface EmailItem {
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

interface EmailDetail {
  id: string;
  subject: string;
  from: { name: string; address: string };
  to: { address: string }[];
  cc?: { address: string }[];
  received: string;
  isRead: boolean;
  body: string;
  hasAttachments: boolean;
  attachments?: { id: string; name: string; contentType: string; size: number }[];
}

const MAILBOXES = [
  { email: 'info@cumminls.com', label: 'Info', initials: 'IN' },
  { email: 'agibbs@cumminls.com', label: 'Ariel', initials: 'AG' },
  { email: 'donyal@cumminls.com', label: 'Donyal', initials: 'DC' },
  { email: 'matthew@cumminls.com', label: 'Matthew', initials: 'MC' },
];

function fmtDate(dateStr: string) {
  const d = new Date(dateStr);
  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();
  if (isToday) return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function fmtTime(dateStr: string) {
  return new Date(dateStr).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

const ACTION_TYPES = [
  { key: 'pay_bill', label: 'Pay Bill', icon: Receipt, color: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
  { key: 'bill_po', label: 'Bill PO', icon: ClipboardList, color: 'text-blue-700 bg-blue-50 border-blue-200' },
  { key: 'invoice_po', label: 'Invoice PO', icon: FileCheck, color: 'text-purple-700 bg-purple-50 border-purple-200' },
  { key: 'create_case', label: 'Create Case', icon: Headphones, color: 'text-orange-700 bg-orange-50 border-orange-200' },
];

// ─── Page ───────────────────────────────────────────────────────
export default function EmailPage() {
  const [selectedMailbox, setSelectedMailbox] = useState(MAILBOXES[0].email);
  const [emails, setEmails] = useState<EmailItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [unreadCounts, setUnreadCounts] = useState<Record<string, number>>({});
  const [totalCounts, setTotalCounts] = useState<Record<string, number>>({});

  const [selectedEmailId, setSelectedEmailId] = useState<string | null>(null);
  const [emailDetail, setEmailDetail] = useState<EmailDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [doneIds, setDoneIds] = useState<Set<string>>(new Set());
  const [flaggedIds, setFlaggedIds] = useState<Set<string>>(new Set());

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const [replyOpen, setReplyOpen] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [replySending, setReplySending] = useState(false);
  const [forwardOpen, setForwardOpen] = useState(false);
  const [forwardTo, setForwardTo] = useState('');
  const [forwardComment, setForwardComment] = useState('');
  const [forwardSending, setForwardSending] = useState(false);

  const [processingAttachment, setProcessingAttachment] = useState(false);
  const [processResult, setProcessResult] = useState<any[] | null>(null);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [loadingAttachmentId, setLoadingAttachmentId] = useState<string | null>(null);
  const [actionMenuOpen, setActionMenuOpen] = useState<string | null>(null);
  const [assigningAction, setAssigningAction] = useState(false);

  // Folders
  const [folders, setFolders] = useState<{ id: string; name: string; unreadCount: number; totalCount: number }[]>([]);
  const [selectedFolder, setSelectedFolder] = useState<string>('inbox');
  const [foldersLoading, setFoldersLoading] = useState(false);

  // AI reply
  const [aiDraftLoading, setAiDraftLoading] = useState(false);
  const [aiInstruction, setAiInstruction] = useState('');

  // ── Load folders for a mailbox ──
  const loadFolders = useCallback(async (mailbox: string) => {
    setFoldersLoading(true);
    try {
      const res = await fetch(`/api/sync/email?action=folders&mailbox=${encodeURIComponent(mailbox)}`);
      const json = await res.json();
      if (json.success) setFolders(json.folders || []);
    } catch (err) { console.error('Load folders error:', err); }
    setFoldersLoading(false);
  }, []);

  // ── Load emails for selected mailbox + folder ──
  const loadEmails = useCallback(async () => {
    setLoading(true);
    try {
      const folderParam = selectedFolder !== 'inbox' ? `&folder=${encodeURIComponent(selectedFolder)}` : '';
      const res = await fetch(`/api/sync/email?action=inbox&mailbox=${encodeURIComponent(selectedMailbox)}&top=200${folderParam}`);
      const json = await res.json();
      if (json.success) {
        setEmails(json.emails || []);
        setTotalCounts(prev => ({ ...prev, [selectedMailbox]: json.total }));
        setUnreadCounts(prev => ({ ...prev, [selectedMailbox]: (json.emails || []).filter((e: any) => !e.isRead).length }));
      }
    } catch (err) {
      console.error('Load emails error:', err);
    }
    setLoading(false);
  }, [selectedMailbox, selectedFolder]);

  // ── Load all mailbox unread counts ──
  const loadAllCounts = useCallback(async () => {
    try {
      const res = await fetch('/api/sync/email?action=check');
      const json = await res.json();
      if (json.success) {
        const uc: Record<string, number> = {};
        const tc: Record<string, number> = {};
        for (const mb of json.mailboxes || []) {
          uc[mb.mailbox] = mb.unread;
          tc[mb.mailbox] = mb.total;
        }
        setUnreadCounts(uc);
        setTotalCounts(tc);
      }
    } catch (err) {
      console.error('Load counts error:', err);
    }
  }, []);

  // ── Load flags ──
  const loadFlags = useCallback(async () => {
    try {
      const res = await fetch('/api/agent/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'list-flags' }),
      });
      const json = await res.json();
      if (json.success) {
        setFlaggedIds(new Set(json.flags.map((f: any) => `${f.mailbox}|||${f.messageId}`)));
      }
    } catch (err) {
      console.error('Load flags error:', err);
    }
  }, []);

  // ── Load email detail ──
  const loadDetail = useCallback(async (messageId: string) => {
    setDetailLoading(true);
    setReplyOpen(false);
    setReplyText('');
    setForwardOpen(false);
    setProcessResult(null);
    try {
      const res = await fetch(`/api/sync/email?action=read&mailbox=${encodeURIComponent(selectedMailbox)}&messageId=${encodeURIComponent(messageId)}`);
      const json = await res.json();
      if (json.success) setEmailDetail(json.email);
    } catch (err) {
      console.error('Load detail error:', err);
    }
    setDetailLoading(false);
  }, [selectedMailbox]);

  useEffect(() => { loadEmails(); }, [loadEmails]);
  useEffect(() => { loadAllCounts(); loadFlags(); }, [loadAllCounts, loadFlags]);
  useEffect(() => { loadFolders(selectedMailbox); }, [selectedMailbox, loadFolders]);

  // ── AI Draft ──
  const handleAiDraft = useCallback(async () => {
    if (!emailDetail) return;
    setAiDraftLoading(true);
    try {
      const res = await fetch('/api/agent/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'generate-reply',
          subject: emailDetail.subject,
          senderName: emailDetail.from?.name,
          summary: emailDetail.body?.replace(/<[^>]*>/g, '').substring(0, 500),
          instruction: aiInstruction || undefined,
        }),
      });
      const data = await res.json();
      if (data.success && data.draft) {
        setReplyText(data.draft);
        setReplyOpen(true);
      }
    } catch (err) { console.error('AI draft error:', err); }
    setAiDraftLoading(false);
    setAiInstruction('');
  }, [emailDetail, aiInstruction]);

  // ── Actions ──
  const handleDone = useCallback(async (messageId: string) => {
    const key = `${selectedMailbox}|||${messageId}`;
    setDoneIds(prev => new Set(prev).add(key));
    await Promise.all([
      fetch(`/api/sync/email?action=markRead&mailbox=${encodeURIComponent(selectedMailbox)}&messageId=${encodeURIComponent(messageId)}`),
      fetch('/api/agent/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'resolve-by-message', mailbox: selectedMailbox, messageId, resolved: true }),
      }),
    ]);
  }, [selectedMailbox]);

  const handleArchive = useCallback(async (messageId: string) => {
    const res = await fetch('/api/sync/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'move', mailbox: selectedMailbox, messageId, folder: 'archive' }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ message: 'Archive failed' }));
      alert(`Archive failed: ${err.message || err.error || res.status}`);
      return;
    }
    setEmails(prev => prev.filter(e => e.id !== messageId));
    if (selectedEmailId === messageId) { setSelectedEmailId(null); setEmailDetail(null); }
  }, [selectedMailbox, selectedEmailId]);

  const handleDelete = useCallback(async (messageId: string) => {
    if (!confirm('Delete this email permanently?')) return;
    const res = await fetch('/api/sync/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete', mailbox: selectedMailbox, messageId }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ message: 'Delete failed' }));
      alert(`Delete failed: ${err.message || err.error || res.status}`);
      return;
    }
    setEmails(prev => prev.filter(e => e.id !== messageId));
    if (selectedEmailId === messageId) { setSelectedEmailId(null); setEmailDetail(null); }
  }, [selectedMailbox, selectedEmailId]);

  const handleToggleFlag = useCallback(async (messageId: string) => {
    const key = `${selectedMailbox}|||${messageId}`;
    const isFlagged = flaggedIds.has(key);
    setFlaggedIds(prev => {
      const next = new Set(prev);
      if (isFlagged) next.delete(key); else next.add(key);
      return next;
    });
    await fetch('/api/agent/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'flag', mailbox: selectedMailbox, messageId, flagged: !isFlagged }),
    });
  }, [selectedMailbox, flaggedIds]);

  const handleReply = useCallback(async () => {
    if (!selectedEmailId || !replyText.trim()) return;
    setReplySending(true);
    try {
      const res = await fetch('/api/sync/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reply', mailbox: selectedMailbox, messageId: selectedEmailId, content: replyText }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        alert(`Reply failed: ${err.message || err.error || `HTTP ${res.status}`}`);
        return;
      }
      setReplyOpen(false);
      setReplyText('');
    } finally {
      setReplySending(false);
    }
  }, [selectedMailbox, selectedEmailId, replyText]);

  const handleForward = useCallback(async () => {
    if (!selectedEmailId || !forwardTo.trim()) return;
    setForwardSending(true);
    try {
      const res = await fetch('/api/sync/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'forward', mailbox: selectedMailbox, messageId: selectedEmailId, to: forwardTo, comment: forwardComment }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        alert(`Forward failed: ${err.message || err.error || `HTTP ${res.status}`}`);
        return;
      }
      setForwardOpen(false);
      setForwardTo('');
      setForwardComment('');
    } finally {
      setForwardSending(false);
    }
  }, [selectedMailbox, selectedEmailId, forwardTo, forwardComment]);

  const handleProcessAttachment = useCallback(async () => {
    if (!selectedEmailId) return;
    setProcessingAttachment(true);
    try {
      const res = await fetch('/api/agent/email-bills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'process-email', mailbox: selectedMailbox, messageId: selectedEmailId }),
      });
      const json = await res.json();
      if (!res.ok) {
        setProcessResult([{ success: false, error: json.error || json.message || `HTTP ${res.status}` }]);
      } else {
        setProcessResult(json.results || [json]);
      }
    } catch (err) {
      console.error('Process error:', err);
    }
    setProcessingAttachment(false);
  }, [selectedMailbox, selectedEmailId]);

  // Run requests in small batches to avoid Graph API throttling.
  // Returns the set of ids that succeeded.
  const runBatched = async (ids: string[], build: (id: string) => RequestInit, concurrency = 4) => {
    const succeeded = new Set<string>();
    const failures: { id: string; reason: string }[] = [];
    for (let i = 0; i < ids.length; i += concurrency) {
      const slice = ids.slice(i, i + concurrency);
      const results = await Promise.all(slice.map(async id => {
        try {
          const res = await fetch('/api/sync/email', build(id));
          if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            return { id, ok: false, reason: err.message || err.error || `HTTP ${res.status}` };
          }
          return { id, ok: true };
        } catch (e: any) {
          return { id, ok: false, reason: e?.message || 'Network error' };
        }
      }));
      for (const r of results) {
        if (r.ok) succeeded.add(r.id);
        else failures.push({ id: r.id, reason: r.reason! });
      }
    }
    return { succeeded, failures };
  };

  // Bulk actions
  const handleBulkArchive = useCallback(async () => {
    const ids = Array.from(selectedIds);
    const { succeeded, failures } = await runBatched(ids, id => ({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'move', mailbox: selectedMailbox, messageId: id, folder: 'archive' }),
    }));
    setEmails(prev => prev.filter(e => !succeeded.has(e.id)));
    setSelectedIds(prev => {
      const next = new Set(prev);
      for (const id of succeeded) next.delete(id);
      return next;
    });
    if (failures.length) alert(`Archived ${succeeded.size} of ${ids.length}. ${failures.length} failed:\n${failures.slice(0, 5).map(f => f.reason).join('\n')}`);
  }, [selectedMailbox, selectedIds]);

  const handleBulkDelete = useCallback(async () => {
    if (!confirm(`Delete ${selectedIds.size} email(s) permanently?`)) return;
    const ids = Array.from(selectedIds);
    const { succeeded, failures } = await runBatched(ids, id => ({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete', mailbox: selectedMailbox, messageId: id }),
    }));
    setEmails(prev => prev.filter(e => !succeeded.has(e.id)));
    if (selectedEmailId && succeeded.has(selectedEmailId)) { setSelectedEmailId(null); setEmailDetail(null); }
    setSelectedIds(prev => {
      const next = new Set(prev);
      for (const id of succeeded) next.delete(id);
      return next;
    });
    if (failures.length) alert(`Deleted ${succeeded.size} of ${ids.length}. ${failures.length} failed:\n${failures.slice(0, 5).map(f => f.reason).join('\n')}`);
  }, [selectedMailbox, selectedIds, selectedEmailId]);

  const handleAssignAction = useCallback(async (messageId: string, actionType: string, email: EmailItem) => {
    setAssigningAction(true);
    try {
      await fetch('/api/agent/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'assign-action',
          mailbox: selectedMailbox,
          messageId,
          actionType,
          subject: email.subject,
          senderName: email.fromName,
          senderEmail: email.from,
        }),
      });
      setActionMenuOpen(null);
    } catch (err) {
      console.error('Assign action error:', err);
    }
    setAssigningAction(false);
  }, [selectedMailbox]);

  const handleBulkDone = useCallback(async () => {
    const ids = Array.from(selectedIds);
    for (const id of ids) {
      const key = `${selectedMailbox}|||${id}`;
      setDoneIds(prev => new Set(prev).add(key));
    }
    await Promise.all(ids.flatMap(id => [
      fetch(`/api/sync/email?action=markRead&mailbox=${encodeURIComponent(selectedMailbox)}&messageId=${encodeURIComponent(id)}`),
      fetch('/api/agent/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'resolve-by-message', mailbox: selectedMailbox, messageId: id, resolved: true }),
      }),
    ]));
    setSelectedIds(new Set());
  }, [selectedMailbox, selectedIds]);

  // Filter
  const filtered = searchQuery
    ? emails.filter(e =>
        (e.subject || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
        (e.fromName || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
        (e.from || '').toLowerCase().includes(searchQuery.toLowerCase())
      )
    : emails;

  return (
    <div className="h-[calc(100vh-64px)] flex flex-col">
      {/* ── Top bar ── */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200 bg-white flex-shrink-0">
        <div className="flex items-center gap-3">
          <Link href="/command-center" className="p-1.5 hover:bg-gray-100 rounded-lg">
            <ArrowLeft className="w-4 h-4 text-gray-400" />
          </Link>
          <h1 className="text-lg font-bold text-gray-900">Email</h1>
        </div>
        <div className="flex items-center gap-2">
          {selectedIds.size > 0 && (
            <>
              <span className="text-sm text-gray-500">{selectedIds.size} selected</span>
              <button onClick={handleBulkDone} className="px-3 py-1.5 text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg hover:bg-emerald-100">
                <CheckCircle className="w-3.5 h-3.5 inline mr-1" /> Done
              </button>
              <button onClick={handleBulkArchive} className="px-3 py-1.5 text-xs font-medium bg-amber-50 text-amber-700 border border-amber-200 rounded-lg hover:bg-amber-100">
                <FolderOpen className="w-3.5 h-3.5 inline mr-1" /> Archive
              </button>
              <button onClick={handleBulkDelete} className="px-3 py-1.5 text-xs font-medium bg-red-50 text-red-600 border border-red-200 rounded-lg hover:bg-red-100">
                <Trash2 className="w-3.5 h-3.5 inline mr-1" /> Delete
              </button>
            </>
          )}
          <button onClick={loadEmails} disabled={loading} className="p-2 hover:bg-gray-100 rounded-lg">
            <RefreshCw className={`w-4 h-4 text-gray-500 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      <div className="flex flex-1 min-h-0">
        {/* ── Mailbox + Folder sidebar ── */}
        <div className="w-56 border-r border-gray-200 bg-gray-50 flex-shrink-0 overflow-y-auto">
          {/* Mailbox selector */}
          <div className="p-3 space-y-1 border-b border-gray-200">
            {MAILBOXES.map(mb => {
              const isActive = selectedMailbox === mb.email;
              const unread = unreadCounts[mb.email] || 0;
              return (
                <button
                  key={mb.email}
                  onClick={() => { setSelectedMailbox(mb.email); setSelectedFolder('inbox'); setSelectedEmailId(null); setEmailDetail(null); setSelectedIds(new Set()); }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-left transition-all ${
                    isActive ? 'bg-white shadow-sm border border-gray-200' : 'hover:bg-white/60'
                  }`}
                >
                  <div className={`w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-bold flex-shrink-0 ${
                    isActive ? 'bg-blue-600 text-white' : 'bg-gray-200 text-gray-600'
                  }`}>
                    {mb.initials}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className={`text-sm font-medium truncate ${isActive ? 'text-gray-900' : 'text-gray-700'}`}>{mb.label}</p>
                  </div>
                  {unread > 0 && (
                    <span className="min-w-[18px] h-4.5 flex items-center justify-center px-1.5 rounded-full bg-blue-600 text-white text-[10px] font-bold">
                      {unread}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Folders */}
          <div className="p-3 space-y-0.5">
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-2 px-2">Folders</p>
            {/* Built-in folders */}
            {[
              { id: 'inbox', name: 'Inbox', icon: Inbox },
              { id: 'sentitems', name: 'Sent Items', icon: Send },
              { id: 'drafts', name: 'Drafts', icon: File },
              { id: 'archive', name: 'Archive', icon: FolderOpen },
              { id: 'deleteditems', name: 'Deleted', icon: Trash2 },
            ].map(f => {
              const isActive = selectedFolder === f.id;
              const FIcon = f.icon;
              return (
                <button
                  key={f.id}
                  onClick={() => { setSelectedFolder(f.id); setSelectedEmailId(null); setEmailDetail(null); }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-left text-sm transition-all ${
                    isActive ? 'bg-blue-50 text-blue-700 font-medium' : 'text-gray-600 hover:bg-white/60'
                  }`}
                >
                  <FIcon className={`w-4 h-4 ${isActive ? 'text-blue-600' : 'text-gray-400'}`} />
                  {f.name}
                </button>
              );
            })}
            {/* Custom folders from Graph API */}
            {folders.filter(f =>
              !['inbox', 'sentitems', 'drafts', 'archive', 'deleteditems', 'junkemail', 'outbox', 'conversationhistory'].includes(f.name.toLowerCase().replace(/\s/g, ''))
              && f.totalCount > 0
            ).length > 0 && (
              <>
                <div className="border-t border-gray-200 my-2" />
                {folders.filter(f =>
                  !['inbox', 'sentitems', 'drafts', 'archive', 'deleteditems', 'junkemail', 'outbox', 'conversationhistory'].includes(f.name.toLowerCase().replace(/\s/g, ''))
                  && f.totalCount > 0
                ).map(f => {
                  const isActive = selectedFolder === f.id;
                  return (
                    <button
                      key={f.id}
                      onClick={() => { setSelectedFolder(f.id); setSelectedEmailId(null); setEmailDetail(null); }}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-left text-sm transition-all ${
                        isActive ? 'bg-blue-50 text-blue-700 font-medium' : 'text-gray-600 hover:bg-white/60'
                      }`}
                    >
                      <FolderOpen className={`w-4 h-4 ${isActive ? 'text-blue-600' : 'text-gray-400'}`} />
                      <span className="flex-1 truncate">{f.name}</span>
                      {f.unreadCount > 0 && (
                        <span className="text-[10px] text-blue-600 font-bold">{f.unreadCount}</span>
                      )}
                    </button>
                  );
                })}
              </>
            )}
          </div>
        </div>

        {/* ── Email list ── */}
        <div className={`${selectedEmailId ? 'w-[400px]' : 'flex-1'} border-r border-gray-200 flex flex-col min-h-0 flex-shrink-0`}>
          {/* Search */}
          <div className="p-3 border-b border-gray-100 flex-shrink-0">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
              <input
                type="text"
                placeholder="Search emails..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-300"
              />
            </div>
          </div>

          {/* List */}
          <div className="flex-1 overflow-y-auto">
            {loading ? (
              <div className="flex items-center justify-center py-20 text-gray-400">
                <Loader2 className="w-5 h-5 animate-spin mr-2" /> Loading...
              </div>
            ) : filtered.length === 0 ? (
              <div className="text-center py-20">
                <Inbox className="w-10 h-10 mx-auto mb-2 text-gray-200" />
                <p className="text-sm text-gray-400">{searchQuery ? 'No matches' : 'No emails'}</p>
              </div>
            ) : (
              filtered.map(email => {
                const key = `${selectedMailbox}|||${email.id}`;
                const isDone = doneIds.has(key);
                const isFlagged = flaggedIds.has(key);
                const isSelected = selectedIds.has(email.id);
                const isActive = selectedEmailId === email.id;

                return (
                  <div
                    key={email.id}
                    onClick={() => { setSelectedEmailId(email.id); loadDetail(email.id); }}
                    className={`px-4 py-3 border-b border-gray-100 cursor-pointer transition-colors ${
                      isActive ? 'bg-blue-50 border-l-4 border-l-blue-500' :
                      isFlagged ? 'bg-yellow-50/80 border-l-4 border-l-yellow-400' :
                      isDone ? 'bg-emerald-50/40' :
                      !email.isRead ? 'bg-white' : 'bg-gray-50/50'
                    } hover:bg-gray-100/50`}
                  >
                    <div className="flex items-start gap-2.5">
                      {/* Checkbox */}
                      <button
                        onClick={e => {
                          e.stopPropagation();
                          setSelectedIds(prev => {
                            const next = new Set(prev);
                            if (isSelected) next.delete(email.id); else next.add(email.id);
                            return next;
                          });
                        }}
                        className="flex-shrink-0 mt-0.5"
                      >
                        {isSelected ? <CheckSquare className="w-4 h-4 text-blue-600" /> : <Square className="w-4 h-4 text-gray-300 hover:text-gray-500" />}
                      </button>

                      {/* Content */}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 mb-0.5">
                          {!email.isRead && <span className="w-2 h-2 rounded-full bg-blue-500 flex-shrink-0" />}
                          {isDone && <CheckCircle className="w-3.5 h-3.5 text-emerald-500 flex-shrink-0" />}
                          {isFlagged && <Flag className="w-3 h-3 text-yellow-500 fill-yellow-400 flex-shrink-0" />}
                          <span className={`text-sm truncate ${isDone ? 'text-gray-400' : !email.isRead ? 'font-semibold text-gray-900' : 'text-gray-700'}`}>
                            {email.fromName || email.from}
                          </span>
                          <span className="text-[10px] text-gray-400 ml-auto flex-shrink-0 text-right leading-tight">
                            <span className="block">{fmtDate(email.received)}</span>
                            <span className="block text-gray-300">{fmtTime(email.received)}</span>
                          </span>
                        </div>
                        <p className={`text-sm truncate ${isDone ? 'line-through text-gray-400' : !email.isRead ? 'font-medium text-gray-800' : 'text-gray-600'}`}>
                          {email.subject}
                        </p>
                        <p className="text-xs text-gray-400 mt-0.5 truncate">{email.preview}</p>
                        {/* Inline badges */}
                        <div className="flex items-center gap-1.5 mt-1.5">
                          {email.hasAttachments && <Paperclip className="w-3 h-3 text-gray-400" />}
                          {email.importance === 'high' && <AlertCircle className="w-3 h-3 text-red-500" />}
                          {isDone && <span className="text-[9px] font-bold uppercase text-emerald-600 bg-emerald-50 px-1 py-0.5 rounded">Done</span>}
                          {isFlagged && <span className="text-[9px] font-bold uppercase text-yellow-700 bg-yellow-100 px-1 py-0.5 rounded">Flagged</span>}
                        </div>
                      </div>

                      {/* Actions */}
                      <div className="flex items-center gap-0.5 flex-shrink-0 mt-0.5 relative">
                        <button onClick={e => { e.stopPropagation(); handleToggleFlag(email.id); }} className={`p-1 rounded ${isFlagged ? 'text-yellow-500' : 'text-gray-300 hover:text-yellow-500'}`} title={isFlagged ? 'Unflag' : 'Flag'}>
                          <Flag className={`w-3.5 h-3.5 ${isFlagged ? 'fill-yellow-400' : ''}`} />
                        </button>
                        {!isDone && (
                          <button onClick={e => { e.stopPropagation(); handleDone(email.id); }} className="p-1 rounded text-gray-300 hover:text-emerald-500" title="Done">
                            <CheckCircle className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {/* Action menu */}
                        <button
                          onClick={e => { e.stopPropagation(); setActionMenuOpen(actionMenuOpen === email.id ? null : email.id); }}
                          className={`p-1 rounded ${actionMenuOpen === email.id ? 'text-blue-600 bg-blue-50' : 'text-gray-300 hover:text-blue-500'}`}
                          title="Assign action"
                        >
                          <MoreHorizontal className="w-3.5 h-3.5" />
                        </button>
                        {actionMenuOpen === email.id && (
                          <div className="absolute right-0 top-full mt-1 bg-white border border-gray-200 rounded-lg shadow-xl z-30 min-w-[180px] py-1">
                            <p className="px-3 py-1.5 text-[10px] font-bold uppercase text-gray-400 tracking-wide">Assign Action</p>
                            {ACTION_TYPES.map(at => {
                              const Icon = at.icon;
                              return (
                                <button
                                  key={at.key}
                                  onClick={e => { e.stopPropagation(); handleAssignAction(email.id, at.key, email); }}
                                  disabled={assigningAction}
                                  className="w-full text-left px-3 py-2 text-sm hover:bg-gray-50 flex items-center gap-2 disabled:opacity-50"
                                >
                                  <Icon className={`w-4 h-4 ${at.color.split(' ')[0]}`} />
                                  {at.label}
                                </button>
                              );
                            })}
                          </div>
                        )}
                        <button onClick={e => { e.stopPropagation(); handleArchive(email.id); }} className="p-1 rounded text-gray-300 hover:text-amber-500" title="Archive">
                          <FolderOpen className="w-3.5 h-3.5" />
                        </button>
                        <button onClick={e => { e.stopPropagation(); handleDelete(email.id); }} className="p-1 rounded text-gray-300 hover:text-red-500" title="Delete">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Footer */}
          {!loading && filtered.length > 0 && (
            <div className="px-4 py-2 border-t border-gray-100 text-xs text-gray-400 flex-shrink-0">
              {filtered.length} email{filtered.length !== 1 ? 's' : ''}
              {searchQuery && ` matching "${searchQuery}"`}
            </div>
          )}
        </div>

        {/* ── Email detail panel ── */}
        {selectedEmailId && (
          <div className="flex-1 flex flex-col min-h-0 bg-white">
            {detailLoading ? (
              <div className="flex items-center justify-center flex-1 text-gray-400">
                <Loader2 className="w-5 h-5 animate-spin mr-2" /> Loading email...
              </div>
            ) : emailDetail ? (
              <>
                {/* Detail header */}
                <div className="px-6 py-4 border-b border-gray-200 flex-shrink-0">
                  <div className="flex items-start justify-between gap-4">
                    <h2 className="text-lg font-semibold text-gray-900 leading-snug">{emailDetail.subject}</h2>
                    <button onClick={() => { setSelectedEmailId(null); setEmailDetail(null); }} className="p-1 text-gray-400 hover:text-gray-600">
                      <XCircle className="w-5 h-5" />
                    </button>
                  </div>
                  <div className="mt-2 text-sm text-gray-500 space-y-0.5">
                    <p><span className="font-medium text-gray-700">From:</span> {emailDetail.from?.name} &lt;{emailDetail.from?.address}&gt;</p>
                    <p><span className="font-medium text-gray-700">To:</span> {emailDetail.to?.map(t => t.address).join(', ')}</p>
                    {emailDetail.cc && emailDetail.cc.length > 0 && <p><span className="font-medium text-gray-700">CC:</span> {emailDetail.cc.map(c => c.address).join(', ')}</p>}
                    <p><span className="font-medium text-gray-700">Date:</span> {new Date(emailDetail.received).toLocaleString()}</p>
                  </div>
                  {/* Action buttons */}
                  <div className="flex items-center gap-2 mt-3 flex-wrap">
                    <button onClick={() => setReplyOpen(!replyOpen)} className="px-3 py-1.5 text-xs font-medium bg-blue-50 text-blue-700 border border-blue-200 rounded-lg hover:bg-blue-100 flex items-center gap-1">
                      <Send className="w-3.5 h-3.5" /> Reply
                    </button>
                    <button onClick={handleAiDraft} disabled={aiDraftLoading} className="px-3 py-1.5 text-xs font-medium bg-purple-50 text-purple-700 border border-purple-200 rounded-lg hover:bg-purple-100 flex items-center gap-1 disabled:opacity-50">
                      {aiDraftLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />} AI Reply
                    </button>
                    <button onClick={() => setForwardOpen(!forwardOpen)} className="px-3 py-1.5 text-xs font-medium bg-gray-50 text-gray-700 border border-gray-200 rounded-lg hover:bg-gray-100 flex items-center gap-1">
                      <Forward className="w-3.5 h-3.5" /> Forward
                    </button>
                    <span className="text-gray-300">|</span>
                    <button onClick={() => { handleDone(selectedEmailId!); }} className="px-3 py-1.5 text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg hover:bg-emerald-100 flex items-center gap-1">
                      <CheckCircle className="w-3.5 h-3.5" /> Done
                    </button>
                    <button onClick={() => handleArchive(selectedEmailId!)} className="px-3 py-1.5 text-xs font-medium bg-amber-50 text-amber-700 border border-amber-200 rounded-lg hover:bg-amber-100 flex items-center gap-1">
                      <FolderOpen className="w-3.5 h-3.5" /> Archive
                    </button>
                    <button onClick={() => handleDelete(selectedEmailId!)} className="px-3 py-1.5 text-xs font-medium bg-red-50 text-red-600 border border-red-200 rounded-lg hover:bg-red-100 flex items-center gap-1">
                      <Trash2 className="w-3.5 h-3.5" /> Delete
                    </button>
                    <span className="text-gray-300">|</span>
                    <Link
                      href={`/command-center/create-bill?email_id=0&vendor=${encodeURIComponent(emailDetail.from?.name || '')}&subject=${encodeURIComponent(emailDetail.subject || '')}&mailbox=${encodeURIComponent(selectedMailbox)}&messageId=${encodeURIComponent(selectedEmailId!)}`}
                      className="px-3 py-1.5 text-xs font-medium bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 flex items-center gap-1"
                    >
                      <Receipt className="w-3.5 h-3.5" /> Create Bill
                    </Link>
                  </div>
                </div>

                {/* Attachments */}
                {emailDetail.attachments && emailDetail.attachments.length > 0 && (
                  <div className="px-6 py-3 border-b border-gray-100 bg-gray-50/50 flex-shrink-0">
                    <div className="flex items-center gap-2 mb-2">
                      <Paperclip className="w-3.5 h-3.5 text-gray-400" />
                      <span className="text-xs font-semibold text-gray-500">{emailDetail.attachments.length} Attachment{emailDetail.attachments.length !== 1 ? 's' : ''}</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {emailDetail.attachments.map((att, i) => {
                        const isPdf = att.contentType === 'application/pdf';
                        const isImage = att.contentType?.startsWith('image/');
                        const AttIcon = isPdf ? FileText : isImage ? Image : File;
                        const isLoading = loadingAttachmentId === att.id;
                        return (
                          <button
                            key={i}
                            disabled={isLoading}
                            onClick={async () => {
                              if (!att.id) return;
                              setAttachmentError(null);
                              setLoadingAttachmentId(att.id);
                              try {
                                const url = `/api/email/attachment?mailbox=${encodeURIComponent(selectedMailbox)}&messageId=${encodeURIComponent(selectedEmailId!)}&attachmentId=${encodeURIComponent(att.id)}&name=${encodeURIComponent(att.name)}`;
                                const res = await fetch(url);
                                if (!res.ok) {
                                  const text = await res.text();
                                  // Try to extract a short error message from the HTML/JSON response
                                  const match = text.match(/<p>([^<]+)<\/p>/);
                                  const msg = match ? match[1] : text.slice(0, 300);
                                  setAttachmentError(`Could not open "${att.name}" (HTTP ${res.status}): ${msg}`);
                                  return;
                                }
                                const blob = await res.blob();
                                const blobUrl = URL.createObjectURL(blob);
                                // Always download — most reliable across browsers / popup blockers.
                                // Viewable types can still be opened from the download, and this works
                                // when Graph returns an item/reference attachment as .eml.
                                const a = document.createElement('a');
                                a.href = blobUrl;
                                a.download = att.name;
                                document.body.appendChild(a);
                                a.click();
                                document.body.removeChild(a);
                                setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
                              } catch (e: any) {
                                setAttachmentError(`Could not open "${att.name}": ${e?.message || 'Network error'}`);
                              } finally {
                                setLoadingAttachmentId(null);
                              }
                            }}
                            className="flex items-center gap-2 px-3 py-2 bg-white border border-gray-200 rounded-lg hover:border-blue-300 hover:bg-blue-50 transition-colors text-sm disabled:opacity-60"
                          >
                            <AttIcon className={`w-4 h-4 ${isPdf ? 'text-red-500' : isImage ? 'text-blue-500' : 'text-gray-400'}`} />
                            <span className="text-gray-700">{att.name}</span>
                            <span className="text-gray-400 text-xs">({Math.round(att.size / 1024)}KB)</span>
                            {isLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin text-gray-400" /> : <Download className="w-3.5 h-3.5 text-gray-400" />}
                          </button>
                        );
                      })}
                    </div>
                    {attachmentError && (
                      <div className="mt-2 p-3 rounded-lg border bg-red-50 border-red-200 text-red-800 text-sm flex items-start justify-between gap-2">
                        <span className="break-all">{attachmentError}</span>
                        <button onClick={() => setAttachmentError(null)} className="text-red-600 hover:text-red-800 flex-shrink-0" title="Dismiss">
                          <XCircle className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                    {/* Process PO button */}
                    {emailDetail.attachments.some(a => /\.(pdf|png|jpg|jpeg|tif|tiff)$/i.test(a.name)) && (
                      <button
                        onClick={handleProcessAttachment}
                        disabled={processingAttachment}
                        className="mt-2 flex items-center gap-2 px-4 py-2 text-sm font-medium bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:bg-gray-300 transition-colors"
                      >
                        {processingAttachment ? <Loader2 className="w-4 h-4 animate-spin" /> : <Zap className="w-4 h-4" />}
                        {processingAttachment ? 'Processing...' : 'Process through PO Verification'}
                      </button>
                    )}
                    {processResult && processResult.map((pr, i) => {
                      const needsApproval = pr.suggestedAction === 'pending_approval' && pr.actionResult?.discrepancies?.length > 0;
                      const poTranid = pr.actionResult?.po_tranid;
                      const invoiceLines: any[] = pr.actionResult?.invoice_lines || [];
                      const invoiceTotal = pr.extracted?.total ?? null;
                      const lineTotal = invoiceLines.reduce((sum: number, l: any) => sum + (Number(l.invoice_qty) || 0) * (Number(l.invoice_rate) || 0), 0);

                      const updateLine = (lineIdx: number, field: 'invoice_qty' | 'invoice_rate', value: number) => {
                        setProcessResult(prev => (prev || []).map((old, oi) => {
                          if (oi !== i) return old;
                          const updatedLines = [...(old.actionResult?.invoice_lines || [])];
                          updatedLines[lineIdx] = { ...updatedLines[lineIdx], [field]: value };
                          return { ...old, actionResult: { ...old.actionResult, invoice_lines: updatedLines } };
                        }));
                      };

                      return (
                        <div key={i} className={`mt-2 p-3 rounded-lg border text-sm space-y-2 ${pr.success ? (needsApproval ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-green-50 border-green-200 text-green-800') : 'bg-red-50 border-red-200 text-red-800'}`}>
                          <div>{pr.actionTaken || pr.error}</div>
                          {needsApproval && (
                            <div className="bg-white/70 border border-amber-200 rounded-md p-2 space-y-2">
                              <div className="flex items-center justify-between">
                                <div className="font-semibold text-xs">Line discrepancies on PO #{poTranid}:</div>
                                {invoiceTotal != null && (
                                  <div className="text-xs text-gray-600">
                                    Invoice total: <span className="font-semibold">${Number(invoiceTotal).toFixed(2)}</span>
                                    {Math.abs(lineTotal - invoiceTotal) > 0.01 && (
                                      <span className="ml-1.5 text-amber-700">
                                        (lines: ${lineTotal.toFixed(2)}, diff: ${(lineTotal - invoiceTotal).toFixed(2)})
                                      </span>
                                    )}
                                  </div>
                                )}
                              </div>
                              <table className="w-full text-xs">
                                <thead>
                                  <tr className="text-gray-600">
                                    <th className="text-left font-medium pb-1">Item</th>
                                    <th className="text-right font-medium pb-1">PO qty</th>
                                    <th className="text-right font-medium pb-1 w-20">Inv qty</th>
                                    <th className="text-right font-medium pb-1">PO rate</th>
                                    <th className="text-right font-medium pb-1 w-24">Inv rate</th>
                                    <th className="text-right font-medium pb-1">Amount</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {invoiceLines.map((l, li) => {
                                    const amt = (Number(l.invoice_qty) || 0) * (Number(l.invoice_rate) || 0);
                                    return (
                                      <tr key={li} className="border-t border-amber-100">
                                        <td className="py-1">{l.item_name || l.item_id}</td>
                                        <td className="text-right">{l.po_qty}</td>
                                        <td className="text-right p-0.5">
                                          <input
                                            type="number"
                                            step="any"
                                            value={l.invoice_qty ?? ''}
                                            onChange={(e) => updateLine(li, 'invoice_qty', parseFloat(e.target.value) || 0)}
                                            className={`w-full text-right px-1.5 py-0.5 border rounded text-xs ${l.invoice_qty !== l.po_qty ? 'border-amber-300 bg-amber-50 font-semibold text-amber-900' : 'border-gray-200'}`}
                                          />
                                        </td>
                                        <td className="text-right">${Number(l.po_rate || 0).toFixed(2)}</td>
                                        <td className="text-right p-0.5">
                                          <input
                                            type="number"
                                            step="any"
                                            value={l.invoice_rate ?? ''}
                                            onChange={(e) => updateLine(li, 'invoice_rate', parseFloat(e.target.value) || 0)}
                                            className={`w-full text-right px-1.5 py-0.5 border rounded text-xs ${l.invoice_rate !== l.po_rate ? 'border-amber-300 bg-amber-50 font-semibold text-amber-900' : 'border-gray-200'}`}
                                          />
                                        </td>
                                        <td className="text-right font-medium">${amt.toFixed(2)}</td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                                <tfoot>
                                  <tr className="border-t border-amber-200 font-semibold">
                                    <td colSpan={5} className="text-right py-1 pr-2">Line Total:</td>
                                    <td className="text-right py-1">${lineTotal.toFixed(2)}</td>
                                  </tr>
                                </tfoot>
                              </table>
                              <div className="flex gap-2 pt-1">
                                <button
                                  onClick={async () => {
                                    if (!pr.recordId) {
                                      alert('Missing record id for this result — reprocess the attachment first.');
                                      return;
                                    }
                                    if (!confirm(`Approve adjusted values on PO #${poTranid}?\nLine total: $${lineTotal.toFixed(2)}${invoiceTotal != null ? `\nInvoice total: $${Number(invoiceTotal).toFixed(2)}` : ''}\n\nThis will:\n 1. Update PO line rate(s)/qty(s) to match\n 2. Update open item receipt qty(s) if they differ\n 3. Create the Vendor Bill in NetSuite`)) return;
                                    const res = await fetch('/api/agent/email-bills', {
                                      method: 'POST',
                                      headers: { 'Content-Type': 'application/json' },
                                      body: JSON.stringify({ action: 'approve', recordId: pr.recordId, approvalType: 'approve_with_invoice_rate', adjustedLines: invoiceLines }),
                                    });
                                    const json = await res.json();
                                    setProcessResult(prev => (prev || []).map((old, oi) => oi === i ? { ...old, actionTaken: json.actionTaken || json.action_taken || json.resultAction || 'Approved', actionResult: json.actionResult || json.resultData || old.actionResult, suggestedAction: res.ok ? 'approved' : old.suggestedAction, success: res.ok } : old));
                                  }}
                                  className="px-3 py-1.5 text-xs font-medium bg-emerald-600 text-white rounded-md hover:bg-emerald-700"
                                >
                                  Approve & Create Bill
                                </button>
                                <Link
                                  href={`/command-center/po-verification`}
                                  className="px-3 py-1.5 text-xs font-medium bg-white border border-amber-300 text-amber-900 rounded-md hover:bg-amber-50"
                                >
                                  Open full review
                                </Link>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Reply box */}
                {replyOpen && (
                  <div className="px-6 py-3 border-b border-gray-100 bg-blue-50/30 flex-shrink-0">
                    <textarea
                      value={replyText}
                      onChange={e => setReplyText(e.target.value)}
                      placeholder="Type your reply or use AI Reply to generate one..."
                      className="w-full p-3 border border-gray-300 rounded-lg text-sm resize-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                      rows={5}
                    />
                    {/* AI instruction */}
                    <div className="flex items-center gap-2 mt-2">
                      <div className="flex-1 relative">
                        <Zap className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-purple-400" />
                        <input
                          type="text"
                          value={aiInstruction}
                          onChange={e => setAiInstruction(e.target.value)}
                          placeholder="Tell AI how to reply (e.g. 'confirm receipt', 'ask for revised invoice')..."
                          className="w-full pl-8 pr-3 py-2 border border-gray-300 rounded-lg text-xs focus:ring-2 focus:ring-purple-500/20 focus:border-purple-400"
                        />
                      </div>
                      <button onClick={handleAiDraft} disabled={aiDraftLoading} className="px-3 py-2 text-xs font-medium bg-purple-600 text-white rounded-lg hover:bg-purple-700 disabled:opacity-50 flex items-center gap-1 whitespace-nowrap">
                        {aiDraftLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />} Generate
                      </button>
                    </div>
                    <div className="flex items-center gap-2 mt-2">
                      <button onClick={handleReply} disabled={replySending || !replyText.trim()} className="px-4 py-2 text-sm font-medium bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:bg-gray-300 flex items-center gap-1.5">
                        {replySending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />} Send Reply
                      </button>
                      <button onClick={() => { setReplyOpen(false); setReplyText(''); }} className="px-3 py-2 text-sm text-gray-500 hover:text-gray-700">Cancel</button>
                    </div>
                  </div>
                )}

                {/* Forward box */}
                {forwardOpen && (
                  <div className="px-6 py-3 border-b border-gray-100 bg-amber-50/30 flex-shrink-0">
                    <input
                      type="email"
                      value={forwardTo}
                      onChange={e => setForwardTo(e.target.value)}
                      placeholder="Forward to email address..."
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400 mb-2"
                    />
                    <input
                      type="text"
                      value={forwardComment}
                      onChange={e => setForwardComment(e.target.value)}
                      placeholder="Add a comment (optional)..."
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                    />
                    <div className="flex items-center gap-2 mt-2">
                      <button onClick={handleForward} disabled={forwardSending || !forwardTo.trim()} className="px-4 py-2 text-sm font-medium bg-amber-600 text-white rounded-lg hover:bg-amber-700 disabled:bg-gray-300 flex items-center gap-1.5">
                        {forwardSending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Forward className="w-3.5 h-3.5" />} Forward
                      </button>
                      <button onClick={() => setForwardOpen(false)} className="px-3 py-2 text-sm text-gray-500 hover:text-gray-700">Cancel</button>
                    </div>
                  </div>
                )}

                {/* Email body */}
                <div className="flex-1 overflow-y-auto px-6 py-4">
                  <div
                    className="prose prose-sm max-w-none text-gray-700"
                    dangerouslySetInnerHTML={{ __html: emailDetail.body || '<p class="text-gray-400">No content</p>' }}
                  />
                </div>
              </>
            ) : (
              <div className="flex items-center justify-center flex-1 text-gray-400">
                <p className="text-sm">Failed to load email</p>
              </div>
            )}
          </div>
        )}

        {/* Empty state when no email selected */}
        {!selectedEmailId && emails.length > 0 && (
          <div className="flex-1 hidden lg:flex items-center justify-center bg-gray-50/50">
            <div className="text-center">
              <Mail className="w-16 h-16 mx-auto mb-3 text-gray-200" />
              <p className="text-gray-400 font-medium">Select an email to read</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
