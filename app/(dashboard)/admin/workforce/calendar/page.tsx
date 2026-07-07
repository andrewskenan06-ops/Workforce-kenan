'use client';

// Master company calendar — month view showing operating/retail hours,
// holidays/closures, who is scheduled per day grouped by position, and a
// coverage indicator vs. staffing-need targets.

import { useState, useEffect, useMemo, useCallback } from 'react';
import { ChevronLeft, ChevronRight, CalendarOff, AlertTriangle, CheckCircle2, Settings, X, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';

interface Schedule {
  id: number;
  employee_id: number;
  employee_first_name: string;
  employee_last_name: string;
  schedule_date: string;
  start_time: string;
  end_time: string;
  position_id: number | null;
  position_title: string | null;
  status: string;
}

interface TimeOff {
  id: number;
  employee_id: number;
  employee_first_name?: string;
  employee_last_name?: string;
  leave_type: string;
  start_date: string;
  end_date: string;
}

interface Closure {
  id: string;
  closure_date: string;
  label: string;
  closure_type: 'full_close' | 'early_close' | 'holiday_hours';
  alt_start_time: string | null;
  alt_end_time: string | null;
}

interface StaffingNeed {
  position_id: number;
  position_title: string;
  weekday: number;
  required_count: number;
}

interface BusinessHours {
  weekday_start: string;
  weekday_end: string;
  saturday_start: string;
  saturday_end: string;
}

interface Position {
  id: number;
  title: string;
}

const DAY_HEADERS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function fmt12h(hms: string): string {
  if (!hms) return '';
  const [hh, mm] = hms.split(':').map(Number);
  const ampm = hh < 12 ? 'a' : 'p';
  return `${hh % 12 || 12}:${String(mm).padStart(2, '0')}${ampm}`;
}

function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function MasterCalendarPage() {
  const [monthStart, setMonthStart] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [timeOff, setTimeOff] = useState<TimeOff[]>([]);
  const [closures, setClosures] = useState<Closure[]>([]);
  const [needs, setNeeds] = useState<StaffingNeed[]>([]);
  const [hours, setHours] = useState<BusinessHours | null>(null);
  const [positions, setPositions] = useState<Position[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingDate, setEditingDate] = useState<string | null>(null);
  const [viewingScheduleDate, setViewingScheduleDate] = useState<string | null>(null);
  const [showNeedsPanel, setShowNeedsPanel] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  const monthEnd = useMemo(
    () => new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 0),
    [monthStart],
  );

  useEffect(() => {
    const start = ymd(monthStart);
    const end = ymd(monthEnd);
    setLoading(true);
    fetch(`/api/workforce/calendar?start=${start}&end=${end}`)
      .then((r) => r.json())
      .then((d) => {
        setSchedules(d.schedules ?? []);
        setTimeOff(d.time_off ?? []);
        setClosures(d.closures ?? []);
        setNeeds(d.staffing_needs ?? []);
        setHours(d.business_hours ?? null);
        setPositions(d.positions ?? []);
      })
      .finally(() => setLoading(false));
  }, [monthStart, monthEnd, reloadKey]);

  // Index everything by date string for fast cell lookup.
  const byDate = useMemo(() => {
    const map = new Map<string, {
      shifts: Schedule[];
      pto: TimeOff[];
      closure: Closure | null;
    }>();
    schedules.forEach((s) => {
      const key = s.schedule_date.slice(0, 10);
      if (!map.has(key)) map.set(key, { shifts: [], pto: [], closure: null });
      map.get(key)!.shifts.push(s);
    });
    timeOff.forEach((t) => {
      // PTO can span multiple days — fan out across the range
      const start = new Date(t.start_date);
      const end = new Date(t.end_date);
      for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
        const key = ymd(d);
        if (!map.has(key)) map.set(key, { shifts: [], pto: [], closure: null });
        map.get(key)!.pto.push(t);
      }
    });
    closures.forEach((c) => {
      const key = c.closure_date.slice(0, 10);
      if (!map.has(key)) map.set(key, { shifts: [], pto: [], closure: null });
      map.get(key)!.closure = c;
    });
    return map;
  }, [schedules, timeOff, closures]);

  // Build the 6-row month grid starting on Sunday.
  const cells = useMemo(() => {
    const firstDow = monthStart.getDay();
    const gridStart = new Date(monthStart);
    gridStart.setDate(gridStart.getDate() - firstDow);
    const out: Date[] = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(gridStart);
      d.setDate(gridStart.getDate() + i);
      out.push(d);
    }
    return out;
  }, [monthStart]);

  const needByWeekdayPos = useMemo(() => {
    const m = new Map<string, number>();
    needs.forEach((n) => m.set(`${n.weekday}:${n.position_id}`, n.required_count));
    return m;
  }, [needs]);

  function coverageForDate(date: Date, shifts: Schedule[]): {
    state: 'green' | 'yellow' | 'red' | 'none';
    detail: string;
  } {
    const weekday = date.getDay();
    const positionCounts = new Map<number, number>();
    shifts.forEach((s) => {
      if (s.position_id == null) return;
      positionCounts.set(s.position_id, (positionCounts.get(s.position_id) ?? 0) + 1);
    });
    const required = needs.filter((n) => n.weekday === weekday && n.required_count > 0);
    if (required.length === 0) return { state: 'none', detail: '' };
    let short = 0;
    let met = 0;
    const lines: string[] = [];
    required.forEach((n) => {
      const have = positionCounts.get(n.position_id) ?? 0;
      lines.push(`${n.position_title}: ${have}/${n.required_count}`);
      if (have >= n.required_count) met++;
      else short++;
    });
    const state = short === 0 ? 'green' : met === 0 ? 'red' : 'yellow';
    return { state, detail: lines.join(', ') };
  }

  async function saveClosure(input: {
    closure_date: string;
    label: string;
    closure_type: Closure['closure_type'];
    alt_start_time?: string | null;
    alt_end_time?: string | null;
  }) {
    await fetch('/api/workforce/calendar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'upsert_closure', ...input }),
    });
    setEditingDate(null);
    reload();
  }

  async function removeClosure(date: string) {
    await fetch('/api/workforce/calendar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete_closure', closure_date: date }),
    });
    setEditingDate(null);
    reload();
  }

  async function setNeed(positionId: number, weekday: number, count: number) {
    await fetch('/api/workforce/calendar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'set_staffing_need',
        position_id: positionId,
        weekday,
        required_count: count,
      }),
    });
    reload();
  }

  function monthLabel(): string {
    return monthStart.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  }

  void hours;

  return (
    <div className="p-6 max-w-[1600px] mx-auto">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h1 className="text-2xl font-semibold">Master Calendar</h1>
          <div className="mt-1 inline-flex flex-wrap items-center gap-2 text-sm">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-sky-50 border border-sky-200 text-sky-900">
              <span className="font-semibold">Operations</span>
              <span className="tabular-nums">6:30a – 4:30p</span>
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-900">
              <span className="font-semibold">Open to public</span>
              <span className="tabular-nums">7:30a – 4:30p</span>
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setMonthStart(new Date(monthStart.getFullYear(), monthStart.getMonth() - 1, 1))}
            className="p-2 rounded hover:bg-slate-100"
            aria-label="Previous month"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="text-base font-medium min-w-[160px] text-center">{monthLabel()}</div>
          <button
            onClick={() => setMonthStart(new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 1))}
            className="p-2 rounded hover:bg-slate-100"
            aria-label="Next month"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <button
            onClick={() => setMonthStart(new Date(new Date().getFullYear(), new Date().getMonth(), 1))}
            className="ml-2 px-3 py-1.5 text-sm rounded border border-slate-300 hover:bg-slate-50"
          >
            Today
          </button>
          <button
            onClick={() => setShowNeedsPanel(true)}
            className="px-3 py-1.5 text-sm rounded border border-slate-300 hover:bg-slate-50 flex items-center gap-1"
          >
            <Settings className="w-3.5 h-3.5" /> Staffing needs
          </button>
        </div>
      </div>

      <div className="flex items-center gap-4 mb-3 text-xs text-slate-600">
        <span className="flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> Covered</span>
        <span className="flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5 text-amber-500" /> Partial</span>
        <span className="flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5 text-rose-600" /> Short</span>
        <span className="flex items-center gap-1"><CalendarOff className="w-3.5 h-3.5 text-slate-500" /> Closure</span>
      </div>

      <div className="grid grid-cols-7 border-l border-t border-slate-200 bg-white rounded overflow-hidden">
        {DAY_HEADERS.map((h) => (
          <div key={h} className="px-2 py-1.5 text-xs font-medium text-slate-500 bg-slate-50 border-r border-b border-slate-200">
            {h}
          </div>
        ))}
        {cells.map((d, i) => {
          const inMonth = d.getMonth() === monthStart.getMonth();
          const key = ymd(d);
          const data = byDate.get(key);
          const shifts = data?.shifts ?? [];
          const pto = data?.pto ?? [];
          const closure = data?.closure ?? null;
          const isSunday = d.getDay() === 0;
          const isClosed = closure?.closure_type === 'full_close' || isSunday;
          const cov = coverageForDate(d, shifts);

          // Group shifts by position for compact display
          const byPos = new Map<string, Schedule[]>();
          shifts.forEach((s) => {
            const k = s.position_title ?? 'Unassigned';
            if (!byPos.has(k)) byPos.set(k, []);
            byPos.get(k)!.push(s);
          });

          return (
            <div
              key={i}
              onClick={() => inMonth && setEditingDate(key)}
              className={cn(
                'min-h-[120px] p-1.5 border-r border-b border-slate-200 text-xs cursor-pointer hover:bg-sky-50/50',
                !inMonth && 'bg-slate-50/60 text-slate-400 cursor-default hover:bg-slate-50/60',
                isClosed && inMonth && 'bg-slate-100',
              )}
            >
              <div className="flex items-center justify-between mb-1">
                <span className={cn('font-medium', inMonth ? 'text-slate-700' : 'text-slate-400')}>
                  {d.getDate()}
                </span>
                <div className="flex items-center gap-1">
                  {closure && (
                    <span title={closure.label} className="flex items-center gap-0.5 text-slate-500">
                      <CalendarOff className="w-3 h-3" />
                    </span>
                  )}
                  {!isClosed && cov.state === 'green' && (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" aria-label={cov.detail} />
                  )}
                  {!isClosed && cov.state === 'yellow' && (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-500" aria-label={cov.detail} />
                  )}
                  {!isClosed && cov.state === 'red' && (
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-600" aria-label={cov.detail} />
                  )}
                </div>
              </div>

              {closure && (
                <div className="text-[10px] font-medium text-slate-600 mb-1 truncate" title={closure.label}>
                  {closure.label}
                  {closure.closure_type === 'early_close' && closure.alt_end_time && (
                    <> · close {fmt12h(closure.alt_end_time)}</>
                  )}
                </div>
              )}

              {!isClosed && shifts.length > 0 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setViewingScheduleDate(key);
                  }}
                  className="text-[11px] font-medium text-sky-700 hover:text-sky-900 hover:underline"
                >
                  Schedule ({shifts.length})
                </button>
              )}

              {pto.length > 0 && (
                <div className="mt-1 text-[10px] text-violet-700 truncate" title={pto.map((p) => `${p.employee_first_name ?? ''} ${p.employee_last_name ?? ''} (${p.leave_type})`).join('\n')}>
                  PTO: {pto.length}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {loading && <div className="text-sm text-slate-500 mt-3">Loading…</div>}

      {editingDate && (
        <ClosureEditor
          date={editingDate}
          existing={closures.find((c) => c.closure_date.slice(0, 10) === editingDate) ?? null}
          onClose={() => setEditingDate(null)}
          onSave={saveClosure}
          onDelete={removeClosure}
        />
      )}

      {viewingScheduleDate && (
        <DayScheduleModal
          date={viewingScheduleDate}
          shifts={(byDate.get(viewingScheduleDate)?.shifts ?? []).slice().sort((a, b) => a.start_time.localeCompare(b.start_time))}
          pto={byDate.get(viewingScheduleDate)?.pto ?? []}
          onClose={() => setViewingScheduleDate(null)}
        />
      )}

      {showNeedsPanel && (
        <StaffingNeedsPanel
          positions={positions}
          needs={needs}
          onClose={() => setShowNeedsPanel(false)}
          onSet={setNeed}
        />
      )}
    </div>
  );
}

// ── Day schedule modal ─────────────────────────────────────────────

function DayScheduleModal({
  date,
  shifts,
  pto,
  onClose,
}: {
  date: string;
  shifts: Schedule[];
  pto: TimeOff[];
  onClose: () => void;
}) {
  const byPos = new Map<string, Schedule[]>();
  shifts.forEach((s) => {
    const k = s.position_title ?? 'Unassigned';
    if (!byPos.has(k)) byPos.set(k, []);
    byPos.get(k)!.push(s);
  });

  const heading = new Date(date + 'T00:00:00').toLocaleDateString('en-US', {
    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
  });

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50" onClick={onClose}>
      <div className="bg-white rounded-lg shadow-xl w-full max-w-lg p-5 max-h-[80vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-lg font-semibold">Schedule</h2>
            <p className="text-xs text-slate-500">{heading}</p>
          </div>
          <button onClick={onClose} className="p-1 hover:bg-slate-100 rounded"><X className="w-4 h-4" /></button>
        </div>

        {shifts.length === 0 ? (
          <p className="text-sm text-slate-500">No shifts scheduled.</p>
        ) : (
          <div className="space-y-3">
            {[...byPos.entries()].map(([pos, list]) => (
              <div key={pos}>
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1">
                  {pos} <span className="text-slate-400">({list.length})</span>
                </div>
                <ul className="text-sm divide-y divide-slate-100 border border-slate-200 rounded">
                  {list.map((s) => (
                    <li key={s.id} className="flex items-center justify-between px-3 py-1.5">
                      <span>{s.employee_first_name} {s.employee_last_name}</span>
                      <span className="text-xs tabular-nums text-slate-500">
                        {fmt12h(s.start_time)} – {fmt12h(s.end_time)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}

        {pto.length > 0 && (
          <div className="mt-4">
            <div className="text-xs font-semibold uppercase tracking-wide text-violet-700 mb-1">PTO</div>
            <ul className="text-sm border border-violet-200 rounded divide-y divide-violet-100">
              {pto.map((p) => (
                <li key={p.id} className="px-3 py-1.5 flex items-center justify-between">
                  <span>{p.employee_first_name ?? ''} {p.employee_last_name ?? ''}</span>
                  <span className="text-xs text-violet-700">{p.leave_type}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Closure editor modal ────────────────────────────────────────────

function ClosureEditor({
  date,
  existing,
  onClose,
  onSave,
  onDelete,
}: {
  date: string;
  existing: Closure | null;
  onClose: () => void;
  onSave: (input: {
    closure_date: string;
    label: string;
    closure_type: Closure['closure_type'];
    alt_start_time?: string | null;
    alt_end_time?: string | null;
  }) => Promise<void>;
  onDelete: (date: string) => Promise<void>;
}) {
  const [label, setLabel] = useState(existing?.label ?? '');
  const [type, setType] = useState<Closure['closure_type']>(existing?.closure_type ?? 'full_close');
  const [altStart, setAltStart] = useState(existing?.alt_start_time?.slice(0, 5) ?? '');
  const [altEnd, setAltEnd] = useState(existing?.alt_end_time?.slice(0, 5) ?? '');

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50" onClick={onClose}>
      <div className="bg-white rounded-lg shadow-xl w-full max-w-md p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold">Closure / Holiday — {date}</h2>
          <button onClick={onClose} className="p-1 hover:bg-slate-100 rounded"><X className="w-4 h-4" /></button>
        </div>

        <label className="block text-sm font-medium text-slate-700 mb-1">Label</label>
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="e.g. Thanksgiving, Inventory day"
          className="w-full border border-slate-300 rounded px-2 py-1.5 text-sm mb-3"
        />

        <label className="block text-sm font-medium text-slate-700 mb-1">Type</label>
        <select
          value={type}
          onChange={(e) => setType(e.target.value as Closure['closure_type'])}
          className="w-full border border-slate-300 rounded px-2 py-1.5 text-sm mb-3"
        >
          <option value="full_close">Full close (no operations)</option>
          <option value="early_close">Early close (normal open, early end)</option>
          <option value="holiday_hours">Holiday hours (alt open + close)</option>
        </select>

        {type !== 'full_close' && (
          <div className="grid grid-cols-2 gap-3 mb-3">
            {type === 'holiday_hours' && (
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Open</label>
                <input
                  type="time"
                  value={altStart}
                  onChange={(e) => setAltStart(e.target.value)}
                  className="w-full border border-slate-300 rounded px-2 py-1.5 text-sm"
                />
              </div>
            )}
            <div className={type === 'early_close' ? 'col-span-2' : ''}>
              <label className="block text-sm font-medium text-slate-700 mb-1">Close</label>
              <input
                type="time"
                value={altEnd}
                onChange={(e) => setAltEnd(e.target.value)}
                className="w-full border border-slate-300 rounded px-2 py-1.5 text-sm"
              />
            </div>
          </div>
        )}

        <div className="flex items-center justify-between mt-4">
          {existing ? (
            <button
              onClick={() => onDelete(date)}
              className="text-sm text-rose-600 hover:text-rose-700 flex items-center gap-1"
            >
              <Trash2 className="w-3.5 h-3.5" /> Remove
            </button>
          ) : <span />}
          <div className="flex gap-2">
            <button onClick={onClose} className="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50">Cancel</button>
            <button
              disabled={!label.trim()}
              onClick={() => onSave({
                closure_date: date,
                label: label.trim(),
                closure_type: type,
                alt_start_time: type === 'holiday_hours' ? (altStart || null) : null,
                alt_end_time: type !== 'full_close' ? (altEnd || null) : null,
              })}
              className="px-3 py-1.5 text-sm bg-slate-900 text-white rounded hover:bg-slate-800 disabled:opacity-40"
            >
              Save
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Staffing needs panel ────────────────────────────────────────────
// Matrix of position × weekday (Sun–Sat). Each cell is a number input.
// 0 (or blank) deletes the row.

function StaffingNeedsPanel({
  positions,
  needs,
  onClose,
  onSet,
}: {
  positions: Position[];
  needs: StaffingNeed[];
  onClose: () => void;
  onSet: (positionId: number, weekday: number, count: number) => Promise<void>;
}) {
  const get = (pid: number, wd: number) =>
    needs.find((n) => n.position_id === pid && n.weekday === wd)?.required_count ?? 0;

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50" onClick={onClose}>
      <div className="bg-white rounded-lg shadow-xl w-full max-w-3xl p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-lg font-semibold">Staffing needs</h2>
            <p className="text-xs text-slate-500">Required headcount per position, per weekday. Leave blank or 0 for no requirement.</p>
          </div>
          <button onClick={onClose} className="p-1 hover:bg-slate-100 rounded"><X className="w-4 h-4" /></button>
        </div>

        {positions.length === 0 ? (
          <p className="text-sm text-slate-500 py-6 text-center">No positions defined. Add positions under Workforce → Configuration first.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-slate-500 border-b border-slate-200">
                <th className="text-left py-1.5 pr-3 font-medium">Position</th>
                {DAY_HEADERS.map((h) => (
                  <th key={h} className="text-center py-1.5 font-medium w-14">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {positions.map((p) => (
                <tr key={p.id} className="border-b border-slate-100">
                  <td className="py-1.5 pr-3">{p.title}</td>
                  {[0, 1, 2, 3, 4, 5, 6].map((wd) => (
                    <td key={wd} className="py-1.5 text-center">
                      <input
                        type="number"
                        min={0}
                        defaultValue={get(p.id, wd)}
                        onBlur={(e) => {
                          const v = Math.max(0, parseInt(e.target.value || '0', 10));
                          if (v !== get(p.id, wd)) onSet(p.id, wd, v);
                        }}
                        className="w-12 text-center border border-slate-200 rounded px-1 py-0.5 text-sm"
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
