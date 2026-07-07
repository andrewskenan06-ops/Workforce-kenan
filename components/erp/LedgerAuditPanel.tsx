'use client';

// LedgerAuditPanel — groups every bank_statement_transactions row for
// the selected account by (source_format, source_filename) so the user
// can see *exactly* what fed the account: Plaid pulls, OFX uploads,
// CSV imports, and any untagged legacy rows.
//
// Purpose: when an account looks like it's mixing data from multiple
// physical accounts (common cause: an OFX uploaded while the wrong
// account was selected in the dropdown, tagging every row with the
// wrong bank_account label), this panel makes the pollution visible
// and offers a one-click purge of the specific bad batch.

import { useState, useEffect, useCallback } from 'react';
import { Loader2, Trash2, AlertTriangle, FileSearch, ChevronDown, ChevronRight } from 'lucide-react';

interface SourceRow {
  source_format: string | null;
  source_filename: string | null;
  row_count: number;
  total_amount: number;
  first_posted: string | null;
  last_posted: string | null;
}

interface Props {
  account: string | null;
  refreshKey?: number;
  /** Fires after a successful purge so the parent can reload ledger. */
  onPurged?: () => void;
}

function fmt(n: number): string {
  const sign = n < 0 ? '-' : '';
  return sign + '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2 });
}

export default function LedgerAuditPanel({ account, refreshKey, onPurged }: Props) {
  const [sources, setSources] = useState<SourceRow[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  const load = useCallback(async () => {
    if (!account) { setSources([]); return; }
    setLoading(true); setError(null);
    try {
      const res = await fetch(`/api/reconciliation/ledger-audit?account=${encodeURIComponent(account)}`);
      const json = await res.json();
      if (!json.success) {
        setError(json.error || 'Audit failed');
        return;
      }
      setSources(json.sources || []);
      setTotalRows(json.total_rows || 0);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Audit failed');
    } finally {
      setLoading(false);
    }
  }, [account]);

  useEffect(() => { load(); }, [load, refreshKey]);

  const purge = async (s: SourceRow) => {
    if (!account) return;
    const label = s.source_filename || s.source_format || 'untagged';
    if (!confirm(`Delete ${s.row_count} rows from "${label}" on ${account}?\n\nThis only removes them from this account's bank ledger — NetSuite is untouched. If the rows actually belong on a different account, use the relabel tool instead.`)) {
      return;
    }
    const key = `${s.source_format}|${s.source_filename}`;
    setBusyKey(key);
    try {
      const res = await fetch('/api/reconciliation/clear-bank-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bank_account: account,
          mode: 'source',
          source_format: s.source_format,
          source_filename: s.source_filename,
        }),
      });
      const json = await res.json();
      if (!json.success) {
        setError(json.error || 'Purge failed');
        return;
      }
      await load();
      onPurged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Purge failed');
    } finally {
      setBusyKey(null);
    }
  };

  if (!account) return null;

  return (
    <div className="bg-white border border-gray-200 rounded-xl">
      <button
        type="button"
        onClick={() => setExpanded(v => !v)}
        className="w-full px-4 py-3 flex items-center justify-between hover:bg-gray-50"
      >
        <div className="flex items-center gap-2">
          <FileSearch className="w-4 h-4 text-gray-500" />
          <span className="text-sm font-semibold text-gray-700">Ledger audit</span>
          <span className="text-xs text-gray-500">
            · {totalRows.toLocaleString()} row{totalRows === 1 ? '' : 's'} from {sources.length} source{sources.length === 1 ? '' : 's'}
          </span>
          {sources.length > 1 && (
            <span className="text-[10px] bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded uppercase font-medium">
              Mixed
            </span>
          )}
        </div>
        {expanded ? <ChevronDown className="w-4 h-4 text-gray-500" /> : <ChevronRight className="w-4 h-4 text-gray-500" />}
      </button>

      {expanded && (
        <div className="border-t border-gray-200">
          {error && (
            <div className="px-4 py-2 text-xs text-red-700 bg-red-50 border-b border-red-200">
              <AlertTriangle className="w-3 h-3 inline mr-1" /> {error}
            </div>
          )}
          {loading ? (
            <div className="py-4 text-center text-gray-400">
              <Loader2 className="w-4 h-4 animate-spin mx-auto" />
            </div>
          ) : sources.length === 0 ? (
            <p className="px-4 py-3 text-xs text-gray-500">No data in the ledger for this account.</p>
          ) : (
            <div className="divide-y divide-gray-100">
              {sources.map(s => {
                const key = `${s.source_format}|${s.source_filename}`;
                const label = s.source_filename || '(no filename)';
                const fmtTag = (s.source_format || 'untagged').toUpperCase();
                return (
                  <div key={key} className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <span
                        className={`text-[9px] uppercase font-semibold px-1.5 py-0.5 rounded flex-shrink-0 ${
                          s.source_format === 'plaid' ? 'bg-cls-navy/10 text-cls-navy'
                            : s.source_format === 'ofx' ? 'bg-blue-100 text-blue-700'
                              : s.source_format === 'csv' ? 'bg-gray-100 text-gray-600'
                                : s.source_format === 'pdf' ? 'bg-amber-100 text-amber-700'
                                  : 'bg-red-100 text-red-700'
                        }`}
                      >
                        {fmtTag}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-gray-800 truncate font-medium">{label}</p>
                        <p className="text-[10px] text-gray-500">
                          {s.row_count.toLocaleString()} rows · net {fmt(s.total_amount)} ·{' '}
                          {s.first_posted} → {s.last_posted}
                        </p>
                      </div>
                    </div>
                    <button
                      onClick={() => purge(s)}
                      disabled={busyKey !== null}
                      className="px-2 py-1 text-xs text-red-600 hover:bg-red-50 rounded border border-red-200 flex items-center gap-1 flex-shrink-0 disabled:opacity-50"
                      title={`Delete every row from "${label}" on ${account}. Does NOT touch NetSuite.`}
                    >
                      {busyKey === key ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
                      Purge
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          {!loading && sources.length > 1 && (
            <div className="px-4 py-2 bg-amber-50 border-t border-amber-200 text-[11px] text-amber-800">
              <AlertTriangle className="w-3 h-3 inline mr-1" />
              This account has data from multiple sources. If any batch doesn&apos;t belong on <strong>{account}</strong>,
              click <strong>Purge</strong> on that row — it only removes from this account&apos;s ledger.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
