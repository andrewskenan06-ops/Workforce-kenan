'use client';

// Workforce — Employee management for the multi-tenant ERP.

import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Users, Plus, Search, Loader2, UserPlus, MapPin, Clock,
  DollarSign, X, Check, Pencil, ChevronRight, CalendarDays,
  Briefcase, UserCheck, UserMinus, Filter, MessageSquarePlus,
  Building2, Palmtree,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { QuickLogModal } from '@/components/workforce/quick-log-modal';
import { formatDateSafe, parseDate } from '@/lib/dates';

// US phone formatter — strips non-digits, drops a leading 1, formats as (XXX) XXX-XXXX
// while the user types. Server stores E.164 (+1XXXXXXXXXX) for Twilio.
function formatPhoneDisplay(raw: string): string {
  const digits = raw.replace(/\D/g, '').replace(/^1/, '').slice(0, 10);
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}
function phoneDigits(formatted: string): string {
  return formatted.replace(/\D/g, '').replace(/^1/, '');
}
function phoneToE164(formatted: string): string | null {
  const d = phoneDigits(formatted);
  return d.length === 10 ? `+1${d}` : null;
}

/* ---------- types ---------- */

interface Employee {
  id: number;
  employee_number: string;
  first_name: string;
  last_name: string;
  preferred_name: string | null;
  email: string | null;
  phone: string | null;
  department_id: number | null;
  department_name: string | null;
  position_id: number | null;
  employment_type: string;
  employment_status: string;
  hire_date: string;
  termination_date: string | null;
  photo_url: string | null;
  pay_type: string;
  pay_rate: number | null;
  geo_fence_enabled: boolean;
  allow_mobile_clock: boolean;
  default_start_time: string | null;
  default_end_time: string | null;
  netsuite_id: string | null;
  payroll_item_regular_id: number | null;
  payroll_item_overtime_id: number | null;
  allow_multiple_positions: boolean;
}

interface ExtraPositionRow {
  role_label: string;
  payroll_item_regular_id: string; // store as string for the <select> binding
  payroll_item_overtime_id: string;
}

interface PayrollItem {
  internal_id: number;
  name: string;
  is_overtime: boolean;
}

interface DepartmentOption {
  id: number;
  name: string;
}

interface AccrualRow {
  accrual_type: string;
  balance_hours: number | string;
}

// Single consolidated PTO bucket — vacation/sick/personal are no longer
// tracked separately. Legacy balances (if any) are migrated to 'pto' on
// edit so the admin sees one combined number.
const PTO_KEY = 'pto';
const LEGACY_PTO_TYPES = ['vacation', 'sick', 'personal'] as const;

type StatusFilter = 'active' | 'terminated' | 'all';

const STATUS_TABS: { key: StatusFilter; label: string }[] = [
  { key: 'active', label: 'Active' },
  { key: 'terminated', label: 'Inactive' },
  { key: 'all', label: 'All' },
];

const EMPLOYMENT_TYPES = [
  { value: 'full_time', label: 'Full-time' },
  { value: 'part_time', label: 'Part-time' },
  { value: 'contract', label: 'Contract' },
  { value: 'seasonal', label: 'Seasonal' },
];

const PAY_TYPES = [
  { value: 'hourly', label: 'Hourly' },
  { value: 'salary', label: 'Salary' },
];

const STATUS_BADGE: Record<string, { bg: string; text: string; label: string }> = {
  active:     { bg: 'bg-emerald-100', text: 'text-emerald-700', label: 'Active' },
  on_leave:   { bg: 'bg-amber-100',   text: 'text-amber-700',   label: 'On Leave' },
  terminated: { bg: 'bg-gray-200',    text: 'text-gray-600',    label: 'Inactive' },
};

/* ---------- form ---------- */

interface FormState {
  employee_number: string;
  first_name: string;
  last_name: string;
  preferred_name: string;
  email: string;
  phone: string;
  hire_date: string;
  employment_type: string;
  employment_status: string;
  pay_type: string;
  pay_rate: string;
  geo_fence_enabled: boolean;
  allow_mobile_clock: boolean;
  default_start_time: string;
  default_end_time: string;
  department_id: string; // empty string = unassigned
  netsuite_id: string;
  payroll_item_regular_id: string; // empty = unset
  payroll_item_overtime_id: string;
  allow_multiple_positions: boolean;
}

const EMPTY_FORM: FormState = {
  employee_number: '',
  first_name: '',
  last_name: '',
  preferred_name: '',
  email: '',
  phone: '',
  hire_date: new Date().toISOString().slice(0, 10),
  employment_type: 'full_time',
  employment_status: 'active',
  pay_type: 'hourly',
  pay_rate: '',
  geo_fence_enabled: true,
  allow_mobile_clock: true,
  default_start_time: '',
  default_end_time: '',
  department_id: '',
  netsuite_id: '',
  payroll_item_regular_id: '',
  payroll_item_overtime_id: '',
  allow_multiple_positions: false,
};

const formatDate = (d: string | null) =>
  formatDateSafe(d, { month: 'short', day: 'numeric', year: 'numeric' });

const formatPay = (type: string, rate: number | null) => {
  if (rate == null) return '—';
  const formatted = new Intl.NumberFormat('en-US', {
    style: 'currency', currency: 'USD', minimumFractionDigits: 2,
  }).format(rate);
  return type === 'salary' ? `${formatted}/yr` : `${formatted}/hr`;
};

/* ---------- component ---------- */

export default function EmployeesPage() {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Employee | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [logTarget, setLogTarget] = useState<Employee | null>(null);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('active');
  const [departments, setDepartments] = useState<DepartmentOption[]>([]);
  const [payrollItems, setPayrollItems] = useState<PayrollItem[]>([]);
  // PTO balances tied to the employee currently being edited.
  const [ptoBalances, setPtoBalances] = useState<Record<string, string>>({});
  const [ptoLoading, setPtoLoading] = useState(false);
  // Extra positions (multi-role). Only loaded/saved when allow_multiple_positions is on.
  const [extraPositions, setExtraPositions] = useState<ExtraPositionRow[]>([]);

  /* ---- fetch ---- */

  const fetchEmployees = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('q', search.trim());
      if (statusFilter !== 'all') params.set('status', statusFilter);
      const qs = params.toString();
      const url = `/api/workforce/employees${qs ? `?${qs}` : ''}`;
      const res = await fetch(url);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) setError('You need to sign in.');
        else if (res.status === 403) setError(data.error || 'Workforce module is not enabled for your tenant. Switch tenants from the sidebar.');
        else setError(data.error || 'Failed to load employees');
        setEmployees([]);
        setTotal(0);
      } else {
        const data = await res.json();
        setEmployees(data.employees ?? []);
        setTotal(data.total ?? data.employees?.length ?? 0);
      }
    } catch {
      setError('Network error loading employees');
    }
    setLoading(false);
  }, [search, statusFilter]);

  useEffect(() => {
    fetchEmployees();
  }, [fetchEmployees]);

  // Load departments once for the form dropdown + list display.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/workforce/departments');
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled) setDepartments(data.departments ?? []);
      } catch {
        /* dropdown is optional; ignore network errors */
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Load NetSuite payroll items once for the Time Bill push dropdowns.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/workforce/netsuite-payroll-items');
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled) setPayrollItems(data.items ?? []);
      } catch {
        /* optional */
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Which system (if any) employee records sync to — set on /admin/integrations.
  const [syncConnector, setSyncConnector] = useState<{ key: string; label: string } | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<{ ok: number; fail: number } | null>(null);

  useEffect(() => {
    fetch('/api/workforce/sync')
      .then((res) => res.json())
      .then((data) => setSyncConnector(data.connector ?? null))
      .catch(() => setSyncConnector(null));
  }, []);

  async function handleSyncEmployees() {
    setSyncing(true);
    setSyncResult(null);
    try {
      const res = await fetch('/api/workforce/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataset: 'employees' }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setSyncResult({ ok: data.ok_count ?? 0, fail: data.fail_count ?? 0 });
      } else {
        setError(data.error || 'Sync failed');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sync failed');
    }
    setSyncing(false);
  }

  /* ---- stats ---- */

  const stats = useMemo(() => {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const all = employees;
    // When filtered, stats should reflect the full dataset ideally.
    // We compute from what we have — the API should return filtered results,
    // but we derive stats from 'all' status when filter is 'all'.
    const active = all.filter(e => e.employment_status === 'active').length;
    const inactive = all.filter(e => e.employment_status === 'terminated').length;
    const newThisMonth = all.filter(e => {
      const hd = parseDate(e.hire_date);
      return hd ? hd >= monthStart : false;
    }).length;
    return { active, inactive, newThisMonth };
  }, [employees]);

  /* ---- form helpers ---- */

  function resetForm() {
    setForm(EMPTY_FORM);
    setEditing(null);
    setShowForm(false);
    setPtoBalances({});
    setExtraPositions([]);
  }

  async function loadExtraPositions(employeeId: number) {
    try {
      const res = await fetch(`/api/workforce/employees/${employeeId}/positions`);
      if (!res.ok) return;
      const data = await res.json();
      const rows = (data.positions ?? []) as Array<{ role_label: string | null; payroll_item_regular_id: number; payroll_item_overtime_id: number | null }>;
      setExtraPositions(rows.map((r) => ({
        role_label: r.role_label ?? '',
        payroll_item_regular_id: String(r.payroll_item_regular_id),
        payroll_item_overtime_id: r.payroll_item_overtime_id != null ? String(r.payroll_item_overtime_id) : '',
      })));
    } catch {
      /* optional */
    }
  }

  function openCreate() {
    resetForm();
    setShowForm(true);
  }

  async function loadAccruals(employeeId: number) {
    setPtoLoading(true);
    setPtoBalances({});
    try {
      const res = await fetch(`/api/workforce/employees/${employeeId}/accruals`);
      if (!res.ok) return;
      const data = await res.json();
      // Roll the consolidated bucket + any legacy buckets into a single PTO total.
      let total = 0;
      for (const row of (data.accruals ?? []) as AccrualRow[]) {
        if (row.accrual_type !== PTO_KEY && !LEGACY_PTO_TYPES.includes(row.accrual_type as typeof LEGACY_PTO_TYPES[number])) continue;
        const n = Number(row.balance_hours);
        if (Number.isFinite(n)) total += n;
      }
      setPtoBalances({ [PTO_KEY]: total > 0 ? String(total) : '' });
    } catch {
      /* ignore */
    } finally {
      setPtoLoading(false);
    }
  }

  function openEdit(emp: Employee) {
    setEditing(emp);
    setForm({
      employee_number: emp.employee_number,
      first_name: emp.first_name,
      last_name: emp.last_name,
      preferred_name: emp.preferred_name ?? '',
      email: emp.email ?? '',
      phone: formatPhoneDisplay(emp.phone ?? ''),
      hire_date: emp.hire_date?.slice(0, 10) ?? '',
      employment_type: emp.employment_type,
      employment_status: emp.employment_status,
      pay_type: emp.pay_type,
      pay_rate: emp.pay_rate?.toString() ?? '',
      geo_fence_enabled: emp.geo_fence_enabled,
      allow_mobile_clock: emp.allow_mobile_clock,
      default_start_time: emp.default_start_time?.slice(0, 5) ?? '',
      default_end_time: emp.default_end_time?.slice(0, 5) ?? '',
      department_id: emp.department_id != null ? String(emp.department_id) : '',
      netsuite_id: emp.netsuite_id ?? '',
      payroll_item_regular_id: emp.payroll_item_regular_id != null ? String(emp.payroll_item_regular_id) : '',
      payroll_item_overtime_id: emp.payroll_item_overtime_id != null ? String(emp.payroll_item_overtime_id) : '',
      allow_multiple_positions: !!emp.allow_multiple_positions,
    });
    setShowForm(true);
    setExtraPositions([]);
    loadAccruals(emp.id);
    if (emp.allow_multiple_positions) loadExtraPositions(emp.id);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');

    // PTO is required — block submit if blank or invalid.
    const ptoRaw = (ptoBalances[PTO_KEY] ?? '').trim();
    const ptoNum = Number(ptoRaw);
    if (ptoRaw === '' || !Number.isFinite(ptoNum) || ptoNum < 0) {
      setError('PTO hours is required (use 0 for none).');
      return;
    }

    // Phone is required and must be a valid 10-digit US number — SMS depends on it.
    const phoneE164 = phoneToE164(form.phone);
    if (!phoneE164) {
      setError('A valid 10-digit phone number is required.');
      return;
    }

    setSaving(true);

    const payload = {
      ...(editing ? { id: editing.id } : {}),
      employee_number: form.employee_number.trim(),
      first_name: form.first_name.trim(),
      last_name: form.last_name.trim(),
      preferred_name: form.preferred_name.trim() || null,
      email: form.email.trim() || null,
      phone: phoneE164,
      hire_date: form.hire_date,
      employment_type: form.employment_type,
      employment_status: form.employment_status,
      pay_type: form.pay_type,
      pay_rate: form.pay_rate.trim() === '' ? null : Number(form.pay_rate),
      geo_fence_enabled: form.geo_fence_enabled,
      allow_mobile_clock: form.allow_mobile_clock,
      default_start_time: form.default_start_time.trim() || null,
      default_end_time: form.default_end_time.trim() || null,
      department_id: form.department_id === '' ? null : Number(form.department_id),
      netsuite_id: form.netsuite_id.trim() || null,
      payroll_item_regular_id: form.payroll_item_regular_id === '' ? null : Number(form.payroll_item_regular_id),
      payroll_item_overtime_id: form.payroll_item_overtime_id === '' ? null : Number(form.payroll_item_overtime_id),
      allow_multiple_positions: form.allow_multiple_positions,
    };

    try {
      const res = await fetch('/api/workforce/employees', {
        method: editing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `${editing ? 'Update' : 'Create'} failed`);
      }
      const data = await res.json();
      const savedId: number | undefined = data.employee?.id ?? editing?.id;

      // Persist the (validated) PTO balance. Server only accepts 'pto'.
      if (savedId) {
        await fetch(`/api/workforce/employees/${savedId}/accruals`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ balances: { [PTO_KEY]: ptoNum } }),
        }).catch(() => null);
      }

      // Persist the extra-positions list. We always PUT (even an empty list)
      // so toggling "Allow multiple positions" off clears the rows.
      if (savedId) {
        const positionsBody = form.allow_multiple_positions
          ? extraPositions
              .filter((r) => r.payroll_item_regular_id !== '')
              .map((r) => ({
                role_label: r.role_label.trim() || null,
                payroll_item_regular_id: Number(r.payroll_item_regular_id),
                payroll_item_overtime_id: r.payroll_item_overtime_id === '' ? null : Number(r.payroll_item_overtime_id),
              }))
          : [];
        await fetch(`/api/workforce/employees/${savedId}/positions`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ positions: positionsBody }),
        }).catch(() => null);
      }

      const name = form.preferred_name.trim() || form.first_name.trim();
      setSuccess(`${editing ? 'Updated' : 'Created'} ${name} ${form.last_name.trim()}`);
      resetForm();
      fetchEmployees();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    }
    setSaving(false);
  }

  // Optimistic in-row Active ↔ Inactive toggle. Hits PUT /api/workforce/employees
  // with just { id, employment_status } so the server's updateEmployee handles
  // the termination_date stamp/clear on its own.
  const [togglingId, setTogglingId] = useState<number | null>(null);
  async function toggleStatus(emp: Employee) {
    if (togglingId) return;
    const next = emp.employment_status === 'active' ? 'terminated' : 'active';
    setTogglingId(emp.id);
    setEmployees((list) =>
      list.map((e) => (e.id === emp.id ? { ...e, employment_status: next } : e)),
    );
    try {
      const res = await fetch('/api/workforce/employees', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: emp.id, employment_status: next }),
      });
      if (!res.ok) throw new Error('Failed');
      fetchEmployees();
    } catch {
      // Roll back optimistic update
      setEmployees((list) =>
        list.map((e) => (e.id === emp.id ? { ...e, employment_status: emp.employment_status } : e)),
      );
      setError('Failed to update status');
    } finally {
      setTogglingId(null);
    }
  }

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    fetchEmployees();
  }

  /* ---- render ---- */

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
            <div className="w-10 h-10 bg-blue-100 rounded-xl flex items-center justify-center">
              <Users className="w-5 h-5 text-blue-600" />
            </div>
            Employees
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            Employee records for the active tenant.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {syncConnector ? (
            <button
              onClick={handleSyncEmployees}
              disabled={syncing}
              className="px-3 py-2.5 text-sm text-gray-700 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 flex items-center gap-2 shadow-sm transition-colors disabled:opacity-50"
              title={`Push employee records to ${syncConnector.label}`}
            >
              {syncing ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserCheck className="w-4 h-4" />}
              Sync to {syncConnector.label}
            </button>
          ) : (
            <a
              href="/admin/integrations"
              className="px-3 py-2.5 text-sm text-blue-700 border border-blue-200 rounded-xl hover:bg-blue-50 flex items-center gap-2 transition-colors"
              title="Connect NetSuite, a webhook, or another system to enable syncing"
            >
              <UserCheck className="w-4 h-4" /> Connect a system to sync
            </a>
          )}
          <button
            onClick={openCreate}
            className="px-4 py-2.5 text-sm text-white bg-blue-600 rounded-xl hover:bg-blue-700 flex items-center gap-2 shadow-sm transition-colors"
          >
            <UserPlus className="w-4 h-4" /> Add Employee
          </button>
        </div>
      </div>
      {syncResult && (
        <div className="text-xs bg-white border border-gray-200 rounded-xl px-4 py-2 flex items-center justify-between">
          <span className="text-gray-700">
            Synced <span className="font-semibold text-emerald-700">{syncResult.ok}</span>
            {syncResult.fail > 0 && <> · <span className="font-semibold text-red-700">{syncResult.fail} failed</span></>}
          </span>
          <button onClick={() => setSyncResult(null)} className="text-gray-400 hover:text-gray-600">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Quick stats */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          icon={<UserCheck className="w-5 h-5 text-emerald-600" />}
          iconBg="bg-emerald-100"
          label="Active Employees"
          value={statusFilter === 'all' ? stats.active : (statusFilter === 'active' ? total : stats.active)}
        />
        <StatCard
          icon={<UserMinus className="w-5 h-5 text-gray-500" />}
          iconBg="bg-gray-100"
          label="Inactive"
          value={statusFilter === 'terminated' ? total : stats.inactive}
        />
        <StatCard
          icon={<UserPlus className="w-5 h-5 text-blue-600" />}
          iconBg="bg-blue-100"
          label="New This Month"
          value={stats.newThisMonth}
        />
      </div>

      {/* Search + status tabs */}
      <div className="flex flex-col sm:flex-row gap-4 items-start sm:items-center justify-between">
        <form onSubmit={handleSearchSubmit} className="flex gap-2 flex-1 max-w-md">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text" value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name or employee number..."
              className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
            />
          </div>
          <button type="submit" className="px-4 py-2 text-sm text-gray-600 bg-gray-100 rounded-xl hover:bg-gray-200 transition-colors">
            Search
          </button>
        </form>

        <div className="flex items-center gap-1 bg-gray-100 rounded-xl p-1">
          {STATUS_TABS.map((tab) => (
            <button
              key={tab.key}
              onClick={() => setStatusFilter(tab.key)}
              className={cn(
                'px-3 py-1.5 text-xs font-medium rounded-lg transition-colors',
                statusFilter === tab.key
                  ? 'bg-white text-gray-900 shadow-sm'
                  : 'text-gray-500 hover:text-gray-700'
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Messages */}
      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center justify-between">
          {error}
          <button onClick={() => setError('')}><X className="w-4 h-4" /></button>
        </div>
      )}
      {success && (
        <div className="text-sm text-green-600 bg-green-50 border border-green-200 rounded-xl px-4 py-3 flex items-center justify-between">
          {success}
          <button onClick={() => setSuccess('')} className="ml-2"><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* Slide-out form */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex justify-end">
          {/* Backdrop */}
          <div className="absolute inset-0 bg-black/20" onClick={resetForm} />

          {/* Panel */}
          <div className="relative w-full max-w-lg bg-white shadow-xl overflow-y-auto">
            <div className="sticky top-0 bg-white border-b border-gray-200 px-6 py-4 flex items-center justify-between z-10">
              <h2 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
                {editing ? (
                  <>
                    <Pencil className="w-4 h-4 text-gray-400" />
                    Edit {editing.first_name} {editing.last_name}
                  </>
                ) : (
                  <>
                    <UserPlus className="w-4 h-4 text-blue-600" />
                    New Employee
                  </>
                )}
              </h2>
              <button onClick={resetForm} className="p-1.5 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-5">
              {/* Identity */}
              <Field label="Employee number" required>
                <input
                  type="text" value={form.employee_number}
                  onChange={(e) => setForm({ ...form, employee_number: e.target.value })}
                  required
                  placeholder="EMP-001"
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                />
              </Field>

              <div className="grid grid-cols-2 gap-4">
                <Field label="First name" required>
                  <input
                    type="text" value={form.first_name}
                    onChange={(e) => setForm({ ...form, first_name: e.target.value })}
                    required
                    className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                  />
                </Field>
                <Field label="Last name" required>
                  <input
                    type="text" value={form.last_name}
                    onChange={(e) => setForm({ ...form, last_name: e.target.value })}
                    required
                    className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                  />
                </Field>
              </div>

              <Field label="Preferred name">
                <input
                  type="text" value={form.preferred_name}
                  onChange={(e) => setForm({ ...form, preferred_name: e.target.value })}
                  placeholder="Nickname or goes-by name"
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                />
              </Field>

              <Field label="NetSuite internal ID">
                <input
                  type="text" inputMode="numeric"
                  value={form.netsuite_id}
                  onChange={(e) => setForm({ ...form, netsuite_id: e.target.value.replace(/[^0-9]/g, '') })}
                  placeholder="e.g. 1234"
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                />
                <p className="text-[11px] text-gray-500 mt-1">
                  Required for syncing time entries to NetSuite. Find this on the employee's NS record.
                </p>
              </Field>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label="NS payroll item — Regular">
                  <select
                    value={form.payroll_item_regular_id}
                    onChange={(e) => setForm({ ...form, payroll_item_regular_id: e.target.value })}
                    className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                  >
                    <option value="">— Unset —</option>
                    {payrollItems.filter((p) => !p.is_overtime).map((p) => (
                      <option key={p.internal_id} value={p.internal_id}>
                        {p.name} (#{p.internal_id})
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="NS payroll item — Overtime">
                  <select
                    value={form.payroll_item_overtime_id}
                    onChange={(e) => setForm({ ...form, payroll_item_overtime_id: e.target.value })}
                    className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                  >
                    <option value="">— Unset —</option>
                    {payrollItems.filter((p) => p.is_overtime).map((p) => (
                      <option key={p.internal_id} value={p.internal_id}>
                        {p.name} (#{p.internal_id})
                      </option>
                    ))}
                  </select>
                </Field>
              </div>

              {/* Multi-position toggle + extras list. The pair above is the
                  employee's primary/default role. Anything added here is an
                  additional role they can pick from at the clock terminal. */}
              <div>
                <label className="flex items-start gap-3 text-sm text-gray-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.allow_multiple_positions}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setForm({ ...form, allow_multiple_positions: next });
                      if (next && editing && extraPositions.length === 0) loadExtraPositions(editing.id);
                      if (!next) setExtraPositions([]);
                    }}
                    className="mt-0.5 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>
                    <span className="font-medium">Allow multiple positions</span>
                    <span className="block text-[11px] text-gray-500 mt-0.5">
                      Employee picks their role at the clock terminal. Each role uses its own NetSuite payroll items.
                    </span>
                  </span>
                </label>

                {form.allow_multiple_positions && (
                  <div className="mt-3 space-y-2 border-l-2 border-blue-100 pl-3">
                    {extraPositions.length === 0 && (
                      <p className="text-[11px] text-gray-400">
                        No additional roles yet. Add one below — the primary above is always available.
                      </p>
                    )}
                    {extraPositions.map((row, idx) => (
                      <div key={idx} className="space-y-2 border border-gray-200 rounded-lg p-2.5 bg-gray-50/50">
                        <div className="flex items-end gap-2">
                          <div className="flex-1">
                            <label className="block text-[10px] uppercase tracking-wider text-gray-500 mb-1">Role</label>
                            <input
                              type="text"
                              value={row.role_label}
                              onChange={(e) => {
                                const next = [...extraPositions];
                                next[idx] = { ...next[idx], role_label: e.target.value };
                                setExtraPositions(next);
                              }}
                              placeholder="e.g. Sales Manager"
                              className="w-full px-2 py-2 border border-gray-300 rounded-lg text-xs focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => setExtraPositions(extraPositions.filter((_, i) => i !== idx))}
                            className="px-2 py-2 text-xs text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                            title="Remove role"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] uppercase tracking-wider text-gray-500 mb-1">Payroll item — Regular</label>
                            <select
                              value={row.payroll_item_regular_id}
                              onChange={(e) => {
                                const next = [...extraPositions];
                                next[idx] = { ...next[idx], payroll_item_regular_id: e.target.value };
                                setExtraPositions(next);
                              }}
                              className="w-full px-2 py-2 border border-gray-300 rounded-lg text-xs focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                            >
                              <option value="">— Select item —</option>
                              {payrollItems.filter((p) => !p.is_overtime).map((p) => (
                                <option key={p.internal_id} value={p.internal_id}>
                                  {p.name}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-[10px] uppercase tracking-wider text-gray-500 mb-1">Payroll item — Overtime</label>
                            <select
                              value={row.payroll_item_overtime_id}
                              onChange={(e) => {
                                const next = [...extraPositions];
                                next[idx] = { ...next[idx], payroll_item_overtime_id: e.target.value };
                                setExtraPositions(next);
                              }}
                              className="w-full px-2 py-2 border border-gray-300 rounded-lg text-xs focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                            >
                              <option value="">— None —</option>
                              {payrollItems.filter((p) => p.is_overtime).map((p) => (
                                <option key={p.internal_id} value={p.internal_id}>
                                  {p.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => setExtraPositions([
                        ...extraPositions,
                        { role_label: '', payroll_item_regular_id: '', payroll_item_overtime_id: '' },
                      ])}
                      className="text-xs text-blue-600 hover:text-blue-700 font-medium inline-flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add another role
                    </button>
                  </div>
                )}
              </div>

              {/* Contact */}
              <div className="border-t border-gray-100 pt-5">
                <h3 className="text-sm font-semibold text-gray-700 mb-3">Contact</h3>
                <div className="space-y-4">
                  <Field label="Email">
                    <input
                      type="email" value={form.email}
                      onChange={(e) => setForm({ ...form, email: e.target.value })}
                      className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                    />
                  </Field>
                  <Field label="Phone *">
                    <input
                      type="tel" inputMode="tel" required
                      value={form.phone}
                      onChange={(e) => setForm({ ...form, phone: formatPhoneDisplay(e.target.value) })}
                      placeholder="(555) 123-4567"
                      className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                    />
                  </Field>
                </div>
              </div>

              {/* Employment */}
              <div className="border-t border-gray-100 pt-5">
                <h3 className="text-sm font-semibold text-gray-700 mb-3 flex items-center gap-2">
                  <Briefcase className="w-4 h-4 text-gray-400" />
                  Employment
                </h3>
                <div className="space-y-4">
                  <Field label="Hire date" required>
                    <input
                      type="date" value={form.hire_date}
                      onChange={(e) => setForm({ ...form, hire_date: e.target.value })}
                      required
                      className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                    />
                  </Field>
                  <Field label="Department">
                    <div className="relative">
                      <Building2 className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <select
                        value={form.department_id}
                        onChange={(e) => setForm({ ...form, department_id: e.target.value })}
                        className="w-full pl-9 pr-3 py-2.5 border border-gray-300 rounded-xl text-sm bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                      >
                        <option value="">— Unassigned —</option>
                        {departments.map(d => (
                          <option key={d.id} value={d.id}>{d.name}</option>
                        ))}
                      </select>
                    </div>
                    {departments.length === 0 && (
                      <p className="mt-1 text-[11px] text-gray-400">
                        No departments yet — add them in <span className="font-medium">Workforce Setup</span>.
                      </p>
                    )}
                  </Field>
                  <div className="grid grid-cols-2 gap-4">
                    <Field label="Employment type">
                      <select
                        value={form.employment_type}
                        onChange={(e) => setForm({ ...form, employment_type: e.target.value })}
                        className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                      >
                        {EMPLOYMENT_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                      </select>
                    </Field>
                    {editing && (
                      <Field label="Status">
                        <div className="flex items-center gap-1 bg-gray-100 rounded-xl p-1">
                          <button
                            type="button"
                            onClick={() => setForm({ ...form, employment_status: 'active' })}
                            className={cn(
                              'flex-1 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors',
                              form.employment_status === 'active'
                                ? 'bg-emerald-600 text-white shadow-sm'
                                : 'text-gray-500 hover:text-gray-700'
                            )}
                          >
                            Active
                          </button>
                          <button
                            type="button"
                            onClick={() => setForm({ ...form, employment_status: 'terminated' })}
                            className={cn(
                              'flex-1 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors',
                              form.employment_status === 'terminated'
                                ? 'bg-gray-700 text-white shadow-sm'
                                : 'text-gray-500 hover:text-gray-700'
                            )}
                          >
                            Inactive
                          </button>
                        </div>
                      </Field>
                    )}
                  </div>
                </div>
              </div>

              {/* Pay */}
              <div className="border-t border-gray-100 pt-5">
                <h3 className="text-sm font-semibold text-gray-700 mb-3 flex items-center gap-2">
                  <DollarSign className="w-4 h-4 text-gray-400" />
                  Compensation
                </h3>
                <div className="grid grid-cols-2 gap-4">
                  <Field label="Pay type">
                    <select
                      value={form.pay_type}
                      onChange={(e) => setForm({ ...form, pay_type: e.target.value })}
                      className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                    >
                      {PAY_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                    </select>
                  </Field>
                  <Field label="Pay rate">
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm">$</span>
                      <input
                        type="number" step="0.01" min="0" value={form.pay_rate}
                        onChange={(e) => setForm({ ...form, pay_rate: e.target.value })}
                        placeholder={form.pay_type === 'salary' ? '55000.00' : '25.00'}
                        className="w-full pl-7 pr-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                      />
                    </div>
                  </Field>
                </div>
              </div>

              {/* PTO balance — single consolidated bucket, required */}
              <div className="border-t border-gray-100 pt-5">
                <h3 className="text-sm font-semibold text-gray-700 mb-1 flex items-center gap-2">
                  <Palmtree className="w-4 h-4 text-gray-400" />
                  PTO Hours
                </h3>
                <p className="text-[11px] text-gray-400 mb-3">
                  Hours currently available. Use <span className="font-mono">0</span> if the employee has none yet.
                  {editing && ' Changes write a manual adjustment to the ledger.'}
                </p>
                {ptoLoading ? (
                  <div className="text-xs text-gray-400 flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading balance…
                  </div>
                ) : (
                  <Field label="PTO hours available" required>
                    <div className="relative max-w-xs">
                      <input
                        type="number"
                        step="0.25"
                        min="0"
                        required
                        value={ptoBalances[PTO_KEY] ?? ''}
                        onChange={(e) =>
                          setPtoBalances({ [PTO_KEY]: e.target.value })
                        }
                        placeholder="0"
                        className="w-full pr-10 pl-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                      />
                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-gray-400">hrs</span>
                    </div>
                  </Field>
                )}
              </div>

              {/* Workforce settings */}
              <div className="border-t border-gray-100 pt-5">
                <h3 className="text-sm font-semibold text-gray-700 mb-3 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-gray-400" />
                  Time & Location
                </h3>
                <div className="grid grid-cols-2 gap-4 mb-3">
                  <Field label="Default start time">
                    <input
                      type="time" value={form.default_start_time}
                      onChange={(e) => setForm({ ...form, default_start_time: e.target.value })}
                      className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                    />
                  </Field>
                  <Field label="Default end time">
                    <input
                      type="time" value={form.default_end_time}
                      onChange={(e) => setForm({ ...form, default_end_time: e.target.value })}
                      className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                    />
                  </Field>
                </div>
                <p className="text-[11px] text-gray-400 -mt-2 mb-3">
                  Optional. Used by weekday auto-fill — leave blank to use tenant business hours.
                </p>
                <div className="space-y-3">
                  <label className="flex items-center gap-3 text-sm text-gray-700 cursor-pointer">
                    <input
                      type="checkbox" checked={form.geo_fence_enabled}
                      onChange={(e) => setForm({ ...form, geo_fence_enabled: e.target.checked })}
                      className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span className="flex items-center gap-2">
                      <MapPin className="w-4 h-4 text-gray-400" />
                      Geo-fence enabled
                    </span>
                    <span className="text-xs text-gray-400 ml-auto">Require location for clock-in</span>
                  </label>
                  <label className="flex items-center gap-3 text-sm text-gray-700 cursor-pointer">
                    <input
                      type="checkbox" checked={form.allow_mobile_clock}
                      onChange={(e) => setForm({ ...form, allow_mobile_clock: e.target.checked })}
                      className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span className="flex items-center gap-2">
                      <Clock className="w-4 h-4 text-gray-400" />
                      Allow mobile clock-in
                    </span>
                    <span className="text-xs text-gray-400 ml-auto">Clock in from phone</span>
                  </label>
                </div>
              </div>

              {/* PIN */}
              <div>
                <h4 className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-3">Clock-In PIN</h4>
                <PinManager employeeId={editing?.id ?? null} />
              </div>

              {/* Actions */}
              <div className="border-t border-gray-100 pt-5 flex gap-3">
                <button type="submit" disabled={saving}
                  className="flex-1 px-5 py-2.5 text-sm text-white bg-blue-600 rounded-xl hover:bg-blue-700 disabled:opacity-50 flex items-center justify-center gap-2 shadow-sm transition-colors">
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  {saving ? 'Saving...' : editing ? 'Update Employee' : 'Create Employee'}
                </button>
                <button type="button" onClick={resetForm}
                  className="px-5 py-2.5 text-sm text-gray-600 bg-gray-100 rounded-xl hover:bg-gray-200 transition-colors">
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Employee list */}
      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-16 text-center text-gray-400 flex flex-col items-center gap-3">
            <Loader2 className="w-6 h-6 animate-spin" />
            <span className="text-sm">Loading employees...</span>
          </div>
        ) : employees.length === 0 ? (
          <div className="p-16 text-center text-gray-400">
            <Users className="w-10 h-10 mx-auto mb-3 opacity-40" />
            <p className="font-medium">No employees found</p>
            <p className="text-sm mt-1">
              {statusFilter !== 'all'
                ? `No ${STATUS_TABS.find(t => t.key === statusFilter)?.label.toLowerCase()} employees. Try changing the filter.`
                : 'Click "Add Employee" to create the first one.'}
            </p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
                  <tr>
                    <th className="px-4 py-3 text-left font-semibold">Employee #</th>
                    <th className="px-4 py-3 text-left font-semibold">Name</th>
                    <th className="px-4 py-3 text-left font-semibold">Department</th>
                    <th className="px-4 py-3 text-left font-semibold">Position</th>
                    <th className="px-4 py-3 text-left font-semibold">Status</th>
                    <th className="px-4 py-3 text-left font-semibold">Hire Date</th>
                    <th className="px-4 py-3 text-left font-semibold">Pay</th>
                    <th className="px-4 py-3"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {employees.map((emp) => {
                    const badge = STATUS_BADGE[emp.employment_status] ?? STATUS_BADGE.active;
                    const displayName = emp.preferred_name
                      ? `${emp.preferred_name} ${emp.last_name}`
                      : `${emp.first_name} ${emp.last_name}`;

                    return (
                      <tr
                        key={emp.id}
                        className={cn(
                          'hover:bg-gray-50/50 transition-colors',
                          emp.employment_status === 'terminated' && 'opacity-50'
                        )}
                      >
                        <td className="px-4 py-3 font-mono text-xs text-gray-700">
                          {emp.employee_number}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            {emp.photo_url ? (
                              <img src={emp.photo_url} alt="" className="w-8 h-8 rounded-full object-cover" />
                            ) : (
                              <div className="w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center text-xs font-semibold text-gray-500">
                                {emp.first_name[0]}{emp.last_name[0]}
                              </div>
                            )}
                            <div>
                              <p className="text-gray-900 font-medium">{displayName}</p>
                              {emp.preferred_name && (
                                <p className="text-xs text-gray-400">
                                  {emp.first_name} {emp.last_name}
                                </p>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          {emp.department_name ? (
                            <span className="text-gray-700">{emp.department_name}</span>
                          ) : (
                            <span className="text-amber-600 text-xs font-medium bg-amber-50 px-2 py-0.5 rounded-full">
                              Unassigned
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-gray-500">
                          {emp.position_id ?? '—'}
                        </td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => toggleStatus(emp)}
                            disabled={togglingId === emp.id}
                            title="Click to toggle Active / Inactive"
                            className={cn(
                              'inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold transition-colors hover:opacity-80 disabled:opacity-50',
                              badge.bg, badge.text
                            )}
                          >
                            {badge.label}
                          </button>
                          {emp.employment_status === 'terminated' && emp.termination_date && (
                            <p className="text-[10px] text-gray-400 mt-1">
                              Inactive since {formatDate(emp.termination_date)}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-gray-500 text-xs">
                          {formatDate(emp.hire_date)}
                        </td>
                        <td className="px-4 py-3 text-gray-700 text-xs font-mono">
                          {formatPay(emp.pay_type, emp.pay_rate)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center gap-1 justify-end">
                            {emp.geo_fence_enabled && (
                              <span title="Geo-fence enabled" className="p-1 text-gray-300">
                                <MapPin className="w-3.5 h-3.5" />
                              </span>
                            )}
                            {emp.allow_mobile_clock && (
                              <span title="Mobile clock-in" className="p-1 text-gray-300">
                                <Clock className="w-3.5 h-3.5" />
                              </span>
                            )}
                            <button
                              onClick={() => setLogTarget(emp)}
                              className="p-1.5 text-gray-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-colors"
                              title="Log praise / concern"
                            >
                              <MessageSquarePlus className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => openEdit(emp)}
                              className="p-1.5 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                              title="Edit"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <ChevronRight className="w-4 h-4 text-gray-300" />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Footer count */}
            <div className="bg-gray-50 border-t border-gray-100 px-4 py-2.5 text-xs text-gray-500">
              Showing {employees.length} of {total} employee{total !== 1 ? 's' : ''}
            </div>
          </>
        )}
      </div>

      {/* Quick log modal */}
      <QuickLogModal
        open={!!logTarget}
        onClose={() => setLogTarget(null)}
        employeeId={logTarget?.id ?? 0}
        employeeName={logTarget ? `${logTarget.first_name} ${logTarget.last_name}` : ''}
      />
    </div>
  );
}

/* ---------- sub-components ---------- */

function StatCard({ icon, iconBg, label, value }: {
  icon: React.ReactNode;
  iconBg: string;
  label: string;
  value: number;
}) {
  return (
    <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm flex items-center gap-4">
      <div className={cn('w-10 h-10 rounded-xl flex items-center justify-center', iconBg)}>
        {icon}
      </div>
      <div>
        <p className="text-2xl font-bold text-gray-900">{value}</p>
        <p className="text-xs text-gray-500 font-medium">{label}</p>
      </div>
    </div>
  );
}

function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">
        {label}
        {required && <span className="text-red-500 ml-0.5">*</span>}
      </label>
      {children}
    </div>
  );
}

function PinManager({ employeeId }: { employeeId: number | null }) {
  const [pin, setPin] = useState('');
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ success: boolean; error?: string } | null>(null);

  if (!employeeId) {
    return <p className="text-xs text-gray-400">Save the employee first, then set their PIN.</p>;
  }

  async function handleSetPin() {
    if (!/^\d{3,6}$/.test(pin)) {
      setResult({ success: false, error: 'PIN must be 3-6 digits' });
      return;
    }
    setSaving(true);
    setResult(null);
    try {
      const res = await fetch('/api/workforce/terminal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'set_pin', employee_id: employeeId, pin }),
      });
      const data = await res.json();
      setResult(data);
      if (data.success) setPin('');
    } catch {
      setResult({ success: false, error: 'Network error' });
    }
    setSaving(false);
  }

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <input
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={6}
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
          placeholder="3-6 digit PIN"
          className="flex-1 border border-gray-300 rounded-lg px-3 py-2 text-sm font-mono tracking-widest focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
        />
        <button
          type="button"
          onClick={handleSetPin}
          disabled={saving || pin.length < 4}
          className="px-4 py-2 text-sm font-medium bg-gray-800 text-white rounded-lg hover:bg-gray-700 disabled:opacity-50"
        >
          {saving ? '...' : 'Set PIN'}
        </button>
      </div>
      {result && (
        <p className={cn('text-xs', result.success ? 'text-green-600' : 'text-red-600')}>
          {result.success ? 'PIN set successfully' : result.error}
        </p>
      )}
      <p className="text-[10px] text-gray-400">Employee uses this PIN to clock in/out at the terminal</p>
    </div>
  );
}
