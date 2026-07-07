'use client';

import { useState, useEffect, useMemo } from 'react';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Plus,
  Send,
  Loader2,
  Clock,
  MapPin,
  Users,
  X,
  Sparkles,
  AlertTriangle,
  CheckCircle2,
  Pencil,
  Trash2,
  CalendarOff,
  Settings,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatDateSafe } from '@/lib/dates';

interface Schedule {
  id: number;
  employee_id: number;
  employee_first_name: string;
  employee_last_name: string;
  schedule_date: string;
  start_time: string;
  end_time: string;
  break_minutes: number;
  location_name: string | null;
  position_title: string | null;
  status: string;
  confirmed_by_emp: boolean;
  payroll_item_id: number | null;
  payroll_item_name: string | null;
}

interface PayrollItem {
  internal_id: number;
  name: string;
  is_overtime: boolean;
}

interface Employee {
  id: number;
  employee_number: string;
  first_name: string;
  last_name: string;
  department_id: number | null;
  default_start_time: string | null;
  default_end_time: string | null;
}

interface Department {
  id: number;
  name: string;
  employee_count: number;
}

interface BusinessHours {
  weekday_start: string;     // HH:MM:SS
  weekday_end: string;
  saturday_start: string;
  saturday_end: string;
}

// HH:MM:SS → HH:MM for <input type="time">
const hm = (hms: string) => hms.slice(0, 5);

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function fmt12h(hms: string): string {
  const [hh, mm] = hms.split(':').map(Number);
  const ampm = hh < 12 ? 'a' : 'p';
  const h12 = hh % 12 || 12;
  return `${h12}:${String(mm).padStart(2, '0')}${ampm}`;
}

export default function ScheduleBuilderPage() {
  const [weekStart, setWeekStart] = useState(getMonday());
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  // Approved PTO that overlaps the visible week. Replaces the shift tile in
  // the grid on covered days.
  const [timeOff, setTimeOff] = useState<Array<{
    id: number; employee_id: number; leave_type: string;
    start_date: string; end_date: string;
  }>>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddForm, setShowAddForm] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [copying, setCopying] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [autoFilling, setAutoFilling] = useState(false);
  const [confirmingEmpId, setConfirmingEmpId] = useState<number | null>(null);
  const [confirmingWeek, setConfirmingWeek] = useState(false);
  const [deptFilter, setDeptFilter] = useState<'all' | 'unassigned' | number>('all');

  // SMS-notification filter (gear in the header). Controls who actually
  // gets a text on publish/update/cancel — null = all days/depts (current
  // historical default). The modal loads + saves these via /api/workforce
  // /schedule-sms-settings.
  const [smsSettingsOpen, setSmsSettingsOpen] = useState(false);
  const [smsSettings, setSmsSettings] = useState<{
    daysOfWeek: number[] | null;
    departmentIds: number[] | null;
    employeeIds: number[] | null;
    onPublish: boolean;
    onUpdate: boolean;
    onCancel: boolean;
  }>({ daysOfWeek: null, departmentIds: null, employeeIds: null, onPublish: true, onUpdate: true, onCancel: true });
  const [smsEmpSearch, setSmsEmpSearch] = useState('');
  const [smsSettingsSaving, setSmsSettingsSaving] = useState(false);

  useEffect(() => {
    fetch('/api/workforce/schedule-sms-settings')
      .then((r) => r.ok ? r.json() : null)
      .then((d) => { if (d?.settings) setSmsSettings(d.settings); })
      .catch(() => {});
  }, []);

  async function saveSmsSettings() {
    setSmsSettingsSaving(true);
    try {
      const res = await fetch('/api/workforce/schedule-sms-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(smsSettings),
      });
      if (res.ok) {
        const d = await res.json();
        if (d.settings) setSmsSettings(d.settings);
        setSmsSettingsOpen(false);
      }
    } finally {
      setSmsSettingsSaving(false);
    }
  }

  // Bulk-edit-employee modal state. Opens with the pencil next to a name —
  // lets the admin retime / delete several of that employee's shifts at
  // once (e.g. change Mon–Fri from 7-4 to 8-5 in one go).
  // NetSuite payroll items (regular only — OT is auto-derived from the
  // employee's default at push time). Backs the dropdown on Add Shift and
  // the Payroll Item column in the edit-employee modal.
  const [payrollItems, setPayrollItems] = useState<PayrollItem[]>([]);

  type EditRow = {
    id: number;
    schedule_date: string;
    start_time: string; // HH:MM
    end_time: string;   // HH:MM
    break_minutes: string;
    payroll_item_id: number | null;
    selected: boolean;
    confirmed_by_emp: boolean;
    isNew?: boolean;
  };
  const [editEmp, setEditEmp] = useState<{ id: number; name: string } | null>(null);
  const [editRows, setEditRows] = useState<EditRow[]>([]);
  const [bulkStart, setBulkStart] = useState('');
  const [bulkEnd, setBulkEnd] = useState('');
  const [bulkBreak, setBulkBreak] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState('');
  // Per-employee default shift times, surfaced inside the pencil/edit modal
  // so the admin can set them without leaving the schedule view. Persist to
  // workforce_employees via PUT /api/workforce/employees.
  const [editEmpDefStart, setEditEmpDefStart] = useState('');
  const [editEmpDefEnd, setEditEmpDefEnd] = useState('');
  const [editEmpDefSaving, setEditEmpDefSaving] = useState(false);
  const [editEmpDefSaved, setEditEmpDefSaved] = useState(false);

  function openEditEmployee(empId: number, empName: string) {
    const empShifts = schedules
      .filter((s) => s.employee_id === empId && s.status !== 'cancelled')
      .map((s) => ({
        id: s.id,
        schedule_date: String(s.schedule_date).slice(0, 10),
        start_time: s.start_time.slice(0, 5),
        end_time: s.end_time.slice(0, 5),
        break_minutes: String(s.break_minutes ?? 0),
        payroll_item_id: s.payroll_item_id ?? null,
        selected: true,
        confirmed_by_emp: s.confirmed_by_emp,
      }))
      .sort((a, b) => a.schedule_date.localeCompare(b.schedule_date));
    setEditEmp({ id: empId, name: empName });
    setEditRows(empShifts);
    setBulkStart('');
    setBulkEnd('');
    setBulkBreak('');
    setEditError('');
    const emp = employees.find((e) => e.id === empId);
    setEditEmpDefStart(emp?.default_start_time ? hm(emp.default_start_time) : '');
    setEditEmpDefEnd(emp?.default_end_time ? hm(emp.default_end_time) : '');
    setEditEmpDefSaved(false);
  }

  async function saveEmployeeDefaults() {
    if (!editEmp) return;
    // Both blank → clear; both set → save; one set → reject.
    const startEmpty = !editEmpDefStart;
    const endEmpty = !editEmpDefEnd;
    if (startEmpty !== endEmpty) {
      setEditError('Set both default start and end, or clear both.');
      return;
    }
    setEditError('');
    setEditEmpDefSaving(true);
    try {
      const res = await fetch('/api/workforce/employees', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editEmp.id,
          default_start_time: startEmpty ? null : `${editEmpDefStart}:00`,
          default_end_time: endEmpty ? null : `${editEmpDefEnd}:00`,
        }),
      });
      if (!res.ok) {
        setEditError('Could not save default times');
        return;
      }
      const d = await res.json();
      const updated = d.employee;
      if (updated) {
        setEmployees((prev) => prev.map((e) => e.id === updated.id ? {
          ...e,
          default_start_time: updated.default_start_time,
          default_end_time: updated.default_end_time,
        } : e));
      }
      // Propagate to existing future Mon–Fri shifts so the whole
      // calendar reflects the new window, not just shifts created from
      // here on. Only runs when both defaults are set.
      if (!startEmpty && !endEmpty) {
        const fwd = await fetch('/api/workforce/schedules', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'apply_default_times_forward',
            employee_id: editEmp.id,
            start_time: `${editEmpDefStart}:00`,
            end_time: `${editEmpDefEnd}:00`,
          }),
        });
        if (fwd.ok) {
          await reloadWeek();
          // Reload this employee's rows in the modal so they match.
          const refreshed = (await (await fetch(
            `/api/workforce/schedules?view=admin&start=${weekStart}&end=${weekEnd}`,
          )).json()).schedules ?? [];
          const empShifts = refreshed
            .filter((s: Schedule) => s.employee_id === editEmp.id && s.status !== 'cancelled')
            .map((s: Schedule) => ({
              id: s.id,
              schedule_date: String(s.schedule_date).slice(0, 10),
              start_time: s.start_time.slice(0, 5),
              end_time: s.end_time.slice(0, 5),
              break_minutes: String(s.break_minutes ?? 0),
              payroll_item_id: s.payroll_item_id ?? null,
              selected: true,
              confirmed_by_emp: s.confirmed_by_emp,
            }))
            .sort((a: { schedule_date: string }, b: { schedule_date: string }) =>
              a.schedule_date.localeCompare(b.schedule_date),
            );
          setEditRows(empShifts);
        }
      }
      setEditEmpDefSaved(true);
      setTimeout(() => setEditEmpDefSaved(false), 1500);
    } finally {
      setEditEmpDefSaving(false);
    }
  }

  function applyBulkToSelected() {
    setEditRows((prev) => prev.map((r) => r.selected ? {
      ...r,
      start_time: bulkStart || r.start_time,
      end_time: bulkEnd || r.end_time,
      break_minutes: bulkBreak !== '' ? bulkBreak : r.break_minutes,
    } : r));
  }

  async function reloadWeek() {
    const r = await fetch(`/api/workforce/schedules?view=admin&start=${weekStart}&end=${weekEnd}`);
    const d = await r.json();
    setSchedules(d.schedules ?? []);
    setTimeOff(d.time_off ?? []);
  }

  async function handleSaveEditEmployee() {
    if (!editEmp) return;
    for (const r of editRows) {
      if (r.selected && r.end_time <= r.start_time) {
        setEditError(`End must be after start for ${formatShortDate(r.schedule_date)}`);
        return;
      }
    }
    setEditError('');
    setEditSaving(true);
    try {
      const selected = editRows.filter((r) => r.selected);
      const newRows = selected.filter((r) => r.isNew);
      const existingRows = selected.filter((r) => !r.isNew);
      const requests: Promise<Response>[] = existingRows.map((r) =>
        fetch('/api/workforce/schedules', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'update',
            schedule_id: r.id,
            schedule_date: r.schedule_date,
            start_time: r.start_time,
            end_time: r.end_time,
            break_minutes: parseInt(r.break_minutes) || 0,
            payroll_item_id: r.payroll_item_id,
          }),
        }),
      );
      if (newRows.length > 0) {
        requests.push(fetch('/api/workforce/schedules', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'bulk_create',
            auto_publish: true,
            entries: newRows.map((r) => ({
              employee_id: editEmp.id,
              schedule_date: r.schedule_date,
              start_time: r.start_time,
              end_time: r.end_time,
              break_minutes: parseInt(r.break_minutes) || 0,
              payroll_item_id: r.payroll_item_id,
            })),
          }),
        }));
      }
      const results = await Promise.all(requests);
      if (results.some((res) => !res.ok)) {
        setEditError('One or more shifts failed to save');
        setEditSaving(false);
        return;
      }
      await reloadWeek();
      setEditEmp(null);
    } catch {
      setEditError('Network error');
    }
    setEditSaving(false);
  }

  // Inline single-shift delete from the grid (hover-trash on a shift tile).
  // Bulk delete lives behind the pencil → edit-employee modal.
  const [deletingShiftId, setDeletingShiftId] = useState<number | null>(null);
  async function handleDeleteShiftInline(shiftId: number) {
    if (!confirm('Delete this shift?')) return;
    setDeletingShiftId(shiftId);
    try {
      const res = await fetch('/api/workforce/schedules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancel', schedule_id: shiftId }),
      });
      if (res.ok) await reloadWeek();
    } finally {
      setDeletingShiftId(null);
    }
  }

  async function handleDeleteRow(rowId: number) {
    const row = editRows.find((r) => r.id === rowId);
    if (row?.isNew) {
      setEditRows((prev) => prev.filter((r) => r.id !== rowId));
      return;
    }
    if (!confirm('Delete this shift?')) return;
    const res = await fetch('/api/workforce/schedules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'cancel', schedule_id: rowId }),
    });
    if (res.ok) {
      setEditRows((prev) => prev.filter((r) => r.id !== rowId));
      await reloadWeek();
    }
  }
  const [businessHours, setBusinessHours] = useState<BusinessHours | null>(null);

  // Multi-select date picker state — admin can click day-column headers
  // (Ctrl/Cmd to toggle, Shift to range-select). The +Add Shift modal then
  // creates one shift per selected date.
  const [selectedDates, setSelectedDates] = useState<Set<string>>(new Set());
  const [lastClickedDate, setLastClickedDate] = useState<string | null>(null);

  // Form state. Date range/day-of-week is only used when no dates are
  // pre-selected (fallback for the "I want a range across weeks" case).
  // Employees are now multi-select (Set of ids) so an admin can schedule
  // an entire group at once.
  const [formEmployeeIds, setFormEmployeeIds] = useState<Set<number>>(new Set());
  const [empSearch, setEmpSearch] = useState('');
  const [lastClickedEmpId, setLastClickedEmpId] = useState<number | null>(null);
  const [formStartDate, setFormStartDate] = useState('');
  const [formEndDate, setFormEndDate] = useState('');
  const [formDays, setFormDays] = useState<Set<number>>(new Set([1, 2, 3, 4, 5])); // Mon–Fri default
  const [formStart, setFormStart] = useState('07:00');
  const [formEnd, setFormEnd] = useState('16:00');
  const [formBreak, setFormBreak] = useState('30');
  const [formAutoPublish, setFormAutoPublish] = useState(true);
  // NetSuite payroll item for the new shift(s). null = use employee default.
  const [formPayrollItemId, setFormPayrollItemId] = useState<number | null>(null);
  const [formError, setFormError] = useState('');
  const [adding, setAdding] = useState(false);

  // Pre-flight conflict state. When the admin clicks "Add Shift(s)" we
  // first call check_conflicts; if anything comes back, we show this
  // modal listing each (employee × date) collision. The admin can
  // override and proceed, or cancel and adjust.
  type ScheduleConflict = {
    employee_id: number;
    employee_name: string;
    schedule_date: string;
    type: 'pto' | 'shift_overlap';
    pto?: { request_id: number; leave_type: string; start_date: string; end_date: string };
    shift?: { schedule_id: number; start_time: string; end_time: string; status: string };
  };
  const [pendingEntries, setPendingEntries] = useState<Array<{ employee_id: number; schedule_date: string; start_time: string; end_time: string; break_minutes: number; payroll_item_id: number | null }> | null>(null);
  const [conflicts, setConflicts] = useState<ScheduleConflict[] | null>(null);
  const [checkingConflicts, setCheckingConflicts] = useState(false);

  // Click handler for the day-column headers — implements the standard
  // desktop multi-select pattern.
  function handleDayClick(date: string, e: React.MouseEvent) {
    setSelectedDates((prev) => {
      const next = new Set(prev);
      if (e.shiftKey && lastClickedDate) {
        // Range-select between lastClickedDate and date (inclusive).
        const a = lastClickedDate < date ? lastClickedDate : date;
        const b = lastClickedDate < date ? date : lastClickedDate;
        const cursor = new Date(a + 'T12:00:00');
        const finish = new Date(b + 'T12:00:00');
        while (cursor <= finish) {
          const y = cursor.getFullYear();
          const m = String(cursor.getMonth() + 1).padStart(2, '0');
          const d = String(cursor.getDate()).padStart(2, '0');
          next.add(`${y}-${m}-${d}`);
          cursor.setDate(cursor.getDate() + 1);
        }
      } else if (e.ctrlKey || e.metaKey) {
        // Toggle this single date in/out of the selection.
        if (next.has(date)) next.delete(date); else next.add(date);
      } else {
        // Plain click → replace selection with just this date (or clear if it
        // was the only selected date).
        if (next.size === 1 && next.has(date)) {
          next.clear();
        } else {
          next.clear();
          next.add(date);
        }
      }
      return next;
    });
    setLastClickedDate(date);
  }

  // Direct cell-click → opens Add Shift pre-filled with that one employee
  // and that one date. Keeps the multi-select grid behavior intact (day
  // headers still range-select); this just shortcuts the single-cell case.
  function openAddForCell(empId: number, date: string) {
    setSelectedDates(new Set([date]));
    setLastClickedDate(date);
    setFormEmployeeIds(new Set([empId]));
    setLastClickedEmpId(empId);
    const isSat = new Date(date + 'T12:00:00').getDay() === 6;
    // Per-employee defaults win on weekdays; Saturday uses tenant Sat hours
    // since the per-employee fields are weekday-oriented.
    const emp = employees.find((e) => e.id === empId);
    if (!isSat && emp?.default_start_time && emp?.default_end_time) {
      setFormStart(hm(emp.default_start_time));
      setFormEnd(hm(emp.default_end_time));
    } else if (businessHours) {
      if (isSat) {
        setFormStart(hm(businessHours.saturday_start));
        setFormEnd(hm(businessHours.saturday_end));
      } else {
        setFormStart(hm(businessHours.weekday_start));
        setFormEnd(hm(businessHours.weekday_end));
      }
    }
    setShowAddForm(true);
  }

  function addEditRow() {
    const existing = editRows[editRows.length - 1];
    const defaultDate = existing?.schedule_date ?? weekStart;
    const emp = editEmp ? employees.find((e) => e.id === editEmp.id) : null;
    const empStart = emp?.default_start_time ? hm(emp.default_start_time) : null;
    const empEnd = emp?.default_end_time ? hm(emp.default_end_time) : null;
    setEditRows((prev) => [
      ...prev,
      {
        // Negative sentinel id keeps React keys unique without colliding
        // with real schedule_ids; the save path branches on isNew.
        id: -(Date.now() + prev.length),
        schedule_date: defaultDate,
        start_time: existing?.start_time ?? empStart ?? '07:00',
        end_time: existing?.end_time ?? empEnd ?? '16:00',
        break_minutes: existing?.break_minutes ?? '30',
        payroll_item_id: existing?.payroll_item_id ?? null,
        selected: true,
        confirmed_by_emp: false,
        isNew: true,
      },
    ]);
  }

  function clearSelectedDates() {
    setSelectedDates(new Set());
    setLastClickedDate(null);
  }

  const weekEnd = getSunday(weekStart);
  const weekDates = getWeekDates(weekStart);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      fetch(`/api/workforce/schedules?view=admin&start=${weekStart}&end=${weekEnd}`).then((r) => r.json()),
      fetch('/api/workforce/employees?limit=200').then((r) => r.json()),
      fetch('/api/workforce/departments').then((r) => r.ok ? r.json() : { departments: [] }),
    ]).then(([schedData, empData, deptData]) => {
      setSchedules(schedData.schedules ?? []);
      setTimeOff(schedData.time_off ?? []);
      setEmployees(empData.employees ?? []);
      setDepartments(deptData.departments ?? []);
      setLoading(false);
    });
  }, [weekStart, weekEnd]);

  // NetSuite payroll items — fetched once. Regular items only; OT items are
  // derived from each employee's default at push time so the admin doesn't
  // have to think about them when scheduling.
  useEffect(() => {
    fetch('/api/workforce/netsuite-payroll-items?type=regular')
      .then((r) => r.ok ? r.json() : { items: [] })
      .then((d) => setPayrollItems(d.items ?? []))
      .catch(() => {});
  }, []);

  // Business hours — fetched once. Drives Saturday-aware form defaults and the
  // Auto-fill Mon–Fri button. Falls back to CLS canonical hours on miss.
  useEffect(() => {
    fetch('/api/workforce/schedules/auto-fill', { method: 'GET' })
      .then((r) => r.ok ? r.json() : null)
      .then((d) => {
        if (d?.hours) setBusinessHours({
          weekday_start: d.hours.weekday_start,
          weekday_end: d.hours.weekday_end,
          saturday_start: d.hours.saturday_start,
          saturday_end: d.hours.saturday_end,
        });
      })
      .catch(() => {});
  }, []);

  // Open the add-shift form with Saturday-aware defaults: if every currently-
  // selected date is a Saturday, use the Saturday window; otherwise use the
  // weekday window. Falls back to the previous form values if no dates are
  // pre-selected.
  function openAddForm() {
    const dates = [...selectedDates];
    const allSat = dates.length > 0 && dates.every((d) => {
      // Local-noon avoids UTC date-shift issues.
      return new Date(d + 'T12:00:00').getDay() === 6;
    });
    // If exactly one employee is pre-selected on a weekday, prefer their
    // per-employee default times over tenant business hours.
    const singleEmpId = formEmployeeIds.size === 1 ? [...formEmployeeIds][0] : null;
    const singleEmp = singleEmpId ? employees.find((e) => e.id === singleEmpId) : null;
    if (!allSat && dates.length > 0 && singleEmp?.default_start_time && singleEmp?.default_end_time) {
      setFormStart(hm(singleEmp.default_start_time));
      setFormEnd(hm(singleEmp.default_end_time));
    } else if (businessHours) {
      if (allSat) {
        setFormStart(hm(businessHours.saturday_start));
        setFormEnd(hm(businessHours.saturday_end));
      } else if (dates.length > 0) {
        setFormStart(hm(businessHours.weekday_start));
        setFormEnd(hm(businessHours.weekday_end));
      }
    }
    setShowAddForm(true);
  }

  async function handleAutoFillWeekdays() {
    setAutoFilling(true);
    try {
      const res = await fetch('/api/workforce/schedules/auto-fill', { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        alert(`Auto-filled ${data.created} weekday shift(s).${data.created === 0 ? ' (All caught up.)' : ''}`);
        // Refresh the current week so any newly-created cells show up.
        const fresh = await fetch(`/api/workforce/schedules?view=admin&start=${weekStart}&end=${weekEnd}`).then((r) => r.json());
        setSchedules(fresh.schedules ?? []);
      } else {
        alert(data.error ?? 'Auto-fill failed');
      }
    } catch {
      alert('Network error');
    } finally {
      setAutoFilling(false);
    }
  }

  // ── Multi-select employee picker (Ctrl/Cmd toggle, Shift range) ──

  // Search-filtered employee list, sorted by department → last name. Used
  // for both display in the picker and for Shift-click range math.
  const visibleEmployeesForPicker = useMemo(() => {
    const q = empSearch.trim().toLowerCase();
    const filtered = q
      ? employees.filter((e) => {
          const hay = `${e.first_name} ${e.last_name} ${e.employee_number}`.toLowerCase();
          return hay.includes(q);
        })
      : employees;
    const deptName = (id: number | null) =>
      (id != null ? departments.find((d) => d.id === id)?.name : null) ?? 'Unassigned';
    return [...filtered].sort((a, b) => {
      const da = deptName(a.department_id);
      const db = deptName(b.department_id);
      if (da !== db) return da.localeCompare(db);
      return (a.last_name + a.first_name).localeCompare(b.last_name + b.first_name);
    });
  }, [employees, departments, empSearch]);

  function toggleEmployee(id: number, e?: React.MouseEvent) {
    setFormEmployeeIds((prev) => {
      const next = new Set(prev);
      if (e?.shiftKey && lastClickedEmpId !== null) {
        const visible = visibleEmployeesForPicker;
        const aIdx = visible.findIndex((x) => x.id === lastClickedEmpId);
        const bIdx = visible.findIndex((x) => x.id === id);
        if (aIdx >= 0 && bIdx >= 0) {
          const [from, to] = aIdx < bIdx ? [aIdx, bIdx] : [bIdx, aIdx];
          for (let i = from; i <= to; i++) next.add(visible[i].id);
          return next;
        }
      }
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
    setLastClickedEmpId(id);
  }

  function pickAllInDepartment(deptId: number) {
    setFormEmployeeIds((prev) => {
      const next = new Set(prev);
      for (const e of employees) if (e.department_id === deptId) next.add(e.id);
      return next;
    });
  }

  function clearEmployeeSelection() {
    setFormEmployeeIds(new Set());
    setLastClickedEmpId(null);
  }

  function navWeek(dir: -1 | 1) {
    const d = new Date(weekStart);
    d.setDate(d.getDate() + dir * 7);
    setWeekStart(d.toISOString().split('T')[0]);
  }

  async function handleAddShift() {
    setFormError('');
    if (formEmployeeIds.size === 0) { setFormError('Pick at least one employee'); return; }
    if (formEnd <= formStart) { setFormError('End time must be after start time'); return; }

    // Two paths for picking dates:
    //   1. Admin clicked dates directly on the week grid → use those.
    //   2. Otherwise → expand a date range × day-of-week filter (the
    //      cross-week fallback for "every Tuesday for 6 weeks" cases).
    const employeeIds = [...formEmployeeIds];
    const breakMin = parseInt(formBreak) || 0;
    const dateList: string[] = [];

    if (selectedDates.size > 0) {
      dateList.push(...[...selectedDates].sort());
    } else {
      if (!formStartDate || !formEndDate) { setFormError('Pick a date or click days on the calendar'); return; }
      if (formEndDate < formStartDate) { setFormError('End date must be on or after start date'); return; }
      if (formDays.size === 0) { setFormError('Pick at least one day of the week'); return; }
      const cursor = new Date(formStartDate + 'T12:00:00');
      const finish = new Date(formEndDate + 'T12:00:00');
      while (cursor <= finish) {
        if (formDays.has(cursor.getDay())) {
          const y = cursor.getFullYear();
          const m = String(cursor.getMonth() + 1).padStart(2, '0');
          const d = String(cursor.getDate()).padStart(2, '0');
          dateList.push(`${y}-${m}-${d}`);
        }
        cursor.setDate(cursor.getDate() + 1);
      }
    }

    if (dateList.length === 0) {
      setFormError('No dates selected.');
      return;
    }

    // One entry per (employee × date) — bulk_create handles the cartesian.
    const entries = employeeIds.flatMap((eid) =>
      dateList.map((d) => ({
        employee_id: eid,
        schedule_date: d,
        start_time: formStart,
        end_time: formEnd,
        break_minutes: breakMin,
        payroll_item_id: formPayrollItemId,
      })),
    );

    // Pre-flight: ask the server whether any of these (employee, date,
    // time-window) candidates collide with approved PTO or an existing
    // non-cancelled shift. If clean → fall straight through to create.
    // If conflicts → pause and show the override modal.
    setCheckingConflicts(true);
    try {
      const checkRes = await fetch('/api/workforce/schedules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'check_conflicts', entries }),
      });
      if (checkRes.ok) {
        const data = await checkRes.json();
        const found: ScheduleConflict[] = data.conflicts ?? [];
        if (found.length > 0) {
          setPendingEntries(entries);
          setConflicts(found);
          setCheckingConflicts(false);
          return;
        }
      }
    } catch {
      // If the pre-flight itself failed, fall through to create — the
      // worst case is we miss a warning, not that we drop the request.
    }
    setCheckingConflicts(false);
    await commitBulkCreate(entries);
  }

  /** Send the bulk_create after the admin has either had no conflicts
   *  or explicitly chosen to override the ones we found. */
  async function commitBulkCreate(entries: Array<{ employee_id: number; schedule_date: string; start_time: string; end_time: string; break_minutes: number; payroll_item_id: number | null }>) {
    setAdding(true);
    try {
      const res = await fetch('/api/workforce/schedules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'bulk_create',
          entries,
          auto_publish: formAutoPublish,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setFormError(d.error || 'Failed to create shifts');
        setAdding(false);
        return;
      }
      const schedRes = await fetch(`/api/workforce/schedules?view=admin&start=${weekStart}&end=${weekEnd}`);
      const schedData = await schedRes.json();
      setSchedules(schedData.schedules ?? []);
      setShowAddForm(false);
      setPendingEntries(null);
      setConflicts(null);
      setFormStartDate('');
      setFormEndDate('');
      clearSelectedDates();
      clearEmployeeSelection();
    } catch {
      setFormError('Network error');
    }
    setAdding(false);
  }

  async function handleCopyPrevWeek() {
    setCopying(true);
    const prevWeek = new Date(weekStart);
    prevWeek.setDate(prevWeek.getDate() - 7);
    const prevWeekStr = prevWeek.toISOString().split('T')[0];

    const res = await fetch('/api/workforce/schedules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'copy_week', source_week_start: prevWeekStr, target_week_start: weekStart }),
    });
    if (res.ok) {
      const data = await res.json();
      // Reload
      const schedRes = await fetch(`/api/workforce/schedules?view=admin&start=${weekStart}&end=${weekEnd}`);
      const schedData = await schedRes.json();
      setSchedules(schedData.schedules ?? []);
    }
    setCopying(false);
  }

  async function handleSaveAsTemplate() {
    const name = prompt('Template name (e.g., "Standard Week"):');
    if (!name) return;
    setSavingTemplate(true);
    await fetch('/api/workforce/schedules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'save_template', week_start: weekStart, name }),
    });
    setSavingTemplate(false);
    alert('Template saved!');
  }

  async function handleAdminConfirmAll(empId: number, empName: string) {
    if (!confirm(`Mark all of ${empName}'s shifts this week as confirmed? Use only if they confirmed in person.`)) return;
    setConfirmingEmpId(empId);
    try {
      const res = await fetch('/api/workforce/schedules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'admin_confirm_all',
          employee_id: empId,
          week_start: weekStart,
          week_end: weekEnd,
        }),
      });
      if (res.ok) {
        const schedRes = await fetch(`/api/workforce/schedules?view=admin&start=${weekStart}&end=${weekEnd}`);
        const schedData = await schedRes.json();
        setSchedules(schedData.schedules ?? []);
      }
    } finally {
      setConfirmingEmpId(null);
    }
  }

  async function handleAdminConfirmWeek() {
    // Restrict to the currently-visible employees so the button matches
    // what the admin sees when a department tab is active.
    const visibleIds = [...byEmployee.keys()];
    const unconfirmedCount = schedules.filter(
      (s) =>
        s.status === 'published' &&
        !s.confirmed_by_emp &&
        (deptFilter === 'all' || visibleIds.includes(s.employee_id)),
    ).length;
    if (unconfirmedCount === 0) {
      alert('No unconfirmed shifts in this week.');
      return;
    }
    if (!confirm(`Mark all ${unconfirmedCount} unconfirmed shift(s) this week as confirmed? Use only if employees confirmed in person.`)) return;
    setConfirmingWeek(true);
    try {
      const res = await fetch('/api/workforce/schedules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'admin_confirm_week',
          week_start: weekStart,
          week_end: weekEnd,
          employee_ids: deptFilter === 'all' ? undefined : visibleIds,
        }),
      });
      if (res.ok) {
        const schedRes = await fetch(`/api/workforce/schedules?view=admin&start=${weekStart}&end=${weekEnd}`);
        const schedData = await schedRes.json();
        setSchedules(schedData.schedules ?? []);
      }
    } finally {
      setConfirmingWeek(false);
    }
  }

  async function handlePublishWeek() {
    setPublishing(true);
    const res = await fetch('/api/workforce/schedules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'publish_week', week_start: weekStart, week_end: weekEnd }),
    });
    if (res.ok) {
      const data = await res.json();
      // Reload
      const schedRes = await fetch(`/api/workforce/schedules?view=admin&start=${weekStart}&end=${weekEnd}`);
      const schedData = await schedRes.json();
      setSchedules(schedData.schedules ?? []);
    }
    setPublishing(false);
  }

  // Department tab — 'all' (default) shows every scheduled employee;
  // -1 = "Unassigned" (employee has no department_id); a positive id
  // narrows to that department.
  const deptByEmpId = useMemo(() => {
    const m = new Map<number, number | null>();
    for (const e of employees) m.set(e.id, e.department_id);
    return m;
  }, [employees]);

  // Count of scheduled employees per dept tab for the chip badges. Built
  // from the *current week's* schedules so an empty tab disappears.
  const deptCounts = useMemo(() => {
    const counts = new Map<number | 'all' | 'unassigned', Set<number>>();
    counts.set('all', new Set());
    for (const s of schedules) {
      counts.get('all')!.add(s.employee_id);
      const d = deptByEmpId.get(s.employee_id);
      const key: number | 'unassigned' = d == null ? 'unassigned' : d;
      if (!counts.has(key)) counts.set(key, new Set());
      counts.get(key)!.add(s.employee_id);
    }
    return counts;
  }, [schedules, deptByEmpId]);

  // Group schedules by employee
  const byEmployee = new Map<number, { name: string; shifts: Map<string, Schedule[]> }>();
  for (const s of schedules) {
    // Department-tab filter
    if (deptFilter !== 'all') {
      const d = deptByEmpId.get(s.employee_id);
      if (deptFilter === 'unassigned') {
        if (d != null) continue;
      } else if (d !== deptFilter) {
        continue;
      }
    }
    if (!byEmployee.has(s.employee_id)) {
      byEmployee.set(s.employee_id, {
        name: `${s.employee_first_name} ${s.employee_last_name}`,
        shifts: new Map(),
      });
    }
    const emp = byEmployee.get(s.employee_id)!;
    // Normalize the date key — Postgres DATE columns arrive as full ISO
    // strings ('2026-05-11T04:00:00.000Z') over JSON, but the column-header
    // weekDates are bare 'YYYY-MM-DD'. Slice both to the same shape.
    const dateKey = String(s.schedule_date).slice(0, 10);
    if (!emp.shifts.has(dateKey)) emp.shifts.set(dateKey, []);
    emp.shifts.get(dateKey)!.push(s);
  }

  // Expand approved PTO into a per-employee Set of date keys covered, so
  // grid cells can flip to a PTO tile in O(1). Inclusive on both ends.
  const ptoByEmployee = new Map<number, Map<string, { leave_type: string }>>();
  for (const p of timeOff) {
    if (!ptoByEmployee.has(p.employee_id)) ptoByEmployee.set(p.employee_id, new Map());
    const days = ptoByEmployee.get(p.employee_id)!;
    const start = new Date(p.start_date + 'T00:00:00Z');
    const end = new Date(p.end_date + 'T00:00:00Z');
    for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
      const key = d.toISOString().slice(0, 10);
      // First entry wins if there's overlap — uncommon, but deterministic.
      if (!days.has(key)) days.set(key, { leave_type: p.leave_type });
    }
  }

  function ptoLabel(leaveType: string): string {
    switch (leaveType) {
      case 'vacation': return 'Vacation';
      case 'sick': return 'Sick';
      case 'personal': return 'Personal';
      case 'bereavement': return 'Bereavement';
      case 'jury_duty': return 'Jury duty';
      case 'unpaid': return 'Unpaid';
      default: return 'PTO';
    }
  }

  const draftCount = schedules.filter((s) => s.status === 'draft').length;

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-xl font-bold text-gray-900">Schedule Builder</h1>
          <p className="text-sm text-gray-500">Create and publish weekly schedules</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button onClick={openAddForm} className="flex items-center gap-1.5 px-3 py-2 text-sm font-medium bg-teal-600 text-white rounded-lg hover:bg-teal-700">
            <Plus className="w-4 h-4" /> Add Shift
          </button>
          <button
            onClick={handleAutoFillWeekdays}
            disabled={autoFilling}
            title="Create Mon–Fri shifts for every active employee for the next 8 weeks (skips dates that already have a shift)."
            className="flex items-center gap-1.5 px-3 py-2 text-sm font-medium bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-lg hover:bg-indigo-100 disabled:opacity-50"
          >
            {autoFilling ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            Auto-fill Mon–Fri
          </button>
          <button
            onClick={handleCopyPrevWeek}
            disabled={copying}
            className="flex items-center gap-1.5 px-3 py-2 text-sm font-medium bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 disabled:opacity-50"
          >
            {copying ? <Loader2 className="w-4 h-4 animate-spin" /> : <Calendar className="w-4 h-4" />}
            Copy Last Week
          </button>
          <button
            onClick={handleSaveAsTemplate}
            disabled={savingTemplate || schedules.length === 0}
            className="flex items-center gap-1.5 px-3 py-2 text-sm font-medium bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 disabled:opacity-50"
          >
            Save as Template
          </button>
          <button
            onClick={() => setSmsSettingsOpen(true)}
            title="SMS notification filter — choose which days and departments trigger texts when shifts are published, updated, or cancelled."
            className="flex items-center gap-1.5 px-3 py-2 text-sm font-medium bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200"
          >
            <Settings className="w-4 h-4" /> SMS Filter
          </button>
          {schedules.some((s) => s.status === 'published' && !s.confirmed_by_emp) && (
            <button
              onClick={handleAdminConfirmWeek}
              disabled={confirmingWeek}
              title="Mark every unconfirmed published shift this week as confirmed. Use only if employees confirmed in person."
              className="flex items-center gap-1.5 px-3 py-2 text-sm font-medium bg-teal-50 text-teal-700 border border-teal-200 rounded-lg hover:bg-teal-100 disabled:opacity-50"
            >
              {confirmingWeek ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
              Confirm all
            </button>
          )}
          {draftCount > 0 && (
            <button
              onClick={handlePublishWeek}
              disabled={publishing}
              className="flex items-center gap-1.5 px-3 py-2 text-sm font-medium bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:opacity-50"
            >
              {publishing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              Publish Week ({draftCount} draft)
            </button>
          )}
        </div>
      </div>

      {/* Week navigation */}
      <div className="flex items-center justify-between bg-white border border-gray-200 rounded-lg px-4 py-2">
        <button onClick={() => navWeek(-1)} className="p-1 hover:bg-gray-100 rounded"><ChevronLeft className="w-5 h-5" /></button>
        <div className="text-center">
          <p className="font-semibold text-gray-900">
            {formatDate(weekStart)} — {formatDate(weekEnd)}
          </p>
          <button onClick={() => setWeekStart(getMonday())} className="text-xs text-teal-600 hover:text-teal-800">This Week</button>
        </div>
        <button onClick={() => navWeek(1)} className="p-1 hover:bg-gray-100 rounded"><ChevronRight className="w-5 h-5" /></button>
      </div>

      {/* Department tabs — narrow the grid to one team (Drivers, Office,
          etc.) so the page isn't a wall of names. */}
      {(() => {
        const allCount = deptCounts.get('all')?.size ?? 0;
        const unassignedCount = deptCounts.get('unassigned')?.size ?? 0;
        const visibleDepts = departments.filter((d) => (deptCounts.get(d.id)?.size ?? 0) > 0);
        if (visibleDepts.length === 0 && unassignedCount === 0) return null;
        const tab = (key: 'all' | 'unassigned' | number, label: string, count: number) => {
          const active = deptFilter === key;
          return (
            <button
              key={String(key)}
              onClick={() => setDeptFilter(key)}
              className={cn(
                'px-3 py-1.5 text-xs font-medium rounded-md border transition-colors flex items-center gap-1.5',
                active
                  ? 'bg-teal-600 text-white border-teal-600'
                  : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50',
              )}
            >
              {label}
              <span className={cn(
                'inline-flex items-center justify-center text-[10px] rounded-full px-1.5 min-w-[1.25rem] h-4',
                active ? 'bg-white/20 text-white' : 'bg-gray-100 text-gray-600',
              )}>
                {count}
              </span>
            </button>
          );
        };
        return (
          <div className="flex flex-wrap items-center gap-1.5">
            {tab('all', 'All', allCount)}
            {visibleDepts.map((d) => tab(d.id, d.name, deptCounts.get(d.id)?.size ?? 0))}
            {unassignedCount > 0 && tab('unassigned', 'Unassigned', unassignedCount)}
          </div>
        );
      })()}

      {/* Selection summary — visible whenever any dates are selected. */}
      {selectedDates.size > 0 ? (
        <div className="flex items-center justify-between bg-teal-50 border border-teal-200 rounded-lg px-3 py-2 text-sm">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold text-teal-800">
              {selectedDates.size} date{selectedDates.size === 1 ? '' : 's'} selected:
            </span>
            <div className="flex flex-wrap gap-1">
              {[...selectedDates].sort().slice(0, 6).map((d) => (
                <span key={d} className="inline-flex items-center text-xs bg-white border border-teal-200 text-teal-700 rounded-full px-2 py-0.5">
                  {formatShortDate(d)}
                </span>
              ))}
              {selectedDates.size > 6 && (
                <span className="text-xs text-teal-700">+{selectedDates.size - 6} more</span>
              )}
            </div>
          </div>
          <button onClick={clearSelectedDates} className="text-xs text-teal-700 hover:text-teal-900 underline whitespace-nowrap ml-2">
            Clear
          </button>
        </div>
      ) : (
        <p className="text-xs text-gray-400 px-1">
          Tip: click a day header to select it. Ctrl/Cmd-click to multi-select. Shift-click for a range.
        </p>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-16"><Loader2 className="w-6 h-6 animate-spin text-gray-400" /></div>
      ) : (
        /* Schedule grid */
        <div className="bg-white border border-gray-200 rounded-lg overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200">
                <th className="text-left px-3 py-2 font-semibold text-gray-700 w-40 sticky left-0 bg-white z-20 shadow-[1px_0_0_0_#e5e7eb]">Employee</th>
                {weekDates.map((d, i) => {
                  const isToday = d === new Date().toISOString().split('T')[0];
                  const isSelected = selectedDates.has(d);
                  return (
                    <th
                      key={d}
                      onClick={(e) => handleDayClick(d, e)}
                      title="Click to select this day. Ctrl/Cmd-click for multi-select. Shift-click for a range."
                      className={cn(
                        'text-center px-2 py-2 font-medium min-w-[120px] cursor-pointer select-none transition-colors',
                        isSelected
                          ? 'bg-teal-100 text-teal-800 ring-2 ring-teal-500 ring-inset'
                          : isToday
                            ? 'bg-teal-50 text-teal-700 hover:bg-teal-100'
                            : 'text-gray-600 hover:bg-gray-50',
                      )}
                    >
                      <div>{DAYS[i]}</div>
                      <div className="text-xs font-normal">{formatShortDate(d)}</div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {byEmployee.size === 0 ? (
                <tr>
                  <td colSpan={8} className="text-center py-12 text-gray-400">
                    <Users className="w-6 h-6 mx-auto mb-2 opacity-50" />
                    <p>No shifts scheduled this week</p>
                  </td>
                </tr>
              ) : (
                [...byEmployee.entries()].map(([empId, { name, shifts }]) => (
                  <tr key={empId} className="border-b border-gray-100 hover:bg-gray-50">
                    <td className="px-3 py-2 font-medium text-gray-900 sticky left-0 bg-white z-10 shadow-[1px_0_0_0_#e5e7eb]">
                      <div className="flex items-center justify-between gap-2">
                        <span>{name}</span>
                        <div className="flex items-center gap-1">
                        <button
                          onClick={() => openEditEmployee(empId, name)}
                          title="Edit this employee's shifts for the week"
                          className="p-1 rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-700"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        {(() => {
                          const unconfirmed = [...shifts.values()].flat().some(
                            (s) => s.status === 'published' && !s.confirmed_by_emp,
                          );
                          if (!unconfirmed) return null;
                          const busy = confirmingEmpId === empId;
                          return (
                            <button
                              onClick={() => handleAdminConfirmAll(empId, name)}
                              disabled={busy}
                              title="Mark all of this employee's shifts this week as confirmed (use only if they confirmed in person)."
                              className="flex items-center gap-1 text-[11px] font-medium px-1.5 py-0.5 rounded-md bg-teal-50 text-teal-700 border border-teal-200 hover:bg-teal-100 disabled:opacity-50"
                            >
                              {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <CheckCircle2 className="w-3 h-3" />}
                              Confirm all
                            </button>
                          );
                        })()}
                        </div>
                      </div>
                    </td>
                    {weekDates.map((d) => {
                      const dayShifts = shifts.get(d) ?? [];
                      const isSelected = selectedDates.has(d);
                      // If approved PTO covers this employee × day, the shift
                      // is suppressed in favor of a PTO tile so the admin
                      // can't miss it. The shift row still exists in the DB
                      // (we don't auto-delete) — surfaced in the title.
                      const pto = ptoByEmployee.get(empId)?.get(d);
                      return (
                        <td
                          key={d}
                          onClick={() => { if (!pto) openAddForCell(empId, d); }}
                          title={pto ? undefined : 'Click to add a shift on this day'}
                          className={cn(
                            'px-2 py-1 align-top group relative',
                            isSelected && 'bg-teal-50/50',
                            !pto && 'cursor-pointer hover:bg-teal-50/30',
                          )}
                        >
                          {!pto && dayShifts.length === 0 && (
                            <div className="flex items-center justify-center text-gray-300 group-hover:text-teal-500 transition-colors text-xs py-1">
                              <Plus className="w-3.5 h-3.5" />
                            </div>
                          )}
                          {pto ? (
                            <div
                              className="flex items-center gap-1.5 text-xs rounded-md px-2 py-1 mb-1 bg-indigo-50 text-indigo-700 border border-indigo-200"
                              title={
                                dayShifts.length > 0
                                  ? `On approved ${ptoLabel(pto.leave_type)} — ${dayShifts.length} scheduled shift(s) suppressed`
                                  : `On approved ${ptoLabel(pto.leave_type)}`
                              }
                            >
                              <CalendarOff className="w-3.5 h-3.5 flex-shrink-0" />
                              <span className="font-medium">{ptoLabel(pto.leave_type)}</span>
                            </div>
                          ) : (
                            dayShifts.map((s) => (
                              <div
                                key={s.id}
                                className={cn(
                                  'relative group/shift text-xs rounded-md px-2 py-1 mb-1',
                                  s.status === 'draft' ? 'bg-gray-100 text-gray-600 border border-dashed border-gray-300' :
                                  s.confirmed_by_emp ? 'bg-teal-50 text-teal-700 border border-teal-200' :
                                  'bg-amber-50 text-amber-700 border border-amber-200'
                                )}
                              >
                                <div className="font-medium">{fmt12h(s.start_time)} – {fmt12h(s.end_time)}</div>
                                {s.payroll_item_name && <div className="text-[10px] opacity-70 truncate">{s.payroll_item_name}</div>}
                                {s.location_name && <div className="text-[10px] opacity-70">{s.location_name}</div>}
                                <button
                                  onClick={(e) => { e.stopPropagation(); handleDeleteShiftInline(s.id); }}
                                  disabled={deletingShiftId === s.id}
                                  title="Delete this shift"
                                  className="absolute -top-1.5 -right-1.5 hidden group-hover/shift:flex items-center justify-center w-4 h-4 rounded-full bg-white border border-gray-300 text-gray-500 hover:bg-red-50 hover:border-red-300 hover:text-red-600 shadow-sm disabled:opacity-50"
                                >
                                  {deletingShiftId === s.id ? <Loader2 className="w-2.5 h-2.5 animate-spin" /> : <X className="w-2.5 h-2.5" />}
                                </button>
                              </div>
                            ))
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Schedule conflict warning — appears when the pre-flight check
          finds approved PTO or overlapping shifts. Admin can override
          and create anyway, or back out and edit the form. */}
      {conflicts && conflicts.length > 0 && pendingEntries && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-lg p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" />
              <div className="flex-1">
                <h2 className="font-bold text-gray-900">
                  {conflicts.length} scheduling {conflicts.length === 1 ? 'conflict' : 'conflicts'} found
                </h2>
                <p className="text-sm text-gray-500">
                  Review before creating. {pendingEntries.length - conflicts.length} of {pendingEntries.length} shifts have no conflicts.
                </p>
              </div>
              <button
                onClick={() => { setConflicts(null); setPendingEntries(null); }}
                className="p-1 hover:bg-gray-100 rounded"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <ul className="space-y-2 max-h-72 overflow-y-auto">
              {conflicts.map((c, i) => (
                <li
                  key={i}
                  className={cn(
                    'rounded-lg border p-2.5 text-sm',
                    c.type === 'pto'
                      ? 'border-amber-200 bg-amber-50'
                      : 'border-red-200 bg-red-50',
                  )}
                >
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-gray-900">{c.employee_name}</span>
                    <span className="text-xs text-gray-600">{formatShortDate(c.schedule_date)}</span>
                  </div>
                  {c.type === 'pto' && c.pto && (
                    <p className="text-xs text-amber-900 mt-1">
                      Approved {c.pto.leave_type.toUpperCase()} {formatShortDate(c.pto.start_date)}
                      {c.pto.start_date !== c.pto.end_date ? ` – ${formatShortDate(c.pto.end_date)}` : ''}
                    </p>
                  )}
                  {c.type === 'shift_overlap' && c.shift && (
                    <p className="text-xs text-red-900 mt-1">
                      Already scheduled {fmt12h(c.shift.start_time)} – {fmt12h(c.shift.end_time)}
                      {' '}({c.shift.status})
                    </p>
                  )}
                </li>
              ))}
            </ul>

            <div className="flex gap-2 pt-1">
              <button
                onClick={() => { setConflicts(null); setPendingEntries(null); }}
                className="flex-1 py-2 text-sm font-medium bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200"
              >
                Cancel
              </button>
              <button
                onClick={() => { if (pendingEntries) commitBulkCreate(pendingEntries); }}
                disabled={adding}
                className="flex-1 py-2 text-sm font-medium bg-amber-600 text-white rounded-lg hover:bg-amber-700 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
              >
                {adding && <Loader2 className="w-4 h-4 animate-spin" />}
                Schedule anyway
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk-edit-employee modal — change multiple shifts for one
          person in a single pass. */}
      {editEmp && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-bold text-gray-900">Edit shifts — {editEmp.name}</h2>
                <p className="text-xs text-gray-500">
                  Change times for one day or many. Check the rows you want to update, set new times above, click Apply.
                </p>
              </div>
              <button onClick={() => setEditEmp(null)} className="p-1 hover:bg-gray-100 rounded">
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Per-employee default shift times — used to prefill Add Shift
                and weekday auto-fill for this person. Saved to their
                employee record, independent of the shifts below. */}
            <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-gray-700">Default shift times</p>
                {editEmpDefSaved && (
                  <span className="text-[11px] text-green-700 inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3" /> Saved
                  </span>
                )}
              </div>
              <p className="text-[11px] text-gray-500">
                Saving updates {editEmp.name}'s already-scheduled Mon–Fri shifts from today forward, and prefills future Add Shift / auto-fill. Saturdays untouched. Leave blank to clear.
              </p>
              <div className="grid grid-cols-3 gap-2 items-end">
                <div>
                  <label className="block text-[10px] uppercase tracking-wider text-gray-500 mb-0.5">Start</label>
                  <input
                    type="time"
                    value={editEmpDefStart}
                    onChange={(e) => setEditEmpDefStart(e.target.value)}
                    className="w-full border border-gray-300 rounded-md px-2 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[10px] uppercase tracking-wider text-gray-500 mb-0.5">End</label>
                  <input
                    type="time"
                    value={editEmpDefEnd}
                    onChange={(e) => setEditEmpDefEnd(e.target.value)}
                    className="w-full border border-gray-300 rounded-md px-2 py-1.5 text-sm"
                  />
                </div>
                <button
                  type="button"
                  onClick={saveEmployeeDefaults}
                  disabled={editEmpDefSaving}
                  className="h-9 text-xs font-medium bg-gray-700 text-white rounded-md hover:bg-gray-800 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
                >
                  {editEmpDefSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Save defaults
                </button>
              </div>
            </div>

            {editRows.length === 0 ? (
              <div className="text-center py-6 space-y-3">
                <p className="text-sm text-gray-500">No shifts this week.</p>
                <button
                  type="button"
                  onClick={addEditRow}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-teal-600 text-white rounded-md hover:bg-teal-700"
                >
                  <Plus className="w-3.5 h-3.5" /> Add a shift
                </button>
              </div>
            ) : (
              <>
                {/* Bulk apply row */}
                <div className="rounded-lg border border-teal-200 bg-teal-50/40 p-3 space-y-2">
                  <p className="text-xs font-semibold text-teal-800">
                    Apply to {editRows.filter((r) => r.selected).length} selected row(s)
                  </p>
                  <div className="grid grid-cols-4 gap-2 items-end">
                    <div>
                      <label className="block text-[10px] uppercase tracking-wider text-gray-500 mb-0.5">Start</label>
                      <input type="time" value={bulkStart} onChange={(e) => setBulkStart(e.target.value)}
                        className="w-full border border-gray-300 rounded-md px-2 py-1.5 text-sm" />
                    </div>
                    <div>
                      <label className="block text-[10px] uppercase tracking-wider text-gray-500 mb-0.5">End</label>
                      <input type="time" value={bulkEnd} onChange={(e) => setBulkEnd(e.target.value)}
                        className="w-full border border-gray-300 rounded-md px-2 py-1.5 text-sm" />
                    </div>
                    <div>
                      <label className="block text-[10px] uppercase tracking-wider text-gray-500 mb-0.5">Break</label>
                      <input type="number" value={bulkBreak} onChange={(e) => setBulkBreak(e.target.value)}
                        placeholder="min"
                        className="w-full border border-gray-300 rounded-md px-2 py-1.5 text-sm" />
                    </div>
                    <button
                      type="button"
                      onClick={applyBulkToSelected}
                      className="h-9 text-xs font-medium bg-teal-600 text-white rounded-md hover:bg-teal-700"
                    >
                      Apply to selected
                    </button>
                  </div>
                </div>

                {/* Per-row table */}
                <div className="border border-gray-200 rounded-lg overflow-hidden">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-gray-50 text-xs text-gray-600">
                        <th className="px-2 py-1.5 text-left w-8">
                          <input
                            type="checkbox"
                            checked={editRows.length > 0 && editRows.every((r) => r.selected)}
                            onChange={(e) => {
                              const on = e.target.checked;
                              setEditRows((prev) => prev.map((r) => ({ ...r, selected: on })));
                            }}
                            className="rounded border-gray-300 text-teal-600 focus:ring-teal-500"
                          />
                        </th>
                        <th className="px-2 py-1.5 text-left font-medium">Date</th>
                        <th className="px-2 py-1.5 text-left font-medium">Start</th>
                        <th className="px-2 py-1.5 text-left font-medium">End</th>
                        <th className="px-2 py-1.5 text-left font-medium">Break</th>
                        <th className="px-2 py-1.5 text-left font-medium">Payroll Item</th>
                        <th className="px-2 py-1.5 text-right font-medium w-8"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {editRows.map((r, idx) => (
                        <tr key={r.id} className="border-t border-gray-100">
                          <td className="px-2 py-1.5">
                            <input
                              type="checkbox"
                              checked={r.selected}
                              onChange={(e) => {
                                const v = e.target.checked;
                                setEditRows((prev) => prev.map((row, i) => i === idx ? { ...row, selected: v } : row));
                              }}
                              className="rounded border-gray-300 text-teal-600 focus:ring-teal-500"
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              type="date"
                              value={r.schedule_date}
                              onChange={(e) => {
                                const v = e.target.value;
                                setEditRows((prev) => prev.map((row, i) => i === idx ? { ...row, schedule_date: v } : row));
                              }}
                              className="border border-gray-300 rounded-md px-2 py-1 text-xs"
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              type="time"
                              value={r.start_time}
                              onChange={(e) => {
                                const v = e.target.value;
                                setEditRows((prev) => prev.map((row, i) => i === idx ? { ...row, start_time: v } : row));
                              }}
                              className="border border-gray-300 rounded-md px-2 py-1 text-xs"
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              type="time"
                              value={r.end_time}
                              onChange={(e) => {
                                const v = e.target.value;
                                setEditRows((prev) => prev.map((row, i) => i === idx ? { ...row, end_time: v } : row));
                              }}
                              className="border border-gray-300 rounded-md px-2 py-1 text-xs"
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              type="number"
                              value={r.break_minutes}
                              onChange={(e) => {
                                const v = e.target.value;
                                setEditRows((prev) => prev.map((row, i) => i === idx ? { ...row, break_minutes: v } : row));
                              }}
                              className="w-16 border border-gray-300 rounded-md px-2 py-1 text-xs"
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <select
                              value={r.payroll_item_id ?? ''}
                              onChange={(e) => {
                                const v = e.target.value === '' ? null : Number(e.target.value);
                                setEditRows((prev) => prev.map((row, i) => i === idx ? { ...row, payroll_item_id: v } : row));
                              }}
                              className="border border-gray-300 rounded-md px-2 py-1 text-xs bg-white max-w-[140px]"
                            >
                              <option value="">Default</option>
                              {payrollItems.map((p) => (
                                <option key={p.internal_id} value={p.internal_id}>{p.name}</option>
                              ))}
                            </select>
                          </td>
                          <td className="px-2 py-1.5 text-right">
                            <button
                              type="button"
                              onClick={() => handleDeleteRow(r.id)}
                              title="Delete this shift"
                              className="p-1 rounded text-red-600 hover:bg-red-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <button
                  type="button"
                  onClick={addEditRow}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-teal-700 hover:bg-teal-50 rounded-md border border-dashed border-teal-300"
                >
                  <Plus className="w-3.5 h-3.5" /> Add another shift
                </button>

                {editRows.some((r) => r.confirmed_by_emp && r.selected) && (
                  <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    Saving will clear employee confirmation on the affected shifts — they&apos;ll need to re-confirm.
                  </p>
                )}
                {editError && (
                  <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{editError}</p>
                )}

                <div className="flex gap-2">
                  <button
                    onClick={() => setEditEmp(null)}
                    disabled={editSaving}
                    className="flex-1 py-2 text-sm font-medium bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleSaveEditEmployee}
                    disabled={editSaving || !editRows.some((r) => r.selected)}
                    className="flex-1 py-2 text-sm font-medium bg-teal-600 text-white rounded-lg hover:bg-teal-700 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
                  >
                    {editSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                    Save {editRows.filter((r) => r.selected).length} shift{editRows.filter((r) => r.selected).length === 1 ? '' : 's'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Add shift modal */}
      {showAddForm && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-lg p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-gray-900">Add Shift{formStartDate && formEndDate && estimateShiftCount(formStartDate, formEndDate, formDays) > 1 ? 's' : ''}</h2>
              <button onClick={() => setShowAddForm(false)} className="p-1 hover:bg-gray-100 rounded"><X className="w-5 h-5" /></button>
            </div>

            <div className="space-y-3">
              {/* Multi-select employee picker. Click toggles, Shift-click
                  selects a range. Department pills schedule the whole group
                  (Drivers, Yard, etc.) in one click. */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-medium text-gray-700">
                    Employees ({formEmployeeIds.size})
                  </label>
                  {formEmployeeIds.size > 0 && (
                    <button
                      type="button"
                      onClick={clearEmployeeSelection}
                      className="text-[11px] text-gray-500 hover:text-gray-700 underline"
                    >
                      Clear
                    </button>
                  )}
                </div>

                {/* Department shortcuts */}
                {departments.length > 0 && (
                  <div className="flex flex-wrap gap-1 mb-2">
                    {departments.filter((d) => d.employee_count > 0).map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => pickAllInDepartment(d.id)}
                        className="text-[11px] px-2 py-1 rounded-full bg-teal-50 border border-teal-200 text-teal-700 hover:bg-teal-100"
                        title={`Add all ${d.employee_count} employee(s) in ${d.name}`}
                      >
                        + {d.name} ({d.employee_count})
                      </button>
                    ))}
                  </div>
                )}

                <input
                  type="text"
                  value={empSearch}
                  onChange={(e) => setEmpSearch(e.target.value)}
                  placeholder="Search by name or employee number..."
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm mb-1"
                />

                <div className="border border-gray-300 rounded-lg max-h-44 overflow-y-auto divide-y divide-gray-100">
                  {visibleEmployeesForPicker.length === 0 ? (
                    <p className="text-xs text-gray-400 p-3 text-center">No employees match.</p>
                  ) : (
                    visibleEmployeesForPicker.map((emp, idx, arr) => {
                      const checked = formEmployeeIds.has(emp.id);
                      const dept = emp.department_id != null
                        ? departments.find((d) => d.id === emp.department_id)?.name
                        : null;
                      const showDeptHeader = idx === 0 || dept !== (arr[idx - 1].department_id != null
                        ? departments.find((d) => d.id === arr[idx - 1].department_id)?.name
                        : null);
                      return (
                        <div key={emp.id}>
                          {showDeptHeader && (
                            <p className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold px-3 pt-2 pb-0.5 bg-gray-50/50">
                              {dept ?? 'Unassigned'}
                            </p>
                          )}
                          <label
                            onClick={(e) => {
                              // Shift-click should range-select via toggleEmployee, not
                              // the default checkbox behavior.
                              if (e.shiftKey) e.preventDefault();
                            }}
                            onMouseDown={(e) => {
                              if (e.shiftKey || e.ctrlKey || e.metaKey) {
                                e.preventDefault();
                                toggleEmployee(emp.id, e);
                              }
                            }}
                            className={cn(
                              'flex items-center gap-2 px-3 py-1.5 cursor-pointer text-sm',
                              checked ? 'bg-teal-50' : 'hover:bg-gray-50',
                            )}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleEmployee(emp.id)}
                              className="rounded border-gray-300 text-teal-600 focus:ring-teal-500"
                            />
                            <span className="flex-1 text-gray-900">
                              {emp.first_name} {emp.last_name}
                            </span>
                            <span className="text-[10px] text-gray-400 font-mono">{emp.employee_number}</span>
                          </label>
                        </div>
                      );
                    })
                  )}
                </div>
                <p className="text-[10px] text-gray-400 mt-1">
                  Click to toggle. Shift-click for a range. Department pill above adds the whole group.
                </p>
              </div>

              {/* Date selector — TWO modes:
                  (1) Pre-selected from the calendar headers → show chips,
                      no range picker needed.
                  (2) Nothing selected → show the from/to + day-of-week
                      fallback for cross-week scheduling. */}
              {selectedDates.size > 0 ? (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-medium text-gray-700">
                      Dates ({selectedDates.size})
                    </label>
                    <button
                      type="button"
                      onClick={clearSelectedDates}
                      className="text-[11px] text-gray-500 hover:text-gray-700 underline"
                    >
                      Clear and use range picker instead
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5 p-2 rounded-lg border border-teal-200 bg-teal-50/40 max-h-32 overflow-y-auto">
                    {[...selectedDates].sort().map((d) => (
                      <span key={d} className="inline-flex items-center gap-1 text-xs bg-white border border-teal-200 text-teal-800 rounded-full pl-2 pr-1 py-0.5">
                        {formatShortDate(d)}
                        <button
                          type="button"
                          onClick={() => setSelectedDates((prev) => {
                            const next = new Set(prev);
                            next.delete(d);
                            return next;
                          })}
                          className="text-teal-500 hover:text-teal-700"
                          aria-label={`Remove ${d}`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              ) : (
                <>
                  {/* Date range — like a flight-search date picker */}
                  <div>
                    <label className="block text-xs font-medium text-gray-700 mb-1">Date range</label>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <span className="block text-[10px] uppercase tracking-wider text-gray-400 mb-0.5">From</span>
                        <input
                          type="date"
                          value={formStartDate}
                          onChange={(e) => {
                            setFormStartDate(e.target.value);
                            if (!formEndDate || formEndDate < e.target.value) setFormEndDate(e.target.value);
                          }}
                          className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                        />
                      </div>
                      <div>
                        <span className="block text-[10px] uppercase tracking-wider text-gray-400 mb-0.5">To</span>
                        <input
                          type="date"
                          value={formEndDate}
                          onChange={(e) => setFormEndDate(e.target.value)}
                          min={formStartDate || undefined}
                          className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                        />
                      </div>
                    </div>
                    <p className="text-[10px] text-gray-400 mt-1">
                      Or close this and click days directly on the calendar (Ctrl/Cmd or Shift to multi-select).
                    </p>
                  </div>

                  {/* Day-of-week filter */}
                  <div>
                    <label className="block text-xs font-medium text-gray-700 mb-1">Days of the week</label>
                    <div className="flex gap-1">
                      {[
                        { d: 1, label: 'M' }, { d: 2, label: 'T' }, { d: 3, label: 'W' },
                        { d: 4, label: 'T' }, { d: 5, label: 'F' }, { d: 6, label: 'S' },
                        { d: 0, label: 'S' },
                      ].map(({ d, label }) => {
                        const on = formDays.has(d);
                        return (
                          <button
                            key={d}
                            type="button"
                            onClick={() => setFormDays((prev) => {
                              const next = new Set(prev);
                              if (next.has(d)) next.delete(d); else next.add(d);
                              return next;
                            })}
                            className={cn(
                              'flex-1 h-9 rounded-lg text-xs font-semibold transition-colors',
                              on
                                ? 'bg-teal-600 text-white'
                                : 'bg-gray-100 text-gray-500 hover:bg-gray-200',
                            )}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">Start</label>
                  <input type="time" value={formStart} onChange={(e) => setFormStart(e.target.value)} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">End</label>
                  <input type="time" value={formEnd} onChange={(e) => setFormEnd(e.target.value)} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">Break (min)</label>
                <input type="number" value={formBreak} onChange={(e) => setFormBreak(e.target.value)} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  Payroll Item <span className="font-normal text-gray-400">(optional)</span>
                </label>
                <select
                  value={formPayrollItemId ?? ''}
                  onChange={(e) => setFormPayrollItemId(e.target.value === '' ? null : Number(e.target.value))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white"
                >
                  <option value="">Use employee default</option>
                  {payrollItems.map((p) => (
                    <option key={p.internal_id} value={p.internal_id}>{p.name}</option>
                  ))}
                </select>
                <p className="text-[11px] text-gray-500 mt-1">
                  Which NetSuite payroll item to bill these hours against. Leave blank to use the employee&apos;s default; OT is auto-derived at push time.
                </p>
              </div>

              {/* Auto-publish toggle — controls whether the employee sees it
                  immediately (published) or only after admin clicks Publish Week (draft). */}
              <label className="flex items-start gap-3 p-3 rounded-lg border border-gray-200 bg-gray-50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formAutoPublish}
                  onChange={(e) => setFormAutoPublish(e.target.checked)}
                  className="mt-0.5 rounded border-gray-300 text-teal-600 focus:ring-teal-500"
                />
                <div>
                  <span className="text-sm font-medium text-gray-700 block">Publish immediately</span>
                  <span className="text-[11px] text-gray-500">
                    Shows up on the employee&apos;s schedule right away. Uncheck to leave as draft until you publish the week.
                  </span>
                </div>
              </label>

              {/* Live preview — count comes from selected dates if any,
                  otherwise from the date-range × day-of-week math. */}
              {(() => {
                const count = selectedDates.size > 0
                  ? selectedDates.size
                  : (formStartDate && formEndDate && formDays.size > 0
                      ? estimateShiftCount(formStartDate, formEndDate, formDays)
                      : 0);
                if (count === 0 || formEmployeeIds.size === 0) return null;
                const total = count * formEmployeeIds.size;
                return (
                  <p className="text-xs text-gray-500 bg-teal-50 border border-teal-100 rounded-lg px-3 py-2">
                    Will create <span className="font-semibold text-teal-700">{total}</span> shift{total === 1 ? '' : 's'}
                    {' '}({formEmployeeIds.size} employee{formEmployeeIds.size === 1 ? '' : 's'} × {count} date{count === 1 ? '' : 's'}).
                  </p>
                );
              })()}

              {formError && (
                <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{formError}</p>
              )}
            </div>

            {(() => {
              const count = selectedDates.size > 0
                ? selectedDates.size
                : (formStartDate && formEndDate && formDays.size > 0
                    ? estimateShiftCount(formStartDate, formEndDate, formDays)
                    : 0);
              const totalShifts = count * formEmployeeIds.size;
              const busy = adding || checkingConflicts;
              const disabled = busy || formEmployeeIds.size === 0 || count === 0;
              return (
                <button
                  onClick={handleAddShift}
                  disabled={disabled}
                  className="w-full py-2.5 bg-teal-600 text-white rounded-lg font-medium hover:bg-teal-700 disabled:opacity-50 inline-flex items-center justify-center gap-2"
                >
                  {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                  {checkingConflicts ? 'Checking conflicts…' : (
                    <>Add {totalShifts > 0 ? totalShifts : ''} Shift{totalShifts !== 1 ? 's' : ''}</>
                  )}
                </button>
              );
            })()}
          </div>
        </div>
      )}

      {smsSettingsOpen && (
        <div
          className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4"
          onClick={() => setSmsSettingsOpen(false)}
        >
          <div
            className="bg-white rounded-xl shadow-xl max-w-lg w-full p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold text-gray-900">Schedule SMS Filter</h2>
              <button onClick={() => setSmsSettingsOpen(false)} className="p-1 hover:bg-gray-100 rounded">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-sm text-gray-500 mb-4">
              Controls who gets a text when shifts are published, edited, or cancelled. Leave a section empty to text everyone (no filter).
            </p>

            <div className="space-y-5">
              <div>
                <div className="text-sm font-medium text-gray-700 mb-2">Only on these days</div>
                <div className="flex flex-wrap gap-2">
                  {[
                    { iso: 1, label: 'Mon' }, { iso: 2, label: 'Tue' }, { iso: 3, label: 'Wed' },
                    { iso: 4, label: 'Thu' }, { iso: 5, label: 'Fri' }, { iso: 6, label: 'Sat' },
                    { iso: 7, label: 'Sun' },
                  ].map(({ iso, label }) => {
                    const selected = smsSettings.daysOfWeek?.includes(iso) ?? false;
                    return (
                      <button
                        key={iso}
                        type="button"
                        onClick={() => setSmsSettings((s) => {
                          const cur = new Set(s.daysOfWeek ?? []);
                          if (cur.has(iso)) cur.delete(iso); else cur.add(iso);
                          const arr = Array.from(cur).sort();
                          return { ...s, daysOfWeek: arr.length === 0 ? null : arr };
                        })}
                        className={cn(
                          'px-3 py-1.5 text-sm rounded-lg border',
                          selected
                            ? 'bg-teal-600 text-white border-teal-600'
                            : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50',
                        )}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-gray-400 mt-1">
                  {smsSettings.daysOfWeek == null ? 'All days' : `${smsSettings.daysOfWeek.length} day(s) selected`}
                </p>
              </div>

              <div>
                <div className="text-sm font-medium text-gray-700 mb-2">Only these departments</div>
                <div className="flex flex-wrap gap-2">
                  {departments.map((d) => {
                    const selected = smsSettings.departmentIds?.includes(d.id) ?? false;
                    return (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => setSmsSettings((s) => {
                          const cur = new Set(s.departmentIds ?? []);
                          if (cur.has(d.id)) cur.delete(d.id); else cur.add(d.id);
                          const arr = Array.from(cur);
                          return { ...s, departmentIds: arr.length === 0 ? null : arr };
                        })}
                        className={cn(
                          'px-3 py-1.5 text-sm rounded-lg border',
                          selected
                            ? 'bg-teal-600 text-white border-teal-600'
                            : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50',
                        )}
                      >
                        {d.name}
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-gray-400 mt-1">
                  {smsSettings.departmentIds == null ? 'All departments' : `${smsSettings.departmentIds.length} dept(s) selected`}
                </p>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <div className="text-sm font-medium text-gray-700">Only these employees</div>
                  {smsSettings.employeeIds != null && smsSettings.employeeIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSmsSettings((s) => ({ ...s, employeeIds: null }))}
                      className="text-xs text-gray-500 hover:text-gray-700 underline"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  value={smsEmpSearch}
                  onChange={(e) => setSmsEmpSearch(e.target.value)}
                  placeholder="Search employees…"
                  className="w-full mb-2 px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-teal-500"
                />
                <div className="max-h-48 overflow-y-auto border border-gray-200 rounded-lg divide-y divide-gray-100">
                  {(() => {
                    const q = smsEmpSearch.trim().toLowerCase();
                    const list = employees
                      .filter((e) => !q || `${e.first_name} ${e.last_name}`.toLowerCase().includes(q))
                      .sort((a, b) => a.last_name.localeCompare(b.last_name));
                    if (list.length === 0) {
                      return <div className="px-3 py-2 text-xs text-gray-400">No employees match</div>;
                    }
                    return list.map((e) => {
                      const selected = smsSettings.employeeIds?.includes(e.id) ?? false;
                      return (
                        <label
                          key={e.id}
                          className="flex items-center gap-2 px-3 py-1.5 text-sm hover:bg-gray-50 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={selected}
                            onChange={() => setSmsSettings((s) => {
                              const cur = new Set(s.employeeIds ?? []);
                              if (cur.has(e.id)) cur.delete(e.id); else cur.add(e.id);
                              const arr = Array.from(cur);
                              return { ...s, employeeIds: arr.length === 0 ? null : arr };
                            })}
                            className="rounded"
                          />
                          <span className="text-gray-800">{e.first_name} {e.last_name}</span>
                        </label>
                      );
                    });
                  })()}
                </div>
                <p className="text-xs text-gray-400 mt-1">
                  {smsSettings.employeeIds == null || smsSettings.employeeIds.length === 0
                    ? 'All employees'
                    : `${smsSettings.employeeIds.length} employee(s) selected`}
                </p>
              </div>

              <div>
                <div className="text-sm font-medium text-gray-700 mb-2">Send SMS for</div>
                <div className="space-y-1.5">
                  {([
                    ['onPublish', 'Publish (new shift sent out)'],
                    ['onUpdate',  'Updates (time changed on a published shift)'],
                    ['onCancel',  'Cancellations'],
                  ] as const).map(([key, label]) => (
                    <label key={key} className="flex items-center gap-2 text-sm text-gray-700">
                      <input
                        type="checkbox"
                        checked={smsSettings[key]}
                        onChange={(e) => setSmsSettings((s) => ({ ...s, [key]: e.target.checked }))}
                        className="rounded"
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-2">
              <button
                onClick={() => setSmsSettingsOpen(false)}
                className="px-3 py-2 text-sm font-medium bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200"
              >
                Cancel
              </button>
              <button
                onClick={saveSmsSettings}
                disabled={smsSettingsSaving}
                className="flex items-center gap-1.5 px-3 py-2 text-sm font-medium bg-teal-600 text-white rounded-lg hover:bg-teal-700 disabled:opacity-50"
              >
                {smsSettingsSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                Save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function getMonday(): string {
  const d = new Date();
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  return new Date(d.setDate(diff)).toISOString().split('T')[0];
}

function getSunday(mondayStr: string): string {
  const d = new Date(mondayStr);
  d.setDate(d.getDate() + 6);
  return d.toISOString().split('T')[0];
}

function getWeekDates(mondayStr: string): string[] {
  const dates: string[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(mondayStr);
    d.setDate(d.getDate() + i);
    dates.push(d.toISOString().split('T')[0]);
  }
  return dates;
}

function formatDate(d: string): string {
  return formatDateSafe(d, { month: 'short', day: 'numeric' });
}

function formatShortDate(d: string): string {
  return formatDateSafe(d, { month: 'numeric', day: 'numeric' });
}

/** Count how many shifts the bulk_create call will produce — used by the
 *  modal's live preview ("Will create N shifts..."). */
function estimateShiftCount(startStr: string, endStr: string, days: Set<number>): number {
  if (!startStr || !endStr || days.size === 0) return 0;
  const start = new Date(startStr + 'T12:00:00');
  const end = new Date(endStr + 'T12:00:00');
  if (end < start) return 0;
  let count = 0;
  const cursor = new Date(start);
  while (cursor <= end) {
    if (days.has(cursor.getDay())) count++;
    cursor.setDate(cursor.getDate() + 1);
  }
  return count;
}
