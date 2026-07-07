'use client';

// Benefits plan catalog admin. Define what plans the company offers,
// at what tiers, and how the cost is split. Employees see this catalog
// during enrollment.

import { useEffect, useMemo, useState } from 'react';
import { Loader2, Plus, X, Heart, Save, Trash2, Edit3 } from 'lucide-react';
import { cn } from '@/lib/utils';

type CoverageLevel = 'employee' | 'employee_spouse' | 'employee_children' | 'family';
type BenefitType = 'health' | 'dental' | 'vision' | '401k' | 'roth_401k' | 'life' | 'std' | 'ltd' | 'hsa' | 'fsa' | 'other';

interface Tier {
  id?: number;
  coverage_level: CoverageLevel;
  total_premium: number;
  company_contribution: number;
  employee_contribution: number;
  company_contribution_pct: number | null;
  pay_period: string;
}

interface Plan {
  id: number;
  benefit_type: BenefitType;
  name: string;
  carrier: string | null;
  plan_code: string | null;
  description: string | null;
  network_type: string | null;
  deductible_individual: number | null;
  deductible_family: number | null;
  oop_max_individual: number | null;
  oop_max_family: number | null;
  is_active: boolean;
  tiers: Tier[];
}

const BENEFIT_TYPES: { value: BenefitType; label: string }[] = [
  { value: 'health', label: 'Health' },
  { value: 'dental', label: 'Dental' },
  { value: 'vision', label: 'Vision' },
  { value: '401k', label: '401(k)' },
  { value: 'roth_401k', label: 'Roth 401(k)' },
  { value: 'life', label: 'Life Insurance' },
  { value: 'std', label: 'Short-Term Disability' },
  { value: 'ltd', label: 'Long-Term Disability' },
  { value: 'hsa', label: 'HSA' },
  { value: 'fsa', label: 'FSA' },
  { value: 'other', label: 'Other' },
];

const COVERAGE_LEVELS: { value: CoverageLevel; label: string }[] = [
  { value: 'employee', label: 'Employee only' },
  { value: 'employee_spouse', label: 'Employee + spouse' },
  { value: 'employee_children', label: 'Employee + children' },
  { value: 'family', label: 'Family' },
];

const TYPE_BADGE: Record<BenefitType, string> = {
  health: 'bg-rose-50 text-rose-700 border-rose-200',
  dental: 'bg-sky-50 text-sky-700 border-sky-200',
  vision: 'bg-purple-50 text-purple-700 border-purple-200',
  '401k': 'bg-amber-50 text-amber-700 border-amber-200',
  roth_401k: 'bg-amber-50 text-amber-700 border-amber-200',
  life: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  std: 'bg-blue-50 text-blue-700 border-blue-200',
  ltd: 'bg-blue-50 text-blue-700 border-blue-200',
  hsa: 'bg-teal-50 text-teal-700 border-teal-200',
  fsa: 'bg-teal-50 text-teal-700 border-teal-200',
  other: 'bg-slate-100 text-slate-700 border-slate-200',
};

interface PlanForm {
  benefit_type: BenefitType;
  name: string;
  carrier: string;
  plan_code: string;
  description: string;
  network_type: string;
  deductible_individual: string;
  deductible_family: string;
  oop_max_individual: string;
  oop_max_family: string;
  copay_pcp: string;
  copay_specialist: string;
  waiting_period_days: string;
  summary_url: string;
  tiers: Array<{ coverage_level: CoverageLevel; total_premium: string; company_contribution_pct: string }>;
}

const EMPTY_FORM: PlanForm = {
  benefit_type: 'health',
  name: '',
  carrier: '',
  plan_code: '',
  description: '',
  network_type: '',
  deductible_individual: '',
  deductible_family: '',
  oop_max_individual: '',
  oop_max_family: '',
  copay_pcp: '',
  copay_specialist: '',
  waiting_period_days: '0',
  summary_url: '',
  tiers: [
    { coverage_level: 'employee', total_premium: '', company_contribution_pct: '80' },
    { coverage_level: 'employee_spouse', total_premium: '', company_contribution_pct: '50' },
    { coverage_level: 'employee_children', total_premium: '', company_contribution_pct: '50' },
    { coverage_level: 'family', total_premium: '', company_contribution_pct: '50' },
  ],
};

export default function BenefitsPlansPage() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<PlanForm>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function loadPlans() {
    setLoading(true);
    const res = await fetch('/api/workforce/benefit-plans?active=false');
    if (res.ok) {
      const data = await res.json();
      setPlans(data.plans ?? []);
    }
    setLoading(false);
  }

  useEffect(() => { loadPlans(); }, []);

  function openCreate() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setShowForm(true);
    setError(null);
  }

  function openEdit(plan: Plan) {
    setEditingId(plan.id);
    setForm({
      benefit_type: plan.benefit_type,
      name: plan.name,
      carrier: plan.carrier ?? '',
      plan_code: plan.plan_code ?? '',
      description: plan.description ?? '',
      network_type: plan.network_type ?? '',
      deductible_individual: plan.deductible_individual?.toString() ?? '',
      deductible_family: plan.deductible_family?.toString() ?? '',
      oop_max_individual: plan.oop_max_individual?.toString() ?? '',
      oop_max_family: plan.oop_max_family?.toString() ?? '',
      copay_pcp: '',
      copay_specialist: '',
      waiting_period_days: '0',
      summary_url: '',
      tiers: plan.tiers.length > 0
        ? plan.tiers.map((t) => ({
            coverage_level: t.coverage_level,
            total_premium: t.total_premium.toString(),
            company_contribution_pct: t.company_contribution_pct?.toString() ?? '80',
          }))
        : EMPTY_FORM.tiers,
    });
    setShowForm(true);
    setError(null);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) { setError('Name is required'); return; }
    const tiersToSubmit = form.tiers
      .filter((t) => parseFloat(t.total_premium) > 0)
      .map((t) => ({
        coverage_level: t.coverage_level,
        total_premium: parseFloat(t.total_premium),
        company_contribution_pct: parseFloat(t.company_contribution_pct) || 0,
      }));
    if (tiersToSubmit.length === 0) { setError('Set premium on at least one tier'); return; }

    setSaving(true);
    setError(null);
    const body: Record<string, unknown> = {
      benefit_type: form.benefit_type,
      name: form.name.trim(),
      carrier: form.carrier.trim() || null,
      plan_code: form.plan_code.trim() || null,
      description: form.description.trim() || null,
      network_type: form.network_type.trim() || null,
      deductible_individual: form.deductible_individual ? parseFloat(form.deductible_individual) : null,
      deductible_family: form.deductible_family ? parseFloat(form.deductible_family) : null,
      oop_max_individual: form.oop_max_individual ? parseFloat(form.oop_max_individual) : null,
      oop_max_family: form.oop_max_family ? parseFloat(form.oop_max_family) : null,
      copay_pcp: form.copay_pcp ? parseFloat(form.copay_pcp) : null,
      copay_specialist: form.copay_specialist ? parseFloat(form.copay_specialist) : null,
      waiting_period_days: parseInt(form.waiting_period_days) || 0,
      summary_url: form.summary_url.trim() || null,
      tiers: tiersToSubmit,
    };
    if (editingId) { body.action = 'update'; body.id = editingId; }
    const res = await fetch('/api/workforce/benefit-plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      setShowForm(false);
      loadPlans();
    } else {
      const d = await res.json().catch(() => ({}));
      setError(d.error ?? 'Save failed');
    }
    setSaving(false);
  }

  async function toggleActive(plan: Plan) {
    await fetch('/api/workforce/benefit-plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'set_active', id: plan.id, active: !plan.is_active }),
    });
    loadPlans();
  }

  const grouped = useMemo(() => {
    const out: Record<string, Plan[]> = {};
    for (const p of plans) {
      if (!out[p.benefit_type]) out[p.benefit_type] = [];
      out[p.benefit_type].push(p);
    }
    return out;
  }, [plans]);

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <header className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Heart className="w-6 h-6 text-rose-500" />
            Benefit plans
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Define plans, tier pricing, and the company/employee cost split. Employees see this catalog when they enroll.
          </p>
        </div>
        <button
          onClick={openCreate}
          className="px-4 py-2.5 text-sm font-semibold bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 flex items-center gap-2 shadow-sm"
        >
          <Plus className="w-4 h-4" /> New plan
        </button>
      </header>

      {loading ? (
        <div className="flex items-center justify-center py-16"><Loader2 className="w-6 h-6 animate-spin text-slate-400" /></div>
      ) : plans.length === 0 ? (
        <div className="text-center py-16 bg-white rounded-2xl border border-slate-200">
          <Heart className="w-10 h-10 text-slate-300 mx-auto mb-3" />
          <h3 className="text-lg font-semibold text-slate-700">No plans yet</h3>
          <p className="text-sm text-slate-500 mt-1">Add the first plan to start building your benefits catalog.</p>
          <button onClick={openCreate} className="mt-5 px-5 py-2.5 text-sm font-semibold bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 inline-flex items-center gap-2">
            <Plus className="w-4 h-4" /> Add plan
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          {Object.entries(grouped).map(([type, group]) => (
            <section key={type} className="space-y-2">
              <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wider">
                {BENEFIT_TYPES.find((b) => b.value === type)?.label ?? type}
              </h2>
              <div className="grid gap-3">
                {group.map((p) => (
                  <PlanCard key={p.id} plan={p} onEdit={() => openEdit(p)} onToggle={() => toggleActive(p)} />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {showForm && (
        <PlanFormModal
          editingId={editingId}
          form={form}
          setForm={setForm}
          saving={saving}
          error={error}
          onSubmit={save}
          onClose={() => setShowForm(false)}
        />
      )}
    </div>
  );
}

function PlanCard({ plan, onEdit, onToggle }: { plan: Plan; onEdit: () => void; onToggle: () => void }) {
  return (
    <div className={cn(
      'bg-white rounded-2xl border p-5 shadow-sm',
      plan.is_active ? 'border-slate-200' : 'border-slate-200 opacity-60'
    )}>
      <div className="flex items-start justify-between gap-4">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="font-semibold text-slate-900">{plan.name}</h3>
            <span className={cn('text-[10px] px-2 py-0.5 rounded-full font-medium border', TYPE_BADGE[plan.benefit_type])}>
              {plan.benefit_type}
            </span>
            {plan.network_type && (
              <span className="text-[10px] px-2 py-0.5 rounded-full font-medium bg-slate-100 text-slate-700 border border-slate-200">
                {plan.network_type}
              </span>
            )}
            {!plan.is_active && (
              <span className="text-[10px] px-2 py-0.5 rounded-full font-medium bg-slate-200 text-slate-600">Inactive</span>
            )}
          </div>
          {plan.carrier && <p className="text-xs text-slate-500 mt-0.5">{plan.carrier}</p>}
          {plan.deductible_individual && (
            <p className="text-xs text-slate-600 mt-1.5">
              Deductible: ${plan.deductible_individual} ind / ${plan.deductible_family ?? '—'} fam
            </p>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button onClick={onToggle} className={cn(
            'flex items-center gap-1.5 px-3 py-1 rounded-full border text-xs font-semibold',
            plan.is_active
              ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
              : 'bg-slate-100 border-slate-200 text-slate-500 hover:bg-slate-200'
          )}>
            <span className={cn('w-2 h-2 rounded-full', plan.is_active ? 'bg-emerald-500' : 'bg-slate-400')} />
            {plan.is_active ? 'Active' : 'Inactive'}
          </button>
          <button onClick={onEdit} className="p-2 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50">
            <Edit3 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Tier pricing table */}
      {plan.tiers.length > 0 && (
        <div className="mt-4 grid gap-1 text-sm">
          <div className="grid grid-cols-4 gap-2 text-[10px] uppercase tracking-wider text-slate-400 font-semibold pb-1">
            <div>Tier</div>
            <div className="text-right">Total</div>
            <div className="text-right">Company</div>
            <div className="text-right">Employee</div>
          </div>
          {plan.tiers.map((t) => (
            <div key={t.coverage_level} className="grid grid-cols-4 gap-2 py-1.5 border-t border-slate-100">
              <div className="text-slate-700">{COVERAGE_LEVELS.find((c) => c.value === t.coverage_level)?.label}</div>
              <div className="text-right tabular-nums text-slate-900 font-medium">${t.total_premium}</div>
              <div className="text-right tabular-nums text-emerald-700">
                ${t.company_contribution}
                {t.company_contribution_pct !== null && (
                  <span className="text-[10px] text-slate-400 ml-1">({t.company_contribution_pct}%)</span>
                )}
              </div>
              <div className="text-right tabular-nums text-slate-600">${t.employee_contribution}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function PlanFormModal({
  editingId, form, setForm, saving, error, onSubmit, onClose,
}: {
  editingId: number | null;
  form: PlanForm;
  setForm: (f: PlanForm) => void;
  saving: boolean;
  error: string | null;
  onSubmit: (e: React.FormEvent) => void;
  onClose: () => void;
}) {
  function setTier(idx: number, patch: Partial<PlanForm['tiers'][number]>) {
    setForm({ ...form, tiers: form.tiers.map((t, i) => (i === idx ? { ...t, ...patch } : t)) });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 py-8 px-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <h2 className="text-lg font-semibold text-slate-900">{editingId ? 'Edit plan' : 'New plan'}</h2>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={onSubmit} className="p-6 space-y-5 max-h-[calc(100vh-12rem)] overflow-y-auto">
          {error && <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">{error}</div>}

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Benefit type</label>
              <select
                value={form.benefit_type}
                onChange={(e) => setForm({ ...form, benefit_type: e.target.value as BenefitType })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
              >
                {BENEFIT_TYPES.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Plan name <span className="text-red-500">*</span></label>
              <input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Anthem Blue PPO"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Carrier</label>
              <input
                value={form.carrier}
                onChange={(e) => setForm({ ...form, carrier: e.target.value })}
                placeholder="Anthem"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Network</label>
              <select
                value={form.network_type}
                onChange={(e) => setForm({ ...form, network_type: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
              >
                <option value="">—</option>
                <option value="HMO">HMO</option>
                <option value="PPO">PPO</option>
                <option value="EPO">EPO</option>
                <option value="POS">POS</option>
                <option value="HDHP">HDHP</option>
              </select>
            </div>
          </div>

          {/* Cost-share table */}
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-2">Tiers & cost split per pay period</label>
            <div className="rounded-xl border border-slate-200 overflow-hidden">
              <div className="grid grid-cols-12 gap-2 bg-slate-50 px-3 py-2 text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                <div className="col-span-5">Tier</div>
                <div className="col-span-3 text-right">Total premium</div>
                <div className="col-span-2 text-right">Company %</div>
                <div className="col-span-2 text-right">EE pays</div>
              </div>
              {form.tiers.map((t, idx) => {
                const total = parseFloat(t.total_premium) || 0;
                const pct = parseFloat(t.company_contribution_pct) || 0;
                const eePays = Math.round((total * (1 - pct / 100)) * 100) / 100;
                return (
                  <div key={t.coverage_level} className="grid grid-cols-12 gap-2 px-3 py-2 border-t border-slate-100 items-center">
                    <div className="col-span-5 text-sm text-slate-700">
                      {COVERAGE_LEVELS.find((c) => c.value === t.coverage_level)?.label}
                    </div>
                    <div className="col-span-3 relative">
                      <span className="absolute left-2 top-1.5 text-xs text-slate-400">$</span>
                      <input
                        type="number"
                        step="0.01"
                        value={t.total_premium}
                        onChange={(e) => setTier(idx, { total_premium: e.target.value })}
                        placeholder="0.00"
                        className="w-full pl-5 pr-2 py-1 rounded border border-slate-300 text-sm text-right"
                      />
                    </div>
                    <div className="col-span-2 relative">
                      <input
                        type="number"
                        step="1"
                        min="0"
                        max="100"
                        value={t.company_contribution_pct}
                        onChange={(e) => setTier(idx, { company_contribution_pct: e.target.value })}
                        className="w-full pr-5 pl-2 py-1 rounded border border-slate-300 text-sm text-right"
                      />
                      <span className="absolute right-2 top-1.5 text-xs text-slate-400">%</span>
                    </div>
                    <div className="col-span-2 text-right text-sm text-slate-600 tabular-nums">
                      ${eePays.toFixed(2)}
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="text-xs text-slate-500 mt-1.5">Leave a tier&apos;s premium blank to skip it.</p>
          </div>

          {/* Plan-level details */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Deductible (ind)</label>
              <input type="number" value={form.deductible_individual} onChange={(e) => setForm({ ...form, deductible_individual: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Deductible (fam)</label>
              <input type="number" value={form.deductible_family} onChange={(e) => setForm({ ...form, deductible_family: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">OOP max (ind)</label>
              <input type="number" value={form.oop_max_individual} onChange={(e) => setForm({ ...form, oop_max_individual: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">OOP max (fam)</label>
              <input type="number" value={form.oop_max_family} onChange={(e) => setForm({ ...form, oop_max_family: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Waiting period (days)</label>
              <input type="number" value={form.waiting_period_days} onChange={(e) => setForm({ ...form, waiting_period_days: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Plan summary URL</label>
              <input type="url" value={form.summary_url} onChange={(e) => setForm({ ...form, summary_url: e.target.value })} placeholder="https://..." className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Description</label>
            <textarea
              rows={2}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg">Cancel</button>
            <button type="submit" disabled={saving} className="px-5 py-2 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg flex items-center gap-2 disabled:opacity-50">
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              {editingId ? 'Save changes' : 'Create plan'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
