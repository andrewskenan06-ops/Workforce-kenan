'use client';

// FindDuplicatesModal — surface groups of duplicate bank rows and let
// the user dismiss the extras in one click per group, or all at once.
// Same-date + same-amount + same-normalized-description rows on the
// active account are flagged. The endpoint pre-picks a "keeper" (the
// matched/created one, or the newest if neither) so the dismiss
// action is one-tap.
import { useState, useEffect } from 'react';
import { X, AlertTriangle, Loader2, CheckCircle } from 'lucide-react';

interface DupRow {
  id: number;
  fitid: string | null;
  row_hash: string | null;
  status: string;
  has_match: boolean;
  has_created: boolean;
  suggest: 'keep' | 'dismiss';
}

interface DupGroup {
  key: string;
  date: string;
  amount: number;
  description: string;
  rows: DupRow[];
}

export interface FindDuplicatesModalProps {
  open: boolean;
  onClose: () => void;
  bankAccount: string | null;
  /** Called after rows are dismissed so the page can refresh its data. */
  onDismissed?: () => void;
}

function fmtCurrency(n: number): string {
  return n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

export function FindDuplicatesModal({ open, onClose, bankAccount, onDismissed }: FindDuplicatesModalProps) {
  const [loading, setLoading] = useState(false);
  const [groups, setGroups] = useState<DupGroup[]>([]);
  const [dismissCount, setDismissCount] = useState(0);
  const [working, setWorking] = useState<string | null>(null);
  const [results, setResults] = useState<{ dismissed: number; failed: number } | null>(null);

  useEffect(() => {
    if (!open || !bankAccount) return;
    let cancelled = false;
    setLoading(true);
    setGroups([]);
    setResults(null);
    fetch(`/api/reconciliation/find-duplicates?bank_account=${encodeURIComponent(bankAccount)}`)
      .then(r => r.json())
      .then(j => {
        if (cancelled) return;
        if (j.success) {
          setGroups(j.groups || []);
          setDismissCount(j.dismiss_count || 0);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [open, bankAccount]);

  const dismissRows = async (rows: DupRow[], label: string) => {
    if (!bankAccount || rows.length === 0) return;
    setWorking(label);
    let dismissed = 0;
    let failed = 0;
    // Sequential — small N, simpler error handling.
    for (const row of rows) {
      try {
        const res = await fetch('/api/reconciliation/skip-bank-row', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bank_account: bankAccount,
            fitid: row.fitid || undefined,
            row_hash: row.row_hash || undefined,
            reason: 'auto-detected duplicate',
          }),
        });
        const j = await res.json();
        if (j.success) dismissed++; else failed++;
      } catch {
        failed++;
      }
    }
    setResults({ dismissed, failed });
    setWorking(null);
    // Remove cleared groups locally so the user sees progress
    setGroups(prev => prev.filter(g => !rows.some(r => g.rows.some(gr => gr.id === r.id && gr.suggest === 'dismiss'))));
    if (dismissed > 0 && onDismissed) onDismissed();
  };

  const dismissAll = () => {
    const all = groups.flatMap(g => g.rows.filter(r => r.suggest === 'dismiss'));
    dismissRows(all, 'all');
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[60] bg-black/40 flex items-start justify-center pt-12" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-3xl max-h-[85vh] overflow-y-auto"
           onClick={e => e.stopPropagation()}>
        <div className="px-5 py-4 border-b border-gray-200 flex items-start justify-between sticky top-0 bg-white">
          <div>
            <h2 className="text-lg font-semibold text-cls-navy inline-flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-amber-500" /> Find Duplicates
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">
              {bankAccount && <>Account: <strong>{bankAccount}</strong> · </>}
              {loading ? 'Scanning…' : `${groups.length} duplicate group${groups.length === 1 ? '' : 's'} · ${dismissCount} row${dismissCount === 1 ? '' : 's'} to dismiss`}
            </p>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-3">
          {loading && (
            <div className="flex items-center gap-2 text-sm text-gray-500">
              <Loader2 className="w-4 h-4 animate-spin" /> Looking for same-date / same-amount duplicates…
            </div>
          )}

          {!loading && groups.length === 0 && (
            <div className="text-sm text-gray-500 text-center py-8 bg-emerald-50 border border-emerald-200 rounded-lg">
              <CheckCircle className="w-8 h-8 text-emerald-500 mx-auto mb-2" />
              No duplicates found on this account.
            </div>
          )}

          {!loading && groups.length > 0 && (
            <>
              <div className="flex items-center justify-between bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-xs text-amber-900">
                <span>
                  Each group below has 2+ bank rows that look like the same transaction.
                  The matched/created one is kept; the rest get dismissed.
                </span>
                <button
                  onClick={dismissAll}
                  disabled={!!working}
                  className="bg-amber-600 text-white text-xs font-semibold px-3 py-1.5 rounded-lg hover:brightness-110 disabled:opacity-50 flex items-center gap-1"
                >
                  {working === 'all' && <Loader2 className="w-3 h-3 animate-spin" />}
                  Dismiss all duplicates ({dismissCount})
                </button>
              </div>

              {results && (
                <div className="text-sm bg-emerald-50 border border-emerald-200 rounded-lg p-2 flex items-center gap-2">
                  <CheckCircle className="w-4 h-4 text-emerald-600" />
                  Dismissed {results.dismissed} row{results.dismissed === 1 ? '' : 's'}.
                  {results.failed > 0 && <span className="text-red-700"> {results.failed} failed.</span>}
                </div>
              )}

              {groups.map(g => {
                const dismissCount = g.rows.filter(r => r.suggest === 'dismiss').length;
                return (
                  <div key={g.key} className="border border-gray-200 rounded-lg overflow-hidden">
                    <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 flex items-center justify-between gap-3 flex-wrap">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="text-gray-500">{g.date}</span>
                          <span className={`font-semibold ${g.amount < 0 ? 'text-red-600' : 'text-green-600'}`}>
                            {fmtCurrency(g.amount)}
                          </span>
                          <span className="text-[10px] bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded-full">
                            ×{g.rows.length}
                          </span>
                        </div>
                        <div className="text-xs text-gray-600 truncate mt-0.5" title={g.description}>
                          {g.description}
                        </div>
                      </div>
                      <button
                        onClick={() => dismissRows(g.rows.filter(r => r.suggest === 'dismiss'), g.key)}
                        disabled={!!working}
                        className="text-xs font-medium px-3 py-1 bg-cls-navy text-white rounded-lg hover:brightness-110 disabled:opacity-50 flex items-center gap-1"
                      >
                        {working === g.key && <Loader2 className="w-3 h-3 animate-spin" />}
                        Dismiss {dismissCount} extra{dismissCount === 1 ? '' : 's'}
                      </button>
                    </div>
                    <div className="divide-y divide-gray-100">
                      {g.rows.map(r => (
                        <div key={r.id} className="px-3 py-1.5 text-xs flex items-center gap-2">
                          {r.suggest === 'keep' ? (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                              <CheckCircle className="w-3 h-3" /> Keep
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-red-600">
                              <X className="w-3 h-3" /> Dismiss
                            </span>
                          )}
                          <span className="text-gray-500">id {r.id}</span>
                          <span className="text-gray-400">·</span>
                          <span className="text-gray-500">status {r.status}</span>
                          {r.has_match && <span className="text-[10px] bg-green-100 text-green-700 px-1.5 py-0.5 rounded">matched NS</span>}
                          {r.has_created && <span className="text-[10px] bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded">created NS</span>}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
