'use client';

// Workforce Setup — single admin page for all workforce configuration.
// Accordion sections for departments, positions, shifts, holidays, OT, breaks, PTO, earnings, deductions.
// All data flows through /api/workforce/config.

import { useState, useEffect, useCallback, FormEvent } from 'react';
import {
  Building2, Briefcase, Clock, Calendar, AlertTriangle, Coffee,
  CalendarDays, DollarSign, CreditCard, Plus, Trash2,
  ChevronDown, ChevronRight, Check, X, Loader2, Settings,
} from 'lucide-react';
import { cn } from '@/lib/utils';

/* -------------------------------------------------------------------------- */
/*  Types                                                                      */
/* -------------------------------------------------------------------------- */

interface Department {
  id: number; code: string; name: string; description: string | null;
  employee_count: number; is_active: boolean;
}
interface Position {
  id: number; code: string; title: string; description: string | null;
  department_id: number | null; department_name: string | null;
  pay_type: string; default_pay_rate: number | null;
}
interface ShiftTemplate {
  id: number; code: string; name: string; start_time: string; end_time: string;
  break_minutes: number; shift_type: string; color: string;
}
interface Holiday {
  id: number; name: string; holiday_date: string; holiday_type: string;
  pay_multiplier: number; is_paid_day_off: boolean; recurring_annually: boolean;
}
interface OtRule {
  id: number; name: string; state: string | null;
  weekly_ot_threshold: number; weekly_ot_multiplier: number;
  daily_ot_enabled: boolean; daily_ot_threshold: number; daily_ot_multiplier: number;
  is_default: boolean;
}
interface BreakRule {
  id: number; name: string; state: string | null;
  meal_break_required: boolean; meal_break_after_hours: number;
  meal_break_duration_min: number; meal_break_paid: boolean;
  rest_break_required: boolean; rest_break_every_hours: number;
  rest_break_duration_min: number; auto_deduct_break: boolean;
}
interface AccrualPolicy {
  id: number; name: string; accrual_type: string; accrual_frequency: string;
  accrual_rate: number; waiting_period_days: number;
  max_balance: number | null; max_carryover: number | null;
  payout_on_termination: boolean;
}
interface EarningType {
  id: number; code: string; name: string; category: string;
  multiplier: number; is_taxable: boolean;
}
interface DeductionType {
  id: number; code: string; name: string; category: string;
  tax_treatment: string; calculation_type: string;
  default_amount: number | null; default_percent: number | null;
  annual_limit: number | null; employer_match: boolean;
}

interface AllConfig {
  departments: Department[];
  positions: Position[];
  shiftTemplates: ShiftTemplate[];
  holidays: Holiday[];
  otRules: OtRule[];
  breakRules: BreakRule[];
  accrualPolicies: AccrualPolicy[];
  earningTypes: EarningType[];
  deductionTypes: DeductionType[];
}

const EMPTY_CONFIG: AllConfig = {
  departments: [], positions: [], shiftTemplates: [], holidays: [],
  otRules: [], breakRules: [], accrualPolicies: [], earningTypes: [], deductionTypes: [],
};

/* -------------------------------------------------------------------------- */
/*  Section metadata                                                           */
/* -------------------------------------------------------------------------- */

type SectionKey = 'departments' | 'positions' | 'shiftTemplates' | 'holidays'
  | 'otRules' | 'breakRules' | 'accrualPolicies' | 'earningTypes' | 'deductionTypes';

interface SectionMeta {
  key: SectionKey;
  entity: string;
  label: string;
  icon: typeof Building2;
  iconColor: string;
  iconBg: string;
  canDelete: boolean;
}

const SECTIONS: SectionMeta[] = [
  { key: 'departments', entity: 'departments', label: 'Departments', icon: Building2, iconColor: 'text-blue-600', iconBg: 'bg-blue-100', canDelete: true },
  { key: 'positions', entity: 'positions', label: 'Positions', icon: Briefcase, iconColor: 'text-purple-600', iconBg: 'bg-purple-100', canDelete: false },
  { key: 'shiftTemplates', entity: 'shift_templates', label: 'Shift Templates', icon: Clock, iconColor: 'text-indigo-600', iconBg: 'bg-indigo-100', canDelete: false },
  { key: 'holidays', entity: 'holidays', label: 'Holiday Calendar', icon: Calendar, iconColor: 'text-red-600', iconBg: 'bg-red-100', canDelete: true },
  { key: 'otRules', entity: 'ot_rules', label: 'Overtime Rules', icon: AlertTriangle, iconColor: 'text-amber-600', iconBg: 'bg-amber-100', canDelete: false },
  { key: 'breakRules', entity: 'break_rules', label: 'Break Rules', icon: Coffee, iconColor: 'text-emerald-600', iconBg: 'bg-emerald-100', canDelete: false },
  { key: 'accrualPolicies', entity: 'accrual_policies', label: 'PTO Accrual Policies', icon: CalendarDays, iconColor: 'text-teal-600', iconBg: 'bg-teal-100', canDelete: false },
  { key: 'earningTypes', entity: 'earning_types', label: 'Earning Types', icon: DollarSign, iconColor: 'text-green-600', iconBg: 'bg-green-100', canDelete: false },
  { key: 'deductionTypes', entity: 'deduction_types', label: 'Deduction Types', icon: CreditCard, iconColor: 'text-rose-600', iconBg: 'bg-rose-100', canDelete: false },
];

/* -------------------------------------------------------------------------- */
/*  Small helpers                                                              */
/* -------------------------------------------------------------------------- */

function Badge({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium', className)}>
      {children}
    </span>
  );
}

function StatusBadge({ active }: { active: boolean }) {
  return active
    ? <Badge className="bg-green-100 text-green-700">Active</Badge>
    : <Badge className="bg-gray-100 text-gray-500">Inactive</Badge>;
}

function TaxBadge({ treatment }: { treatment: string }) {
  const map: Record<string, string> = {
    pre_tax: 'bg-green-100 text-green-700',
    post_tax: 'bg-amber-100 text-amber-700',
    exempt: 'bg-blue-100 text-blue-700',
  };
  return <Badge className={map[treatment] ?? 'bg-gray-100 text-gray-600'}>{treatment.replace('_', ' ')}</Badge>;
}

function TypeBadge({ type }: { type: string }) {
  const map: Record<string, string> = {
    federal: 'bg-blue-100 text-blue-700',
    state: 'bg-purple-100 text-purple-700',
    company: 'bg-amber-100 text-amber-700',
    floating: 'bg-teal-100 text-teal-700',
  };
  return <Badge className={map[type] ?? 'bg-gray-100 text-gray-600'}>{type}</Badge>;
}

/* Form field helpers */
function FieldLabel({ children, required }: { children: React.ReactNode; required?: boolean }) {
  return (
    <label className="block text-xs font-medium text-gray-600 mb-1">
      {children}{required && <span className="text-red-500 ml-0.5">*</span>}
    </label>
  );
}

const inputCls = 'w-full rounded-lg border border-gray-300 px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent';
const selectCls = cn(inputCls, 'bg-white');
const checkboxCls = 'rounded border-gray-300 text-orange-600 focus:ring-orange-500';

/* -------------------------------------------------------------------------- */
/*  Main page                                                                  */
/* -------------------------------------------------------------------------- */

export default function WorkforceSetupPage() {
  const [config, setConfig] = useState<AllConfig>(EMPTY_CONFIG);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [expanded, setExpanded] = useState<Set<SectionKey>>(new Set());
  const [addingTo, setAddingTo] = useState<SectionKey | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<number | null>(null);

  /* ---- Fetch all config ---- */
  const fetchConfig = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/workforce/config?entity=all');
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Failed to load configuration');
      }
      const d = await res.json();
      setConfig({
        departments: d.departments ?? [],
        positions: d.positions ?? [],
        shiftTemplates: d.shiftTemplates ?? [],
        holidays: d.holidays ?? [],
        otRules: d.otRules ?? [],
        breakRules: d.breakRules ?? [],
        accrualPolicies: d.accrualPolicies ?? [],
        earningTypes: d.earningTypes ?? [],
        deductionTypes: d.deductionTypes ?? [],
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Network error');
    }
    setLoading(false);
  }, []);

  useEffect(() => { fetchConfig(); }, [fetchConfig]);

  /* ---- Create / Delete ---- */
  async function handleCreate(entity: string, sectionKey: SectionKey, payload: Record<string, unknown>) {
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const res = await fetch('/api/workforce/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity, action: 'create', ...payload }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Create failed');
      }
      setSuccess(`Created successfully`);
      setAddingTo(null);
      await fetchConfig();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    }
    setSaving(false);
  }

  async function handleDelete(entity: string, id: number) {
    if (!confirm('Delete this item?')) return;
    setDeleting(id);
    setError('');
    setSuccess('');
    try {
      const res = await fetch('/api/workforce/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity, action: 'delete', id }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Delete failed');
      }
      setSuccess('Deleted');
      await fetchConfig();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    }
    setDeleting(null);
  }

  function toggleSection(key: SectionKey) {
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(key)) { next.delete(key); setAddingTo(null); } else next.add(key);
      return next;
    });
  }

  /* ---- Setup checklist ---- */
  const checklist = SECTIONS.map(s => ({
    label: s.label,
    done: config[s.key].length > 0,
    icon: s.icon,
    iconColor: s.iconColor,
  }));
  const doneCount = checklist.filter(c => c.done).length;

  /* ---- Render ---- */
  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="w-6 h-6 text-orange-500 animate-spin" />
        <span className="ml-3 text-sm text-gray-500">Loading workforce configuration...</span>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
          <div className="w-10 h-10 bg-orange-100 rounded-xl flex items-center justify-center">
            <Settings className="w-5 h-5 text-orange-600" />
          </div>
          Workforce Setup
        </h1>
        <p className="text-sm text-gray-500 mt-1">Configure departments, positions, shifts, policies, and pay types before onboarding employees.</p>
      </div>

      {/* Alerts */}
      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-700 flex items-center justify-between">
          {error}
          <button onClick={() => setError('')}><X className="w-4 h-4" /></button>
        </div>
      )}
      {success && (
        <div className="bg-green-50 border border-green-200 rounded-xl px-4 py-3 text-sm text-green-700 flex items-center justify-between">
          {success}
          <button onClick={() => setSuccess('')}><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* Setup Checklist */}
      <div className="bg-white border border-gray-200 rounded-xl p-5">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-gray-900">Setup Checklist</h2>
          <span className="text-xs text-gray-500">{doneCount} / {checklist.length} configured</span>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {checklist.map(c => (
            <div key={c.label} className="flex items-center gap-2 text-sm">
              {c.done
                ? <div className="w-5 h-5 rounded-full bg-green-100 flex items-center justify-center"><Check className="w-3 h-3 text-green-600" /></div>
                : <div className="w-5 h-5 rounded-full bg-gray-100 border border-gray-300" />
              }
              <span className={cn(c.done ? 'text-gray-700' : 'text-gray-400')}>{c.label}</span>
            </div>
          ))}
        </div>
        {doneCount === checklist.length && (
          <div className="mt-3 text-sm text-green-700 font-medium flex items-center gap-1">
            <Check className="w-4 h-4" /> All sections configured. Ready to onboard employees.
          </div>
        )}
      </div>

      {/* PTO Policy — set the cap once at the tenant level (with optional
          per-department overrides) instead of typing it on every employee. */}
      <PtoPolicySection onError={setError} onSuccess={setSuccess} />

      {/* Accordion sections */}
      <div className="space-y-3">
        {SECTIONS.map(section => {
          const items = config[section.key] as unknown as Record<string, unknown>[];
          const isOpen = expanded.has(section.key);
          const Icon = section.icon;

          return (
            <div key={section.key} className="bg-white border border-gray-200 rounded-xl overflow-hidden">
              {/* Section header */}
              <button
                onClick={() => toggleSection(section.key)}
                className="w-full flex items-center justify-between px-5 py-4 hover:bg-gray-50 transition-colors"
              >
                <div className="flex items-center gap-3">
                  <div className={cn('w-8 h-8 rounded-lg flex items-center justify-center', section.iconBg)}>
                    <Icon className={cn('w-4 h-4', section.iconColor)} />
                  </div>
                  <span className="font-semibold text-gray-900">{section.label}</span>
                  <Badge className="bg-gray-100 text-gray-600">{items.length}</Badge>
                </div>
                {isOpen
                  ? <ChevronDown className="w-5 h-5 text-gray-400" />
                  : <ChevronRight className="w-5 h-5 text-gray-400" />
                }
              </button>

              {/* Expanded content */}
              {isOpen && (
                <div className="border-t border-gray-100 px-5 pb-5">
                  {/* Item list */}
                  <SectionList
                    sectionKey={section.key}
                    entity={section.entity}
                    items={items}
                    canDelete={section.canDelete}
                    departments={config.departments}
                    deleting={deleting}
                    onDelete={handleDelete}
                  />

                  {/* Add button / inline form */}
                  {addingTo === section.key ? (
                    <SectionForm
                      sectionKey={section.key}
                      entity={section.entity}
                      departments={config.departments}
                      saving={saving}
                      onSubmit={(payload) => handleCreate(section.entity, section.key, payload)}
                      onCancel={() => setAddingTo(null)}
                    />
                  ) : (
                    <button
                      onClick={() => setAddingTo(section.key)}
                      className="mt-3 flex items-center gap-2 text-sm text-orange-600 hover:text-orange-700 font-medium transition-colors"
                    >
                      <Plus className="w-4 h-4" /> Add {section.label.replace(/s$/, '').replace(' Calendar', '').replace(' Rules', ' Rule').replace(' Policies', ' Policy').replace(' Types', ' Type').replace(' Templates', ' Template')}
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Section List renderers                                                     */
/* -------------------------------------------------------------------------- */

function SectionList({ sectionKey, entity, items, canDelete, departments, deleting, onDelete }: {
  sectionKey: SectionKey;
  entity: string;
  items: Record<string, unknown>[];
  canDelete: boolean;
  departments: Department[];
  deleting: number | null;
  onDelete: (entity: string, id: number) => void;
}) {
  if (items.length === 0) {
    return <p className="text-sm text-gray-400 py-3">No items configured yet.</p>;
  }

  switch (sectionKey) {
    case 'departments':
      return (
        <table className="w-full text-sm mt-3">
          <thead><tr className="text-left text-xs text-gray-500 border-b border-gray-100">
            <th className="pb-2 font-medium">Code</th><th className="pb-2 font-medium">Name</th>
            <th className="pb-2 font-medium">Employees</th><th className="pb-2 font-medium">Status</th>
            {canDelete && <th className="pb-2 font-medium w-10" />}
          </tr></thead>
          <tbody>
            {(items as unknown as Department[]).map(d => (
              <tr key={d.id} className="border-b border-gray-50 last:border-0">
                <td className="py-2 font-mono text-xs text-gray-600">{d.code}</td>
                <td className="py-2 text-gray-900">{d.name}</td>
                <td className="py-2 text-gray-600">{d.employee_count}</td>
                <td className="py-2"><StatusBadge active={d.is_active} /></td>
                <td className="py-2">
                  <button onClick={() => onDelete(entity, d.id)} disabled={deleting === d.id}
                    className="text-gray-400 hover:text-red-500 disabled:opacity-50 transition-colors">
                    {deleting === d.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      );

    case 'positions':
      return (
        <table className="w-full text-sm mt-3">
          <thead><tr className="text-left text-xs text-gray-500 border-b border-gray-100">
            <th className="pb-2 font-medium">Code</th><th className="pb-2 font-medium">Title</th>
            <th className="pb-2 font-medium">Department</th><th className="pb-2 font-medium">Pay Type</th>
            <th className="pb-2 font-medium">Default Rate</th>
          </tr></thead>
          <tbody>
            {(items as unknown as Position[]).map(p => (
              <tr key={p.id} className="border-b border-gray-50 last:border-0">
                <td className="py-2 font-mono text-xs text-gray-600">{p.code}</td>
                <td className="py-2 text-gray-900">{p.title}</td>
                <td className="py-2 text-gray-600">{p.department_name ?? '—'}</td>
                <td className="py-2"><Badge className="bg-gray-100 text-gray-700">{p.pay_type}</Badge></td>
                <td className="py-2 text-gray-600">{p.default_pay_rate != null ? `$${Number(p.default_pay_rate).toFixed(2)}` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      );

    case 'shiftTemplates':
      return (
        <table className="w-full text-sm mt-3">
          <thead><tr className="text-left text-xs text-gray-500 border-b border-gray-100">
            <th className="pb-2 font-medium">Shift</th><th className="pb-2 font-medium">Code</th>
            <th className="pb-2 font-medium">Time</th><th className="pb-2 font-medium">Break</th>
            <th className="pb-2 font-medium">Type</th>
          </tr></thead>
          <tbody>
            {(items as unknown as ShiftTemplate[]).map(s => (
              <tr key={s.id} className="border-b border-gray-50 last:border-0">
                <td className="py-2 text-gray-900 flex items-center gap-2">
                  <span className="w-3 h-3 rounded-full inline-block flex-shrink-0" style={{ backgroundColor: s.color }} />
                  {s.name}
                </td>
                <td className="py-2 font-mono text-xs text-gray-600">{s.code}</td>
                <td className="py-2 text-gray-600">{s.start_time} – {s.end_time}</td>
                <td className="py-2 text-gray-600">{s.break_minutes}m</td>
                <td className="py-2"><Badge className="bg-gray-100 text-gray-700">{s.shift_type}</Badge></td>
              </tr>
            ))}
          </tbody>
        </table>
      );

    case 'holidays':
      return (
        <table className="w-full text-sm mt-3">
          <thead><tr className="text-left text-xs text-gray-500 border-b border-gray-100">
            <th className="pb-2 font-medium">Holiday</th><th className="pb-2 font-medium">Date</th>
            <th className="pb-2 font-medium">Type</th><th className="pb-2 font-medium">Multiplier</th>
            <th className="pb-2 font-medium">Paid</th><th className="pb-2 font-medium">Recurring</th>
            {canDelete && <th className="pb-2 font-medium w-10" />}
          </tr></thead>
          <tbody>
            {(items as unknown as Holiday[]).map(h => (
              <tr key={h.id} className="border-b border-gray-50 last:border-0">
                <td className="py-2 text-gray-900">{h.name}</td>
                <td className="py-2 text-gray-600">{h.holiday_date}</td>
                <td className="py-2"><TypeBadge type={h.holiday_type} /></td>
                <td className="py-2 text-gray-600">{h.pay_multiplier}x</td>
                <td className="py-2">{h.is_paid_day_off ? <Check className="w-4 h-4 text-green-600" /> : <X className="w-4 h-4 text-gray-300" />}</td>
                <td className="py-2">{h.recurring_annually ? <Check className="w-4 h-4 text-green-600" /> : <X className="w-4 h-4 text-gray-300" />}</td>
                <td className="py-2">
                  <button onClick={() => onDelete(entity, h.id)} disabled={deleting === h.id}
                    className="text-gray-400 hover:text-red-500 disabled:opacity-50 transition-colors">
                    {deleting === h.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      );

    case 'otRules':
      return (
        <table className="w-full text-sm mt-3">
          <thead><tr className="text-left text-xs text-gray-500 border-b border-gray-100">
            <th className="pb-2 font-medium">Name</th><th className="pb-2 font-medium">State</th>
            <th className="pb-2 font-medium">Weekly Threshold</th><th className="pb-2 font-medium">Multiplier</th>
            <th className="pb-2 font-medium">Daily OT</th><th className="pb-2 font-medium">Default</th>
          </tr></thead>
          <tbody>
            {(items as unknown as OtRule[]).map(r => (
              <tr key={r.id} className="border-b border-gray-50 last:border-0">
                <td className="py-2 text-gray-900">{r.name}</td>
                <td className="py-2 text-gray-600">{r.state ?? '—'}</td>
                <td className="py-2 text-gray-600">{r.weekly_ot_threshold}h</td>
                <td className="py-2 text-gray-600">{r.weekly_ot_multiplier}x</td>
                <td className="py-2">{r.daily_ot_enabled ? <Badge className="bg-green-100 text-green-700">Enabled</Badge> : <Badge className="bg-gray-100 text-gray-500">Disabled</Badge>}</td>
                <td className="py-2">{r.is_default && <Badge className="bg-orange-100 text-orange-700">Default</Badge>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      );

    case 'breakRules':
      return (
        <table className="w-full text-sm mt-3">
          <thead><tr className="text-left text-xs text-gray-500 border-b border-gray-100">
            <th className="pb-2 font-medium">Name</th><th className="pb-2 font-medium">State</th>
            <th className="pb-2 font-medium">Meal Break</th><th className="pb-2 font-medium">Rest Break</th>
            <th className="pb-2 font-medium">Auto Deduct</th>
          </tr></thead>
          <tbody>
            {(items as unknown as BreakRule[]).map(b => (
              <tr key={b.id} className="border-b border-gray-50 last:border-0">
                <td className="py-2 text-gray-900">{b.name}</td>
                <td className="py-2 text-gray-600">{b.state ?? '—'}</td>
                <td className="py-2 text-gray-600">{b.meal_break_required ? `${b.meal_break_duration_min}m after ${b.meal_break_after_hours}h` : 'Not required'}</td>
                <td className="py-2 text-gray-600">{b.rest_break_required ? `${b.rest_break_duration_min}m every ${b.rest_break_every_hours}h` : 'Not required'}</td>
                <td className="py-2">{b.auto_deduct_break ? <Check className="w-4 h-4 text-green-600" /> : <X className="w-4 h-4 text-gray-300" />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      );

    case 'accrualPolicies':
      return (
        <table className="w-full text-sm mt-3">
          <thead><tr className="text-left text-xs text-gray-500 border-b border-gray-100">
            <th className="pb-2 font-medium">Name</th><th className="pb-2 font-medium">Type</th>
            <th className="pb-2 font-medium">Rate</th><th className="pb-2 font-medium">Frequency</th>
            <th className="pb-2 font-medium">Max Balance</th><th className="pb-2 font-medium">Payout</th>
          </tr></thead>
          <tbody>
            {(items as unknown as AccrualPolicy[]).map(a => (
              <tr key={a.id} className="border-b border-gray-50 last:border-0">
                <td className="py-2 text-gray-900">{a.name}</td>
                <td className="py-2"><Badge className="bg-gray-100 text-gray-700">{a.accrual_type.replace('_', ' ')}</Badge></td>
                <td className="py-2 text-gray-600">{a.accrual_rate}h</td>
                <td className="py-2 text-gray-600">{a.accrual_frequency.replace(/_/g, ' ')}</td>
                <td className="py-2 text-gray-600">{a.max_balance != null ? `${a.max_balance}h` : 'Unlimited'}</td>
                <td className="py-2">{a.payout_on_termination ? <Check className="w-4 h-4 text-green-600" /> : <X className="w-4 h-4 text-gray-300" />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      );

    case 'earningTypes':
      return (
        <table className="w-full text-sm mt-3">
          <thead><tr className="text-left text-xs text-gray-500 border-b border-gray-100">
            <th className="pb-2 font-medium">Code</th><th className="pb-2 font-medium">Name</th>
            <th className="pb-2 font-medium">Category</th><th className="pb-2 font-medium">Multiplier</th>
            <th className="pb-2 font-medium">Taxable</th>
          </tr></thead>
          <tbody>
            {(items as unknown as EarningType[]).map(e => (
              <tr key={e.id} className="border-b border-gray-50 last:border-0">
                <td className="py-2 font-mono text-xs text-gray-600">{e.code}</td>
                <td className="py-2 text-gray-900">{e.name}</td>
                <td className="py-2"><Badge className="bg-gray-100 text-gray-700">{e.category}</Badge></td>
                <td className="py-2 text-gray-600">{e.multiplier}x</td>
                <td className="py-2">{e.is_taxable ? <Check className="w-4 h-4 text-green-600" /> : <X className="w-4 h-4 text-gray-300" />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      );

    case 'deductionTypes':
      return (
        <table className="w-full text-sm mt-3">
          <thead><tr className="text-left text-xs text-gray-500 border-b border-gray-100">
            <th className="pb-2 font-medium">Code</th><th className="pb-2 font-medium">Name</th>
            <th className="pb-2 font-medium">Category</th><th className="pb-2 font-medium">Tax</th>
            <th className="pb-2 font-medium">Calc Type</th><th className="pb-2 font-medium">Employer Match</th>
          </tr></thead>
          <tbody>
            {(items as unknown as DeductionType[]).map(d => (
              <tr key={d.id} className="border-b border-gray-50 last:border-0">
                <td className="py-2 font-mono text-xs text-gray-600">{d.code}</td>
                <td className="py-2 text-gray-900">{d.name}</td>
                <td className="py-2"><Badge className="bg-gray-100 text-gray-700">{d.category}</Badge></td>
                <td className="py-2"><TaxBadge treatment={d.tax_treatment} /></td>
                <td className="py-2 text-gray-600">{d.calculation_type.replace(/_/g, ' ')}</td>
                <td className="py-2">{d.employer_match ? <Check className="w-4 h-4 text-green-600" /> : <X className="w-4 h-4 text-gray-300" />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      );

    default:
      return null;
  }
}

/* -------------------------------------------------------------------------- */
/*  Section Forms                                                              */
/* -------------------------------------------------------------------------- */

function SectionForm({ sectionKey, entity, departments, saving, onSubmit, onCancel }: {
  sectionKey: SectionKey;
  entity: string;
  departments: Department[];
  saving: boolean;
  onSubmit: (payload: Record<string, unknown>) => void;
  onCancel: () => void;
}) {
  const [form, setForm] = useState<Record<string, unknown>>({});

  function set(key: string, value: unknown) {
    setForm(prev => ({ ...prev, [key]: value }));
  }

  function str(key: string, fallback = ''): string {
    return (form[key] as string) ?? fallback;
  }
  function num(key: string, fallback = ''): string {
    const v = form[key];
    return v != null ? String(v) : fallback;
  }
  function bool(key: string, fallback = false): boolean {
    return (form[key] as boolean) ?? fallback;
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    onSubmit(form);
  }

  const formContent = (() => {
    switch (sectionKey) {
      case 'departments':
        return (
          <div className="grid grid-cols-3 gap-3">
            <div>
              <FieldLabel required>Code</FieldLabel>
              <input className={inputCls} maxLength={40} value={str('code')} onChange={e => set('code', e.target.value)} required />
            </div>
            <div>
              <FieldLabel required>Name</FieldLabel>
              <input className={inputCls} value={str('name')} onChange={e => set('name', e.target.value)} required />
            </div>
            <div>
              <FieldLabel>Description</FieldLabel>
              <input className={inputCls} value={str('description')} onChange={e => set('description', e.target.value)} />
            </div>
          </div>
        );

      case 'positions':
        return (
          <div className="grid grid-cols-3 gap-3">
            <div>
              <FieldLabel required>Code</FieldLabel>
              <input className={inputCls} value={str('code')} onChange={e => set('code', e.target.value)} required />
            </div>
            <div>
              <FieldLabel required>Title</FieldLabel>
              <input className={inputCls} value={str('title')} onChange={e => set('title', e.target.value)} required />
            </div>
            <div>
              <FieldLabel>Department</FieldLabel>
              <select className={selectCls} value={str('department_id')} onChange={e => set('department_id', e.target.value ? Number(e.target.value) : null)}>
                <option value="">— None —</option>
                {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </div>
            <div>
              <FieldLabel>Description</FieldLabel>
              <input className={inputCls} value={str('description')} onChange={e => set('description', e.target.value)} />
            </div>
            <div>
              <FieldLabel required>Pay Type</FieldLabel>
              <select className={selectCls} value={str('pay_type', 'hourly')} onChange={e => set('pay_type', e.target.value)}>
                <option value="hourly">Hourly</option>
                <option value="salary">Salary</option>
                <option value="contract">Contract</option>
              </select>
            </div>
            <div>
              <FieldLabel>Default Pay Rate</FieldLabel>
              <input className={inputCls} type="number" step="0.01" min="0" value={num('default_pay_rate')} onChange={e => set('default_pay_rate', e.target.value ? Number(e.target.value) : null)} />
            </div>
          </div>
        );

      case 'shiftTemplates':
        return (
          <div className="grid grid-cols-4 gap-3">
            <div>
              <FieldLabel required>Name</FieldLabel>
              <input className={inputCls} value={str('name')} onChange={e => set('name', e.target.value)} required />
            </div>
            <div>
              <FieldLabel required>Code</FieldLabel>
              <input className={inputCls} value={str('code')} onChange={e => set('code', e.target.value)} required />
            </div>
            <div>
              <FieldLabel required>Start Time</FieldLabel>
              <input className={inputCls} type="time" value={str('start_time')} onChange={e => set('start_time', e.target.value)} required />
            </div>
            <div>
              <FieldLabel required>End Time</FieldLabel>
              <input className={inputCls} type="time" value={str('end_time')} onChange={e => set('end_time', e.target.value)} required />
            </div>
            <div>
              <FieldLabel>Break Minutes</FieldLabel>
              <input className={inputCls} type="number" min="0" value={num('break_minutes', '30')} onChange={e => set('break_minutes', Number(e.target.value))} />
            </div>
            <div>
              <FieldLabel>Shift Type</FieldLabel>
              <select className={selectCls} value={str('shift_type', 'regular')} onChange={e => set('shift_type', e.target.value)}>
                <option value="regular">Regular</option>
                <option value="overnight">Overnight</option>
                <option value="split">Split</option>
              </select>
            </div>
            <div>
              <FieldLabel>Color</FieldLabel>
              <div className="flex items-center gap-2">
                <input type="color" className="w-8 h-8 rounded border border-gray-300 cursor-pointer" value={str('color', '#3B82F6')} onChange={e => set('color', e.target.value)} />
                <span className="text-xs text-gray-500 font-mono">{str('color', '#3B82F6')}</span>
              </div>
            </div>
          </div>
        );

      case 'holidays':
        return (
          <div className="grid grid-cols-3 gap-3">
            <div>
              <FieldLabel required>Name</FieldLabel>
              <input className={inputCls} value={str('name')} onChange={e => set('name', e.target.value)} required />
            </div>
            <div>
              <FieldLabel required>Date</FieldLabel>
              <input className={inputCls} type="date" value={str('holiday_date')} onChange={e => set('holiday_date', e.target.value)} required />
            </div>
            <div>
              <FieldLabel>Type</FieldLabel>
              <select className={selectCls} value={str('holiday_type', 'federal')} onChange={e => set('holiday_type', e.target.value)}>
                <option value="federal">Federal</option>
                <option value="state">State</option>
                <option value="company">Company</option>
                <option value="floating">Floating</option>
              </select>
            </div>
            <div>
              <FieldLabel>Pay Multiplier</FieldLabel>
              <input className={inputCls} type="number" step="0.1" min="0" value={num('pay_multiplier', '1.5')} onChange={e => set('pay_multiplier', Number(e.target.value))} />
            </div>
            <div className="flex items-end gap-4">
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" className={checkboxCls} checked={bool('is_paid_day_off', true)} onChange={e => set('is_paid_day_off', e.target.checked)} />
                Paid Day Off
              </label>
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" className={checkboxCls} checked={bool('recurring_annually')} onChange={e => set('recurring_annually', e.target.checked)} />
                Recurring Annually
              </label>
            </div>
          </div>
        );

      case 'otRules':
        return (
          <div className="grid grid-cols-4 gap-3">
            <div>
              <FieldLabel required>Name</FieldLabel>
              <input className={inputCls} value={str('name')} onChange={e => set('name', e.target.value)} required />
            </div>
            <div>
              <FieldLabel>State (2-letter)</FieldLabel>
              <input className={inputCls} maxLength={2} value={str('state')} onChange={e => set('state', e.target.value.toUpperCase())} placeholder="e.g. CA" />
            </div>
            <div>
              <FieldLabel>Weekly OT Threshold (hrs)</FieldLabel>
              <input className={inputCls} type="number" min="0" value={num('weekly_ot_threshold', '40')} onChange={e => set('weekly_ot_threshold', Number(e.target.value))} />
            </div>
            <div>
              <FieldLabel>Weekly OT Multiplier</FieldLabel>
              <input className={inputCls} type="number" step="0.1" min="0" value={num('weekly_ot_multiplier', '1.5')} onChange={e => set('weekly_ot_multiplier', Number(e.target.value))} />
            </div>
            <div className="flex items-end">
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" className={checkboxCls} checked={bool('daily_ot_enabled')} onChange={e => set('daily_ot_enabled', e.target.checked)} />
                Daily OT Enabled
              </label>
            </div>
            <div>
              <FieldLabel>Daily OT Threshold (hrs)</FieldLabel>
              <input className={inputCls} type="number" min="0" value={num('daily_ot_threshold', '8')} onChange={e => set('daily_ot_threshold', Number(e.target.value))} />
            </div>
            <div>
              <FieldLabel>Daily OT Multiplier</FieldLabel>
              <input className={inputCls} type="number" step="0.1" min="0" value={num('daily_ot_multiplier', '1.5')} onChange={e => set('daily_ot_multiplier', Number(e.target.value))} />
            </div>
            <div className="flex items-end">
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" className={checkboxCls} checked={bool('is_default')} onChange={e => set('is_default', e.target.checked)} />
                Default Rule
              </label>
            </div>
          </div>
        );

      case 'breakRules':
        return (
          <div className="grid grid-cols-4 gap-3">
            <div>
              <FieldLabel required>Name</FieldLabel>
              <input className={inputCls} value={str('name')} onChange={e => set('name', e.target.value)} required />
            </div>
            <div className="flex items-end">
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" className={checkboxCls} checked={bool('meal_break_required', true)} onChange={e => set('meal_break_required', e.target.checked)} />
                Meal Break Required
              </label>
            </div>
            <div>
              <FieldLabel>Meal Break After (hrs)</FieldLabel>
              <input className={inputCls} type="number" min="0" step="0.5" value={num('meal_break_after_hours', '5')} onChange={e => set('meal_break_after_hours', Number(e.target.value))} />
            </div>
            <div>
              <FieldLabel>Meal Break Duration (min)</FieldLabel>
              <input className={inputCls} type="number" min="0" value={num('meal_break_duration_min', '30')} onChange={e => set('meal_break_duration_min', Number(e.target.value))} />
            </div>
            <div className="flex items-end">
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" className={checkboxCls} checked={bool('meal_break_paid')} onChange={e => set('meal_break_paid', e.target.checked)} />
                Meal Break Paid
              </label>
            </div>
            <div className="flex items-end">
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" className={checkboxCls} checked={bool('rest_break_required')} onChange={e => set('rest_break_required', e.target.checked)} />
                Rest Break Required
              </label>
            </div>
            <div>
              <FieldLabel>Rest Break Every (hrs)</FieldLabel>
              <input className={inputCls} type="number" min="0" step="0.5" value={num('rest_break_every_hours', '4')} onChange={e => set('rest_break_every_hours', Number(e.target.value))} />
            </div>
            <div>
              <FieldLabel>Rest Break Duration (min)</FieldLabel>
              <input className={inputCls} type="number" min="0" value={num('rest_break_duration_min', '10')} onChange={e => set('rest_break_duration_min', Number(e.target.value))} />
            </div>
            <div className="flex items-end">
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" className={checkboxCls} checked={bool('auto_deduct_break')} onChange={e => set('auto_deduct_break', e.target.checked)} />
                Auto Deduct Break
              </label>
            </div>
          </div>
        );

      case 'accrualPolicies':
        return (
          <div className="grid grid-cols-4 gap-3">
            <div>
              <FieldLabel required>Name</FieldLabel>
              <input className={inputCls} value={str('name')} onChange={e => set('name', e.target.value)} required />
            </div>
            <div>
              <FieldLabel required>Accrual Type</FieldLabel>
              <select className={selectCls} value={str('accrual_type', 'vacation')} onChange={e => set('accrual_type', e.target.value)}>
                <option value="vacation">Vacation</option>
                <option value="sick">Sick</option>
                <option value="personal">Personal</option>
                <option value="comp_time">Comp Time</option>
              </select>
            </div>
            <div>
              <FieldLabel required>Frequency</FieldLabel>
              <select className={selectCls} value={str('accrual_frequency', 'per_pay_period')} onChange={e => set('accrual_frequency', e.target.value)}>
                <option value="per_pay_period">Per Pay Period</option>
                <option value="monthly">Monthly</option>
                <option value="annually">Annually</option>
              </select>
            </div>
            <div>
              <FieldLabel required>Accrual Rate (hrs)</FieldLabel>
              <input className={inputCls} type="number" step="0.25" min="0" value={num('accrual_rate')} onChange={e => set('accrual_rate', Number(e.target.value))} required />
            </div>
            <div>
              <FieldLabel>Waiting Period (days)</FieldLabel>
              <input className={inputCls} type="number" min="0" value={num('waiting_period_days', '0')} onChange={e => set('waiting_period_days', Number(e.target.value))} />
            </div>
            <div>
              <FieldLabel>Max Balance (hrs)</FieldLabel>
              <input className={inputCls} type="number" min="0" value={num('max_balance')} onChange={e => set('max_balance', e.target.value ? Number(e.target.value) : null)} placeholder="Unlimited" />
            </div>
            <div>
              <FieldLabel>Max Carryover (hrs)</FieldLabel>
              <input className={inputCls} type="number" min="0" value={num('max_carryover')} onChange={e => set('max_carryover', e.target.value ? Number(e.target.value) : null)} placeholder="Unlimited" />
            </div>
            <div className="flex items-end">
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" className={checkboxCls} checked={bool('payout_on_termination')} onChange={e => set('payout_on_termination', e.target.checked)} />
                Payout on Termination
              </label>
            </div>
          </div>
        );

      case 'earningTypes':
        return (
          <div className="grid grid-cols-4 gap-3">
            <div>
              <FieldLabel required>Code</FieldLabel>
              <input className={inputCls} value={str('code')} onChange={e => set('code', e.target.value)} required />
            </div>
            <div>
              <FieldLabel required>Name</FieldLabel>
              <input className={inputCls} value={str('name')} onChange={e => set('name', e.target.value)} required />
            </div>
            <div>
              <FieldLabel required>Category</FieldLabel>
              <select className={selectCls} value={str('category', 'regular')} onChange={e => set('category', e.target.value)}>
                <option value="regular">Regular</option>
                <option value="overtime">Overtime</option>
                <option value="holiday">Holiday</option>
                <option value="bonus">Bonus</option>
                <option value="commission">Commission</option>
                <option value="reimbursement">Reimbursement</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div>
              <FieldLabel>Multiplier</FieldLabel>
              <input className={inputCls} type="number" step="0.1" min="0" value={num('multiplier', '1.0')} onChange={e => set('multiplier', Number(e.target.value))} />
            </div>
            <div className="flex items-end">
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" className={checkboxCls} checked={bool('is_taxable', true)} onChange={e => set('is_taxable', e.target.checked)} />
                Taxable
              </label>
            </div>
          </div>
        );

      case 'deductionTypes':
        return (
          <div className="grid grid-cols-4 gap-3">
            <div>
              <FieldLabel required>Code</FieldLabel>
              <input className={inputCls} value={str('code')} onChange={e => set('code', e.target.value)} required />
            </div>
            <div>
              <FieldLabel required>Name</FieldLabel>
              <input className={inputCls} value={str('name')} onChange={e => set('name', e.target.value)} required />
            </div>
            <div>
              <FieldLabel required>Category</FieldLabel>
              <select className={selectCls} value={str('category', 'benefit')} onChange={e => set('category', e.target.value)}>
                <option value="benefit">Benefit</option>
                <option value="retirement">Retirement</option>
                <option value="tax">Tax</option>
                <option value="garnishment">Garnishment</option>
                <option value="voluntary">Voluntary</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div>
              <FieldLabel required>Tax Treatment</FieldLabel>
              <select className={selectCls} value={str('tax_treatment', 'pre_tax')} onChange={e => set('tax_treatment', e.target.value)}>
                <option value="pre_tax">Pre-Tax</option>
                <option value="post_tax">Post-Tax</option>
                <option value="exempt">Exempt</option>
              </select>
            </div>
            <div>
              <FieldLabel required>Calculation Type</FieldLabel>
              <select className={selectCls} value={str('calculation_type', 'fixed')} onChange={e => set('calculation_type', e.target.value)}>
                <option value="fixed">Fixed Amount</option>
                <option value="percent_gross">% of Gross</option>
                <option value="percent_net">% of Net</option>
              </select>
            </div>
            <div>
              <FieldLabel>Default Amount</FieldLabel>
              <input className={inputCls} type="number" step="0.01" min="0" value={num('default_amount')} onChange={e => set('default_amount', e.target.value ? Number(e.target.value) : null)} />
            </div>
            <div>
              <FieldLabel>Default Percent</FieldLabel>
              <input className={inputCls} type="number" step="0.01" min="0" max="100" value={num('default_percent')} onChange={e => set('default_percent', e.target.value ? Number(e.target.value) : null)} />
            </div>
            <div>
              <FieldLabel>Annual Limit</FieldLabel>
              <input className={inputCls} type="number" step="0.01" min="0" value={num('annual_limit')} onChange={e => set('annual_limit', e.target.value ? Number(e.target.value) : null)} />
            </div>
            <div className="flex items-end">
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" className={checkboxCls} checked={bool('employer_match')} onChange={e => set('employer_match', e.target.checked)} />
                Employer Match
              </label>
            </div>
          </div>
        );

      default:
        return null;
    }
  })();

  return (
    <form onSubmit={submit} className="mt-3 bg-gray-50 border border-gray-200 rounded-lg p-4 space-y-4">
      {formContent}
      <div className="flex items-center gap-3 pt-1">
        <button
          type="submit"
          disabled={saving}
          className="px-4 py-2 text-sm text-white bg-orange-600 rounded-lg hover:bg-orange-700 disabled:opacity-50 flex items-center gap-2 shadow-sm transition-colors"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
          Save
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="px-4 py-2 text-sm text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 flex items-center gap-2 transition-colors"
        >
          <X className="w-4 h-4" /> Cancel
        </button>
      </div>
    </form>
  );
}

/* -------------------------------------------------------------------------- */
/*  PTO Policy section                                                         */
/* -------------------------------------------------------------------------- */

interface DeptPolicyRow {
  id: number;
  code: string;
  name: string;
  default_pto_hours: number | null;
  employee_count: number;
}

function PtoPolicySection({
  onError, onSuccess,
}: {
  onError: (msg: string) => void;
  onSuccess: (msg: string) => void;
}) {
  const [loading, setLoading] = useState(true);
  const [tenantDefault, setTenantDefault] = useState<string>('');
  const [depts, setDepts] = useState<DeptPolicyRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [applying, setApplying] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/workforce/pto-policy');
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        onError(d.error || 'Failed to load PTO policy');
        return;
      }
      const d = await res.json();
      setTenantDefault(d.tenant_default != null ? String(d.tenant_default) : '');
      setDepts(d.departments ?? []);
    } catch {
      onError('Network error loading PTO policy');
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => { load(); }, [load]);

  async function save() {
    setSaving(true);
    try {
      const res = await fetch('/api/workforce/pto-policy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save',
          tenant_default: tenantDefault === '' ? null : Number(tenantDefault),
          departments: depts.map(d => ({
            id: d.id,
            default_pto_hours: d.default_pto_hours,
          })),
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        onError(d.error || 'Failed to save policy');
        return;
      }
      onSuccess('PTO policy saved.');
    } catch {
      onError('Network error saving policy');
    } finally {
      setSaving(false);
    }
  }

  async function apply() {
    if (!confirm('Snap every active employee\'s PTO to the resolved cap? Employees with a manual override are skipped.')) return;
    setApplying(true);
    try {
      const res = await fetch('/api/workforce/pto-policy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'apply' }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        onError(d.error || 'Failed to apply policy');
        return;
      }
      const d = await res.json();
      const r = d.result;
      onSuccess(`Updated ${r.updated} of ${r.total_active} active employees · ${r.skipped_manual} manual overrides skipped · ${r.skipped_no_cap} had no cap`);
    } catch {
      onError('Network error applying policy');
    } finally {
      setApplying(false);
    }
  }

  if (loading) {
    return (
      <div className="bg-white border border-gray-200 rounded-xl p-5 flex items-center gap-2 text-sm text-gray-400">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading PTO policy…
      </div>
    );
  }

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-5 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 bg-teal-100 rounded-xl flex items-center justify-center">
            <CalendarDays className="w-4 h-4 text-teal-600" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-gray-900">PTO Policy</h2>
            <p className="text-xs text-gray-500">Set the cap once. Per-department overrides + per-employee overrides still possible.</p>
          </div>
        </div>
      </div>

      {/* Tenant default */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="sm:col-span-1">
          <FieldLabel>Company-wide default</FieldLabel>
          <div className="relative">
            <input
              type="number" step="0.5" min="0"
              value={tenantDefault}
              onChange={(e) => setTenantDefault(e.target.value)}
              placeholder="e.g. 80"
              className={cn(inputCls, 'pr-10')}
            />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-gray-400">hrs</span>
          </div>
          <p className="text-[11px] text-gray-400 mt-1">Applies to anyone without a department override.</p>
        </div>
      </div>

      {/* Department overrides */}
      {depts.length > 0 && (
        <div>
          <FieldLabel>Department overrides</FieldLabel>
          <div className="border border-gray-200 rounded-lg divide-y divide-gray-100">
            {depts.map((d) => (
              <div key={d.id} className="px-3 py-2 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm text-gray-900 truncate">{d.name}</p>
                  <p className="text-[11px] text-gray-400">{d.employee_count} active · code {d.code}</p>
                </div>
                <div className="relative w-28 shrink-0">
                  <input
                    type="number" step="0.5" min="0"
                    value={d.default_pto_hours == null ? '' : String(d.default_pto_hours)}
                    onChange={(e) => {
                      const v = e.target.value;
                      setDepts((prev) => prev.map((row) =>
                        row.id === d.id
                          ? { ...row, default_pto_hours: v === '' ? null : Number(v) }
                          : row
                      ));
                    }}
                    placeholder="(default)"
                    className={cn(inputCls, 'pr-8 text-right')}
                  />
                  <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-gray-400">hrs</span>
                </div>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-gray-400 mt-1">Leave blank to inherit the company-wide default.</p>
        </div>
      )}

      <div className="flex items-center gap-2 pt-2 border-t border-gray-100">
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="px-4 py-2 rounded-lg bg-gray-900 text-white text-sm font-medium hover:bg-gray-800 disabled:opacity-50 inline-flex items-center gap-1.5"
        >
          {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
          Save policy
        </button>
        <button
          type="button"
          onClick={apply}
          disabled={applying}
          className="px-4 py-2 rounded-lg bg-teal-600 text-white text-sm font-medium hover:bg-teal-700 disabled:opacity-50 inline-flex items-center gap-1.5"
        >
          {applying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
          Apply to all employees
        </button>
        <span className="text-[11px] text-gray-400 ml-auto">
          Snap-to-cap. Manual overrides are skipped.
        </span>
      </div>
    </div>
  );
}
