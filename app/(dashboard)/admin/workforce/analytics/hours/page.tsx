'use client';

import { useState, useEffect, useCallback } from 'react';
import { Clock, Loader2, AlertTriangle, LogIn, LogOut, Coffee, Check, Undo2, Utensils, X, Pencil } from 'lucide-react';
import { cn } from '@/lib/utils';

interface TodayTile {
  employee_id: number;
  employee_number: string;
  first_name: string;
  last_name: string;
  department_name: string | null;
  pay_rate: number;
  pay_type: string;
  first_clock_in: string | null;
  lunch_start: string | null;
  lunch_end: string | null;
  last_clock_out: string | null;
  work_hours: number;
  break_hours: number;
  estimated_pay: number;
  is_on_clock: boolean;
  is_on_break: boolean;
  entry_id: number | null;
  admin_approved_at: string | null;
  employee_approved_at: string | null;
}

function toISO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

function fmtTime(iso: string | null): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleTimeString('en-US', {
      timeZone: 'America/New_York',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

function fmtHours(h: number): string {
  return h.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' h';
}

function fmtCurrency(n: number): string {
  return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// Convert an ISO timestamp to HH:mm in Eastern Time for the time input.
function toEtHHmm(iso: string | null): string {
  if (!iso) return '';
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date(iso));
    const h = parts.find((p) => p.type === 'hour')?.value ?? '00';
    const m = parts.find((p) => p.type === 'minute')?.value ?? '00';
    return `${h === '24' ? '00' : h}:${m}`;
  } catch {
    return '';
  }
}

function fmtDateLabel(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12));
  return dt.toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' });
}

export default function HoursPage() {
  const [date, setDate] = useState<string>(toISO(new Date()));
  const [tiles, setTiles] = useState<TodayTile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actingId, setActingId] = useState<number | null>(null);
  const [editing, setEditing] = useState<TodayTile | null>(null);

  const fetchTiles = useCallback(async (d: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/workforce/analytics/hours?view=today_tiles&start=${d}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setTiles(Array.isArray(json?.data) ? json.data : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  }, []);

  const handleApprove = useCallback(
    async (t: TodayTile, approve: boolean) => {
      if (!t.entry_id) return;
      setActingId(t.entry_id);
      try {
        const res = await fetch('/api/workforce/daily-timesheet', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: approve ? 'admin_approve' : 'admin_unapprove',
            entry_id: t.entry_id,
          }),
        });
        if (res.ok) {
          const data = await res.json();
          setTiles((prev) =>
            prev.map((row) =>
              row.entry_id === t.entry_id
                ? {
                    ...row,
                    admin_approved_at: data?.entry?.admin_approved_at ?? (approve ? new Date().toISOString() : null),
                    employee_approved_at: data?.entry?.employee_approved_at ?? row.employee_approved_at,
                  }
                : row,
            ),
          );
        }
      } catch {
        /* swallow */
      } finally {
        setActingId(null);
      }
    },
    [],
  );

  useEffect(() => {
    fetchTiles(date);
  }, [date, fetchTiles]);

  // Refresh every 60s so on-clock employees' hours stay live.
  useEffect(() => {
    if (date !== toISO(new Date())) return;
    const id = setInterval(() => fetchTiles(date), 60_000);
    return () => clearInterval(id);
  }, [date, fetchTiles]);

  const totals = tiles.reduce(
    (acc, t) => ({
      hours: acc.hours + t.work_hours,
      pay: acc.pay + t.estimated_pay,
      onClock: acc.onClock + (t.is_on_clock ? 1 : 0),
      worked: acc.worked + (t.work_hours > 0 || t.is_on_clock ? 1 : 0),
    }),
    { hours: 0, pay: 0, onClock: 0, worked: 0 },
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-gray-900">Time Clock</h1>
          <p className="text-sm text-gray-500 mt-1">{fmtDateLabel(date)}</p>
        </div>
        <div className="flex items-end gap-3">
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-gray-500 mb-1">Date</label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <button
            onClick={() => setDate(toISO(new Date()))}
            className="rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 text-sm font-semibold px-3 py-2"
          >
            Today
          </button>
        </div>
      </div>

      {/* Summary strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <SummaryStat label="On the clock" value={String(totals.onClock)} accent="text-emerald-600 bg-emerald-50" />
        <SummaryStat label="Worked today" value={`${totals.worked} / ${tiles.length}`} accent="text-sky-600 bg-sky-50" />
        <SummaryStat label="Total hours" value={fmtHours(totals.hours)} accent="text-amber-600 bg-amber-50" />
        <SummaryStat label="Total pay (est.)" value={fmtCurrency(totals.pay)} accent="text-violet-600 bg-violet-50" />
      </div>

      {/* Tiles */}
      {loading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="w-6 h-6 animate-spin text-gray-400" />
        </div>
      ) : error ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-center">
          <AlertTriangle className="w-5 h-5 text-red-500 mx-auto mb-2" />
          <p className="text-sm text-red-700">{error}</p>
          <button
            onClick={() => fetchTiles(date)}
            className="mt-3 rounded-lg bg-red-600 text-white px-4 py-1.5 text-xs font-medium hover:bg-red-700"
          >
            Retry
          </button>
        </div>
      ) : tiles.length === 0 ? (
        <div className="rounded-xl border border-gray-200 bg-white p-12 text-center text-sm text-gray-500">
          No employees to show.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
          {tiles.map((t) => (
            <EmployeeTile
              key={t.employee_id}
              t={t}
              acting={actingId === t.entry_id}
              onApprove={() => handleApprove(t, true)}
              onUnapprove={() => handleApprove(t, false)}
              onEdit={() => setEditing(t)}
            />
          ))}
        </div>
      )}

      {editing && (
        <EditPunchModal
          tile={editing}
          date={date}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            fetchTiles(date);
          }}
        />
      )}
    </div>
  );
}

function SummaryStat({ label, value, accent }: { label: string; value: string; accent: string }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
      <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500">{label}</p>
      <p className={cn('text-xl font-bold tabular-nums mt-1.5 px-1.5 py-0.5 rounded-md inline-block', accent)}>{value}</p>
    </div>
  );
}

function StatusBadge({ t }: { t: TodayTile }) {
  if (t.is_on_break) {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700 ring-1 ring-amber-200">
        <Utensils className="w-2.5 h-2.5" />
        On lunch
      </span>
    );
  }
  if (t.is_on_clock) {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-700 ring-1 ring-emerald-200">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
        On clock
      </span>
    );
  }
  if (t.last_clock_out) {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600 ring-1 ring-slate-200">
        Clocked out
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-gray-50 text-gray-400 ring-1 ring-gray-200">
      No punches
    </span>
  );
}

function EmployeeTile({
  t, acting, onApprove, onUnapprove, onEdit,
}: {
  t: TodayTile;
  acting: boolean;
  onApprove: () => void;
  onUnapprove: () => void;
  onEdit: () => void;
}) {
  const initials = `${t.first_name?.[0] ?? ''}${t.last_name?.[0] ?? ''}`.toUpperCase();
  const noActivity = !t.first_clock_in && !t.is_on_clock;
  const isApproved = !!t.admin_approved_at;
  // Can only approve once the day is closed (employee clocked out) and a
  // timesheet entry exists. We don't approve days that are still open.
  const canApprove = !!t.entry_id && !t.is_on_clock && !t.is_on_break;

  return (
    <div
      className={cn(
        'group relative rounded-2xl border bg-white p-4 shadow-sm transition-shadow hover:shadow-md',
        t.is_on_clock ? 'border-emerald-200 ring-1 ring-emerald-100' : 'border-gray-200',
        noActivity && 'opacity-70',
      )}
    >
      {/* Edit button — top-right, faint until hover */}
      <button
        onClick={onEdit}
        title="Edit punches"
        className="absolute top-2 right-2 p-1.5 rounded-md text-gray-300 hover:text-teal-600 hover:bg-teal-50 opacity-0 group-hover:opacity-100 transition-opacity focus:opacity-100 focus:outline-none focus:ring-2 focus:ring-teal-300"
      >
        <Pencil className="w-3.5 h-3.5" />
      </button>

      {/* Header */}
      <div className="flex items-start justify-between gap-2 pr-7">
        <div className="flex items-center gap-3 min-w-0">
          <div className="relative">
            <div className="w-10 h-10 rounded-full bg-gradient-to-br from-gray-100 to-gray-200 flex items-center justify-center text-[12px] font-bold text-gray-600">
              {initials || '—'}
            </div>
            {t.is_on_clock && !t.is_on_break && (
              <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-500 ring-2 ring-white" />
            )}
            {t.is_on_break && (
              <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-amber-400 ring-2 ring-white" />
            )}
          </div>
          <div className="min-w-0">
            <p className="font-semibold text-gray-900 truncate text-[14px] leading-tight">
              {t.first_name} {t.last_name}
            </p>
            <p className="text-[11px] text-gray-400 truncate">
              {t.department_name || '—'} · #{t.employee_number}
            </p>
          </div>
        </div>
        <StatusBadge t={t} />
      </div>

      {/* Punch grid */}
      <div className="grid grid-cols-2 gap-x-3 gap-y-2 mt-4">
        <PunchRow icon={LogIn} label="Clock in" value={fmtTime(t.first_clock_in)} tone="text-emerald-600" />
        <PunchRow icon={Coffee} label="Out for lunch" value={fmtTime(t.lunch_start)} tone="text-amber-600" />
        <PunchRow icon={LogOut} label="Clock out" value={t.is_on_clock ? '—' : fmtTime(t.last_clock_out)} tone="text-rose-600" />
        <PunchRow icon={Coffee} label="Back from lunch" value={fmtTime(t.lunch_end)} tone="text-amber-600" />
      </div>

      {/* Footer: hours + pay */}
      <div className="flex items-end justify-between mt-4 pt-3 border-t border-gray-100">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">Hours</p>
          <p className="text-lg font-bold text-gray-900 tabular-nums leading-none mt-0.5">{fmtHours(t.work_hours)}</p>
          {t.break_hours > 0 && (
            <p className="text-[10px] text-gray-400 mt-0.5 tabular-nums">{fmtHours(t.break_hours)} lunch</p>
          )}
        </div>
        <div className="text-right">
          <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">Est. pay</p>
          <p className="text-lg font-bold text-gray-900 tabular-nums leading-none mt-0.5">
            {t.pay_type === 'hourly' ? fmtCurrency(t.estimated_pay) : '—'}
          </p>
          {t.pay_type !== 'hourly' && (
            <p className="text-[10px] text-gray-400 mt-0.5 capitalize">{t.pay_type}</p>
          )}
        </div>
      </div>

      {/* Approval row */}
      {canApprove && (
        <div className="mt-3 pt-3 border-t border-gray-100">
          {isApproved ? (
            <button
              onClick={onUnapprove}
              disabled={acting}
              className="w-full inline-flex items-center justify-center gap-1.5 text-[12px] font-semibold px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 hover:bg-emerald-100 disabled:opacity-60"
            >
              {acting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              Approved
              <Undo2 className="w-3 h-3 ml-auto opacity-50" />
            </button>
          ) : (
            <button
              onClick={onApprove}
              disabled={acting}
              className="w-full inline-flex items-center justify-center gap-1.5 text-[12px] font-semibold px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white shadow-sm disabled:opacity-60"
            >
              {acting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              Approve hours
            </button>
          )}
          {t.employee_approved_at && (
            <p className="text-[10px] text-gray-400 mt-1.5 text-center">Employee approved {fmtTime(t.employee_approved_at)}</p>
          )}
        </div>
      )}
    </div>
  );
}

function PunchRow({
  icon: Icon, label, value, tone,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  tone: string;
}) {
  return (
    <div className="flex items-center gap-2 min-w-0">
      <Icon className={cn('w-3.5 h-3.5 flex-shrink-0', tone)} />
      <div className="min-w-0">
        <p className="text-[10px] font-medium uppercase tracking-wider text-gray-400 leading-tight">{label}</p>
        <p className="text-[13px] font-semibold text-gray-800 tabular-nums leading-tight">{value}</p>
      </div>
    </div>
  );
}

function EditPunchModal({
  tile, date, onClose, onSaved,
}: {
  tile: TodayTile;
  date: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const initialIn = toEtHHmm(tile.first_clock_in);
  const initialLunchStart = toEtHHmm(tile.lunch_start);
  const initialLunchEnd = toEtHHmm(tile.lunch_end);
  const initialOut = toEtHHmm(tile.last_clock_out);

  const [clockIn, setClockIn] = useState(initialIn);
  const [lunchStart, setLunchStart] = useState(initialLunchStart);
  const [lunchEnd, setLunchEnd] = useState(initialLunchEnd);
  const [clockOut, setClockOut] = useState(initialOut);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Close on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const calls: Promise<Response>[] = [];
      const post = (event_type: string, value: string) => {
        calls.push(
          fetch('/api/workforce/daily-timesheet', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'edit_punch',
              employee_id: tile.employee_id,
              entry_date: date,
              event_type,
              event_time_hhmm: value,
              reason: reason || undefined,
            }),
          }),
        );
      };
      if (clockIn && clockIn !== initialIn) post('clock_in', clockIn);
      if (lunchStart && lunchStart !== initialLunchStart) post('break_start', lunchStart);
      if (lunchEnd && lunchEnd !== initialLunchEnd) post('break_end', lunchEnd);
      if (clockOut && clockOut !== initialOut) post('clock_out', clockOut);

      if (calls.length === 0) {
        onClose();
        return;
      }

      const results = await Promise.all(calls);
      for (const r of results) {
        if (!r.ok) {
          const j = await r.json().catch(() => ({}));
          throw new Error(j.error || `Failed to save (HTTP ${r.status})`);
        }
      }
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white rounded-2xl shadow-2xl ring-1 ring-gray-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200">
          <div>
            <h2 className="text-base font-bold text-gray-900">Edit punches</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              {tile.first_name} {tile.last_name} · {fmtDateLabel(date)}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="px-5 py-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field
              label="Clock in"
              icon={<LogIn className="w-3.5 h-3.5 text-emerald-600" />}
              value={clockIn}
              onChange={setClockIn}
            />
            <Field
              label="Clock out"
              icon={<LogOut className="w-3.5 h-3.5 text-rose-600" />}
              value={clockOut}
              onChange={setClockOut}
            />
            <Field
              label="Out for lunch"
              icon={<Coffee className="w-3.5 h-3.5 text-amber-600" />}
              value={lunchStart}
              onChange={setLunchStart}
            />
            <Field
              label="Back from lunch"
              icon={<Utensils className="w-3.5 h-3.5 text-amber-600" />}
              value={lunchEnd}
              onChange={setLunchEnd}
            />
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">
              Reason (optional)
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. forgot to clock out"
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>

          <p className="text-[11px] text-gray-500">
            Leave a field empty to skip it. Setting a time creates or updates the matching punch.
          </p>

          {error && (
            <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-gray-200 bg-gray-50">
          <button
            onClick={onClose}
            disabled={saving}
            className="px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-200 rounded-lg disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            onClick={save}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg disabled:opacity-60"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
            Save changes
          </button>
        </div>
      </div>
    </div>
  );
}

function Field({
  label, icon, value, onChange,
}: {
  label: string;
  icon: React.ReactNode;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div>
      <label className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">
        {icon}
        {label}
      </label>
      <input
        type="time"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-500"
      />
    </div>
  );
}
