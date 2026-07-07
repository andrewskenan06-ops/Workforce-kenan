'use client';

// IssuesPanel — surfaces money-leak patterns found by the issues
// detector (/api/reconciliation/issues) for the selected account.
// Collapsible; shows a count badge on the header so the user always
// knows if there's something to look at.
//
// Each finding has a severity, title, plain-English description, and
// affected rows (either bank or NS side). Clicking an affected row
// emits onNavigate so the parent page can scroll/highlight the row.

import { useState, useEffect, useCallback } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, Loader2, RefreshCw, CheckCircle2 } from 'lucide-react';

type Severity = 'high' | 'medium' | 'low';

interface Affected {
  source: 'bank' | 'ns';
  id?: string | number;
  date?: string | null;
  amount?: number;
  description?: string;
  label?: string;
}

export interface Finding {
  id: string;
  type: 'duplicate_payment' | 'stale_uncleared_check' | 'phantom_bank_row' | 'phantom_ns_row';
  severity: Severity;
  title: string;
  description: string;
  affected: Affected[];
  amount?: number;
}

interface Props {
  account: string | null;
  /** Refetch key — bump this from the parent to force a reload
   * (e.g. after a match run or after creating an NS record). */
  refreshKey?: number;
  onNavigate?: (affected: Affected) => void;
}

const TYPE_LABEL: Record<Finding['type'], string> = {
  duplicate_payment: 'Duplicate payment',
  stale_uncleared_check: 'Stale uncleared check',
  phantom_bank_row: 'Unmatched bank row',
  phantom_ns_row: 'Uncleared deposit',
};

function fmt(n: number | undefined): string {
  if (n == null) return '';
  return '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2 });
}

export default function IssuesPanel({ account, refreshKey, onNavigate }: Props) {
  const [findings, setFindings] = useState<Finding[]>([]);
  const [byType, setByType] = useState<Record<string, number>>({});
  const [bySeverity, setBySeverity] = useState<{ high: number; medium: number; low: number }>({ high: 0, medium: 0, low: 0 });
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const [expandedTypes, setExpandedTypes] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!account) {
      setFindings([]);
      return;
    }
    setLoading(true); setError(null);
    try {
      const res = await fetch(`/api/reconciliation/issues?account=${encodeURIComponent(account)}`);
      const json = await res.json();
      if (!json.success) {
        setError(json.error || 'Failed to load issues');
        return;
      }
      setFindings(json.findings || []);
      setByType(json.by_type || {});
      setBySeverity(json.by_severity || { high: 0, medium: 0, low: 0 });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load issues');
    } finally {
      setLoading(false);
    }
  }, [account]);

  useEffect(() => { load(); }, [load, refreshKey]);

  if (!account) return null;

  const toggleType = (t: string) => {
    setExpandedTypes(prev => {
      const next = new Set(prev);
      if (next.has(t)) next.delete(t); else next.add(t);
      return next;
    });
  };

  const groupedByType = findings.reduce((acc, f) => {
    (acc[f.type] ||= []).push(f);
    return acc;
  }, {} as Record<string, Finding[]>);

  const headerTone = bySeverity.high > 0
    ? 'bg-red-50 border-red-300 text-red-800'
    : bySeverity.medium > 0
      ? 'bg-amber-50 border-amber-300 text-amber-800'
      : findings.length === 0
        ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
        : 'bg-gray-50 border-gray-200 text-gray-700';

  return (
    <div className={`border rounded-xl ${headerTone}`}>
      <button
        type="button"
        onClick={() => setExpanded(v => !v)}
        className="w-full px-4 py-3 flex items-center justify-between"
      >
        <div className="flex items-center gap-3 min-w-0">
          {findings.length === 0 ? (
            <CheckCircle2 className="w-5 h-5 flex-shrink-0" />
          ) : (
            <AlertTriangle className="w-5 h-5 flex-shrink-0" />
          )}
          <div className="text-left">
            <p className="text-sm font-semibold">
              {findings.length === 0
                ? 'No issues found'
                : `${findings.length} issue${findings.length === 1 ? '' : 's'} to review`}
            </p>
            <p className="text-[11px] opacity-80">
              {findings.length === 0
                ? 'Duplicate payments, stale uncleared entries, and phantom rows all clean.'
                : (
                  <>
                    {bySeverity.high > 0 && <span className="font-semibold">{bySeverity.high} high </span>}
                    {bySeverity.medium > 0 && <span>{bySeverity.medium} medium </span>}
                    {bySeverity.low > 0 && <span>{bySeverity.low} low </span>}
                    · run continuously after every match
                  </>
                )}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); load(); }}
            disabled={loading}
            className="p-1 hover:bg-white/60 rounded"
            title="Re-run detectors"
          >
            {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          </button>
          {expanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        </div>
      </button>

      {expanded && findings.length > 0 && (
        <div className="border-t border-current/20 bg-white/40 divide-y divide-current/10">
          {error && (
            <div className="px-4 py-2 text-xs text-red-700">{error}</div>
          )}
          {Object.entries(groupedByType).map(([type, items]) => {
            const isOpen = expandedTypes.has(type);
            return (
              <div key={type}>
                <button
                  type="button"
                  onClick={() => toggleType(type)}
                  className="w-full px-4 py-2 flex items-center justify-between hover:bg-white/40 text-xs"
                >
                  <div className="flex items-center gap-2">
                    {isOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                    <span className="font-medium">{TYPE_LABEL[type as Finding['type']] || type}</span>
                    <span className="text-[10px] opacity-70">· {items.length}</span>
                  </div>
                  <span className="text-[10px] opacity-70">
                    total impact: {fmt(items.reduce((s, it) => s + Math.abs(it.amount || 0), 0))}
                  </span>
                </button>
                {isOpen && (
                  <div className="divide-y divide-current/10">
                    {items.map(f => (
                      <div key={f.id} className="px-6 py-2 bg-white/30">
                        <div className="flex items-start gap-2">
                          <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded flex-shrink-0 ${
                            f.severity === 'high' ? 'bg-red-100 text-red-700'
                              : f.severity === 'medium' ? 'bg-amber-100 text-amber-700'
                                : 'bg-gray-100 text-gray-600'
                          }`}>
                            {f.severity.toUpperCase()}
                          </span>
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-medium text-gray-800">{f.title}</p>
                            <p className="text-[11px] text-gray-600 mt-0.5">{f.description}</p>
                            {f.affected.length > 0 && (
                              <div className="mt-1.5 space-y-0.5">
                                {f.affected.map((a, i) => (
                                  <button
                                    key={i}
                                    type="button"
                                    onClick={() => onNavigate?.(a)}
                                    className="w-full text-left text-[11px] text-gray-600 hover:text-cls-navy hover:underline flex items-center gap-2"
                                  >
                                    <span className={`text-[9px] uppercase font-semibold px-1 py-0.5 rounded ${a.source === 'bank' ? 'bg-blue-100 text-blue-700' : 'bg-emerald-100 text-emerald-700'}`}>
                                      {a.source}
                                    </span>
                                    <span className="font-mono">{a.date || '—'}</span>
                                    <span className="font-medium">{fmt(a.amount)}</span>
                                    <span className="truncate">{a.label || a.description}</span>
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
