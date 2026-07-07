'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  CheckCircle, AlertTriangle, XCircle, Clock, RefreshCw,
  Database, Loader2, Play, AlertCircle,
} from 'lucide-react';

interface TableResult {
  group:           string;
  label:           string;
  table:           string;
  dateCol:         string;
  status:          'OK' | 'STALE' | 'EMPTY' | 'MISSING' | 'ERROR' | 'WARN';
  totalRows?:      number;
  latestRecord?:   string | null;
  oldestRecord?:   string | null;
  daysSinceLatest?: number | null;
  rows7d?:         number;
  rows30d?:        number;
  rowsToday?:      number;
  error?:          string;
}

interface Summary {
  total: number; ok: number; warn: number; stale: number;
  empty: number; missing: number; error: number;
}

const STATUS_CONFIG = {
  OK:      { label: 'Syncing',  icon: CheckCircle,    cls: 'text-emerald-600', bg: 'bg-emerald-50 border-emerald-200' },
  WARN:    { label: 'Slow',     icon: AlertTriangle,  cls: 'text-amber-500',   bg: 'bg-amber-50 border-amber-200' },
  STALE:   { label: 'Stale',    icon: Clock,          cls: 'text-orange-500',  bg: 'bg-orange-50 border-orange-200' },
  EMPTY:   { label: 'Empty',    icon: Database,       cls: 'text-blue-500',    bg: 'bg-blue-50 border-blue-200' },
  MISSING: { label: 'Missing',  icon: XCircle,        cls: 'text-red-600',     bg: 'bg-red-50 border-red-200' },
  ERROR:   { label: 'Error',    icon: XCircle,        cls: 'text-red-600',     bg: 'bg-red-50 border-red-200' },
};

const fmt = (n?: number | null) => n == null ? '–' : n.toLocaleString();

// Maps cron action name → TABLE_CONFIG key in sync route
const CRON_ACTION: Record<string, string> = {
  general_ledger:            'general_ledger',
  sales_by_item:             'sales_by_item',
  sales_transactions:        'sales_transactions',
  sales_orders:              'sales_orders',
  sales_order_detail:        'sales_order_detail',
  truck_data:                'truck_data',
  deliveries_shipped_detail: 'deliveries_shipped_detail',
  delivery_tat:              'delivery_tat',
  production_data:           'production_data',
  fuel_bills:                'fuel_bills',
  employee_time:             'employee_time',
  paycheck:                  'paycheck',
  marketing_data:            'marketing_data',
  google_search_console:     'google_search_console',
  google_search_query:       'google_search_quarry',   // audit label → TABLE_CONFIG key
  shopping_cart:             'shopping_cart',
  engagement:                'engagement',
  marketing_actions:         'marketing_actions',
  call_data:                 'call_data',
  cases:                     'cases',
  item_receipts:             'item_receipts',
  equipment_hours:           'equipment_hours',
  purchase_orders_open:      'purchase_orders_open',
  vendor_bills:              'vendor_bills',
  item_receipts_web:         'item_receipts_web',
  sub_contract:              'sub_contract',
  po_pending_bills:          'po_pending_bills',
  bank_cc_transactions:      'bank_cc_transactions',
};

export default function SyncStatusPage() {
  const [data,        setData]        = useState<{ summary: Summary; grouped: Record<string, TableResult[]>; asOf: string } | null>(null);
  const [loading,     setLoading]     = useState(true);
  const [syncing,     setSyncing]     = useState<string | null>(null);
  const [syncResults, setSyncResults] = useState<Record<string, any>>({});

  const load = useCallback(() => {
    setLoading(true);
    fetch('/api/admin/sync-status')
      .then(r => r.json())
      .then(d => setData(d))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  async function triggerSync(tableLabel: string, days = 7) {
    const action = CRON_ACTION[tableLabel];
    if (!action) return;
    setSyncing(tableLabel);
    try {
      const res = await fetch(`/api/sync?action=${action}&days=${days}`);
      const json = await res.json();
      setSyncResults(prev => ({ ...prev, [tableLabel]: json }));
      // Refresh status after sync
      setTimeout(() => load(), 1500);
    } catch (err: any) {
      setSyncResults(prev => ({ ...prev, [tableLabel]: { success: false, error: err.message } }));
    } finally {
      setSyncing(null);
    }
  }

  async function triggerSyncAll(days = 7) {
    setSyncing('__all__');
    try {
      const res = await fetch(`/api/sync?action=sync_all&days=${days}`);
      const json = await res.json();
      setSyncResults(prev => ({ ...prev, __all__: json }));
      setTimeout(() => load(), 2000);
    } catch (err: any) {
      setSyncResults(prev => ({ ...prev, __all__: { success: false, error: err.message } }));
    } finally {
      setSyncing(null);
    }
  }

  if (loading) {
    return (
      <div className="p-8 flex items-center justify-center h-64">
        <Loader2 className="w-8 h-8 text-blue-600 animate-spin" />
        <span className="ml-3 text-gray-500">Auditing all tables…</span>
      </div>
    );
  }

  if (!data) return <div className="p-8 text-red-600">Failed to load sync status</div>;

  const { summary, grouped, asOf } = data;
  const problemTables = Object.values(grouped).flat().filter(t => t.status !== 'OK');

  return (
    <div className="p-6 space-y-6 max-w-7xl">
      {/* Header */}
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Sync Status Audit</h1>
          <p className="text-sm text-gray-500 mt-0.5">
            Last checked: {new Date(asOf).toLocaleString()} ·{' '}
            <button onClick={load} className="text-blue-600 hover:underline font-medium">Refresh</button>
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => triggerSyncAll(7)}
            disabled={syncing === '__all__'}
            className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 disabled:opacity-60"
          >
            {syncing === '__all__' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
            Sync All (7 days)
          </button>
          <button
            onClick={() => triggerSyncAll(30)}
            disabled={syncing === '__all__'}
            className="flex items-center gap-2 px-4 py-2 bg-gray-700 text-white rounded-lg text-sm font-medium hover:bg-gray-800 disabled:opacity-60"
          >
            Sync All (30 days)
          </button>
        </div>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-3 md:grid-cols-6 gap-3">
        {[
          { key: 'ok',      label: 'Syncing',  color: 'text-emerald-600 bg-emerald-50' },
          { key: 'warn',    label: 'Slow',     color: 'text-amber-600   bg-amber-50' },
          { key: 'stale',   label: 'Stale',    color: 'text-orange-600  bg-orange-50' },
          { key: 'empty',   label: 'Empty',    color: 'text-blue-600    bg-blue-50' },
          { key: 'missing', label: 'Missing',  color: 'text-red-600     bg-red-50' },
          { key: 'error',   label: 'Error',    color: 'text-red-600     bg-red-50' },
        ].map(({ key, label, color }) => (
          <div key={key} className={`rounded-lg border p-4 ${color.split(' ')[1]} border-gray-200`}>
            <p className={`text-2xl font-bold ${color.split(' ')[0]}`}>{(summary as any)[key]}</p>
            <p className="text-xs text-gray-500 font-medium mt-0.5">{label}</p>
          </div>
        ))}
      </div>

      {/* Problem tables banner */}
      {problemTables.length > 0 && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-4">
          <div className="flex items-center gap-2 mb-2">
            <AlertCircle className="w-4 h-4 text-red-600" />
            <span className="text-sm font-semibold text-red-700">{problemTables.length} table{problemTables.length !== 1 ? 's' : ''} need attention</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {problemTables.map(t => {
              const cfg = STATUS_CONFIG[t.status];
              return (
                <span key={t.table} className={`inline-flex items-center gap-1 text-xs px-2 py-1 rounded border ${cfg.bg} ${cfg.cls}`}>
                  {t.label} — {cfg.label}
                </span>
              );
            })}
          </div>
        </div>
      )}

      {/* sync_all result */}
      {syncResults.__all__ && (
        <div className={`rounded-lg border p-4 text-sm ${syncResults.__all__.success ? 'bg-emerald-50 border-emerald-200' : 'bg-red-50 border-red-200'}`}>
          <p className="font-semibold mb-1">{syncResults.__all__.success ? 'Sync All completed' : 'Sync All failed'}</p>
          {syncResults.__all__.results && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-1 text-xs">
              {Object.entries(syncResults.__all__.results as Record<string, any>).map(([tbl, r]: [string, any]) => (
                <span key={tbl} className={r.success ? 'text-gray-600' : 'text-red-600'}>
                  {tbl}: {r.success ? `${r.inserted ?? r.fetched ?? 0} rows` : r.error?.slice(0, 40)}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Per-group tables */}
      {Object.entries(grouped).map(([group, tables]) => (
        <div key={group} className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3 bg-[#023F62] flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">{group}</h2>
            <div className="flex gap-1 text-xs text-blue-200">
              {tables.filter(t => t.status === 'OK').length} / {tables.length} syncing
            </div>
          </div>
          <div className="divide-y divide-gray-100">
            {tables.map(t => {
              const cfg    = STATUS_CONFIG[t.status];
              const Icon   = cfg.icon;
              const res    = syncResults[t.label];
              const isSyncing = syncing === t.label;
              const canSync   = !!CRON_ACTION[t.label] && !isSyncing && syncing === null;

              return (
                <div key={t.table} className="px-5 py-3 flex items-center gap-3 hover:bg-gray-50">
                  {/* Status icon */}
                  <Icon className={`w-5 h-5 flex-shrink-0 ${cfg.cls}`} />

                  {/* Table info */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-gray-800">{t.label}</span>
                      <span className={`text-xs px-1.5 py-0.5 rounded border font-medium ${cfg.bg} ${cfg.cls}`}>{cfg.label}</span>
                    </div>
                    <p className="text-xs text-gray-400 mt-0.5">
                      DB table: <code className="font-mono">{t.table}</code>
                      {t.error && <span className="text-red-500 ml-2">— {t.error}</span>}
                    </p>
                  </div>

                  {/* Stats */}
                  <div className="hidden md:grid grid-cols-4 gap-4 text-center text-xs text-gray-500 w-80">
                    <div>
                      <div className="font-semibold text-gray-800">{fmt(t.totalRows)}</div>
                      <div>total rows</div>
                    </div>
                    <div>
                      <div className={`font-semibold ${t.daysSinceLatest != null && t.daysSinceLatest > 7 ? 'text-orange-600' : 'text-gray-800'}`}>
                        {t.daysSinceLatest != null ? `${t.daysSinceLatest}d ago` : '–'}
                      </div>
                      <div>last record</div>
                    </div>
                    <div>
                      <div className="font-semibold text-gray-800">{fmt(t.rows7d)}</div>
                      <div>last 7d</div>
                    </div>
                    <div>
                      <div className="font-semibold text-gray-800">{fmt(t.rowsToday)}</div>
                      <div>today</div>
                    </div>
                  </div>

                  {/* Dates */}
                  <div className="hidden lg:flex flex-col text-xs text-gray-400 w-36 text-right">
                    <span>Latest: <span className="font-medium text-gray-600">{t.latestRecord ?? '–'}</span></span>
                    <span>Oldest: <span className="text-gray-500">{t.oldestRecord ?? '–'}</span></span>
                  </div>

                  {/* Sync result */}
                  {res && (
                    <div className={`text-xs px-2 py-1 rounded ${res.success ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>
                      {res.success ? `+${res.inserted ?? res.fetched ?? 0}` : 'Failed'}
                    </div>
                  )}

                  {/* Manual sync button */}
                  <button
                    onClick={() => triggerSync(t.label, 7)}
                    disabled={!canSync}
                    title="Sync last 7 days"
                    className={`flex items-center gap-1 text-xs px-3 py-1.5 rounded border transition-colors flex-shrink-0 ${
                      canSync
                        ? 'bg-white border-gray-300 text-gray-600 hover:bg-blue-50 hover:border-blue-300 hover:text-blue-700'
                        : 'bg-gray-50 border-gray-200 text-gray-300 cursor-not-allowed'
                    }`}
                  >
                    {isSyncing ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                    Sync
                  </button>
                  <button
                    onClick={() => triggerSync(t.label, 30)}
                    disabled={!canSync}
                    title="Sync last 30 days"
                    className={`text-xs px-2 py-1.5 rounded border flex-shrink-0 transition-colors ${
                      canSync
                        ? 'bg-white border-gray-300 text-gray-500 hover:bg-gray-50'
                        : 'bg-gray-50 border-gray-200 text-gray-300 cursor-not-allowed'
                    }`}
                  >30d</button>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
