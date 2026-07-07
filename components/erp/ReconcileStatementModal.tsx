'use client';

// ReconcileStatementModal — drives the statement-period reconcile
// workflow. Two modes:
//
//   1. No active statement → user enters period_end + ending_balance,
//      we create a row in reconciliation_statements (status='open')
//      and switch the bank-rec page into "working on this statement"
//      mode (narrowed to the period, diff shown vs ending_balance).
//
//   2. Active statement → user has been reconciling, modal shows the
//      current diff (NS+matched - bank_ending) and a big "Mark
//      reconciled" button once it's within $1.00 of zero. Marking
//      reconciled locks every row in the period and advances the
//      baseline.
//
// The page can also re-open the modal to view/edit a past
// reconciled statement (read-only display + Reopen button).
import { useState, useEffect, useCallback } from 'react';
import { X, CheckCircle, AlertTriangle, Loader2, ArrowRight, Download, FileText, Plus, RefreshCw } from 'lucide-react';

interface PlaidStatementOption {
  statement_id: string;
  period_start: string | null;
  period_end: string | null;
  pdf_url: string | null;
  ending_balance: number | null;
}

export interface ReconStatement {
  id: number;
  bank_account: string;
  period_start: string | null;
  period_end: string;
  ending_balance: number;
  status: 'open' | 'reconciled';
  notes?: string | null;
  reconciled_at?: string | null;
  reconciled_by?: string | null;
  plaid_statement_id?: string | null;
  extracted_data?: {
    beginning_balance?: number | null;
    bank_name?: string | null;
    account_number_last4?: string | null;
    pdf_url?: string | null;
    transactions?: Array<{ date: string; description: string; amount: number }>;
  } | null;
}

export interface ReconcileStatementModalProps {
  open: boolean;
  onClose: () => void;
  bankAccount: string | null;
  /** Current open statement, if any. Null = first time. */
  activeStatement: ReconStatement | null;
  /** Live tie-out diff = bank ending - (baseline + matched NS). When small, "Mark reconciled" enables. */
  currentDiff: number | null;
  onCreated?: (s: ReconStatement) => void;
  onReconciled?: () => void;
}

function fmtCurrency(n: number): string {
  return n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

export function ReconcileStatementModal({
  open, onClose, bankAccount, activeStatement, currentDiff, onCreated, onReconciled,
}: ReconcileStatementModalProps) {
  const [periodEnd, setPeriodEnd] = useState('');
  const [endingBalance, setEndingBalance] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [past, setPast] = useState<ReconStatement[]>([]);

  // Plaid-statement picker state. If Plaid Statements is wired for
  // this account, the user can pick a period from the dropdown and
  // we'll auto-fill the period_end + statement_id (and ending balance
  // when we can read it).
  const [plaidStatements, setPlaidStatements] = useState<PlaidStatementOption[]>([]);
  const [plaidLoading, setPlaidLoading] = useState(false);
  const [pickedStatementId, setPickedStatementId] = useState<string>('');

  // Edit mode for the active statement. Flips the read-only panel
  // into editable date + balance inputs so the user can fix the
  // common "I picked the wrong period_end" mistake without throwing
  // the row away.
  const [editingActive, setEditingActive] = useState(false);

  // Statement-vs-Plaid coverage data — answers "which transactions
  // on the PDF did Plaid miss?", which is the usual cause of a
  // matched-but-still-out-of-balance reconcile.
  interface Coverage {
    pdf_count: number;
    plaid_count: number;
    matched_count: number;
    pdf_missing_from_plaid: Array<{ pdf_index: number; date: string; amount: number; description: string }>;
    plaid_missing_from_pdf: Array<{ id: number; date: string; amount: number; description: string; status: string; matched_ns_id: string | null }>;
    pdf_missing_total: number;
    plaid_missing_total: number;
    net_gap: number;
  }
  const [coverage, setCoverage] = useState<Coverage | null>(null);
  const [coverageLoading, setCoverageLoading] = useState(false);
  const [coverageError, setCoverageError] = useState<string | null>(null);
  const [materializing, setMaterializing] = useState(false);
  const [showPlaidOrphans, setShowPlaidOrphans] = useState(false);

  /** Pull the PDF-vs-Plaid coverage diff so the panel can show which
   * statement txns Plaid is missing. Re-runnable when the user
   * materializes rows or re-syncs Plaid. */
  const loadCoverage = useCallback(async (statementId: number) => {
    setCoverageLoading(true);
    setCoverageError(null);
    try {
      const res = await fetch(`/api/reconciliation/statement-coverage?statement_id=${statementId}`);
      const j = await res.json();
      if (!j.success) {
        setCoverageError(j.error || 'Coverage load failed');
        setCoverage(null);
      } else {
        setCoverage(j as Coverage);
      }
    } catch (e) {
      setCoverageError(e instanceof Error ? e.message : 'Coverage load failed');
      setCoverage(null);
    } finally {
      setCoverageLoading(false);
    }
  // Coverage shape is stable; safe to ignore the lint about the local interface.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Insert one or more PDF-extracted txns into the matchable ledger.
   * Server upserts via row_hash, so re-clicks are idempotent. After
   * success we re-fetch coverage and signal the page to reload its
   * grid via onCreated(activeStatement) — no statement change, just
   * a ledger refresh trigger. */
  const materializePdfTxns = async (indexes: number[]) => {
    if (!activeStatement || indexes.length === 0) return;
    setMaterializing(true);
    setError(null);
    try {
      const res = await fetch('/api/reconciliation/materialize-pdf-txns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ statement_id: activeStatement.id, pdf_indexes: indexes }),
      });
      const j = await res.json();
      if (!j.success) {
        setError(j.error || 'Materialize failed');
        return;
      }
      await loadCoverage(activeStatement.id);
      // Trigger page-level ledger reload without changing active statement.
      if (onCreated) onCreated(activeStatement);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Materialize failed');
    } finally {
      setMaterializing(false);
    }
  };

  // Auto-load coverage whenever the modal opens on an active
  // statement that has extracted PDF data.
  useEffect(() => {
    if (!open || !activeStatement) {
      setCoverage(null);
      return;
    }
    if (activeStatement.extracted_data?.transactions?.length) {
      loadCoverage(activeStatement.id);
    } else {
      setCoverage(null);
    }
  }, [open, activeStatement, loadCoverage]);

  // Discard an open statement. Deletes the row so the user can start
  // fresh. Reconciled statements can't be discarded (server enforces).
  const discardActive = async () => {
    if (!activeStatement) return;
    if (!confirm('Discard this open statement? Any rows you matched while it was active will stay matched — only the statement-period record gets deleted.')) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/reconciliation/statements/${activeStatement.id}`, { method: 'DELETE' });
      const j = await res.json();
      if (!j.success) { setError(j.error || 'Discard failed'); return; }
      // Tell the page to refresh — no more active statement.
      if (onReconciled) onReconciled();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Discard failed');
    } finally {
      setSaving(false);
    }
  };

  // Save edits to the active statement (period_end / ending_balance).
  const saveEdit = async () => {
    if (!activeStatement) return;
    setError(null);
    if (!periodEnd) { setError('Pick a statement-end date.'); return; }
    const eb = Number(endingBalance);
    if (!Number.isFinite(eb)) { setError('Ending balance must be a number.'); return; }
    setSaving(true);
    try {
      const res = await fetch(`/api/reconciliation/statements/${activeStatement.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ period_end: periodEnd, ending_balance: eb }),
      });
      const j = await res.json();
      if (!j.success) { setError(j.error || 'Update failed'); return; }
      if (onCreated && j.statement) onCreated(j.statement);
      setEditingActive(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Update failed');
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSaving(false);
    setPickedStatementId('');
    setEditingActive(false);
    // Default the date input to today on first open.
    if (!activeStatement) {
      setPeriodEnd(new Date().toISOString().slice(0, 10));
      setEndingBalance('');
    } else {
      setPeriodEnd(activeStatement.period_end);
      setEndingBalance(activeStatement.ending_balance.toFixed(2));
    }
    // Pull recent statements for context.
    if (bankAccount) {
      fetch(`/api/reconciliation/statements?bank_account=${encodeURIComponent(bankAccount)}`)
        .then(r => r.json())
        .then(j => { if (j.success) setPast(j.statements || []); })
        .catch(() => { /* silent */ });

      // Pull cached Plaid statement metadata for this account.
      // Empty array is fine — we just don't show the picker.
      fetch(`/api/bank-feeds/plaid/statements?bank_account=${encodeURIComponent(bankAccount)}`)
        .then(r => r.json())
        .then(j => {
          if (j.success && Array.isArray(j.statements)) {
            setPlaidStatements(j.statements);
          }
        })
        .catch(() => { /* silent — Plaid statements is optional */ });
    }
  }, [open, activeStatement, bankAccount]);

  /** Hit Plaid to refresh the available-statements list (calls
   * /statements/list on the items mapped to this bank_account). */
  const syncFromPlaid = async () => {
    if (!bankAccount) return;
    setPlaidLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/bank-feeds/plaid/statements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bank_account: bankAccount }),
      });
      const j = await res.json();
      if (!j.success) {
        setError(`Plaid statement sync failed: ${j.error || 'unknown'}`);
        return;
      }
      // Refresh the listing.
      const list = await fetch(`/api/bank-feeds/plaid/statements?bank_account=${encodeURIComponent(bankAccount)}`).then(r => r.json());
      if (list.success && Array.isArray(list.statements)) {
        setPlaidStatements(list.statements);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Plaid sync failed');
    } finally {
      setPlaidLoading(false);
    }
  };

  /** When the user picks a statement from the dropdown, auto-fill
   * date (and balance if Plaid surfaced it). The statement_id is
   * attached to the reconciliation_statements row for audit trail. */
  const pickPlaidStatement = (statementId: string) => {
    setPickedStatementId(statementId);
    const s = plaidStatements.find(x => x.statement_id === statementId);
    if (!s) return;
    if (s.period_end) setPeriodEnd(s.period_end);
    if (s.ending_balance != null) setEndingBalance(String(s.ending_balance));
  };

  /** One-click flow: pull this statement's PDF from Plaid, send to
   * Claude for parsing, auto-create the reconciliation_statements row. */
  const pullAndParsePlaidStatement = async () => {
    if (!bankAccount || !pickedStatementId) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/reconciliation/pull-plaid-statement', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bank_account: bankAccount,
          statement_id: pickedStatementId,
        }),
      });
      const j = await res.json();
      if (!j.success) { setError(j.error || 'Plaid statement parse failed'); return; }
      if (onCreated && j.statement) onCreated(j.statement);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Plaid statement parse failed');
    } finally {
      setSaving(false);
    }
  };

  const createOrUpdate = async () => {
    if (!bankAccount) return;
    setError(null);
    if (!periodEnd) { setError('Pick a statement-end date.'); return; }
    const eb = Number(endingBalance);
    if (!Number.isFinite(eb)) { setError('Ending balance must be a number.'); return; }
    setSaving(true);
    try {
      const res = await fetch('/api/reconciliation/statements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bank_account: bankAccount,
          period_end: periodEnd,
          ending_balance: eb,
          plaid_statement_id: pickedStatementId || undefined,
        }),
      });
      const j = await res.json();
      if (!j.success) { setError(j.error || 'Save failed'); return; }
      if (onCreated && j.statement) onCreated(j.statement);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const reconcile = async () => {
    if (!activeStatement) return;
    if (!confirm(`Mark this statement reconciled?\n\nThis will lock every bank row through ${activeStatement.period_end} so they stop appearing in the unmatched list. The ending balance becomes the new baseline.`)) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/reconciliation/statements/${activeStatement.id}/reconcile`, { method: 'POST' });
      const j = await res.json();
      if (!j.success) { setError(j.error || 'Reconcile failed'); return; }
      if (onReconciled) onReconciled();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Reconcile failed');
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  const closeEnough = currentDiff !== null && Math.abs(currentDiff) < 1.0;

  return (
    <div className="fixed inset-0 z-[60] bg-black/40 flex items-start justify-center pt-12" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-xl max-h-[85vh] overflow-y-auto"
           onClick={e => e.stopPropagation()}>
        <div className="px-5 py-4 border-b border-gray-200 flex items-start justify-between sticky top-0 bg-white">
          <div>
            <h2 className="text-lg font-semibold text-cls-navy">
              {activeStatement ? 'Reconcile statement' : 'Start statement reconcile'}
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">
              {bankAccount && <>Account: <strong>{bankAccount}</strong></>}
            </p>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {!activeStatement && (
            <>
              <p className="text-sm text-gray-700">
                Pick a statement from Plaid (if available) or type the period end + ending balance manually.
                The page will narrow to that period and you reconcile until the diff hits zero.
              </p>

              {/* Plaid statement picker — only renders if we have cached
                  statements for this bank account. Empty state shows
                  the Sync button so the user can pull from Plaid. */}
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 space-y-2">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="text-xs font-semibold text-blue-900 inline-flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5" />
                    Choose from Plaid
                    {plaidStatements.length > 0 && (
                      <span className="text-[10px] bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded">
                        {plaidStatements.length} available
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={syncFromPlaid}
                    disabled={plaidLoading}
                    className="text-xs text-blue-700 hover:text-blue-900 inline-flex items-center gap-1 disabled:opacity-50"
                    title="Pull the latest statement list from Plaid for this account"
                  >
                    {plaidLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Download className="w-3 h-3" />}
                    {plaidLoading ? 'Syncing…' : (plaidStatements.length === 0 ? 'Pull from Plaid' : 'Refresh list')}
                  </button>
                </div>
                {plaidStatements.length > 0 ? (
                  <>
                    <select
                      value={pickedStatementId}
                      onChange={e => pickPlaidStatement(e.target.value)}
                      className="w-full border border-blue-300 rounded-lg px-3 py-2 text-sm bg-white"
                    >
                      <option value="">— pick a period to auto-fill —</option>
                      {plaidStatements.map(s => (
                        <option key={s.statement_id} value={s.statement_id}>
                          {s.period_end || '(no date)'} — {s.period_start ? `${s.period_start} → ${s.period_end}` : s.period_end}
                          {s.pdf_url ? ' · PDF ready' : ''}
                        </option>
                      ))}
                    </select>
                    {pickedStatementId && (
                      <button
                        type="button"
                        onClick={pullAndParsePlaidStatement}
                        disabled={saving}
                        className="w-full mt-2 bg-cls-navy text-white text-sm font-semibold px-3 py-2 rounded-lg hover:brightness-110 disabled:opacity-50 inline-flex items-center justify-center gap-2"
                        title="Plaid pulls the PDF, Claude reads it, statement record auto-created — no manual entry needed."
                      >
                        {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
                        Pull this PDF & let Claude parse it
                      </button>
                    )}
                  </>
                ) : (
                  <p className="text-[11px] text-blue-700">
                    No statements cached. Click <strong>Pull from Plaid</strong> to fetch the list. (Requires Plaid Statements product enabled + your bank account re-linked since approval.)
                  </p>
                )}
                {pickedStatementId && (
                  <p className="text-[11px] text-gray-600">
                    Filled date from the selected statement. Plaid doesn&apos;t always return the ending balance — type it from the PDF if blank below.
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-gray-600">Statement-end date</label>
                  <input
                    type="date"
                    value={periodEnd}
                    onChange={e => setPeriodEnd(e.target.value)}
                    className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-gray-600">Statement ending balance</label>
                  <input
                    type="number"
                    step="0.01"
                    value={endingBalance}
                    onChange={e => setEndingBalance(e.target.value)}
                    placeholder="e.g. 93179.71"
                    className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
              </div>
            </>
          )}

          {activeStatement && editingActive && (
            <>
              <p className="text-sm text-gray-700">
                Edit the period or ending balance, then save. Rows you&apos;ve already matched stay matched.
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-gray-600">Statement-end date</label>
                  <input
                    type="date"
                    value={periodEnd}
                    onChange={e => setPeriodEnd(e.target.value)}
                    className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-gray-600">Statement ending balance</label>
                  <input
                    type="number"
                    step="0.01"
                    value={endingBalance}
                    onChange={e => setEndingBalance(e.target.value)}
                    className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div className="flex items-center gap-2 justify-end">
                <button
                  type="button"
                  onClick={() => setEditingActive(false)}
                  className="text-xs text-gray-600 hover:text-gray-900 px-2 py-1"
                >
                  Cancel edit
                </button>
                <button
                  type="button"
                  onClick={saveEdit}
                  disabled={saving}
                  className="bg-cls-navy text-white text-xs font-semibold px-3 py-1.5 rounded-lg hover:brightness-110 disabled:opacity-50 inline-flex items-center gap-1"
                >
                  {saving && <Loader2 className="w-3 h-3 animate-spin" />}
                  Save changes
                </button>
              </div>
            </>
          )}

          {activeStatement && !editingActive && (
            <>
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 space-y-1">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="text-xs uppercase tracking-wide text-blue-700 font-semibold">Active statement</div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingActive(true);
                        setPeriodEnd(activeStatement.period_end);
                        setEndingBalance(activeStatement.ending_balance.toFixed(2));
                      }}
                      className="text-xs text-blue-700 hover:text-blue-900 hover:underline"
                    >
                      Edit period / balance
                    </button>
                    <span className="text-blue-300">·</span>
                    <button
                      type="button"
                      onClick={discardActive}
                      disabled={saving}
                      className="text-xs text-red-600 hover:text-red-800 hover:underline disabled:opacity-50"
                    >
                      Discard
                    </button>
                  </div>
                </div>
                <div className="text-sm flex items-center gap-2">
                  Period {activeStatement.period_start || '(beginning)'} → <strong>{activeStatement.period_end}</strong>
                </div>
                <div className="text-sm">
                  Ending balance per bank: <strong>{fmtCurrency(activeStatement.ending_balance)}</strong>
                </div>
                {activeStatement.extracted_data && (
                  <div className="text-[11px] text-gray-600 pt-1 flex items-center gap-2 flex-wrap">
                    {activeStatement.extracted_data.bank_name && (
                      <span>{activeStatement.extracted_data.bank_name}</span>
                    )}
                    {activeStatement.extracted_data.account_number_last4 && (
                      <span>·· **{activeStatement.extracted_data.account_number_last4}</span>
                    )}
                    {activeStatement.extracted_data.beginning_balance != null && (
                      <span>· beginning {fmtCurrency(activeStatement.extracted_data.beginning_balance)}</span>
                    )}
                    {activeStatement.extracted_data.pdf_url && (
                      <a
                        href={activeStatement.extracted_data.pdf_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-cls-navy hover:underline ml-auto"
                      >
                        View PDF →
                      </a>
                    )}
                  </div>
                )}
              </div>

              {/* Statement-vs-Plaid coverage. Replaces the old read-only
                  txn dump with a side-by-side diff that surfaces which
                  PDF rows Plaid missed (the usual cause of "matched but
                  out of balance"). One-click materialize moves those
                  into the matchable ledger. */}
              {activeStatement.extracted_data?.transactions && activeStatement.extracted_data.transactions.length > 0 && (
                <div className="bg-white border border-gray-200 rounded-lg">
                  <div className="px-3 py-2 border-b border-gray-200 flex items-center justify-between gap-2 flex-wrap">
                    <div className="text-xs font-semibold text-gray-800 inline-flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-cls-navy" />
                      Statement coverage
                      {coverage && (
                        <span className="text-[10px] bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded font-normal">
                          {coverage.matched_count} of {coverage.pdf_count} on PDF matched to Plaid
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => activeStatement && loadCoverage(activeStatement.id)}
                      disabled={coverageLoading}
                      className="text-[11px] text-gray-600 hover:text-gray-900 inline-flex items-center gap-1 disabled:opacity-50"
                      title="Re-compute the PDF-vs-Plaid diff"
                    >
                      {coverageLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                      Refresh
                    </button>
                  </div>

                  {coverageError && (
                    <div className="px-3 py-2 text-[11px] text-red-700 bg-red-50 border-b border-red-200">
                      {coverageError}
                    </div>
                  )}

                  {coverage && (
                    <div className="divide-y divide-gray-100">
                      {/* PDF rows Plaid missed — the actionable list. */}
                      <div>
                        <div className="px-3 py-2 flex items-center justify-between gap-2 flex-wrap">
                          <div className="text-[11px] text-gray-700">
                            <span className="font-semibold text-amber-700">On statement, missing from Plaid</span>
                            <span className="ml-1.5 text-gray-500">
                              {coverage.pdf_missing_from_plaid.length} row{coverage.pdf_missing_from_plaid.length === 1 ? '' : 's'}
                              {coverage.pdf_missing_from_plaid.length > 0 && (
                                <> · {fmtCurrency(coverage.pdf_missing_total)} net</>
                              )}
                            </span>
                          </div>
                          {coverage.pdf_missing_from_plaid.length > 0 && (
                            <button
                              type="button"
                              onClick={() => materializePdfTxns(coverage.pdf_missing_from_plaid.map(t => t.pdf_index))}
                              disabled={materializing}
                              className="text-[11px] bg-cls-navy text-white font-semibold px-2.5 py-1 rounded inline-flex items-center gap-1 hover:brightness-110 disabled:opacity-50"
                              title="Insert all of these into the matchable ledger so they show on the reconcile grid"
                            >
                              {materializing ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />}
                              Add all to matcher
                            </button>
                          )}
                        </div>
                        {coverage.pdf_missing_from_plaid.length === 0 ? (
                          <div className="px-3 pb-3 text-[11px] text-emerald-700 inline-flex items-center gap-1">
                            <CheckCircle className="w-3 h-3" />
                            Plaid pulled every transaction on the statement.
                          </div>
                        ) : (
                          <div className="max-h-[220px] overflow-y-auto border-t border-gray-100">
                            <table className="w-full text-xs">
                              <tbody className="divide-y divide-gray-100">
                                {coverage.pdf_missing_from_plaid.map(t => (
                                  <tr key={t.pdf_index} className="hover:bg-amber-50/40">
                                    <td className="px-2 py-1 text-gray-500 whitespace-nowrap w-24">{t.date}</td>
                                    <td className="px-2 py-1 text-gray-700 truncate max-w-[220px]" title={t.description}>
                                      {t.description}
                                    </td>
                                    <td className={`px-2 py-1 text-right font-medium whitespace-nowrap w-24 ${t.amount < 0 ? 'text-red-600' : 'text-green-600'}`}>
                                      {t.amount < 0 ? '-' : ''}{fmtCurrency(Math.abs(t.amount))}
                                    </td>
                                    <td className="px-2 py-1 text-right whitespace-nowrap w-16">
                                      <button
                                        type="button"
                                        onClick={() => materializePdfTxns([t.pdf_index])}
                                        disabled={materializing}
                                        className="text-[10px] text-cls-navy hover:underline disabled:opacity-50"
                                        title="Insert this one into the matcher"
                                      >
                                        Add
                                      </button>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>

                      {/* Plaid rows with no PDF counterpart — usually pending /
                          duplicates / out-of-period drift. Diagnostic only. */}
                      {coverage.plaid_missing_from_pdf.length > 0 && (
                        <div>
                          <button
                            type="button"
                            onClick={() => setShowPlaidOrphans(s => !s)}
                            className="w-full px-3 py-2 text-left text-[11px] text-gray-700 hover:bg-gray-50 inline-flex items-center justify-between"
                          >
                            <span>
                              <span className="font-semibold text-blue-700">In Plaid, not on statement</span>
                              <span className="ml-1.5 text-gray-500">
                                {coverage.plaid_missing_from_pdf.length} row{coverage.plaid_missing_from_pdf.length === 1 ? '' : 's'}
                                {' · '}{fmtCurrency(coverage.plaid_missing_total)} net
                              </span>
                            </span>
                            <span className="text-[10px] text-gray-400">{showPlaidOrphans ? 'hide' : 'show'}</span>
                          </button>
                          {showPlaidOrphans && (
                            <div className="max-h-[180px] overflow-y-auto border-t border-gray-100">
                              <table className="w-full text-xs">
                                <tbody className="divide-y divide-gray-100">
                                  {coverage.plaid_missing_from_pdf.map(r => (
                                    <tr key={r.id} className="hover:bg-blue-50/40">
                                      <td className="px-2 py-1 text-gray-500 whitespace-nowrap w-24">{r.date}</td>
                                      <td className="px-2 py-1 text-gray-700 truncate max-w-[260px]" title={r.description}>
                                        {r.description}
                                      </td>
                                      <td className={`px-2 py-1 text-right font-medium whitespace-nowrap w-24 ${r.amount < 0 ? 'text-red-600' : 'text-green-600'}`}>
                                        {r.amount < 0 ? '-' : ''}{fmtCurrency(Math.abs(r.amount))}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {!coverage && !coverageLoading && !coverageError && (
                    <div className="px-3 py-3 text-[11px] text-gray-500">
                      Click Refresh to compute statement coverage.
                    </div>
                  )}
                </div>
              )}

              {currentDiff !== null && (
                <div className={`border rounded-lg p-3 ${closeEnough ? 'bg-emerald-50 border-emerald-200' : 'bg-amber-50 border-amber-200'}`}>
                  <div className="text-xs uppercase tracking-wide font-semibold mb-1 flex items-center gap-1.5">
                    {closeEnough ? <CheckCircle className="w-3.5 h-3.5 text-emerald-600" /> : <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />}
                    {closeEnough ? 'Ready to reconcile' : 'Diff to clear'}
                  </div>
                  <div className="text-2xl font-bold">{fmtCurrency(currentDiff)}</div>
                  <div className="text-xs text-gray-600 mt-1">
                    {closeEnough
                      ? 'Within $1.00 of zero — safe to mark reconciled.'
                      : 'Match or create NS records until this diff hits zero.'}
                  </div>
                </div>
              )}
            </>
          )}

          {error && (
            <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg p-2">{error}</div>
          )}

          {past.length > 0 && !activeStatement && (
            <details className="text-xs text-gray-600">
              <summary className="cursor-pointer hover:text-gray-900">
                Recent statements on this account ({past.length})
              </summary>
              <table className="w-full mt-2 border border-gray-200 rounded-lg overflow-hidden">
                <tbody className="divide-y divide-gray-100">
                  {past.slice(0, 8).map(s => (
                    <tr key={s.id}>
                      <td className="px-2 py-1.5">{s.period_end}</td>
                      <td className="px-2 py-1.5">{fmtCurrency(s.ending_balance)}</td>
                      <td className="px-2 py-1.5">
                        <span className={`text-[10px] px-1.5 py-0.5 rounded ${s.status === 'reconciled' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}>
                          {s.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
        </div>

        <div className="px-5 py-3 border-t border-gray-200 flex items-center justify-between bg-gray-50 sticky bottom-0">
          <button onClick={onClose} className="text-sm text-gray-600 hover:text-gray-800 px-3 py-1.5">
            Cancel
          </button>
          {activeStatement ? (
            <button
              onClick={reconcile}
              disabled={saving || !closeEnough}
              className="bg-emerald-600 text-white text-sm font-semibold px-4 py-1.5 rounded-lg hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-2"
              title={closeEnough ? 'Lock this period and advance baseline' : 'Reduce diff below $1.00 first'}
            >
              {saving && <Loader2 className="w-3 h-3 animate-spin" />}
              Mark statement reconciled <ArrowRight className="w-3 h-3" />
            </button>
          ) : (
            <button
              onClick={createOrUpdate}
              disabled={saving}
              className="bg-cls-navy text-white text-sm font-semibold px-4 py-1.5 rounded-lg hover:brightness-110 disabled:opacity-50 inline-flex items-center gap-2"
            >
              {saving && <Loader2 className="w-3 h-3 animate-spin" />}
              Start reconciling
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
