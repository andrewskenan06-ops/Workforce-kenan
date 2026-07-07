'use client';

// ERP Build Roadmap — what's built, what's in flight, what's planned.
// Source of truth for the platform's own development state.

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Map as MapIcon, RefreshCw, CheckCircle2, Circle, Loader2, AlertOctagon,
  Clock, ExternalLink, Sparkles, Edit3, X, Check, ShieldAlert, Package, Users,
  ShoppingCart, Truck, Warehouse, BarChart3, Bot, DollarSign, Plug, Calculator, Layers,
  Landmark,
} from 'lucide-react';

interface RoadmapModule {
  id: number;
  section: string;
  slug: string;
  name: string;
  description: string | null;
  status: string;
  owner: string | null;
  admin_path: string | null;
  ai_status: string;
  ai_notes: string | null;
  scope_notes: string | null;
  sort_order: number;
  started_at: string | null;
  completed_at: string | null;
}

interface Metrics {
  items?: number | null;
  vendors?: number | null;
  customers?: number | null;
  locations?: number | null;
  gl_accounts?: number | null;
  purchase_orders?: number | null;
  purchase_orders_open?: number | null;
  item_receipts?: number | null;
  vendor_bills?: number | null;
  ap_balance?: number | null;
  journal_entries?: number | null;
  gr_ir_balance?: number | null;
  landed_cost_accrual_balance?: number | null;
}

const SECTION_ORDER = [
  'foundation',
  'masters',
  'purchasing-ap',
  'banking',
  'sales-ar',
  'inventory',
  'logistics',
  'fleet-ops',
  'customer-service',
  'reporting',
  'ai-native',
  'integrations',
  'payroll',
  'platform',
];

const SECTION_META: Record<string, { label: string; color: string; Icon: React.ComponentType<{ className?: string }> }> = {
  foundation:     { label: 'Foundation',          color: 'bg-slate-100 text-slate-700',     Icon: Layers },
  masters:        { label: 'Masters',             color: 'bg-emerald-100 text-emerald-700', Icon: Package },
  'purchasing-ap': { label: 'Purchasing & AP',    color: 'bg-cyan-100 text-cyan-700',       Icon: ShoppingCart },
  banking:        { label: 'Banking',             color: 'bg-teal-100 text-teal-700',       Icon: Landmark },
  'sales-ar':     { label: 'Sales & AR',          color: 'bg-purple-100 text-purple-700',   Icon: Users },
  inventory:      { label: 'Inventory',           color: 'bg-amber-100 text-amber-700',     Icon: Warehouse },
  logistics:      { label: 'Logistics',           color: 'bg-orange-100 text-orange-700',   Icon: Truck },
  'fleet-ops':    { label: 'Fleet Ops',            color: 'bg-yellow-100 text-yellow-700',   Icon: Truck },
  'customer-service': { label: 'Customer Service', color: 'bg-sky-100 text-sky-700',         Icon: Users },
  reporting:      { label: 'Reporting',           color: 'bg-blue-100 text-blue-700',       Icon: BarChart3 },
  'ai-native':    { label: 'AI-Native',           color: 'bg-pink-100 text-pink-700',       Icon: Bot },
  integrations:   { label: 'Integrations',        color: 'bg-indigo-100 text-indigo-700',   Icon: Plug },
  payroll:        { label: 'Payroll',             color: 'bg-gray-100 text-gray-700',       Icon: DollarSign },
  platform:       { label: 'Platform',            color: 'bg-rose-100 text-rose-700',       Icon: Calculator },
};

const STATUS_META: Record<string, { label: string; cls: string; Icon: React.ComponentType<{ className?: string }> }> = {
  built:       { label: 'Built',        cls: 'bg-emerald-100 text-emerald-700 border-emerald-200', Icon: CheckCircle2 },
  in_progress: { label: 'In progress',  cls: 'bg-amber-100 text-amber-700 border-amber-200',       Icon: Loader2 },
  planned:     { label: 'Planned',      cls: 'bg-gray-100 text-gray-600 border-gray-200',          Icon: Circle },
  blocked:     { label: 'Blocked',      cls: 'bg-red-100 text-red-700 border-red-200',             Icon: AlertOctagon },
  deferred:    { label: 'Deferred',     cls: 'bg-slate-100 text-slate-500 border-slate-200',       Icon: Clock },
};

const AI_STATUS_META: Record<string, { label: string; cls: string }> = {
  wired:   { label: 'AI wired',   cls: 'bg-pink-100 text-pink-700 border-pink-200' },
  partial: { label: 'AI partial', cls: 'bg-pink-50 text-pink-600 border-pink-200' },
  planned: { label: 'AI planned', cls: 'bg-gray-50 text-gray-500 border-gray-200' },
  none:    { label: '',           cls: '' },
};

const formatMoney = (n: number | null | undefined) => {
  if (n == null) return '—';
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n));
};

const formatCount = (n: number | null | undefined) => {
  if (n == null) return '—';
  return new Intl.NumberFormat('en-US').format(Number(n));
};

export default function RoadmapPage() {
  const [modules, setModules] = useState<RoadmapModule[]>([]);
  const [metrics, setMetrics] = useState<Metrics>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sectionFilter, setSectionFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [editing, setEditing] = useState<RoadmapModule | null>(null);

  async function fetchAll() {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/erp/roadmap');
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to load roadmap');
      }
      const data = await res.json();
      setModules(data.modules ?? []);
      setMetrics(data.metrics ?? {});
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load roadmap');
    }
    setLoading(false);
  }

  useEffect(() => {
    fetchAll();
  }, []);

  const filtered = useMemo(() => {
    return modules.filter((m) => {
      if (sectionFilter !== 'all' && m.section !== sectionFilter) return false;
      if (statusFilter !== 'all' && m.status !== statusFilter) return false;
      return true;
    });
  }, [modules, sectionFilter, statusFilter]);

  const bySection = useMemo(() => {
    const map = new Map<string, RoadmapModule[]>();
    for (const m of filtered) {
      if (!map.has(m.section)) map.set(m.section, []);
      map.get(m.section)!.push(m);
    }
    return map;
  }, [filtered]);

  const counts = useMemo(() => {
    const c = { built: 0, in_progress: 0, planned: 0, blocked: 0, deferred: 0, total: modules.length };
    for (const m of modules) {
      if (m.status in c) (c as Record<string, number>)[m.status]++;
    }
    return c;
  }, [modules]);

  const progressPct = counts.total > 0 ? Math.round((counts.built / counts.total) * 100) : 0;

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
            <div className="w-10 h-10 bg-rose-100 rounded-xl flex items-center justify-center">
              <MapIcon className="w-5 h-5 text-rose-600" />
            </div>
            Roadmap
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            What's built, what's in flight, and what's still planned for the ERP platform.
          </p>
        </div>
        <button
          onClick={fetchAll}
          className="px-3 py-2 text-sm text-gray-600 bg-gray-100 rounded-xl hover:bg-gray-200 flex items-center gap-2"
          disabled={loading}
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3">
          {error}
        </div>
      )}

      {/* Progress bar + counts */}
      <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
        <div className="flex items-center justify-between mb-3">
          <div className="text-sm font-semibold text-gray-900">
            Overall build: {progressPct}% ({counts.built} / {counts.total})
          </div>
          <div className="text-xs text-gray-500 flex items-center gap-3">
            <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-500" /> {counts.built} built</span>
            <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-500" /> {counts.in_progress} in progress</span>
            <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-gray-300" /> {counts.planned} planned</span>
            {counts.blocked > 0 && <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-red-500" /> {counts.blocked} blocked</span>}
          </div>
        </div>
        <div className="h-2 bg-gray-100 rounded-full overflow-hidden flex">
          <div className="bg-emerald-500 h-full" style={{ width: `${(counts.built / counts.total) * 100}%` }} />
          <div className="bg-amber-500 h-full" style={{ width: `${(counts.in_progress / counts.total) * 100}%` }} />
          <div className="bg-red-500 h-full" style={{ width: `${(counts.blocked / counts.total) * 100}%` }} />
        </div>
      </div>

      {/* Live metrics */}
      <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
        <h2 className="text-sm font-semibold text-gray-700 mb-4">Live build metrics</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-4">
          <Metric label="Items" value={formatCount(metrics.items)} />
          <Metric label="Vendors" value={formatCount(metrics.vendors)} />
          <Metric label="Customers" value={formatCount(metrics.customers)} />
          <Metric label="Locations" value={formatCount(metrics.locations)} />
          <Metric label="GL accounts" value={formatCount(metrics.gl_accounts)} />
          <Metric label="Journal entries" value={formatCount(metrics.journal_entries)} />
          <Metric label="POs (all)" value={formatCount(metrics.purchase_orders)} />
          <Metric label="POs (open)" value={formatCount(metrics.purchase_orders_open)} />
          <Metric label="Receipts (posted)" value={formatCount(metrics.item_receipts)} />
          <Metric label="Vendor bills" value={formatCount(metrics.vendor_bills)} />
          <Metric label="AP balance" value={formatMoney(metrics.ap_balance)} highlight={Number(metrics.ap_balance ?? 0) > 0} />
          <Metric
            label="GR/IR balance"
            value={formatMoney(metrics.gr_ir_balance)}
            highlight={Math.abs(Number(metrics.gr_ir_balance ?? 0)) > 0.01}
            hint="Should be ~0"
          />
          <Metric
            label="Landed cost accrual"
            value={formatMoney(metrics.landed_cost_accrual_balance)}
            highlight={Math.abs(Number(metrics.landed_cost_accrual_balance ?? 0)) > 0.01}
            hint="Should be ~0"
          />
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3">
        <div className="flex gap-1.5">
          <button
            onClick={() => setSectionFilter('all')}
            className={`px-3 py-1.5 rounded-full text-xs font-medium border ${
              sectionFilter === 'all' ? 'bg-rose-600 text-white border-rose-600' : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
            }`}
          >
            All sections
          </button>
          {SECTION_ORDER.map((s) => {
            const meta = SECTION_META[s];
            if (!meta) return null;
            return (
              <button
                key={s}
                onClick={() => setSectionFilter(s)}
                className={`px-3 py-1.5 rounded-full text-xs font-medium border ${
                  sectionFilter === s ? 'bg-rose-600 text-white border-rose-600' : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
                }`}
              >
                {meta.label}
              </button>
            );
          })}
        </div>
      </div>
      <div className="flex gap-1.5">
        {['all', 'built', 'in_progress', 'planned', 'blocked', 'deferred'].map((s) => (
          <button
            key={s}
            onClick={() => setStatusFilter(s)}
            className={`px-3 py-1.5 rounded-full text-xs font-medium border ${
              statusFilter === s ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
            }`}
          >
            {s === 'all' ? 'All statuses' : STATUS_META[s]?.label ?? s}
          </button>
        ))}
      </div>

      {/* Module grid, grouped by section */}
      {loading ? (
        <div className="p-16 text-center text-gray-400 flex flex-col items-center gap-3">
          <Loader2 className="w-6 h-6 animate-spin" />
          <span className="text-sm">Loading roadmap…</span>
        </div>
      ) : (
        SECTION_ORDER
          .filter((s) => bySection.has(s))
          .map((section) => {
            const meta = SECTION_META[section];
            const SectionIcon = meta?.Icon ?? Layers;
            const items = bySection.get(section) ?? [];
            return (
              <div key={section} className="space-y-3">
                <div className="flex items-center gap-3">
                  <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${meta?.color ?? 'bg-gray-100 text-gray-700'}`}>
                    <SectionIcon className="w-4 h-4" />
                  </div>
                  <h3 className="text-base font-semibold text-gray-900">{meta?.label ?? section}</h3>
                  <span className="text-xs text-gray-400">
                    {items.filter((i) => i.status === 'built').length} / {items.length} built
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {items.map((m) => (
                    <ModuleCard key={m.id} m={m} onEdit={() => setEditing(m)} />
                  ))}
                </div>
              </div>
            );
          })
      )}

      {/* Edit modal */}
      {editing && (
        <EditModal
          module={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            fetchAll();
          }}
        />
      )}
    </div>
  );
}

function Metric({ label, value, highlight, hint }: { label: string; value: string; highlight?: boolean; hint?: string }) {
  return (
    <div className={`rounded-xl border p-3 ${highlight ? 'border-amber-300 bg-amber-50' : 'border-gray-200 bg-white'}`}>
      <div className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold">{label}</div>
      <div className={`text-lg font-bold mt-1 ${highlight ? 'text-amber-700' : 'text-gray-900'}`}>{value}</div>
      {hint && <div className="text-[10px] text-gray-400 mt-0.5">{hint}</div>}
    </div>
  );
}

function ModuleCard({ m, onEdit }: { m: RoadmapModule; onEdit: () => void }) {
  const status = STATUS_META[m.status] ?? STATUS_META.planned;
  const aiStatus = AI_STATUS_META[m.ai_status] ?? AI_STATUS_META.none;
  const StatusIcon = status.Icon;
  return (
    <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm flex flex-col gap-2 hover:shadow-md transition-shadow">
      <div className="flex items-start justify-between gap-2">
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold text-gray-900 truncate">{m.name}</div>
          {m.description && <div className="text-xs text-gray-500 mt-0.5 line-clamp-2">{m.description}</div>}
        </div>
        <button onClick={onEdit} className="p-1 text-gray-300 hover:text-gray-600" title="Edit">
          <Edit3 className="w-3.5 h-3.5" />
        </button>
      </div>
      <div className="flex flex-wrap gap-1.5 items-center">
        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${status.cls}`}>
          <StatusIcon className={`w-3 h-3 ${m.status === 'in_progress' ? 'animate-spin' : ''}`} />
          {status.label}
        </span>
        {aiStatus.label && (
          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${aiStatus.cls}`}>
            <Sparkles className="w-3 h-3" />
            {aiStatus.label}
          </span>
        )}
        {m.owner && (
          <span className="text-[10px] text-gray-400">
            owner: {m.owner}
          </span>
        )}
      </div>
      {m.admin_path && m.status === 'built' && (
        <Link
          href={m.admin_path}
          className="text-[11px] text-rose-700 hover:underline inline-flex items-center gap-1 mt-1"
        >
          Open <ExternalLink className="w-3 h-3" />
        </Link>
      )}
      {m.scope_notes && (
        <div className="text-[11px] text-gray-400 mt-1 line-clamp-2 italic">{m.scope_notes}</div>
      )}
      {m.ai_notes && (
        <div className="text-[11px] text-pink-600 mt-1 line-clamp-2">
          <Sparkles className="w-3 h-3 inline mr-1" />
          {m.ai_notes}
        </div>
      )}
    </div>
  );
}

function EditModal({ module, onClose, onSaved }: { module: RoadmapModule; onClose: () => void; onSaved: () => void }) {
  const [status, setStatus] = useState(module.status);
  const [aiStatus, setAiStatus] = useState(module.ai_status);
  const [owner, setOwner] = useState(module.owner ?? '');
  const [adminPath, setAdminPath] = useState(module.admin_path ?? '');
  const [aiNotes, setAiNotes] = useState(module.ai_notes ?? '');
  const [scopeNotes, setScopeNotes] = useState(module.scope_notes ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function handleSave() {
    setSaving(true);
    setError('');
    try {
      const res = await fetch(`/api/erp/roadmap/modules/${module.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status,
          ai_status: aiStatus,
          owner: owner || null,
          admin_path: adminPath || null,
          ai_notes: aiNotes || null,
          scope_notes: scopeNotes || null,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Save failed');
      }
      onSaved();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Save failed');
    }
    setSaving(false);
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl max-w-xl w-full max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between">
          <h3 className="text-lg font-semibold text-gray-900">{module.name}</h3>
          <button onClick={onClose} className="p-1 text-gray-400 hover:text-gray-600">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="px-6 py-4 space-y-4">
          {module.description && <p className="text-sm text-gray-600">{module.description}</p>}
          {error && <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2">{error}</div>}

          <Field label="Status">
            <select value={status} onChange={(e) => setStatus(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-rose-500/20 focus:border-rose-400">
              {Object.entries(STATUS_META).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          </Field>

          <Field label="AI status">
            <select value={aiStatus} onChange={(e) => setAiStatus(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-rose-500/20 focus:border-rose-400">
              <option value="none">None</option>
              <option value="planned">Planned</option>
              <option value="partial">Partial</option>
              <option value="wired">Wired</option>
            </select>
          </Field>

          <Field label="Owner">
            <input type="text" value={owner} onChange={(e) => setOwner(e.target.value)}
              placeholder="justin / claude / both / external"
              className="w-full px-3 py-2 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-rose-500/20 focus:border-rose-400" />
          </Field>

          <Field label="Admin path">
            <input type="text" value={adminPath} onChange={(e) => setAdminPath(e.target.value)}
              placeholder="/admin/…"
              className="w-full px-3 py-2 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-rose-500/20 focus:border-rose-400" />
          </Field>

          <Field label="AI notes">
            <textarea value={aiNotes} onChange={(e) => setAiNotes(e.target.value)} rows={3}
              className="w-full px-3 py-2 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-rose-500/20 focus:border-rose-400" />
          </Field>

          <Field label="Scope notes">
            <textarea value={scopeNotes} onChange={(e) => setScopeNotes(e.target.value)} rows={3}
              className="w-full px-3 py-2 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-rose-500/20 focus:border-rose-400" />
          </Field>
        </div>
        <div className="px-6 py-4 border-t border-gray-100 flex gap-3 justify-end">
          <button onClick={onClose} className="px-4 py-2 text-sm text-gray-600 bg-gray-100 rounded-xl hover:bg-gray-200">
            Cancel
          </button>
          <button onClick={handleSave} disabled={saving}
            className="px-4 py-2 text-sm text-white bg-rose-600 rounded-xl hover:bg-rose-700 disabled:opacity-50 flex items-center gap-2">
            <Check className="w-4 h-4" /> {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wide">{label}</label>
      {children}
    </div>
  );
}
