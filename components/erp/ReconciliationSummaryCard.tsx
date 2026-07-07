'use client';

// ReconciliationSummaryCard — the standard "reconciliation report"
// view a bookkeeper expects:
//
//   Beginning Balance        $X,XXX.XX  (from statement)
//   + Deposits & credits     $X,XXX.XX  (sum of matched positive bank rows in period)
//   − Withdrawals & debits   $X,XXX.XX  (sum of matched negative bank rows in period)
//   = Calculated Ending      $X,XXX.XX  (beginning + dep + wd)
//   Statement Ending         $X,XXX.XX  (target from PDF)
//   ─────────────────────────────────────
//   Variance                 $X.XX      (calc - target; goal = 0)
//
// Plus a checklist of "items needing attention" — unmatched bank rows
// + orphan NS rows in scope. Renders only when an active statement
// exists; otherwise the page is in pre-statement mode.
import { useState } from 'react';
import type { ReconStatement } from './ReconcileStatementModal';
import { CheckCircle, AlertTriangle, ArrowRight, Pencil, Loader2 } from 'lucide-react';

export interface MatchedTxn {
  amount: number;
  status: string; // 'matched' | 'matched_group' | 'manual' | 'unmatched' | ...
  posted_date?: string;
  description?: string;
}

export interface NsOrphan {
  amount: number;
  trandate?: string;
  cleared?: string;
}

export interface ReconciliationSummaryCardProps {
  activeStatement: ReconStatement | null;
  /** Every match result currently rendered on the page (matched + unmatched + group). */
  matchResults: MatchedTxn[] | null;
  /** NS rows the matcher couldn't pair with any bank row (orphan NS list). */
  outstandingNs: NsOrphan[];
  /** Click handler for the "Mark statement reconciled" button. */
  onReconcileClick?: () => void;
  /** Fires after the beginning balance is saved so the parent can
   *  reload the active statement from the API. */
  onBeginningBalanceSaved?: () => void;
}

function fmt(n: number): string {
  return n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

const isMatchedStatus = (s: string): boolean =>
  s === 'matched' || s === 'matched_group' || s === 'manual';

export function ReconciliationSummaryCard({
  activeStatement,
  matchResults,
  outstandingNs,
  onReconcileClick,
  onBeginningBalanceSaved,
}: ReconciliationSummaryCardProps) {
  const [editingBB, setEditingBB] = useState(false);
  const [bbInput, setBbInput] = useState('');
  const [savingBB, setSavingBB] = useState(false);

  const saveBeginningBalance = async () => {
    if (!activeStatement) return;
    const bb = Number(bbInput);
    if (!Number.isFinite(bb)) { alert('Beginning balance must be a number.'); return; }
    setSavingBB(true);
    try {
      const res = await fetch(`/api/reconciliation/statements/${activeStatement.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ beginning_balance: bb }),
      });
      const j = await res.json();
      if (!j.success) { alert(`Save failed: ${j.error || 'unknown'}`); return; }
      setEditingBB(false);
      if (onBeginningBalanceSaved) onBeginningBalanceSaved();
    } catch (e) {
      alert(`Save failed: ${e instanceof Error ? e.message : 'unknown'}`);
    } finally {
      setSavingBB(false);
    }
  };

  if (!activeStatement) return null;

  // Beginning balance: from Claude extraction if available; otherwise
  // null and we just show the calculation from $0.
  const beginning = activeStatement.extracted_data?.beginning_balance ?? null;
  const statementEnding = activeStatement.ending_balance;
  const periodStart = activeStatement.period_start;
  const periodEnd = activeStatement.period_end;

  // Sum matched bank rows within the statement window. Bank rows from
  // outside the window get excluded so the math is honest.
  const inPeriod = (date?: string): boolean => {
    if (!date) return true;
    if (date > periodEnd) return false;
    if (periodStart && date < periodStart) return false;
    return true;
  };

  const inScope = (matchResults || []).filter(r => inPeriod(r.posted_date));
  const matched = inScope.filter(r => isMatchedStatus(r.status));
  const unmatched = inScope.filter(r => r.status === 'unmatched');

  const deposits = matched.filter(r => r.amount > 0);
  const withdrawals = matched.filter(r => r.amount < 0);

  const sumDeposits = deposits.reduce((s, r) => s + r.amount, 0);
  const sumWithdrawals = withdrawals.reduce((s, r) => s + r.amount, 0); // negative
  const sumUnmatched = unmatched.reduce((s, r) => s + r.amount, 0);

  // Validation: how does the PDF extraction compare to the matched
  // ledger? When the two agree (txn count + total amount), the user
  // has high confidence the reconciliation math is honest.
  const pdfTxns = activeStatement.extracted_data?.transactions || [];
  const pdfCount = pdfTxns.length;
  const pdfSum = pdfTxns.reduce((s, t) => s + (t.amount || 0), 0);
  const ledgerCount = inScope.length;
  const ledgerSum = inScope.reduce((s, r) => s + r.amount, 0);
  const countMatches = pdfCount > 0 && pdfCount === ledgerCount;
  const sumDelta = Math.round((pdfSum - ledgerSum) * 100) / 100;
  const sumMatches = pdfCount > 0 && Math.abs(sumDelta) < 1.0;

  const calculated = beginning != null ? beginning + sumDeposits + sumWithdrawals : sumDeposits + sumWithdrawals;
  const variance = Math.round((calculated - statementEnding) * 100) / 100;
  const absVariance = Math.abs(variance);
  const isReconciled = absVariance < 1.0;

  // NS orphans inside the period.
  const orphansInScope = (outstandingNs || []).filter(o =>
    o.cleared !== 'Yes' && inPeriod(o.trandate)
  );
  const sumOrphans = orphansInScope.reduce((s, o) => s + o.amount, 0);

  return (
    <div className="bg-white border-2 border-cls-navy/20 rounded-xl overflow-hidden shadow-sm">
      <div className="bg-cls-navy text-white px-4 py-2.5 flex items-center justify-between flex-wrap gap-2">
        <div>
          <div className="text-[10px] uppercase tracking-wide text-blue-200 font-semibold">Reconciliation summary</div>
          <div className="text-sm font-bold">
            {periodStart ? `${periodStart} → ` : ''}{periodEnd}
            {activeStatement.extracted_data?.bank_name && (
              <span className="text-blue-200 font-normal ml-2">· {activeStatement.extracted_data.bank_name}</span>
            )}
          </div>
        </div>
        <div className={`text-[10px] uppercase tracking-wide font-bold px-2.5 py-1 rounded ${
          isReconciled ? 'bg-emerald-400 text-emerald-900' : 'bg-amber-400 text-amber-900'
        }`}>
          {isReconciled ? '✓ Balanced' : 'Out of balance'}
        </div>
      </div>

      <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* The math */}
        <div>
          <div className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold mb-2">Period math</div>
          <table className="w-full text-sm">
            <tbody>
              <tr className="border-b border-gray-100">
                <td className="py-1.5 text-gray-600">
                  Beginning balance
                  {!editingBB && (
                    <button
                      type="button"
                      onClick={() => {
                        setBbInput(beginning != null ? String(beginning) : '');
                        setEditingBB(true);
                      }}
                      title={beginning != null ? 'Edit the beginning balance' : 'Type the beginning balance from the statement'}
                      className="ml-1.5 text-gray-400 hover:text-cls-navy"
                    >
                      <Pencil className="w-3 h-3 inline" />
                    </button>
                  )}
                </td>
                <td className="py-1.5 text-right font-medium tabular-nums">
                  {editingBB ? (
                    <span className="inline-flex items-center gap-1 justify-end">
                      <input
                        type="number"
                        step="0.01"
                        value={bbInput}
                        onChange={e => setBbInput(e.target.value)}
                        autoFocus
                        placeholder="e.g. 73189.21"
                        className="w-32 border border-cls-navy rounded px-2 py-0.5 text-right text-sm tabular-nums"
                      />
                      <button
                        type="button"
                        onClick={saveBeginningBalance}
                        disabled={savingBB}
                        className="text-xs bg-cls-navy text-white px-2 py-0.5 rounded hover:brightness-110 disabled:opacity-50 inline-flex items-center gap-1"
                      >
                        {savingBB && <Loader2 className="w-3 h-3 animate-spin" />}
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingBB(false)}
                        className="text-xs text-gray-500 hover:text-gray-800 px-1"
                      >
                        ×
                      </button>
                    </span>
                  ) : beginning != null ? (
                    fmt(beginning)
                  ) : (
                    <span className="text-amber-600 text-xs italic">click ✎ to set</span>
                  )}
                </td>
              </tr>
              <tr className="border-b border-gray-100">
                <td className="py-1.5 text-gray-600">
                  + Deposits &amp; credits
                  <span className="text-[10px] text-gray-400 ml-1">({deposits.length})</span>
                </td>
                <td className="py-1.5 text-right font-medium text-green-700 tabular-nums">
                  {fmt(sumDeposits)}
                </td>
              </tr>
              <tr className="border-b border-gray-100">
                <td className="py-1.5 text-gray-600">
                  − Withdrawals &amp; debits
                  <span className="text-[10px] text-gray-400 ml-1">({withdrawals.length})</span>
                </td>
                <td className="py-1.5 text-right font-medium text-red-700 tabular-nums">
                  {fmt(sumWithdrawals)}
                </td>
              </tr>
              <tr className="border-b-2 border-gray-300 bg-gray-50">
                <td className="py-2 font-semibold text-cls-navy">= Calculated ending</td>
                <td className="py-2 text-right font-bold tabular-nums text-cls-navy">{fmt(calculated)}</td>
              </tr>
              <tr>
                <td className="py-1.5 text-gray-600">Statement ending</td>
                <td className="py-1.5 text-right font-medium tabular-nums">{fmt(statementEnding)}</td>
              </tr>
              <tr className={isReconciled ? 'bg-emerald-50' : 'bg-amber-50'}>
                <td className="py-2 font-bold">Variance</td>
                <td className={`py-2 text-right font-bold tabular-nums ${isReconciled ? 'text-emerald-700' : 'text-amber-700'}`}>
                  {variance >= 0 ? '+' : ''}{fmt(variance)}
                </td>
              </tr>
            </tbody>
          </table>

          {/* Diagnose variance — show specifically WHICH transactions
              are on one side but not the other when the math doesn't
              balance. The bookkeeper's "find the missing money" tool. */}
          {!isReconciled && pdfCount > 0 && (() => {
            // Group both sides by date + |amount| rounded to cents.
            const keyOf = (date: string, amount: number) => `${date}|${Math.round(amount * 100)}`;
            const pdfKeys: Record<string, { date: string; description: string; amount: number; matched: boolean }> = {};
            for (const t of pdfTxns) {
              pdfKeys[keyOf(t.date, t.amount)] = { date: t.date, description: t.description, amount: t.amount, matched: false };
            }
            const ledgerKeys: Record<string, { date: string; description: string; amount: number; matched: boolean }> = {};
            for (const r of inScope) {
              const k = keyOf(r.posted_date || '', r.amount);
              ledgerKeys[k] = { date: r.posted_date || '', description: r.description || '', amount: r.amount, matched: false };
              if (pdfKeys[k]) { pdfKeys[k].matched = true; ledgerKeys[k].matched = true; }
            }
            const pdfOrphans = Object.values(pdfKeys).filter(x => !x.matched).sort((a, b) => a.date.localeCompare(b.date));
            const ledgerOrphans = Object.values(ledgerKeys).filter(x => !x.matched).sort((a, b) => a.date.localeCompare(b.date));
            const pdfOrphanSum = pdfOrphans.reduce((s, t) => s + t.amount, 0);
            const ledgerOrphanSum = ledgerOrphans.reduce((s, t) => s + t.amount, 0);
            const expectedNetChange = statementEnding - (beginning ?? 0);
            const actualNetChange = sumDeposits + sumWithdrawals;

            return (
              <details className="mt-3 border border-amber-300 bg-amber-50/60 rounded-lg" open>
                <summary className="px-3 py-2 text-xs font-bold text-amber-900 cursor-pointer hover:bg-amber-100 flex items-center gap-2">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Diagnose variance ({fmt(variance)}) — click to expand
                </summary>
                <div className="px-3 pb-3 pt-2 space-y-3 text-xs">
                  <div className="bg-white rounded p-2 border border-amber-200 space-y-0.5">
                    <div className="font-semibold text-gray-800 mb-1">Net change comparison</div>
                    <div className="flex justify-between"><span>Expected (statement ending − beginning)</span><span className="tabular-nums">{fmt(expectedNetChange)}</span></div>
                    <div className="flex justify-between"><span>Actual (matched ledger deposits + withdrawals)</span><span className="tabular-nums">{fmt(actualNetChange)}</span></div>
                    <div className="flex justify-between font-semibold pt-1 border-t border-amber-200 mt-1"><span>Gap to explain</span><span className={`tabular-nums ${Math.abs(actualNetChange - expectedNetChange) < 1 ? 'text-emerald-700' : 'text-amber-800'}`}>{fmt(actualNetChange - expectedNetChange)}</span></div>
                  </div>

                  {ledgerOrphans.length > 0 && (
                    <div className="bg-white rounded p-2 border border-red-200">
                      <div className="font-semibold text-red-800 mb-1.5">
                        🔍 {ledgerOrphans.length} ledger txn{ledgerOrphans.length === 1 ? '' : 's'} NOT on the statement PDF
                        <span className="ml-2 text-[10px] font-normal text-gray-500">total {fmt(ledgerOrphanSum)}</span>
                      </div>
                      <div className="text-[10px] text-gray-600 mb-1.5">Probable causes: Plaid duplicate, transaction posted to wrong account, or out-of-period row pulled in by date filter.</div>
                      <table className="w-full">
                        <tbody>
                          {ledgerOrphans.slice(0, 12).map((t, i) => (
                            <tr key={i} className="border-t border-gray-100">
                              <td className="py-1 text-gray-500 w-20">{t.date}</td>
                              <td className="py-1 truncate max-w-[260px]" title={t.description}>{t.description}</td>
                              <td className={`py-1 text-right tabular-nums w-24 ${t.amount < 0 ? 'text-red-600' : 'text-green-700'}`}>{fmt(t.amount)}</td>
                            </tr>
                          ))}
                          {ledgerOrphans.length > 12 && (
                            <tr><td colSpan={3} className="py-1 text-center text-gray-500 italic">… and {ledgerOrphans.length - 12} more</td></tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {pdfOrphans.length > 0 && (
                    <div className="bg-white rounded p-2 border border-blue-200">
                      <div className="font-semibold text-blue-800 mb-1.5">
                        📄 {pdfOrphans.length} PDF txn{pdfOrphans.length === 1 ? '' : 's'} NOT in the ledger
                        <span className="ml-2 text-[10px] font-normal text-gray-500">total {fmt(pdfOrphanSum)}</span>
                      </div>
                      <div className="text-[10px] text-gray-600 mb-1.5">Probable causes: Plaid sync missed these, or they were dismissed earlier. Click <strong>Pull Latest &amp; Match</strong> to refresh.</div>
                      <table className="w-full">
                        <tbody>
                          {pdfOrphans.slice(0, 12).map((t, i) => (
                            <tr key={i} className="border-t border-gray-100">
                              <td className="py-1 text-gray-500 w-20">{t.date}</td>
                              <td className="py-1 truncate max-w-[260px]" title={t.description}>{t.description}</td>
                              <td className={`py-1 text-right tabular-nums w-24 ${t.amount < 0 ? 'text-red-600' : 'text-green-700'}`}>{fmt(t.amount)}</td>
                            </tr>
                          ))}
                          {pdfOrphans.length > 12 && (
                            <tr><td colSpan={3} className="py-1 text-center text-gray-500 italic">… and {pdfOrphans.length - 12} more</td></tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {pdfOrphans.length === 0 && ledgerOrphans.length === 0 && (
                    <div className="bg-white rounded p-2 border border-emerald-200 text-emerald-800">
                      Every PDF transaction has a matching ledger row and vice-versa. The variance is likely in the
                      <strong> beginning balance</strong> (typed manually, may be off by exactly the variance) or in
                      the <strong>statement ending balance</strong>. Click the ✎ next to either to correct.
                    </div>
                  )}
                </div>
              </details>
            );
          })()}

          {/* Validation row — quick sanity check: does the PDF match the ledger? */}
          {pdfCount > 0 && (
            <div className="mt-3 text-[11px] space-y-1 border-t border-gray-100 pt-2">
              <div className="uppercase tracking-wide text-gray-500 font-semibold mb-1">PDF vs Ledger check</div>
              <div className="flex items-center justify-between">
                <span className="text-gray-600">Transactions on PDF</span>
                <span className="tabular-nums">{pdfCount}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-gray-600">Transactions in ledger (in scope)</span>
                <span className={`tabular-nums ${countMatches ? 'text-emerald-700' : 'text-amber-700'}`}>
                  {ledgerCount} {countMatches ? '✓' : `· delta ${pdfCount - ledgerCount}`}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-gray-600">PDF total vs ledger total</span>
                <span className={`tabular-nums ${sumMatches ? 'text-emerald-700' : 'text-amber-700'}`}>
                  {fmt(pdfSum)} {sumMatches ? '✓' : `· delta ${fmt(sumDelta)}`}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Items needing attention */}
        <div>
          <div className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold mb-2">Items needing attention</div>
          {unmatched.length === 0 && orphansInScope.length === 0 ? (
            <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-sm text-emerald-800 flex items-center gap-2">
              <CheckCircle className="w-4 h-4" />
              All bank rows matched. All NS entries linked. Nothing to clear.
            </div>
          ) : (
            <ul className="space-y-2 text-sm">
              {unmatched.length > 0 && (
                <li className="bg-red-50 border border-red-200 rounded-lg p-2.5 flex items-center justify-between">
                  <div>
                    <div className="font-medium text-red-800">
                      {unmatched.length} unmatched bank row{unmatched.length === 1 ? '' : 's'}
                    </div>
                    <div className="text-[11px] text-red-600">
                      Total {fmt(sumUnmatched)} · click + on each row to create the NS record, or ✕ to dismiss
                    </div>
                  </div>
                </li>
              )}
              {orphansInScope.length > 0 && (
                <li className="bg-amber-50 border border-amber-200 rounded-lg p-2.5 flex items-center justify-between">
                  <div>
                    <div className="font-medium text-amber-800">
                      {orphansInScope.length} NS entr{orphansInScope.length === 1 ? 'y' : 'ies'} with no bank match
                    </div>
                    <div className="text-[11px] text-amber-700">
                      Total {fmt(sumOrphans)} · uncleared NS in this period. Match to a bank row or skip if out of scope.
                    </div>
                  </div>
                </li>
              )}
            </ul>
          )}

          <button
            type="button"
            onClick={onReconcileClick}
            disabled={!isReconciled}
            className={`mt-3 w-full text-sm font-semibold px-3 py-2 rounded-lg inline-flex items-center justify-center gap-2 ${
              isReconciled
                ? 'bg-emerald-600 text-white hover:brightness-110'
                : 'bg-gray-200 text-gray-500 cursor-not-allowed'
            }`}
            title={isReconciled ? 'Lock this period and advance the baseline' : 'Reduce variance below $1.00 to enable'}
          >
            {isReconciled
              ? <>Mark statement reconciled <ArrowRight className="w-3.5 h-3.5" /></>
              : <><AlertTriangle className="w-3.5 h-3.5" /> Variance must be under $1.00 to reconcile</>
            }
          </button>
        </div>
      </div>
    </div>
  );
}
