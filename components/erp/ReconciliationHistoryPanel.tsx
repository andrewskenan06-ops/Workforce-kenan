'use client';

// ReconciliationHistoryPanel — the audit-trail view of every past
// reconciliation on this bank account. List of locked statements
// with date range, ending balance, count of cleared items, who
// reconciled and when. Click into one to view its read-only report.
//
// Sits prominently on the bank-rec page so the user can always see
// "what's reconciled and through when" without digging.
import { useState, useEffect } from 'react';
import { History, Eye, RotateCcw, ChevronDown, ChevronRight, Loader2 } from 'lucide-react';
import type { ReconStatement } from './ReconcileStatementModal';

export interface ReconciliationHistoryPanelProps {
  bankAccount: string | null;
  /** Bumped by the parent after a new reconcile / reopen so the panel refetches. */
  refreshKey?: number;
  /** Open the read-only detail view for a past statement. */
  onView?: (statement: ReconStatement) => void;
  /** Reopen a reconciled statement so it can be edited / fixed. */
  onReopen?: (statement: ReconStatement) => void;
}

function fmt(n: number): string {
  return n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

function fmtDate(s: string | null | undefined): string {
  if (!s) return '—';
  return s.split(' ')[0]; // YYYY-MM-DD HH:MM → YYYY-MM-DD
}

function daysAgo(s: string | null | undefined): number | null {
  if (!s) return null;
  const d = new Date(s);
  if (isNaN(d.getTime())) return null;
  return Math.floor((Date.now() - d.getTime()) / (24 * 60 * 60 * 1000));
}

export function ReconciliationHistoryPanel({
  bankAccount, refreshKey, onView, onReopen,
}: ReconciliationHistoryPanelProps) {
  const [open, setOpen] = useState(true);
  const [loading, setLoading] = useState(false);
  const [statements, setStatements] = useState<ReconStatement[]>([]);
  const [reopening, setReopening] = useState<number | null>(null);

  useEffect(() => {
    if (!bankAccount) { setStatements([]); return; }
    let cancelled = false;
    setLoading(true);
    fetch(`/api/reconciliation/statements?bank_account=${encodeURIComponent(bankAccount)}`)
      .then(r => r.json())
      .then(j => {
        if (cancelled) return;
        if (j.success) setStatements(j.statements || []);
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [bankAccount, refreshKey]);

  const reconciled = statements.filter(s => s.status === 'reconciled');
  const latestReconciled = reconciled[0] || null;
  const open_ = statements.find(s => s.status === 'open');

  const reopen = async (s: ReconStatement) => {
    if (!confirm(`Reopen the ${s.period_end} reconciliation? This unlocks all rows in that period and lets you edit them. The baseline rolls back.`)) return;
    setReopening(s.id);
    try {
      const res = await fetch(`/api/reconciliation/statements/${s.id}/reconcile?reopen=true`, { method: 'POST' });
      const j = await res.json();
      if (!j.success) { alert(`Reopen failed: ${j.error || 'unknown'}`); return; }
      if (onReopen) onReopen(s);
      // refetch
      const list = await fetch(`/api/reconciliation/statements?bank_account=${encodeURIComponent(bankAccount || '')}`).then(r => r.json());
      if (list.success) setStatements(list.statements || []);
    } catch (e) {
      alert(`Reopen error: ${e instanceof Error ? e.message : 'unknown'}`);
    } finally {
      setReopening(null);
    }
  };

  if (!bankAccount) return null;

  return (
    <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
      <button
        onClick={() => setOpen(o => !o)}
        className="w-full px-4 py-3 flex items-center gap-2 hover:bg-gray-50 text-left"
      >
        {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        <History className="w-4 h-4 text-cls-navy" />
        <span className="font-semibold text-sm text-cls-navy">Reconciliation history</span>
        <span className="text-[11px] text-gray-500">
          · {reconciled.length} reconciled{open_ ? ' · 1 open' : ''}
        </span>
        {latestReconciled && (
          <span className="ml-auto text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
            Reconciled through {latestReconciled.period_end} · {fmt(latestReconciled.ending_balance)}
            {daysAgo(latestReconciled.reconciled_at) != null && (
              <span className="ml-1 text-gray-500 font-normal">· {daysAgo(latestReconciled.reconciled_at)}d ago</span>
            )}
          </span>
        )}
      </button>

      {open && (
        <div className="border-t border-gray-200">
          {loading && (
            <div className="px-4 py-3 flex items-center gap-2 text-sm text-gray-500">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading history…
            </div>
          )}

          {!loading && statements.length === 0 && (
            <div className="px-4 py-6 text-center text-sm text-gray-500">
              No statements yet. Use <strong>Tools → Reconcile Statement</strong> to start your first one.
            </div>
          )}

          {!loading && statements.length > 0 && (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-[10px] uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold">Period</th>
                  <th className="px-3 py-2 text-right font-semibold">Ending balance</th>
                  <th className="px-3 py-2 text-right font-semibold">PDF txns</th>
                  <th className="px-3 py-2 text-left font-semibold">Status</th>
                  <th className="px-3 py-2 text-left font-semibold">Reconciled</th>
                  <th className="px-3 py-2 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {statements.map(s => {
                  const txnCount = s.extracted_data?.transactions?.length ?? null;
                  const isReconciled = s.status === 'reconciled';
                  return (
                    <tr key={s.id} className={isReconciled ? '' : 'bg-amber-50/40'}>
                      <td className="px-3 py-2">
                        <div className="text-xs font-medium text-gray-900">
                          {s.period_start || '(beginning)'} → {s.period_end}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-xs font-medium">
                        {fmt(s.ending_balance)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-xs text-gray-500">
                        {txnCount != null ? txnCount : '—'}
                      </td>
                      <td className="px-3 py-2">
                        <span className={`text-[10px] uppercase font-bold px-2 py-0.5 rounded ${
                          isReconciled ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'
                        }`}>
                          {s.status}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-xs text-gray-600">
                        {isReconciled ? (
                          <>
                            {fmtDate(s.reconciled_at)}
                            {s.reconciled_by && <span className="text-gray-400"> · {s.reconciled_by}</span>}
                          </>
                        ) : (
                          <span className="text-amber-700">in flight</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <div className="inline-flex items-center gap-2">
                          {onView && (
                            <button
                              onClick={() => onView(s)}
                              className="text-cls-navy hover:underline text-xs inline-flex items-center gap-1"
                              title="View this reconciliation"
                            >
                              <Eye className="w-3 h-3" /> View
                            </button>
                          )}
                          {isReconciled && (
                            <button
                              onClick={() => reopen(s)}
                              disabled={reopening === s.id}
                              className="text-red-600 hover:underline text-xs inline-flex items-center gap-1 disabled:opacity-50"
                              title="Reopen this period (unlocks rows, rolls back baseline)"
                            >
                              {reopening === s.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <RotateCcw className="w-3 h-3" />}
                              Reopen
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
