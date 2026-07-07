'use client';

import { useState, useEffect } from 'react';
import { Clock, CalendarOff, ArrowLeftRight, CheckCircle, XCircle, Loader2, AlertTriangle, Heart, GripVertical, X, Plus, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatDateSafe } from '@/lib/dates';

interface PendingTimesheet {
  id: number;
  employee_first_name: string;
  employee_last_name: string;
  period_start: string;
  period_end: string;
  regular_hours: number;
  overtime_hours: number;
  total_hours: number;
  ai_overtime_alert: boolean;
  ai_anomaly_flags: Array<{ type: string; description: string; severity: string }>;
  submitted_at: string;
}

interface PendingTimeOff {
  id: number;
  employee_first_name: string;
  employee_last_name: string;
  leave_type: string;
  start_date: string;
  end_date: string;
  hours_requested: number | null;
  reason: string | null;
  created_at: string;
  /** When set, multiple rows sharing this id were submitted together as a
   *  mixed PTO/Unpaid request. Pending queue groups them visually. */
  group_id: string | null;
}

interface ApprovedOverlap {
  request_id: number;
  employee_id: number;
  employee_first_name: string;
  employee_last_name: string;
  start_date: string;
  end_date: string;
  leave_type: string;
}

interface ApprovedTimeOff {
  id: number;
  employee_first_name: string;
  employee_last_name: string;
  start_date: string;
  end_date: string;
  leave_type: string;
  hours_requested: number | null;
}

interface DecidedTimeOff {
  id: number;
  employee_first_name: string;
  employee_last_name: string;
  leave_type: string;
  start_date: string;
  end_date: string;
  hours_requested: number | null;
  status: 'approved' | 'denied';
  reviewed_at: string | null;
  reviewer_notes: string | null;
}

interface PendingEnrollment {
  id: number;
  employee_id: number;
  employee_first_name: string;
  employee_last_name: string;
  plan_name: string;
  carrier: string | null;
  benefit_type: string;
  coverage_level: string;
  company_contribution: number;
  employee_contribution: number;
  pay_period: string;
  effective_date: string;
  submitted_at: string;
  signature_text: string;
}

type Tab = 'timeoff' | 'benefits' | 'swaps';
const DEFAULT_TAB_ORDER: Tab[] = ['timeoff', 'benefits', 'swaps'];
const PREF_KEY = 'approvals_tab_order';

export default function ApprovalsPage() {
  const [tab, setTab] = useState<Tab>('timeoff');
  // Tenant-wide tab order, persisted via /api/admin/ui-prefs.
  const [tabOrder, setTabOrder] = useState<Tab[]>(DEFAULT_TAB_ORDER);
  const [dragKey, setDragKey] = useState<Tab | null>(null);
  const [timeOff, setTimeOff] = useState<PendingTimeOff[]>([]);
  const [timeOffOverlaps, setTimeOffOverlaps] = useState<Record<number, ApprovedOverlap[]>>({});
  // Tenant-wide list of who's currently / upcoming off — drives the
  // "Who's off" side panel next to the pending queue.
  const [approvedTimeOff, setApprovedTimeOff] = useState<ApprovedTimeOff[]>([]);
  // Recent approve/deny history — drives the table under the pending
  // queue so the admin can see who got what status at a glance.
  const [decidedTimeOff, setDecidedTimeOff] = useState<DecidedTimeOff[]>([]);
  // Filters for the Recent decisions table. Default to a 7-day window so
  // the list stays short; admin can expand to 30/60 days or filter by
  // employee/status to drill in.
  const [decidedWindow, setDecidedWindow] = useState<7 | 30 | 60>(7);
  const [decidedEmployee, setDecidedEmployee] = useState<string>('all');
  const [decidedStatus, setDecidedStatus] = useState<'all' | 'approved' | 'denied'>('all');
  // Grant-PTO modal state.
  const [grantOpen, setGrantOpen] = useState(false);
  const [grantEmployees, setGrantEmployees] = useState<Array<{ id: number; first_name: string; last_name: string }>>([]);
  const [grantForm, setGrantForm] = useState<{ employee_id: string; leave_type: string; start_date: string; end_date: string; hours: string; notes: string }>({
    employee_id: '', leave_type: 'pto', start_date: '', end_date: '', hours: '', notes: '',
  });
  const [grantBusy, setGrantBusy] = useState(false);
  // Yes/No confirm modal — appears when admin clicks Approve on a
  // request that overlaps already-approved PTO. Yes → approve anyway,
  // No → deny the request with a "scheduling conflict" note.
  const [confirmConflict, setConfirmConflict] = useState<{ req: PendingTimeOff; overlaps: ApprovedOverlap[]; groupRows?: PendingTimeOff[] } | null>(null);
  const [enrollments, setEnrollments] = useState<PendingEnrollment[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState<number | null>(null);
  // Toast-style feedback for the most recent approve/deny action.
  const [actionMessage, setActionMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    Promise.all([
      fetch('/api/workforce/time-off?view=admin').then((r) => r.ok ? r.json() : { pending: [] }),
      fetch('/api/workforce/benefit-enrollments?view=pending').then((r) => r.ok ? r.json() : { pending: [] }),
    ]).then(([toData, enrData]) => {
      setTimeOff(toData.pending ?? []);
      setTimeOffOverlaps(toData.overlaps ?? {});
      setApprovedTimeOff(toData.approved ?? []);
      setDecidedTimeOff(toData.decided ?? []);
      setEnrollments(enrData.pending ?? []);
      setLoading(false);
    });
    // Load saved tenant-wide tab order. Fail-soft: any error → default order.
    fetch(`/api/admin/ui-prefs/${PREF_KEY}`)
      .then((r) => r.ok ? r.json() : null)
      .then((d) => {
        const saved = d?.value;
        if (Array.isArray(saved) && saved.length === DEFAULT_TAB_ORDER.length
            && saved.every((k) => DEFAULT_TAB_ORDER.includes(k as Tab))) {
          setTabOrder(saved as Tab[]);
        }
      })
      .catch(() => {});
  }, []);

  // Persist a new tab order tenant-wide. Optimistic — the local state has
  // already updated; if the PUT fails the worst case is the next reload
  // shows the previous order, which is recoverable.
  function persistOrder(order: Tab[]) {
    fetch(`/api/admin/ui-prefs/${PREF_KEY}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ value: order }),
    }).catch(() => {});
  }

  function handleDrop(targetKey: Tab) {
    if (!dragKey || dragKey === targetKey) { setDragKey(null); return; }
    const from = tabOrder.indexOf(dragKey);
    const to = tabOrder.indexOf(targetKey);
    if (from === -1 || to === -1) { setDragKey(null); return; }
    const next = tabOrder.slice();
    next.splice(from, 1);
    next.splice(to, 0, dragKey);
    setTabOrder(next);
    setDragKey(null);
    persistOrder(next);
  }

  /** Apply approve/deny to every row in a grouped request. Re-uses the
   *  same overlap-conflict pre-check on the first row; if the admin
   *  confirms (or there's no conflict), the rest fire through without
   *  further prompts. */
  async function handleTimeOffGroupAction(rows: PendingTimeOff[], action: 'approve' | 'deny', notes?: string) {
    // Overlap check: only matters for approve, and only for rows we know
    // about up front. If any row in the group has an overlap, show the
    // conflict dialog using the first such row — once the admin says yes,
    // we flip coverage_confirmed=true for the whole group.
    if (action === 'approve') {
      for (const r of rows) {
        const overlaps = timeOffOverlaps[r.id] ?? [];
        if (overlaps.length > 0) {
          setConfirmConflict({ req: r, overlaps, groupRows: rows });
          return;
        }
      }
    }
    for (const r of rows) {
      // Sequential so the action message doesn't get clobbered by parallel responses.
      // eslint-disable-next-line no-await-in-loop
      await performTimeOffAction(r.id, action, notes, { coverage_confirmed: false });
    }
  }

/** Entry point for the Approve / Deny buttons. For Approve, if we
   *  already know about an overlap from the GET, we pop the yes/no
   *  modal instead of calling the API immediately. Everything else
   *  routes through performTimeOffAction. */
  function handleTimeOffAction(id: number, action: 'approve' | 'deny', notes?: string) {
    if (action === 'approve') {
      const overlaps = timeOffOverlaps[id] ?? [];
      if (overlaps.length > 0) {
        const req = timeOff.find((t) => t.id === id);
        if (req) {
          setConfirmConflict({ req, overlaps });
          return;
        }
      }
    }
    performTimeOffAction(id, action, notes, { coverage_confirmed: false });
  }

  async function openGrantModal() {
    setGrantForm({ employee_id: '', leave_type: 'pto', start_date: '', end_date: '', hours: '', notes: '' });
    setGrantOpen(true);
    // Lazy-load the employee list the first time the modal opens.
    if (grantEmployees.length === 0) {
      try {
        const res = await fetch('/api/workforce/employees?limit=200');
        const data = await res.json();
        const list = (data.employees ?? []) as Array<{ id: number; first_name: string; last_name: string; employment_status?: string }>;
        setGrantEmployees(
          list
            .filter((e) => !e.employment_status || e.employment_status === 'active')
            .sort((a, b) => `${a.last_name} ${a.first_name}`.localeCompare(`${b.last_name} ${b.first_name}`)),
        );
      } catch {
        setActionMessage({ kind: 'error', text: 'Could not load employee list' });
      }
    }
  }

  async function submitGrant() {
    if (!grantForm.employee_id || !grantForm.start_date || !grantForm.end_date) {
      setActionMessage({ kind: 'error', text: 'Pick an employee and a date range' });
      return;
    }
    if (grantForm.end_date < grantForm.start_date) {
      setActionMessage({ kind: 'error', text: 'End date must be on or after start date' });
      return;
    }
    setGrantBusy(true);
    setActionMessage(null);
    try {
      const body: Record<string, unknown> = {
        action: 'grant',
        employee_id: parseInt(grantForm.employee_id, 10),
        leave_type: grantForm.leave_type,
        start_date: grantForm.start_date,
        end_date: grantForm.end_date,
      };
      if (grantForm.hours.trim() !== '') body.hours_requested = Number(grantForm.hours);
      if (grantForm.notes.trim() !== '') body.notes = grantForm.notes.trim();
      const res = await fetch('/api/workforce/time-off', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setActionMessage({ kind: 'error', text: data.error ?? 'Grant failed' });
        return;
      }
      setGrantOpen(false);
      setActionMessage({ kind: 'success', text: 'PTO granted — employee notified, hours deducted.' });
      // Refresh side panel + decided history so the new row shows up.
      fetch('/api/workforce/time-off?view=admin')
        .then((r) => r.ok ? r.json() : null)
        .then((d) => {
          if (!d) return;
          setApprovedTimeOff(d.approved ?? []);
          setDecidedTimeOff(d.decided ?? []);
        })
        .catch(() => {});
    } catch {
      setActionMessage({ kind: 'error', text: 'Network error' });
    } finally {
      setGrantBusy(false);
    }
  }

  async function handleRevokeApprovedTimeOff(req: ApprovedTimeOff) {
    const range = req.start_date === req.end_date
      ? formatDate(req.start_date)
      : `${formatDate(req.start_date)} – ${formatDate(req.end_date)}`;
    const reason = prompt(
      `Revoke ${req.employee_first_name} ${req.employee_last_name}'s approved ${leaveTypeLabel(req.leave_type)} for ${range}?\n\n` +
      `Their hours will be refunded. Add a note for the audit trail (optional):`,
    );
    // prompt returns null on Cancel. Empty string is a valid "no note" Confirm.
    if (reason === null) return;
    setActionLoading(req.id);
    setActionMessage(null);
    try {
      const res = await fetch('/api/workforce/time-off', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'revoke', request_id: req.id, notes: reason || undefined }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setActionMessage({ kind: 'error', text: data.error ?? 'Failed to revoke time off' });
        return;
      }
      // Drop the row from the side panel optimistically; refresh the decided
      // table so the cancellation shows up in history.
      setApprovedTimeOff((prev) => prev.filter((a) => a.id !== req.id));
      setActionMessage({ kind: 'success', text: 'Time off revoked — hours refunded.' });
      fetch('/api/workforce/time-off?view=admin')
        .then((r) => r.ok ? r.json() : null)
        .then((d) => {
          if (!d) return;
          setApprovedTimeOff(d.approved ?? []);
          setDecidedTimeOff(d.decided ?? []);
        })
        .catch(() => {});
    } catch {
      setActionMessage({ kind: 'error', text: 'Network error' });
    } finally {
      setActionLoading(null);
    }
  }

  // Admin-only hard-delete of a terminal (denied / cancelled / past-approved)
  // request from history. Employees can only cancel; deletion is here.
  async function handleDeleteDecidedTimeOff(d: DecidedTimeOff) {
    const range = String(d.start_date).slice(0, 10) === String(d.end_date).slice(0, 10)
      ? formatDate(d.start_date)
      : `${formatDate(d.start_date)} – ${formatDate(d.end_date)}`;
    if (!window.confirm(
      `Permanently delete ${d.employee_first_name} ${d.employee_last_name}'s ${leaveTypeLabel(d.leave_type)} (${range}) from history? This can't be undone.`,
    )) return;
    setActionLoading(d.id);
    setActionMessage(null);
    try {
      const res = await fetch('/api/workforce/time-off', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete', request_id: d.id }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setActionMessage({ kind: 'error', text: data.error ?? 'Failed to delete' });
        return;
      }
      setDecidedTimeOff((prev) => prev.filter((x) => x.id !== d.id));
      setActionMessage({ kind: 'success', text: 'Request deleted from history.' });
    } catch {
      setActionMessage({ kind: 'error', text: 'Network error' });
    } finally {
      setActionLoading(null);
    }
  }

  async function performTimeOffAction(
    id: number,
    action: 'approve' | 'deny',
    notes: string | undefined,
    opts: { coverage_confirmed: boolean },
  ) {
    setActionLoading(id);
    setActionMessage(null);
    const body: Record<string, unknown> = { action, request_id: id };
    if (notes) body.notes = notes;
    if (action === 'approve' && opts.coverage_confirmed) body.coverage_confirmed = true;
    try {
      const res = await fetch('/api/workforce/time-off', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        // Race-condition fallback: another approval landed between page
        // load and this click, so the server now sees a conflict we
        // didn't. Pop the modal with the fresh overlap list.
        if (res.status === 409 && data?.error === 'coverage_conflict') {
          const req = timeOff.find((t) => t.id === id);
          if (req) {
            setTimeOffOverlaps((prev) => ({ ...prev, [id]: data.overlaps ?? [] }));
            setConfirmConflict({ req, overlaps: data.overlaps ?? [] });
            return;
          }
        }
        setActionMessage({ kind: 'error', text: data.error ?? `Failed to ${action} request` });
        return;
      }
      setTimeOff((prev) => prev.filter((t) => t.id !== id));
      setActionMessage({
        kind: 'success',
        text: `Request ${action === 'approve' ? 'approved' : 'denied'} — employee notified.`,
      });
      // After an approve OR deny, refresh the side-panel and the
      // recent-decisions table so the newly-decided row shows up without
      // a page reload. Fail-soft: stale lists are not a blocker.
      fetch('/api/workforce/time-off?view=admin')
        .then((r) => r.ok ? r.json() : null)
        .then((d) => {
          if (!d) return;
          if (action === 'approve') setApprovedTimeOff(d.approved ?? []);
          setDecidedTimeOff(d.decided ?? []);
        })
        .catch(() => {});
    } catch {
      setActionMessage({ kind: 'error', text: 'Network error' });
    } finally {
      setActionLoading(null);
    }
  }

  const tabsByKey: Record<Tab, { key: Tab; label: string; count: number; icon: typeof Clock }> = {
    timeoff:  { key: 'timeoff',  label: 'Time Off',    count: timeOff.length,     icon: CalendarOff },
    benefits: { key: 'benefits', label: 'Benefits',    count: enrollments.length, icon: Heart },
    swaps:    { key: 'swaps',    label: 'Shift Swaps', count: 0,                  icon: ArrowLeftRight },
  };
  const tabs = tabOrder.map((k) => tabsByKey[k]);

  async function handleEnrollmentAction(id: number, action: 'approve' | 'deny', extra?: { reason?: string; notes?: string }) {
    setActionLoading(id);
    const res = await fetch('/api/workforce/benefit-enrollments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, id, ...extra }),
    });
    if (res.ok) setEnrollments((prev) => prev.filter((e) => e.id !== id));
    setActionLoading(null);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-gray-900">PTO Requests</h1>
        <p className="text-sm text-gray-500 mt-1">Review and approve employee requests</p>
      </div>

      {/* Tabs — hover a tab to reveal the grip handle on the left; drag the
          handle onto another tab to reorder. Order saves tenant-wide via
          /api/admin/ui-prefs. Clicking anywhere else on the tab still
          switches to it. */}
      <div
        className="flex gap-2 border-b border-gray-200 pb-1"
        onDragOver={(e) => { if (dragKey) e.preventDefault(); }}
      >
        {tabs.map((t) => (
          <div
            key={t.key}
            onDragOver={(e) => { if (dragKey) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } }}
            onDrop={(e) => { e.preventDefault(); handleDrop(t.key); }}
            className={cn(
              'group relative flex items-center rounded-t-lg transition-colors -mb-[1px]',
              tab === t.key
                ? 'bg-white border border-b-0 border-gray-200'
                : 'border border-transparent',
              dragKey === t.key && 'opacity-50',
              dragKey && dragKey !== t.key && 'ring-2 ring-teal-200 ring-offset-0',
            )}
          >
            {/* Grip handle — only this element initiates a drag. Hidden until
                hover so the strip looks clean. */}
            <span
              draggable
              onDragStart={(e) => {
                setDragKey(t.key);
                e.dataTransfer.effectAllowed = 'move';
                // setData is required by some browsers (Firefox) to actually start a drag.
                e.dataTransfer.setData('text/plain', t.key);
              }}
              onDragEnd={() => setDragKey(null)}
              title="Drag to reorder"
              className="flex items-center pl-2 pr-0.5 py-2 text-gray-300 opacity-0 group-hover:opacity-100 cursor-grab active:cursor-grabbing transition-opacity"
              aria-label={`Reorder ${t.label}`}
            >
              <GripVertical className="w-4 h-4" />
            </span>
            <button
              onClick={() => setTab(t.key)}
              className={cn(
                'flex items-center gap-2 pl-1 pr-4 py-2 text-sm font-medium select-none',
                tab === t.key ? 'text-gray-900' : 'text-gray-500 hover:text-gray-700',
              )}
            >
              <t.icon className="w-4 h-4" />
              {t.label}
              {t.count > 0 && (
                <span className="min-w-[20px] h-5 flex items-center justify-center px-1.5 rounded-full bg-amber-100 text-amber-700 text-xs font-bold">
                  {t.count}
                </span>
              )}
            </button>
          </div>
        ))}
      </div>

      {/* Action feedback — confirms approve/deny landed (and that the
          employee was notified). Auto-dismissable. */}
      {actionMessage && (
        <div
          className={cn(
            'rounded-lg px-4 py-3 text-sm flex items-start justify-between gap-2',
            actionMessage.kind === 'success'
              ? 'bg-emerald-50 border border-emerald-200 text-emerald-700'
              : 'bg-red-50 border border-red-200 text-red-700',
          )}
        >
          <span>{actionMessage.text}</span>
          <button onClick={() => setActionMessage(null)} className="text-current opacity-60 hover:opacity-100">
            <XCircle className="w-4 h-4" />
          </button>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-16"><Loader2 className="w-6 h-6 animate-spin text-gray-400" /></div>
      ) : (
        <>
{/* Time Off tab — pending queue on the left, "who's off" side
              panel on the right (collapses below the queue on narrow
              screens). */}
          {tab === 'timeoff' && (
            <div className="grid lg:grid-cols-3 gap-4">
              <div className="lg:col-span-2 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-gray-700">Pending</h2>
                <button
                  onClick={openGrantModal}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium bg-teal-600 text-white rounded-lg hover:bg-teal-700 transition-colors"
                  title="Grant time off directly to an employee (skips the request step)"
                >
                  <Plus className="w-4 h-4" /> Grant PTO
                </button>
              </div>
              {timeOff.length === 0 ? (
                <Empty icon={CalendarOff} message="No time off requests pending" />
              ) : (
                groupPendingByGroupId(timeOff).map((g) => {
                  const isGrouped = g.rows.length > 1;
                  const first = g.rows[0];
                  const ptoHours = g.rows
                    .filter((r) => r.leave_type !== 'unpaid')
                    .reduce((s, r) => s + (Number(r.hours_requested) || 0), 0);
                  const unpaidHours = g.rows
                    .filter((r) => r.leave_type === 'unpaid')
                    .reduce((s, r) => s + (Number(r.hours_requested) || 0), 0);
                  const totalHours = ptoHours + unpaidHours;
                  const busy = g.rows.some((r) => actionLoading === r.id);
                  return (
                    <div key={g.key} className="bg-white border border-gray-200 rounded-lg p-4">
                      <div className="flex items-start justify-between gap-4 flex-wrap">
                        <div className="min-w-0">
                          <p className="font-semibold text-gray-900">
                            {first.employee_first_name} {first.employee_last_name}
                          </p>
                          <div className="flex items-center gap-2 mt-1 flex-wrap">
                            {isGrouped ? (
                              <>
                                {ptoHours > 0 && (
                                  <span className="text-xs px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 font-medium tabular-nums">
                                    {ptoHours}h PTO
                                  </span>
                                )}
                                {unpaidHours > 0 && (
                                  <span className="text-xs px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 font-medium tabular-nums">
                                    {unpaidHours}h Unpaid
                                  </span>
                                )}
                              </>
                            ) : (
                              <span className="text-xs px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 font-medium">
                                {leaveTypeLabel(first.leave_type)}
                              </span>
                            )}
                            <span className="text-sm text-gray-600">
                              {formatDate(g.start_date)} — {formatDate(g.end_date)}
                            </span>
                            {totalHours > 0 && (
                              <span className="text-sm text-gray-500 tabular-nums">({totalHours}h)</span>
                            )}
                          </div>
                          {first.reason && <p className="text-sm text-gray-500 mt-1">{first.reason}</p>}
                          {isGrouped && (
                            <ul className="mt-2 border border-gray-100 rounded-md divide-y divide-gray-100 text-xs max-w-md">
                              {g.rows
                                .slice()
                                .sort((a, b) => (a.start_date < b.start_date ? -1 : 1))
                                .map((r) => (
                                  <li key={r.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                                    <span className="text-gray-700">
                                      {r.start_date === r.end_date
                                        ? formatDate(r.start_date)
                                        : `${formatDate(r.start_date)} – ${formatDate(r.end_date)}`}
                                    </span>
                                    <span className="flex items-center gap-2 shrink-0">
                                      <span className={cn(
                                        'inline-flex px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wider',
                                        r.leave_type === 'unpaid'
                                          ? 'bg-amber-100 text-amber-700'
                                          : 'bg-teal-100 text-teal-700',
                                      )}>
                                        {leaveTypeLabel(r.leave_type)}
                                      </span>
                                      <span className="text-gray-500 tabular-nums">{Number(r.hours_requested) || 0}h</span>
                                    </span>
                                  </li>
                                ))}
                            </ul>
                          )}
                        </div>
                        <div className="flex gap-2">
                          <button
                            onClick={() => isGrouped
                              ? handleTimeOffGroupAction(g.rows, 'approve')
                              : handleTimeOffAction(first.id, 'approve')}
                            disabled={busy}
                            className="flex items-center gap-1 px-3 py-1.5 text-sm font-medium bg-green-50 text-green-700 border border-green-200 rounded-lg hover:bg-green-100 disabled:opacity-50"
                          >
                            <CheckCircle className="w-4 h-4" /> Approve{isGrouped ? ' all' : ''}
                          </button>
                          <button
                            onClick={() => {
                              const notes = prompt('Denial reason (optional):');
                              if (isGrouped) handleTimeOffGroupAction(g.rows, 'deny', notes ?? undefined);
                              else handleTimeOffAction(first.id, 'deny', notes ?? undefined);
                            }}
                            disabled={busy}
                            className="flex items-center gap-1 px-3 py-1.5 text-sm font-medium bg-red-50 text-red-700 border border-red-200 rounded-lg hover:bg-red-100"
                          >
                            <XCircle className="w-4 h-4" /> Deny{isGrouped ? ' all' : ''}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}

              {/* Recent decisions — table of approve/deny activity over
                  the last 60 days so the admin can see at a glance who
                  was given off and who wasn't, without leaving the page. */}
              <div className="mt-6">
                {(() => {
                  const cutoffMs = Date.now() - decidedWindow * 24 * 60 * 60 * 1000;
                  const employeeOptions = Array.from(
                    new Map(
                      decidedTimeOff.map((d) => [
                        `${d.employee_first_name} ${d.employee_last_name}`,
                        `${d.employee_first_name} ${d.employee_last_name}`,
                      ]),
                    ).keys(),
                  ).sort();
                  const filtered = decidedTimeOff.filter((d) => {
                    if (d.reviewed_at && new Date(d.reviewed_at).getTime() < cutoffMs) return false;
                    if (decidedStatus !== 'all' && d.status !== decidedStatus) return false;
                    if (
                      decidedEmployee !== 'all' &&
                      `${d.employee_first_name} ${d.employee_last_name}` !== decidedEmployee
                    )
                      return false;
                    return true;
                  });
                  return (
                    <>
                      <div className="flex flex-wrap items-center gap-2 mb-2">
                        <h2 className="text-sm font-semibold text-gray-700 mr-1">Recent decisions</h2>
                        <span className="text-xs text-gray-500">{filtered.length} shown</span>
                        <div className="ml-auto flex flex-wrap items-center gap-2">
                          <div className="inline-flex rounded-md border border-gray-200 overflow-hidden text-xs">
                            {[7, 30, 60].map((d) => (
                              <button
                                key={d}
                                type="button"
                                onClick={() => setDecidedWindow(d as 7 | 30 | 60)}
                                className={cn(
                                  'px-2 py-1',
                                  decidedWindow === d
                                    ? 'bg-gray-900 text-white'
                                    : 'bg-white text-gray-600 hover:bg-gray-50',
                                )}
                              >
                                {d}d
                              </button>
                            ))}
                          </div>
                          <select
                            value={decidedEmployee}
                            onChange={(e) => setDecidedEmployee(e.target.value)}
                            className="text-xs border border-gray-200 rounded-md px-2 py-1 bg-white text-gray-700"
                          >
                            <option value="all">All employees</option>
                            {employeeOptions.map((name) => (
                              <option key={name} value={name}>{name}</option>
                            ))}
                          </select>
                          <select
                            value={decidedStatus}
                            onChange={(e) => setDecidedStatus(e.target.value as 'all' | 'approved' | 'denied')}
                            className="text-xs border border-gray-200 rounded-md px-2 py-1 bg-white text-gray-700"
                          >
                            <option value="all">All statuses</option>
                            <option value="approved">Approved</option>
                            <option value="denied">Denied</option>
                          </select>
                        </div>
                      </div>
                      {filtered.length === 0 ? (
                        <p className="text-sm text-gray-400">No approve/deny activity matches these filters.</p>
                      ) : (
                        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
                          <table className="min-w-full text-sm">
                      <thead className="bg-gray-50 text-xs text-gray-500 uppercase tracking-wide">
                        <tr>
                          <th className="text-left px-3 py-2 font-medium">Employee</th>
                          <th className="text-left px-3 py-2 font-medium">Type</th>
                          <th className="text-left px-3 py-2 font-medium">Dates</th>
                          <th className="text-right px-3 py-2 font-medium">Hours</th>
                          <th className="text-left px-3 py-2 font-medium">Status</th>
                          <th className="text-left px-3 py-2 font-medium">Reviewed</th>
                          <th className="px-3 py-2"></th>
                        </tr>
                      </thead>
                      <tbody>
                        {filtered.map((d) => {
                          const start = String(d.start_date).slice(0, 10);
                          const end = String(d.end_date).slice(0, 10);
                          const todayKey = new Date().toISOString().slice(0, 10);
                          // Terminal rows only: denied, or approved already in the past.
                          const canDelete = d.status === 'denied' || (d.status === 'approved' && end < todayKey);
                          return (
                            <tr key={d.id} className="border-t border-gray-100">
                              <td className="px-3 py-2 font-medium text-gray-900 whitespace-nowrap">
                                {d.employee_first_name} {d.employee_last_name}
                              </td>
                              <td className="px-3 py-2 text-gray-700 whitespace-nowrap">{leaveTypeLabel(d.leave_type)}</td>
                              <td className="px-3 py-2 text-gray-600 whitespace-nowrap">
                                {start === end ? formatDate(start) : `${formatDate(start)} – ${formatDate(end)}`}
                              </td>
                              <td className="px-3 py-2 text-right text-gray-600 tabular-nums">
                                {d.hours_requested != null ? `${d.hours_requested}h` : '—'}
                              </td>
                              <td className="px-3 py-2">
                                <span
                                  className={cn(
                                    'inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full',
                                    d.status === 'approved'
                                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                      : 'bg-red-50 text-red-700 border border-red-200',
                                  )}
                                  title={d.reviewer_notes ?? undefined}
                                >
                                  {d.status === 'approved' ? <CheckCircle className="w-3 h-3" /> : <XCircle className="w-3 h-3" />}
                                  {d.status === 'approved' ? 'Approved' : 'Denied'}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-xs text-gray-500 whitespace-nowrap">
                                {d.reviewed_at ? formatDateSafe(d.reviewed_at) : '—'}
                              </td>
                              <td className="px-3 py-2 text-right">
                                {canDelete && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteDecidedTimeOff(d)}
                                    disabled={actionLoading === d.id}
                                    title="Delete from history"
                                    className="text-gray-400 hover:text-red-600 disabled:opacity-50"
                                  >
                                    {actionLoading === d.id
                                      ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                      : <Trash2 className="w-3.5 h-3.5" />}
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                      )}
                    </>
                  );
                })()}
              </div>
              </div>

              {/* Who's off — side panel listing tenant-wide approved
                  PTO that's currently happening or scheduled in the
                  next 60 days. Helps the admin sanity-check coverage
                  at a glance before they touch the pending queue. */}
              <aside className="bg-white border border-gray-200 rounded-lg p-4 h-fit lg:sticky lg:top-4">
                <div className="flex items-center gap-2 mb-3">
                  <CalendarOff className="w-4 h-4 text-gray-500" />
                  <h2 className="font-semibold text-gray-900">Who&apos;s off</h2>
                  <span className="text-xs text-gray-500">next 60 days</span>
                </div>
                {approvedTimeOff.length === 0 ? (
                  <p className="text-sm text-gray-400">Nobody scheduled off.</p>
                ) : (
                  <ul className="space-y-2 max-h-[60vh] overflow-y-auto">
                    {approvedTimeOff.map((a) => {
                      const today = new Date().toISOString().slice(0, 10);
                      const start = a.start_date.slice(0, 10);
                      const end = a.end_date.slice(0, 10);
                      const isActive = start <= today && end >= today;
                      const busy = actionLoading === a.id;
                      return (
                        <li
                          key={a.id}
                          className={cn(
                            'group rounded-md border p-2 text-sm',
                            isActive
                              ? 'border-amber-300 bg-amber-50'
                              : 'border-gray-200 bg-gray-50',
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-gray-900 truncate">
                              {a.employee_first_name} {a.employee_last_name}
                            </span>
                            <div className="flex items-center gap-1 flex-shrink-0">
                              {isActive && (
                                <span className="text-[10px] uppercase tracking-wider font-semibold text-amber-700">
                                  Off now
                                </span>
                              )}
                              <button
                                onClick={() => handleRevokeApprovedTimeOff(a)}
                                disabled={busy}
                                title="Revoke this approval and refund the hours"
                                className="p-1 rounded text-gray-400 hover:text-red-600 hover:bg-red-50 opacity-0 group-hover:opacity-100 focus:opacity-100 disabled:opacity-50 transition-opacity"
                                aria-label={`Revoke ${a.employee_first_name} ${a.employee_last_name}'s approved time off`}
                              >
                                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <X className="w-3.5 h-3.5" />}
                              </button>
                            </div>
                          </div>
                          <p className="text-xs text-gray-600 mt-0.5">
                            {start === end
                              ? formatDate(start)
                              : `${formatDate(start)} – ${formatDate(end)}`}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </aside>
            </div>
          )}

          {/* Benefits enrollment tab */}
          {tab === 'benefits' && (
            <div className="space-y-3">
              {enrollments.length === 0 ? (
                <Empty icon={Heart} message="No benefit enrollments awaiting approval" />
              ) : (
                enrollments.map((e) => (
                  <div key={e.id} className="bg-white border border-gray-200 rounded-lg p-4">
                    <div className="flex items-start justify-between gap-4 flex-wrap">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-semibold text-gray-900">{e.employee_first_name} {e.employee_last_name}</p>
                          <span className="text-[10px] px-2 py-0.5 rounded-full font-medium border bg-rose-50 text-rose-700 border-rose-200 capitalize">
                            {e.benefit_type}
                          </span>
                        </div>
                        <p className="text-sm text-gray-700 mt-1">{e.plan_name}{e.carrier ? ` — ${e.carrier}` : ''}</p>
                        <div className="flex gap-4 mt-1.5 text-sm text-gray-600">
                          <span>Coverage: <strong className="text-gray-900 capitalize">{e.coverage_level.replace('_', ' + ')}</strong></span>
                          <span>EE pays: <strong className="text-gray-900 tabular-nums">${Number(e.employee_contribution).toFixed(2)}/{e.pay_period}</strong></span>
                        </div>
                        <p className="text-xs text-gray-500 mt-1.5">
                          Effective {formatDateSafe(e.effective_date)} • Submitted {formatDateSafe(e.submitted_at)}
                        </p>
                        {e.signature_text && (
                          <p className="text-xs text-gray-500 italic mt-1">Signed by: {e.signature_text}</p>
                        )}
                      </div>
                      <div className="flex gap-2 flex-shrink-0">
                        <button
                          onClick={() => handleEnrollmentAction(e.id, 'approve')}
                          disabled={actionLoading === e.id}
                          className="flex items-center gap-1 px-3 py-1.5 text-sm font-medium bg-green-50 text-green-700 border border-green-200 rounded-lg hover:bg-green-100 disabled:opacity-50"
                        >
                          <CheckCircle className="w-4 h-4" /> Approve
                        </button>
                        <button
                          onClick={() => {
                            const reason = prompt('Denial reason:');
                            if (reason) handleEnrollmentAction(e.id, 'deny', { reason });
                          }}
                          disabled={actionLoading === e.id}
                          className="flex items-center gap-1 px-3 py-1.5 text-sm font-medium bg-red-50 text-red-700 border border-red-200 rounded-lg hover:bg-red-100 disabled:opacity-50"
                        >
                          <XCircle className="w-4 h-4" /> Deny
                        </button>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* Swaps tab */}
          {tab === 'swaps' && (
            <Empty icon={ArrowLeftRight} message="No shift swap requests pending" />
          )}
        </>
      )}

      {/* Grant-PTO modal — admin gives an employee time off directly,
          skipping the self-request step. Hits POST /api/workforce/time-off
          with action='grant' which creates the row already in 'approved'
          status and deducts hours in one shot. */}
      {grantOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <h2 className="font-bold text-gray-900">Grant time off</h2>
                <p className="text-xs text-gray-500 mt-0.5">Skips the request step. Hours deduct immediately.</p>
              </div>
              <button onClick={() => setGrantOpen(false)} className="p-1 hover:bg-gray-100 rounded">
                <X className="w-5 h-5 text-gray-500" />
              </button>
            </div>

            <div className="space-y-3">
              <label className="block">
                <span className="text-xs font-medium text-gray-700">Employee</span>
                <select
                  value={grantForm.employee_id}
                  onChange={(e) => setGrantForm((f) => ({ ...f, employee_id: e.target.value }))}
                  className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                >
                  <option value="">Choose…</option>
                  {grantEmployees.map((e) => (
                    <option key={e.id} value={e.id}>{e.first_name} {e.last_name}</option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="text-xs font-medium text-gray-700">Leave type</span>
                <select
                  value={grantForm.leave_type}
                  onChange={(e) => setGrantForm((f) => ({ ...f, leave_type: e.target.value }))}
                  className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                >
                  <option value="pto">PTO</option>
                  <option value="sick">Sick</option>
                  <option value="bereavement">Bereavement</option>
                  <option value="jury_duty">Jury duty</option>
                  <option value="unpaid">Unpaid</option>
                </select>
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-xs font-medium text-gray-700">Start date</span>
                  <input
                    type="date"
                    value={grantForm.start_date}
                    onChange={(e) => setGrantForm((f) => ({ ...f, start_date: e.target.value, end_date: f.end_date || e.target.value }))}
                    className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-gray-700">End date</span>
                  <input
                    type="date"
                    value={grantForm.end_date}
                    onChange={(e) => setGrantForm((f) => ({ ...f, end_date: e.target.value }))}
                    className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                  />
                </label>
              </div>

              <label className="block">
                <span className="text-xs font-medium text-gray-700">
                  Hours <span className="text-gray-400 font-normal">(optional override — default: 8/weekday, 3.5/Sat)</span>
                </span>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={grantForm.hours}
                  onChange={(e) => setGrantForm((f) => ({ ...f, hours: e.target.value }))}
                  placeholder="Auto"
                  className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                />
              </label>

              <label className="block">
                <span className="text-xs font-medium text-gray-700">Note <span className="text-gray-400 font-normal">(optional)</span></span>
                <textarea
                  value={grantForm.notes}
                  onChange={(e) => setGrantForm((f) => ({ ...f, notes: e.target.value }))}
                  rows={2}
                  placeholder="Reason — shown in audit trail"
                  className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                />
              </label>
            </div>

            <div className="flex gap-2 justify-end pt-2">
              <button
                onClick={() => setGrantOpen(false)}
                disabled={grantBusy}
                className="px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-100 rounded-lg"
              >
                Cancel
              </button>
              <button
                onClick={submitGrant}
                disabled={grantBusy}
                className="flex items-center gap-1.5 px-4 py-1.5 text-sm font-medium bg-teal-600 text-white rounded-lg hover:bg-teal-700 disabled:opacity-50"
              >
                {grantBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle className="w-4 h-4" />}
                Grant PTO
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Coverage conflict confirmation — appears when admin hits
          Approve on a row that overlaps already-approved PTO. Yes
          approves anyway (sends SMS); No denies the request with a
          scheduling-conflict note (also SMSes the employee). */}
      {confirmConflict && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" />
              <div className="flex-1">
                <h2 className="font-bold text-gray-900">Scheduling conflict</h2>
                <p className="text-sm text-gray-700 mt-1">
                  {confirmConflict.overlaps.length === 1 ? (
                    <>
                      <span className="font-semibold">
                        {confirmConflict.overlaps[0].employee_first_name}{' '}
                        {confirmConflict.overlaps[0].employee_last_name}
                      </span>
                      {' '}has already been approved off
                      {' '}
                      {confirmConflict.overlaps[0].start_date === confirmConflict.overlaps[0].end_date
                        ? formatDate(confirmConflict.overlaps[0].start_date)
                        : `${formatDate(confirmConflict.overlaps[0].start_date)} – ${formatDate(confirmConflict.overlaps[0].end_date)}`}
                      .
                    </>
                  ) : (
                    <>
                      <span className="font-semibold">{confirmConflict.overlaps.length} other people</span>
                      {' '}are already approved off these days:
                    </>
                  )}
                </p>
                {confirmConflict.overlaps.length > 1 && (
                  <ul className="mt-2 space-y-0.5 text-sm text-gray-700">
                    {confirmConflict.overlaps.map((o) => (
                      <li key={o.request_id}>
                        • <span className="font-medium">{o.employee_first_name} {o.employee_last_name}</span>
                        {' — '}
                        {o.start_date === o.end_date
                          ? formatDate(o.start_date)
                          : `${formatDate(o.start_date)} – ${formatDate(o.end_date)}`}
                      </li>
                    ))}
                  </ul>
                )}
                <p className="text-sm text-gray-800 mt-3">
                  Do you still want to approve{' '}
                  <span className="font-semibold">
                    {confirmConflict.req.employee_first_name}{' '}
                    {confirmConflict.req.employee_last_name}
                  </span>
                  &apos;s request for {formatDate(confirmConflict.req.start_date)}
                  {confirmConflict.req.start_date !== confirmConflict.req.end_date
                    ? ` – ${formatDate(confirmConflict.req.end_date)}`
                    : ''}?
                </p>
              </div>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                onClick={async () => {
                  const targets = confirmConflict.groupRows ?? [confirmConflict.req];
                  setConfirmConflict(null);
                  // No → deny with a generic note. We deliberately
                  // don't say "scheduling conflict" because that leaks
                  // that another employee is off — privacy + HR risk.
                  for (const r of targets) {
                    // eslint-disable-next-line no-await-in-loop
                    await performTimeOffAction(
                      r.id,
                      'deny',
                      'Your PTO has not been approved.',
                      { coverage_confirmed: false },
                    );
                  }
                }}
                disabled={actionLoading === confirmConflict.req.id}
                className="flex-1 py-2 text-sm font-medium bg-red-50 text-red-700 border border-red-200 rounded-lg hover:bg-red-100 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
              >
                <XCircle className="w-4 h-4" /> No, deny
              </button>
              <button
                onClick={async () => {
                  const targets = confirmConflict.groupRows ?? [confirmConflict.req];
                  setConfirmConflict(null);
                  // Yes → approve anyway. coverage_confirmed bypasses
                  // the server-side 409 gate.
                  for (const r of targets) {
                    // eslint-disable-next-line no-await-in-loop
                    await performTimeOffAction(r.id, 'approve', undefined, { coverage_confirmed: true });
                  }
                }}
                disabled={actionLoading === confirmConflict.req.id}
                className="flex-1 py-2 text-sm font-medium bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
              >
                <CheckCircle className="w-4 h-4" /> Yes, approve
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Empty({ icon: Icon, message }: { icon: typeof Clock; message: string }) {
  return (
    <div className="text-center py-16 text-gray-400">
      <Icon className="w-8 h-8 mx-auto mb-2 opacity-50" />
      <p className="text-sm">{message}</p>
    </div>
  );
}

function formatDate(d: string): string {
  return formatDateSafe(d, { month: 'short', day: 'numeric' });
}

interface PendingGroup {
  key: string;
  rows: PendingTimeOff[];
  start_date: string;
  end_date: string;
}

/** Group pending requests by group_id (mixed PTO/Unpaid submissions
 *  share one) while keeping original order. Singletons get a synthetic
 *  key so they render the same as before. */
function groupPendingByGroupId(rows: PendingTimeOff[]): PendingGroup[] {
  const out: PendingGroup[] = [];
  const byKey = new Map<string, PendingGroup>();
  for (const r of rows) {
    const key = r.group_id ?? `solo-${r.id}`;
    let g = byKey.get(key);
    if (!g) {
      g = { key, rows: [], start_date: r.start_date, end_date: r.end_date };
      byKey.set(key, g);
      out.push(g);
    }
    g.rows.push(r);
    if (r.start_date < g.start_date) g.start_date = r.start_date;
    if (r.end_date > g.end_date) g.end_date = r.end_date;
  }
  return out;
}

/** Display label for any leave_type stored in the DB. The platform now uses
 *  a single PTO bucket; legacy rows ('vacation', 'sick', etc.) collapse to
 *  the same "PTO" label so the admin queue is consistent. */
function leaveTypeLabel(type: string): string {
  if (!type) return 'PTO';
  // Anything that's clearly an "other" category (bereavement, jury_duty)
  // keeps a Title Case fallback so it's still readable; the standard
  // vacation/sick/personal all collapse into PTO.
  if (['pto', 'vacation', 'sick', 'personal'].includes(type)) return 'PTO';
  return type.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

