'use client';

// Bank Reconciliation — Plaid-first.
//
// Design principles:
//   - Home view: account cards grouped by type (Bank / CC / LOC) with
//     last-matched + last-synced timestamps so the user knows where
//     to start. Click → per-account detail.
//   - Plaid is the source of truth. OFX/CSV upload is explicit
//     "legacy import" in the Setup drawer, never the default.
//   - Every Plaid sub-account MUST be mapped to an NS account or
//     paused — unmapped accounts never write to the ledger.
//   - Sticky context bar means "which account am I on" is always
//     answered without scrolling.
//   - Auto-Rules + the chat agent take the user toward automation
//     once the manual flow is solid.

import { useState, useEffect, useCallback, useMemo, Fragment } from 'react';
import Link from 'next/link';
import {
  DollarSign, Loader2, RefreshCw, ArrowLeft, AlertTriangle, AlertCircle,
  CheckCircle, ChevronDown, ChevronRight, Filter, Link2, Unlink, Plus, Eye, EyeOff, Sparkles, Save,
  FileCheck, Upload, Calendar, XCircle, Building2,
} from 'lucide-react';
import CreateNsRecordModal, { type UnmatchedBankTxn, type RulePrefill } from '@/components/erp/CreateNsRecordModal';
import { EditNsRecordModal, type EditableNsType } from '@/components/erp/EditNsRecordModal';
import { FindDuplicatesModal } from '@/components/erp/FindDuplicatesModal';
import { ReconcileStatementModal, type ReconStatement } from '@/components/erp/ReconcileStatementModal';
import { ReconciliationSummaryCard } from '@/components/erp/ReconciliationSummaryCard';
import { ReconciliationHistoryPanel } from '@/components/erp/ReconciliationHistoryPanel';
import ReconRulesModal from '@/components/erp/ReconRulesModal';
import PlaidConnectPanel from '@/components/erp/PlaidConnectPanel';
import { PlaidHealthPanel } from '@/components/erp/PlaidHealthPanel';
import AutoRuleCandidates from '@/components/erp/AutoRuleCandidates';
import LedgerAuditPanel from '@/components/erp/LedgerAuditPanel';
import ReconAgentChat from '@/components/erp/ReconAgentChat';
import BankReconHome from '@/components/erp/BankReconHome';

// ─── Types ──────────────────────────────────────────────────

interface BankAccount {
  account: string;
  account_internal_id: string;
  account_type: string;
  total_count: number;
  cleared_count: number;
  uncleared_count: number;
}

interface Baseline {
  id: number;
  account_name: string;
  as_of_date: string;
  statement_balance: number;
  gl_balance: number | null;
  notes: string | null;
}

interface ParsedTransaction {
  date: string;
  amount: number;
  description: string;
  reference: string;
  type: string;
  balance: number | null;
  fitid?: string;
  suggested_kind?: 'check' | 'bill_payment' | 'deposit';
  persisted_status?: string;
  persisted_ns_id?: string | null;
  persisted_created_ns_type?: string | null;
  persisted_created_ns_id?: string | null;
  persisted_created_ns_tranid?: string | null;
  source_format?: string | null;
  source_filename?: string | null;
}

interface NSMatch {
  id: number;
  netsuite_internal_id: string;
  trandate: string;
  account: string;
  account_type: string;
  transaction_type: string;
  amount: number;
  document_number: string;
  cleared: string;
  created_by: string;
}

interface RuleSuggestion {
  rule_id: number;
  name: string | null;
  action_kind: 'check' | 'bill_payment' | 'deposit' | 'mark_matched' | 'skip';
  default_vendor_id: string | null;
  default_vendor_name: string | null;
  default_account_id: string | null;
  default_account_name: string | null;
  default_memo: string | null;
}

interface MatchResult {
  transaction: ParsedTransaction;
  txn_index: number;
  status: 'matched' | 'unmatched' | 'manual' | 'excluded' | 'matched_group';
  ns_match: NSMatch | null;
  match_type?: string;
  match_confidence?: number;
  suggested_matches?: NSMatch[];
  rule_suggestion?: RuleSuggestion;
  group_ns_internal_ids?: string[];
}

type FilterMode = 'all' | 'matched' | 'unmatched';

// ─── Helpers ────────────────────────────────────────────────

const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
};

function fmtCurrency(n: number): string {
  return '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2 });
}

// ─── Page ───────────────────────────────────────────────────

export default function BankReconV2Page() {
  // ── Account + context ──
  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const [selected, setSelected] = useState('');
  const [baseline, setBaseline] = useState<Baseline | null>(null);
  // Baseline edit form — date, balance, optional notes. Setting a
  // baseline is the "start clean" anchor: everything before this
  // date stays out of scope; tie-out is computed forward from here.
  const [showBaselineForm, setShowBaselineForm] = useState(false);
  const [baselineForm, setBaselineForm] = useState({ as_of_date: '', statement_balance: '', notes: '' });
  const [baselineSaving, setBaselineSaving] = useState(false);

  // ── Date range ──
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState(today());
  const [lastMatchedAt, setLastMatchedAt] = useState<string | null>(null);

  // ── Ledger + match state ──
  const [txns, setTxns] = useState<ParsedTransaction[]>([]);
  const [matchResults, setMatchResults] = useState<MatchResult[] | null>(null);
  const [matchSummary, setMatchSummary] = useState<{
    total: number; matched: number; unmatched: number; excluded: number;
    bank_total: number; matched_ns_total: number; difference: number;
  } | null>(null);
  // Orphan NS rows in the match window — NS entries no bank row
  // matched. Populates the right side of the group-match panel so the
  // user can sum them against a bank row (e.g., bank $1622 = NS $273
  // + NS $1349) and match the group in one click.
  const [outstandingNs, setOutstandingNs] = useState<NSMatch[]>([]);
  // Selection state for group match — which bank rows + NS rows are
  // currently checked. When sums align (±$0.01), the Match Group
  // button activates.
  const [groupBankSel, setGroupBankSel] = useState<Set<number>>(new Set());
  const [groupNsSel, setGroupNsSel] = useState<Set<number>>(new Set());
  const [groupMatching, setGroupMatching] = useState(false);
  // NS orphan filters — Hide pre-baseline and Hide cleared are both
  // ON by default so the panel focuses on actionable post-baseline
  // uncleared rows. Toggle off to review.
  const [hidePreBaselineNs, setHidePreBaselineNs] = useState(true);
  const [hideClearedNs, setHideClearedNs] = useState(true);
  // Skipped NS rows (persistent, per-account). Loaded on account
  // change + after every skip/unskip. Shown in a collapsible panel
  // below the orphan list with per-row Undo.
  interface SkippedRow {
    id: number;
    ns_internal_id: string;
    ns_type: string | null;
    ns_document_number: string | null;
    ns_trandate: string | null;
    ns_amount: string | null;
    reason: string | null;
    skipped_at: string;
  }
  const [skippedRows, setSkippedRows] = useState<SkippedRow[]>([]);
  const [showSkipped, setShowSkipped] = useState(false);
  // Manual 1-to-1 matches picked by the user from the suggestions
  // dropdown. Map<bank txn_index → NS id>. Passed to /match so the
  // engine treats them as pre-matched and doesn't try to auto-pair
  // them with something else.
  const [manualMatches, setManualMatches] = useState<Map<number, number>>(new Map());
  /** Which row currently has its suggestion picker expanded. */
  const [showSuggestionsFor, setShowSuggestionsFor] = useState<number | null>(null);
  const [filterMode, setFilterMode] = useState<FilterMode>('unmatched');
  const [dateTolerance, setDateTolerance] = useState(3);
  // Plaid-only default — legacy OFX/CSV rows that got stamped with
  // this account's label from prior mis-uploads stay hidden unless
  // the user explicitly toggles "All sources". Eliminates the most
  // common cross-account pollution complaint in one click.
  const [plaidOnly, setPlaidOnly] = useState(true);
  // Live bank balance pulled from plaid_accounts.current_balance —
  // sum across every enabled sub-account mapped to the selected NS
  // account. Fills the "Bank Ending" slot in tie-out when the
  // source files don't carry a running balance (Plaid doesn't).
  const [plaidBalance, setPlaidBalance] = useState<number | null>(null);
  /** Per-sub-account breakdown of what rolls into plaidBalance, so
   *  the user can see "$20k checking + $9k Signify = $29k" instead
   *  of just a single total. Also carries availableBalance and
   *  last_seen_at for context. */
  interface PlaidBalanceRow {
    account_id: string;
    name: string;
    mask: string;
    type: string;
    current: number;
    available: number | null;
    last_seen: string | null;
  }
  const [plaidBalanceRows, setPlaidBalanceRows] = useState<PlaidBalanceRow[]>([]);

  // ── UI state ──
  const [loading, setLoading] = useState(false);
  const [matching, setMatching] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [showSetup, setShowSetup] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [showDupes, setShowDupes] = useState(false);
  const [showStatement, setShowStatement] = useState(false);
  const [showTools, setShowTools] = useState(false);
  const [activeStatement, setActiveStatement] = useState<ReconStatement | null>(null);
  /** Most recent reconciled statement on this account — drives the
   *  "Reconciled through X" badge so the user can always see the
   *  permanent close-out state at a glance. */
  const [lastReconciledStmt, setLastReconciledStmt] = useState<ReconStatement | null>(null);
  const [uploadingStatement, setUploadingStatement] = useState(false);
  const [uploadResult, setUploadResult] = useState<{
    period_end: string;
    ending_balance: number;
    transaction_count: number;
    bank_name?: string | null;
  } | null>(null);
  const [issuesRefreshKey, setIssuesRefreshKey] = useState(0);

  // ── Create modal ──
  const [createTxn, setCreateTxn] = useState<UnmatchedBankTxn | null>(null);
  const [createPrefill, setCreatePrefill] = useState<RulePrefill | null>(null);
  const [editTxn, setEditTxn] = useState<{ ns_id: string; ns_type: EditableNsType; ns_tranid: string } | null>(null);

  // ── Load accounts on mount ──
  const loadAccounts = useCallback(async () => {
    try {
      const res = await fetch('/api/reconciliation/match');
      const json = await res.json();
      if (json.accounts) setAccounts(json.accounts);
    } catch { /* ignore */ }
  }, []);

  useEffect(() => { loadAccounts(); }, [loadAccounts]);

  // ── Load baseline + account overview (last matched) when account changes ──
  const loadBaseline = useCallback(async (account: string) => {
    if (!account) { setBaseline(null); setLastMatchedAt(null); return; }
    try {
      const res = await fetch(`/api/ap-management?action=get_baseline&account=${encodeURIComponent(account)}`);
      const json = await res.json();
      setBaseline(json.success && json.baseline ? json.baseline : null);
      
      // Also load account overview to get last_matched_at
      const overviewRes = await fetch('/api/reconciliation/accounts-overview');
      const overviewJson = await overviewRes.json();
      if (overviewJson.success && overviewJson.accounts) {
        const acct = overviewJson.accounts.find((a: any) => a.account === account);
        setLastMatchedAt(acct?.last_matched_at || null);
      }
    } catch { 
      setBaseline(null);
      setLastMatchedAt(null);
    }
  }, []);

  // Load the currently-open statement (if any) for the selected
  // account. Set when a user starts/finishes a statement-reconcile.
  const loadActiveStatement = useCallback(async (account: string) => {
    if (!account) { setActiveStatement(null); setLastReconciledStmt(null); return; }
    try {
      const res = await fetch(`/api/reconciliation/statements?bank_account=${encodeURIComponent(account)}`);
      const json = await res.json();
      if (json.success) {
        const stmts: ReconStatement[] = json.statements || [];
        const open = stmts.find(s => s.status === 'open');
        // Latest reconciled = first one with status='reconciled' (sorted DESC by period_end).
        const reconciled = stmts.find(s => s.status === 'reconciled');
        setActiveStatement(open || null);
        setLastReconciledStmt(reconciled || null);
      }
    } catch { setActiveStatement(null); setLastReconciledStmt(null); }
  }, []);

  useEffect(() => {
    if (selected) { loadBaseline(selected); loadActiveStatement(selected); }
    else { setBaseline(null); setActiveStatement(null); }
    setTxns([]); setMatchResults(null); setMatchSummary(null);
    setFromDate('');
  }, [selected, loadBaseline, loadActiveStatement]);

  // ── NS skip management ──
  //
  // Skips persist in reconciliation_ns_skips. loadSkippedNs pulls
  // the list for the selected account; skipNsRow adds one; unskipNs
  // removes. After any change, re-run match so outstandingNs reflects
  // the current skip set (match filters via loadSkippedNsIds).
  const loadSkippedNs = useCallback(async () => {
    if (!selected) { setSkippedRows([]); return; }
    try {
      const res = await fetch(`/api/reconciliation/ns-skip?account=${encodeURIComponent(selected)}`);
      const json = await res.json();
      setSkippedRows(json.success ? json.skips || [] : []);
    } catch { setSkippedRows([]); }
  }, [selected]);
  useEffect(() => { loadSkippedNs(); }, [loadSkippedNs, issuesRefreshKey]);

  const skipNsRow = async (ns: NSMatch, reason?: string) => {
    if (!selected) return;
    try {
      await fetch('/api/reconciliation/ns-skip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          account: selected,
          ns_internal_id: ns.netsuite_internal_id || String(ns.id),
          ns_type: ns.transaction_type,
          ns_document_number: ns.document_number,
          ns_trandate: ns.trandate,
          ns_amount: ns.amount,
          reason: reason || null,
        }),
      });
      // Optimistically drop from outstanding + refetch skipped.
      setOutstandingNs(prev => prev.filter(n => n.id !== ns.id));
      setGroupNsSel(prev => { const n = new Set(prev); n.delete(ns.id); return n; });
      loadSkippedNs();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Skip failed');
    }
  };

  const unskipNs = async (ns_internal_id: string) => {
    if (!selected) return;
    try {
      await fetch(`/api/reconciliation/ns-skip?account=${encodeURIComponent(selected)}&ns_internal_id=${encodeURIComponent(ns_internal_id)}`, {
        method: 'DELETE',
      });
      loadSkippedNs();
      // Re-run match so the un-skipped row reappears in orphans.
      if (txns.length > 0) await runMatch(txns);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Undo failed');
    }
  };

  // ── Baseline set/update ──
  //
  // Anchors the tie-out. Setting a baseline says "as of this date
  // the NS balance was exactly this"; everything pre-baseline stays
  // out of scope (Hide pre-baseline is automatic in loadLedger). If
  // no baseline exists, NS Ending can't be computed and tie-out
  // falls back to "not ready".
  const saveBaseline = useCallback(async () => {
    if (!selected) { setError('Pick an account first'); return; }
    if (!baselineForm.as_of_date) { setError('Baseline date required'); return; }
    if (!baselineForm.statement_balance) { setError('Baseline balance required'); return; }
    setBaselineSaving(true); setError(null);
    try {
      const res = await fetch('/api/ap-management', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'set_baseline',
          account_name: selected,
          as_of_date: baselineForm.as_of_date,
          statement_balance: parseFloat(baselineForm.statement_balance),
          notes: baselineForm.notes || undefined,
        }),
      });
      const json = await res.json();
      if (!json.success) { setError(json.error || 'Save baseline failed'); return; }
      setMsg(`Baseline set: ${json.baseline.as_of_date} @ ${fmtCurrency(Number(json.baseline.statement_balance))}`);
      setBaseline(json.baseline);
      setShowBaselineForm(false);
      setBaselineForm({ as_of_date: '', statement_balance: '', notes: '' });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save baseline failed');
    } finally {
      setBaselineSaving(false);
    }
  }, [selected, baselineForm]);

  // Fetch sum of Plaid current_balance across every enabled+mapped
  // sub-account for the selected NS account. Null = no Plaid data
  // yet, falls back to per-row balance or "unknown" in tie-out.
  //
  // NOTE: current_balance comes back as a STRING from Postgres
  // NUMERIC columns — the pg driver doesn't auto-cast to number.
  // parseFloat handles both number and string inputs.
  const loadPlaidBalance = useCallback(async () => {
    if (!selected) { setPlaidBalance(null); setPlaidBalanceRows([]); return; }
    try {
      const res = await fetch('/api/bank-feeds/plaid/items');
      const json = await res.json();
      if (!json.success) { setPlaidBalance(null); setPlaidBalanceRows([]); return; }
      let total = 0;
      const rows: PlaidBalanceRow[] = [];
      for (const it of json.items || []) {
        for (const a of it.accounts || []) {
          if (a.enabled === false) continue;
          if (a.bank_account_label !== selected) continue;
          const raw = a.current_balance;
          const cur = raw === null || raw === undefined
            ? NaN
            : typeof raw === 'number' ? raw : parseFloat(String(raw));
          if (!Number.isFinite(cur)) continue;
          const isCC = /credit/i.test(a.type || '');
          const signed = isCC ? -cur : cur;
          total += signed;
          const availRaw = a.available_balance;
          const avail = availRaw === null || availRaw === undefined
            ? null
            : typeof availRaw === 'number' ? availRaw : parseFloat(String(availRaw));
          rows.push({
            account_id: a.account_id,
            name: a.name || a.official_name || a.subtype || a.type || 'Account',
            mask: a.mask || '',
            type: a.type || '',
            current: signed,
            available: Number.isFinite(avail as number) ? (avail as number) : null,
            last_seen: a.last_seen_at || null,
          });
        }
      }
      setPlaidBalance(rows.length ? Math.round(total * 100) / 100 : null);
      setPlaidBalanceRows(rows);
    } catch { setPlaidBalance(null); setPlaidBalanceRows([]); }
  }, [selected]);

  useEffect(() => { loadPlaidBalance(); }, [loadPlaidBalance, issuesRefreshKey]);

  // Manual force-refresh of Plaid balance via /accounts/get for just
  // the Items feeding the selected NS account. Separate from a full
  // sync so the user can get a fresh balance without waiting for the
  // transactions pass.
  const [refreshingBalance, setRefreshingBalance] = useState(false);
  const refreshPlaidBalance = async () => {
    if (!selected) return;
    setRefreshingBalance(true); setError(null);
    try {
      const res = await fetch('/api/bank-feeds/plaid/refresh-balance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bank_account: selected }),
      });
      const json = await res.json();
      if (!json.success && json.error) setError(json.error);
      else setMsg(`Refreshed balance — ${json.accounts_updated} account(s) updated`);
      await loadPlaidBalance();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Refresh failed');
    } finally {
      setRefreshingBalance(false);
    }
  };

  const [fetchingIntraday, setFetchingIntraday] = useState(false);
  const fetchIntradayBalance = async () => {
    if (!selected) return;
    if (!confirm('Intraday balance forces Plaid to query the bank live (~$0.10 per connected bank). Continue?')) return;
    setFetchingIntraday(true); setError(null);
    try {
      const res = await fetch('/api/bank-feeds/plaid/intraday-balance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bank_account: selected }),
      });
      const json = await res.json();
      if (!json.success && json.error) setError(json.error);
      else setMsg(`Intraday balance fetched — ${json.accounts_updated} account(s) updated · ~$${(json.cost_estimate_usd || 0).toFixed(2)}`);
      await loadPlaidBalance();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Intraday fetch failed');
    } finally {
      setFetchingIntraday(false);
    }
  };

  // Seed fromDate from baseline so the default window is "baseline → today".
  // Use functional setState so we only seed when fromDate is empty —
  // otherwise a user-picked date gets stomped any time baseline reloads
  // (e.g. account switch, refresh). Account-switch resets fromDate to ''
  // in the selected-change effect below, which lets this re-seed cleanly.
  useEffect(() => {
    setFromDate(prev => {
      if (prev) return prev;
      if (baseline?.as_of_date) return baseline.as_of_date;
      return daysAgo(60);
    });
  }, [baseline]);

  // When a statement becomes active, snap the date range to that
  // window. Removes the manual "narrow the date range to April" step
  // the user shouldn't have to think about. Only fires on
  // activeStatement transitions — the user can still override after.
  useEffect(() => {
    if (!activeStatement) return;
    if (activeStatement.period_start) setFromDate(activeStatement.period_start);
    setToDate(activeStatement.period_end);
  }, [activeStatement?.id, activeStatement?.period_start, activeStatement?.period_end]);

  // ── Load ledger (persistent bank_statement_transactions) ──
  //
  // Returns the loaded transactions directly so callers can pipe them
  // straight into runMatch without waiting for React state to flush.
  const loadLedger = useCallback(async (): Promise<ParsedTransaction[]> => {
    if (!selected) return [];
    setLoading(true); setError(null);
    try {
      const qs = new URLSearchParams({ account: selected });
      if (fromDate) qs.set('from', fromDate);
      if (toDate) qs.set('to', toDate);
      if (baseline) qs.set('include_post_baseline_only', '1');
      // "Plaid only" is really "current-era sources" — Plaid feeds plus
      // any statement_pdf rows the user materialized from a parsed
      // statement when Plaid missed a transaction. Legacy OFX/CSV stay
      // hidden. Pass both source tags so materialized rows show.
      if (plaidOnly) qs.set('source', 'plaid,statement_pdf');
      const res = await fetch(`/api/reconciliation/load-ledger?${qs.toString()}`);
      const json = await res.json();
      if (!json.success) {
        setError(json.error || 'Load ledger failed');
        return [];
      }
      const loaded: ParsedTransaction[] = json.transactions || [];
      setTxns(loaded);
      setMatchResults(null); setMatchSummary(null);
      setMsg(`Loaded ${json.count} rows · ${json.from} → ${json.to}`);
      return loaded;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Load ledger failed');
      return [];
    } finally {
      setLoading(false);
    }
  }, [selected, fromDate, toDate, baseline, plaidOnly]);

  // ── Match against live NS ──
  //
  // Accepts an explicit `withTxns` so callers that just loaded the
  // ledger don't get burned by stale React state closures. If omitted,
  // falls back to the state value — the common case for the sticky
  // Run Match button.
  const runMatch = useCallback(async (withTxns?: ParsedTransaction[]) => {
    const list = withTxns ?? txns;
    if (list.length === 0) return;
    setMatching(true); setError(null);
    try {
      const dates = list.map(t => t.date).filter(Boolean).sort();
      const res = await fetch('/api/reconciliation/match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transactions: list,
          account: selected || undefined,
          date_from: dates[0],
          date_to: dates[dates.length - 1],
          date_tolerance: dateTolerance,
          manual_matches: Array.from(manualMatches.entries()).map(([txn_index, ns_id]) => ({ txn_index, ns_id })),
          live: true,
        }),
      });
      const json = await res.json();
      if (!json.success) {
        setError(json.error || 'Match failed');
        return;
      }
      setMatchResults(json.results);
      setMatchSummary(json.summary);
      setOutstandingNs(Array.isArray(json.outstanding?.rows) ? json.outstanding.rows : []);
      setGroupBankSel(new Set()); setGroupNsSel(new Set());

      // Persist matches back to the ledger so the links stick.
      const matchesToCommit: Array<{ fitid?: string; row_hash?: string; bank_account: string; ns_internal_id: string; ns_type?: string }> = [];
      const unmatches: Array<{ fitid?: string; row_hash?: string; bank_account: string }> = [];
      for (const r of (json.results || []) as MatchResult[]) {
        if (!r.transaction.fitid) continue;
        const base = { fitid: r.transaction.fitid, bank_account: selected };
        if (r.ns_match && (r.status === 'matched' || r.status === 'manual')) {
          matchesToCommit.push({
            ...base,
            ns_internal_id: r.ns_match.netsuite_internal_id || String(r.ns_match.id),
            ns_type: r.ns_match.transaction_type || undefined,
          });
        } else if (r.status === 'unmatched') {
          unmatches.push(base);
        }
      }
      if (matchesToCommit.length || unmatches.length) {
        try {
          await fetch('/api/reconciliation/commit-matches', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ matches: matchesToCommit, unmatches }),
          });
        } catch { /* non-fatal */ }
      }
      setIssuesRefreshKey(k => k + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Match failed');
    } finally {
      setMatching(false);
    }
  }, [txns, selected, dateTolerance, manualMatches]);

  /** User picked an NS row from the suggestions dropdown — record
   * the pair and re-match. /match treats manual matches as
   * pre-applied so scoring + commit-matches persistence both run. */
  const applyManualMatch = useCallback(async (txnIdx: number, nsDbId: number) => {
    setManualMatches(prev => {
      const next = new Map(prev);
      next.set(txnIdx, nsDbId);
      return next;
    });
    setShowSuggestionsFor(null);
    // Re-run match with the new manual pair folded in.
    setTimeout(() => runMatch(), 50);
  }, [runMatch]);

  // ── One-click: sync Plaid for this account + load + match ──
  const pullLatestAndMatch = useCallback(async () => {
    if (!selected) { setError('Pick an account first'); return; }
    setPulling(true); setError(null); setMsg(null);
    try {
      // Find Plaid Items that feed the selected account.
      const itemsRes = await fetch('/api/bank-feeds/plaid/items');
      const itemsJson = await itemsRes.json();
      const items: Array<{ item_id: string; accounts: Array<{ bank_account_label: string | null; enabled: boolean }> }>
        = itemsJson.success ? itemsJson.items || [] : [];
      const targetIds = items
        .filter(it => it.accounts.some(a => a.enabled !== false && a.bank_account_label === selected))
        .map(it => it.item_id);

      if (targetIds.length === 0) {
        setMsg('No Plaid account mapped to this NS account. Open Setup below to map one, or use the legacy Load Ledger button.');
      } else {
        setMsg(`Syncing ${targetIds.length} Plaid connection(s)…`);
        let added = 0;
        // Sub-accounts the sync silently skipped — unmapped or
        // disabled. We surface these so the user knows which slice of
        // the bank wasn't pulled. scope_filter is expected (we asked
        // for one bank_account) and never warned.
        type Skip = { account_id: string; name: string | null; mask: string | null; reason: string };
        const unmapped: Skip[] = [];
        for (const itemId of targetIds) {
          const qs = new URLSearchParams({ item_id: itemId, bank_account: selected });
          const r = await fetch(`/api/bank-feeds/plaid/sync?${qs.toString()}`);
          const j = await r.json();
          if (j.success) added += Number(j.added || 0);
          if (Array.isArray(j.skipped_accounts)) {
            for (const s of j.skipped_accounts as Skip[]) {
              if (s.reason === 'no_label' || s.reason === 'disabled') unmapped.push(s);
            }
          }
        }
        if (unmapped.length > 0) {
          const lines = unmapped.map(s =>
            `${s.name || s.account_id}${s.mask ? ` **${s.mask}` : ''} (${s.reason === 'no_label' ? 'unmapped' : 'disabled'})`
          );
          setMsg(`Pulled ${added} new transactions from Plaid. Note: ${unmapped.length} sub-account(s) not synced — ${lines.slice(0, 3).join('; ')}${unmapped.length > 3 ? `; +${unmapped.length - 3} more` : ''}. Open Setup to map them.`);
        } else {
          setMsg(`Pulled ${added} new transactions from Plaid.`);
        }
      }
      const loaded = await loadLedger();
      if (loaded.length > 0) await runMatch(loaded);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Pull failed');
    } finally {
      setPulling(false);
    }
  }, [selected, loadLedger, runMatch]);

  // ── Computed tie-out ──
  //
  // Bank Ending preference order:
  //   1. Plaid live balance across all sub-accounts mapped to this
  //      NS account (the most accurate — matches what the bank shows
  //      right now, not just what synced).
  //   2. Running balance on the last loaded transaction (OFX-only).
  //   3. Unknown — tie-out is not ready.
  const bankEnding = useMemo(() => {
    if (plaidBalance !== null) return plaidBalance;
    if (txns.length > 0 && txns[txns.length - 1].balance != null) {
      return txns[txns.length - 1].balance as number;
    }
    return null;
  }, [plaidBalance, txns]);

  // Selected account is a CC if any of its mapped Plaid sub-accounts
  // has type=credit. Used to flip sign conventions for CC tie-out
  // (CC balances track liability as negative; baseline is usually
  // entered as a positive "amount owed" number).
  const selectedIsCC = useMemo(
    () => plaidBalanceRows.some(r => /credit/i.test(r.type || '')),
    [plaidBalanceRows]
  );

  const nsEnding = useMemo(() => {
    if (!baseline || !matchSummary) return null;
    // For CC accounts: baseline was almost certainly entered as a
    // positive "amount owed" (e.g. $91,264.51), but we need it in
    // the signed convention where liabilities are negative so math
    // lines up with Plaid's sign-flipped balance. Coerce to negative
    // absolute value.
    const baseSigned = selectedIsCC
      ? -Math.abs(Number(baseline.statement_balance))
      : Number(baseline.statement_balance);
    // matched_ns_total is summed from ns.amount. NS mirrors CC
    // charges as positive outflows; to move the signed liability
    // MORE negative (bigger owed) each charge should subtract.
    const matchedSigned = selectedIsCC
      ? -Number(matchSummary.matched_ns_total || 0)
      : Number(matchSummary.matched_ns_total || 0);
    return baseSigned + matchedSigned;
  }, [baseline, matchSummary, selectedIsCC]);

  const tieOutVariance = useMemo(() => {
    if (bankEnding == null || nsEnding == null) return null;
    return Math.round((bankEnding - nsEnding) * 100) / 100;
  }, [bankEnding, nsEnding]);

  const isReconciled = tieOutVariance !== null && Math.abs(tieOutVariance) < 0.005;

  // ── Group match (N bank rows ↔ M NS rows) ──
  //
  // Bank side: pulled from the currently-selected group checkboxes
  //   → matchResults[txn_index].transaction
  // NS side: pulled from outstandingNs by id
  //
  // Posts to /match-group which stamps bank rows with a shared group
  // label, writes to reconciliation_group_matches, and best-effort
  // marks NS rows via custbody_matched. Our side is durable
  // regardless of NS state.
  const groupBankSum = useMemo(() => {
    if (!matchResults) return 0;
    return Array.from(groupBankSel).reduce((s, idx) => s + (matchResults[idx]?.transaction.amount || 0), 0);
  }, [groupBankSel, matchResults]);
  const groupNsSum = useMemo(() => {
    return Array.from(groupNsSel).reduce((s, id) => {
      const ns = outstandingNs.find(n => n.id === id);
      return s + (ns ? Number(ns.amount) : 0);
    }, 0);
  }, [groupNsSel, outstandingNs]);
  // Compare on absolute values. On CC accounts, bank rows are stored
  // negative (our signed-liability convention) while NS entries on
  // the CC account (Credit Card Charges, Bill Payments) are stored
  // positive — a strict signed diff double-counts the sign flip and
  // the user can never balance. Abs-value compare matches the user's
  // mental model ("I'm linking this $3,280 bank charge to this $3,280
  // NS bill payment") and works for regular bank accounts too, since
  // selected items on one side are almost always same-direction.
  // Also require at least one row on EACH side — a single-side
  // selection can't be a group match.
  const groupDiff = Math.round((Math.abs(groupBankSum) - Math.abs(groupNsSum)) * 100) / 100;
  const groupReady = groupBankSel.size > 0 && groupNsSel.size > 0 && Math.abs(groupDiff) < 0.01;

  const toggleBankSel = (idx: number) => setGroupBankSel(prev => {
    const next = new Set(prev);
    if (next.has(idx)) next.delete(idx); else next.add(idx);
    return next;
  });
  const toggleNsSel = (id: number) => setGroupNsSel(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const runGroupMatch = async () => {
    if (!groupReady || !matchResults) return;
    const bankRows = Array.from(groupBankSel)
      .map(idx => matchResults[idx]?.transaction)
      .filter(Boolean)
      .map(t => ({
        fitid: t!.fitid,
        row_hash: null, // fitid-only path since Plaid rows always have FITID
        date: t!.date,
        amount: t!.amount,
        description: t!.description,
      }));
    const nsIds = Array.from(groupNsSel).map(id => {
      const ns = outstandingNs.find(n => n.id === id);
      return ns?.netsuite_internal_id || String(id);
    });
    setGroupMatching(true); setError(null);
    try {
      const res = await fetch('/api/reconciliation/match-group', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bank_account: selected,
          bank_rows: bankRows,
          ns_internal_ids: nsIds,
        }),
      });
      const json = await res.json();
      if (!json.success) {
        setError(json.error || 'Group match failed');
        return;
      }
      setMsg(`Group matched ${json.stamped_bank || bankRows.length} bank ↔ ${json.marked_ns || nsIds.length} NS rows`);
      setGroupBankSel(new Set()); setGroupNsSel(new Set());
      // Re-run match so the group-locked rows get status='matched_group'
      // and the NS rows drop from outstanding.
      if (txns.length > 0) await runMatch(txns);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Group match failed');
    } finally {
      setGroupMatching(false);
    }
  };

  // ── Row-level handlers ──
  const handleUnmatch = useCallback(async (txnIdx: number) => {
    if (!matchResults) return;
    const r = matchResults[txnIdx];
    if (!r) return;
    const fitid = r.transaction.fitid;
    if (fitid && selected) {
      try {
        await fetch('/api/reconciliation/commit-matches', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ unmatches: [{ fitid, bank_account: selected }] }),
        });
      } catch { /* non-fatal */ }
    }
    setMatchResults(prev => prev ? prev.map((x, i) =>
      i === txnIdx ? { ...x, status: 'unmatched', ns_match: null, match_type: undefined, match_confidence: undefined } : x
    ) : prev);
  }, [matchResults, selected]);

  const handleCreate = (r: MatchResult, withRule = false) => {
    if (withRule && r.rule_suggestion) {
      setCreatePrefill({
        rule_id: r.rule_suggestion.rule_id,
        action_kind: r.rule_suggestion.action_kind,
        vendor_id: r.rule_suggestion.default_vendor_id,
        vendor_name: r.rule_suggestion.default_vendor_name,
        account_id: r.rule_suggestion.default_account_id,
        account_name: r.rule_suggestion.default_account_name,
        memo: r.rule_suggestion.default_memo,
      });
    } else {
      setCreatePrefill(null);
    }
    setCreateTxn({
      date: r.transaction.date,
      amount: r.transaction.amount,
      description: r.transaction.description,
      reference: r.transaction.reference,
      fitid: r.transaction.fitid,
      suggested_kind:
        withRule && r.rule_suggestion && (r.rule_suggestion.action_kind === 'check' || r.rule_suggestion.action_kind === 'bill_payment' || r.rule_suggestion.action_kind === 'deposit')
          ? r.rule_suggestion.action_kind
          : r.transaction.suggested_kind,
    });
  };

  // ── Filtered results ──
  // A row is "resolved" (out of the unmatched bucket) when:
  //   - matcher status is matched/manual/matched_group, OR
  //   - we created an NS record from it (persisted_created_ns_id),
  //     even if the matcher hasn't re-run yet.
  // Without the second clause, rule-driven auto-creates kept showing
  // in Unmatched until the next Run Match — confusing.
  const isResolved = (r: { status: string; transaction: { persisted_created_ns_id?: string | null } }) =>
    r.status === 'matched' || r.status === 'manual' || r.status === 'matched_group' || !!r.transaction.persisted_created_ns_id;
  const isUnmatched = (r: { status: string; transaction: { persisted_created_ns_id?: string | null } }) =>
    r.status === 'unmatched' && !r.transaction.persisted_created_ns_id;

  const filteredResults = useMemo(() => {
    if (!matchResults) return null;
    if (filterMode === 'all') return matchResults;
    if (filterMode === 'matched') return matchResults.filter(isResolved);
    return matchResults.filter(isUnmatched);
  }, [matchResults, filterMode]);

  // ─── RENDER ───────────────────────────────────────────────

  const knownAccounts = accounts.map(a => a.account);

  return (
    <div className="space-y-4 max-w-7xl">
      {/* Header */}
      <div>
        <Link href="/command-center" className="text-sm text-blue-600 hover:text-blue-800 flex items-center gap-1 mb-2">
          <ArrowLeft className="w-3.5 h-3.5" /> Command Center
        </Link>
        <h1 className="text-2xl font-bold text-cls-navy flex items-center gap-2">
          <DollarSign className="w-6 h-6 text-blue-500" /> Bank Reconciliation
        </h1>
        <p className="text-xs text-gray-500 mt-1">
          Plaid-first reconciliation. Pick an account → Pull Latest &amp; Match → resolve issues.
        </p>
      </div>

      {/* When an account IS selected, show a compact account-switcher
          strip with a back link to the home. The full home view lives
          in BankReconHome and only renders when nothing's selected,
          so the detail page isn't visually buried under tabs. */}
      {selected && (
        <div className="bg-white border border-gray-200 rounded-xl p-2 flex items-center gap-2 overflow-x-auto">
          <button
            onClick={() => setSelected('')}
            className="px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-100 rounded-lg flex items-center gap-1 flex-shrink-0"
            title="Back to all accounts"
          >
            <ArrowLeft className="w-3 h-3" /> All accounts
          </button>
          <span className="text-gray-300">|</span>
          {accounts.map(a => {
            const active = a.account === selected;
            return (
              <button
                key={a.account}
                onClick={() => setSelected(a.account)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap flex items-center gap-1.5 transition-colors ${
                  active ? 'bg-cls-navy text-white shadow-sm' : 'bg-gray-50 text-gray-700 hover:bg-gray-100 border border-gray-200'
                }`}
              >
                <span>{a.account}</span>
                {a.uncleared_count > 0 && (
                  <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${active ? 'bg-white/20 text-white' : 'bg-red-100 text-red-700'}`}>
                    {a.uncleared_count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Error + message banners */}
      {error && (
        <div className="bg-red-50 border border-red-200 rounded-lg px-4 py-2 text-sm text-red-700 flex items-center gap-2">
          <XCircle className="w-4 h-4" /> {error}
          <button onClick={() => setError(null)} className="ml-auto text-xs underline">Dismiss</button>
        </div>
      )}
      {msg && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2 text-xs text-emerald-700 flex items-center gap-2">
          <CheckCircle className="w-3.5 h-3.5" /> {msg}
          <button onClick={() => setMsg(null)} className="ml-auto underline">Dismiss</button>
        </div>
      )}
      {uploadResult && (
        <div className="bg-cls-navy/5 border border-cls-navy/20 rounded-lg px-4 py-3 text-sm text-cls-navy flex items-start gap-3">
          <Sparkles className="w-4 h-4 flex-shrink-0 mt-0.5 text-cls-navy" />
          <div className="flex-1">
            <div className="font-semibold mb-0.5">
              Statement parsed{uploadResult.bank_name ? ` — ${uploadResult.bank_name}` : ''}
            </div>
            <div className="text-xs text-cls-navy/80">
              Period through <strong>{uploadResult.period_end}</strong> · Ending balance{' '}
              <strong>{uploadResult.ending_balance.toLocaleString('en-US', { style: 'currency', currency: 'USD' })}</strong>
              {' · '}
              <strong>{uploadResult.transaction_count}</strong> transactions extracted.
              {' '}Active statement set — narrow the date range to this period and reconcile.
            </div>
          </div>
          <button onClick={() => setUploadResult(null)} className="text-xs underline">Dismiss</button>
        </div>
      )}

      {selected ? (
        <>
          {/* Baseline — the "as of date + known good balance" anchor.
              Without it, NS Ending can't be computed and tie-out is
              blocked. Prominent card so setting this is the obvious
              first step for a new account. */}
          {!showBaselineForm && baseline && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2 text-sm">
                <CheckCircle className="w-4 h-4 text-emerald-600" />
                <span className="font-semibold text-emerald-800">Baseline:</span>
                <span className="text-emerald-700">{baseline.as_of_date}</span>
                <span className="text-emerald-400">·</span>
                <span className="text-emerald-700 font-medium">{fmtCurrency(Number(baseline.statement_balance))}</span>
                {baseline.notes && <span className="text-emerald-600 text-xs italic">— {baseline.notes}</span>}
              </div>
              <button
                onClick={() => {
                  setBaselineForm({
                    as_of_date: baseline.as_of_date,
                    statement_balance: String(baseline.statement_balance),
                    notes: baseline.notes || '',
                  });
                  setShowBaselineForm(true);
                }}
                className="text-xs text-emerald-700 hover:text-emerald-900 underline"
              >
                Update
              </button>
            </div>
          )}

          {!showBaselineForm && !baseline && !activeStatement && (
            <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 flex items-center justify-between flex-wrap gap-3">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-5 h-5 text-amber-600 flex-shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-amber-900">Set a baseline to start clean</p>
                  <p className="text-[11px] text-amber-800 mt-0.5">
                    Pick the last date NS and the bank agreed + that day&apos;s balance. Everything before gets excluded from tie-out; every bank row after is fair game to match.
                    Or skip this and use <strong>Reconcile Statement</strong> below — it advances the baseline automatically.
                  </p>
                </div>
              </div>
              <button
                onClick={() => {
                  setBaselineForm({ as_of_date: today(), statement_balance: '', notes: '' });
                  setShowBaselineForm(true);
                }}
                className="px-3 py-1.5 bg-amber-600 text-white rounded-lg text-xs font-semibold hover:bg-amber-700 flex items-center gap-1"
              >
                <CheckCircle className="w-3.5 h-3.5" /> Set baseline
              </button>
            </div>
          )}

          {showBaselineForm && (
            <div className="bg-white border-2 border-cls-navy/30 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold text-cls-navy">
                  {baseline ? 'Update' : 'Set'} baseline for <span className="text-gray-600">{selected}</span>
                </p>
                <button onClick={() => setShowBaselineForm(false)} className="text-gray-400 hover:text-gray-600">
                  <XCircle className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="text-[11px] text-gray-500 block mb-1">As-of date</label>
                  <input
                    type="date"
                    value={baselineForm.as_of_date}
                    onChange={e => setBaselineForm({ ...baselineForm, as_of_date: e.target.value })}
                    className="w-full border border-gray-300 rounded-lg px-2 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-gray-500 block mb-1">Balance on that date</label>
                  <input
                    type="number"
                    step="0.01"
                    value={baselineForm.statement_balance}
                    onChange={e => setBaselineForm({ ...baselineForm, statement_balance: e.target.value })}
                    placeholder="e.g. 10217.50"
                    className="w-full border border-gray-300 rounded-lg px-2 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-gray-500 block mb-1">Notes (optional)</label>
                  <input
                    type="text"
                    value={baselineForm.notes}
                    onChange={e => setBaselineForm({ ...baselineForm, notes: e.target.value })}
                    placeholder="e.g. March statement close"
                    className="w-full border border-gray-300 rounded-lg px-2 py-1.5 text-sm"
                  />
                </div>
              </div>
              <div className="flex items-center gap-2 pt-1">
                <button
                  onClick={saveBaseline}
                  disabled={baselineSaving || !baselineForm.as_of_date || !baselineForm.statement_balance}
                  className="px-3 py-1.5 bg-cls-navy text-white rounded-lg text-xs font-semibold hover:bg-cls-navy/90 disabled:bg-gray-300 flex items-center gap-1"
                >
                  {baselineSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  {baseline ? 'Update baseline' : 'Set baseline'}
                </button>
                <button
                  onClick={() => setShowBaselineForm(false)}
                  className="px-3 py-1.5 text-xs text-gray-600 hover:bg-gray-100 rounded-lg"
                >
                  Cancel
                </button>
                <p className="text-[10px] text-gray-500 italic ml-auto">
                  Updates the anchor for future tie-out math. Past sessions keep their old baseline.
                </p>
              </div>
            </div>
          )}

          {/* Sticky context bar */}
          <div className="sticky top-0 z-30 -mx-5 px-5 py-2 bg-white/95 backdrop-blur border-b border-gray-200 flex items-center justify-between flex-wrap gap-3">
            <div className="flex items-center gap-3 flex-wrap min-w-0">
              <div className="text-xs text-gray-500">Working on</div>
              <div className="text-sm font-semibold text-cls-navy truncate max-w-[320px]">{selected}</div>
              {matchSummary && (
                <div className="text-[11px] flex items-center gap-2">
                  <span className="text-emerald-700 font-medium">{matchSummary.matched} matched</span>
                  {matchSummary.unmatched > 0 && <span className="text-red-600 font-medium">· {matchSummary.unmatched} unmatched</span>}
                  <span className="text-gray-500">· diff {fmtCurrency(matchSummary.difference || 0)}</span>
                </div>
              )}
              {lastReconciledStmt && (
                <div
                  className="text-[11px] text-emerald-800 bg-emerald-100 border border-emerald-300 px-2 py-0.5 rounded inline-flex items-center gap-1 font-medium"
                  title={`Account reconciled through ${lastReconciledStmt.period_end} at ${fmtCurrency(lastReconciledStmt.ending_balance)}. Click the statement chip to view details.`}
                >
                  <CheckCircle className="w-3 h-3" />
                  Reconciled through {lastReconciledStmt.period_end}
                </div>
              )}
              {baseline && !lastReconciledStmt && (
                <div className="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                  Baseline {baseline.as_of_date} · {fmtCurrency(Number(baseline.statement_balance))}
                </div>
              )}
              {plaidBalance !== null && (
                <div className="text-[11px] text-cls-navy bg-blue-50 border border-blue-200 px-2 py-0.5 rounded flex items-center gap-1"
                  title="Live current balance pulled from Plaid across every mapped sub-account for this NS account.">
                  <Building2 className="w-3 h-3" />
                  Plaid bal {fmtCurrency(plaidBalance)}
                </div>
              )}
              {tieOutVariance !== null && (
                <div className={`text-[11px] px-2 py-0.5 rounded border font-medium ${
                  isReconciled ? 'bg-emerald-50 border-emerald-300 text-emerald-700' : 'bg-amber-50 border-amber-300 text-amber-700'
                }`}>
                  {isReconciled ? 'Reconciled ✓' : `Variance ${fmtCurrency(Math.abs(tieOutVariance))}`}
                </div>
              )}
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              {/* Modern / Classic toggle — Classic is the NetSuite-
                  style per-NS-entry checkoff view. */}
              <div className="inline-flex rounded-lg border border-gray-300 overflow-hidden text-[11px]">
                <span className="px-2.5 py-1 bg-cls-navy text-white font-semibold">Modern</span>
                <Link
                  href="/command-center/bank-reconciliation/classic"
                  className="px-2.5 py-1 hover:bg-gray-50 text-gray-700"
                  title="NetSuite-style: list every NS entry in the period, check off what cleared"
                >
                  Classic
                </Link>
              </div>
              {/* Active statement chip — only renders when there's one
                  in flight, so it's information, not decoration. */}
              {activeStatement && (
                <button
                  onClick={() => setShowStatement(true)}
                  className="px-3 py-1.5 border bg-emerald-50 border-emerald-300 text-emerald-700 rounded-lg text-xs font-medium hover:bg-emerald-100 flex items-center gap-1"
                  title={`Active statement: through ${activeStatement.period_end} · ${activeStatement.ending_balance.toLocaleString('en-US',{style:'currency',currency:'USD'})}`}
                >
                  <CheckCircle className="w-3 h-3" />
                  Statement: {activeStatement.period_end}
                </button>
              )}
              {/* Tools dropdown — everything that's not the main
                  pull/match action lives here so the header stays
                  uncluttered. */}
              <div className="relative">
                <button
                  onClick={() => setShowTools(v => !v)}
                  className="px-3 py-1.5 bg-white border border-gray-300 text-gray-600 rounded-lg text-xs font-medium hover:bg-gray-100 flex items-center gap-1"
                >
                  <Sparkles className="w-3 h-3" /> Tools
                  <ChevronDown className="w-3 h-3 opacity-60" />
                </button>
                {showTools && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setShowTools(false)} />
                    <div className="absolute right-0 top-full mt-1 z-40 bg-white border border-gray-200 rounded-lg shadow-xl py-1 w-52 text-xs">
                      <button
                        onClick={() => { setShowStatement(true); setShowTools(false); }}
                        className="w-full text-left px-3 py-2 hover:bg-gray-50 flex items-center gap-2"
                      >
                        <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />
                        {activeStatement ? 'View active statement' : 'Reconcile a statement'}
                      </button>
                      <label className="w-full text-left px-3 py-2 hover:bg-gray-50 flex items-center gap-2 cursor-pointer">
                        {uploadingStatement
                          ? <><Loader2 className="w-3.5 h-3.5 animate-spin text-cls-navy" /> Reading PDF…</>
                          : <><Sparkles className="w-3.5 h-3.5 text-cls-navy" /> Upload statement PDF</>}
                        <input
                          type="file"
                          accept="application/pdf,.pdf"
                          className="hidden"
                          disabled={uploadingStatement || !selected}
                          onChange={async e => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            if (!f || !selected) return;
                            setShowTools(false);
                            setUploadingStatement(true);
                            setUploadResult(null);
                            try {
                              const fd = new FormData();
                              fd.append('file', f);
                              fd.append('bank_account', selected);
                              const res = await fetch('/api/reconciliation/upload-statement', { method: 'POST', body: fd });
                              const j = await res.json();
                              if (!j.success) { alert(`Statement upload failed: ${j.error || 'unknown'}`); return; }
                              setUploadResult({
                                period_end: j.extracted.period_end,
                                ending_balance: j.statement.ending_balance,
                                transaction_count: j.extracted.transaction_count,
                                bank_name: j.extracted.bank_name,
                              });
                              await loadActiveStatement(selected);
                              await loadLedger();
                            } catch (err) {
                              alert(`Upload error: ${err instanceof Error ? err.message : 'unknown'}`);
                            } finally {
                              setUploadingStatement(false);
                            }
                          }}
                        />
                      </label>
                      <button
                        onClick={() => { setShowDupes(true); setShowTools(false); }}
                        className="w-full text-left px-3 py-2 hover:bg-gray-50 flex items-center gap-2"
                      >
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600" /> Find duplicates
                      </button>
                      <button
                        onClick={() => { setShowRules(true); setShowTools(false); }}
                        className="w-full text-left px-3 py-2 hover:bg-gray-50 flex items-center gap-2"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-purple-600" /> Rules
                      </button>
                    </div>
                  </>
                )}
              </div>
              <button
                onClick={pullLatestAndMatch}
                disabled={pulling || matching || loading}
                className="px-4 py-1.5 bg-gradient-to-r from-emerald-600 to-cls-navy text-white rounded-lg text-xs font-semibold hover:brightness-110 disabled:opacity-50 flex items-center gap-1.5"
              >
                {pulling || matching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                Pull Latest &amp; Match
              </button>
            </div>
          </div>

          {/* Reconciliation summary card — only when a statement is
              active. Shows the standard bookkeeper view: beginning →
              deposits/withdrawals → calculated ending → statement
              ending → variance, plus the "items needing attention"
              checklist. This is the page's main work-product when
              reconciling. */}
          {activeStatement && (
            <ReconciliationSummaryCard
              activeStatement={activeStatement}
              matchResults={matchResults ? matchResults.map(r => ({
                amount: r.transaction.amount,
                status: r.status,
                posted_date: r.transaction.date,
                description: r.transaction.description,
              })) : null}
              outstandingNs={outstandingNs.map(n => ({
                amount: n.amount,
                trandate: n.trandate,
                cleared: n.cleared || undefined,
              }))}
              onReconcileClick={() => setShowStatement(true)}
              onBeginningBalanceSaved={() => {
                if (selected) loadActiveStatement(selected);
              }}
            />
          )}

          {/* Prominent bank-balance tile — the "where do I stand
              right now" header number. Pulls Plaid's live
              current_balance per mapped sub-account, sums them,
              and shows the delta since baseline. */}
          {plaidBalanceRows.length > 0 && (
            <div className="bg-gradient-to-r from-cls-navy to-blue-700 text-white rounded-xl p-4">
              <div className="flex items-start justify-between flex-wrap gap-4">
                <div>
                  <div className="flex items-center gap-3">
                    <p className="text-[11px] uppercase tracking-wide text-blue-200">Live bank balance</p>
                    {lastMatchedAt && (
                      <span className="text-[10px] px-2 py-0.5 bg-white/20 rounded text-blue-100">
                        Last matched: {new Date(lastMatchedAt).toLocaleDateString()}
                      </span>
                    )}
                    <button
                      onClick={refreshPlaidBalance}
                      disabled={refreshingBalance || fetchingIntraday}
                      title="Force-refresh Plaid's cached balance via /accounts/get. Free. Uses whatever Plaid last pulled from the bank (can be a few hours stale)."
                      className="text-[10px] uppercase tracking-wide text-blue-200 hover:text-white flex items-center gap-1"
                    >
                      {refreshingBalance ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                      Refresh (free)
                    </button>
                    <button
                      onClick={fetchIntradayBalance}
                      disabled={refreshingBalance || fetchingIntraday}
                      title="Force Plaid to hit the bank LIVE via /accounts/balance/get. ~$0.10 per connected bank. Use when today's activity hasn't landed in Plaid's cache yet."
                      className="text-[10px] uppercase tracking-wide text-amber-200 hover:text-white flex items-center gap-1"
                    >
                      {fetchingIntraday ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                      Intraday (~$0.10)
                    </button>
                  </div>
                  <p className="text-3xl font-bold mt-1">
                    {plaidBalance !== null ? fmtCurrency(plaidBalance) : '—'}
                    {plaidBalance !== null && plaidBalance < 0 && <span className="text-lg font-normal text-blue-200 ml-2">(owed)</span>}
                  </p>
                  {baseline && plaidBalance !== null && (
                    <p className="text-xs text-blue-200 mt-1">
                      {(plaidBalance - Number(baseline.statement_balance)) >= 0 ? '+' : ''}
                      {fmtCurrency(plaidBalance - Number(baseline.statement_balance))} since baseline ({baseline.as_of_date})
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-4 flex-wrap">
                  {plaidBalanceRows.map(r => (
                    <div key={r.account_id} className="bg-white/10 rounded-lg px-3 py-2 min-w-[140px]">
                      <p className="text-[10px] text-blue-200 uppercase truncate max-w-[160px]">
                        {r.name}{r.mask ? ` **${r.mask}` : ''}
                      </p>
                      <p className="text-lg font-semibold">{fmtCurrency(r.current)}</p>
                      {r.available !== null && r.available !== r.current && (
                        <p className="text-[10px] text-blue-200">Avail {fmtCurrency(r.available)}</p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
          {plaidBalanceRows.length === 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-800 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 flex-shrink-0" />
              <div>
                <strong>No Plaid balance for this account.</strong> Make sure at least one Plaid sub-account is mapped to <strong>{selected}</strong> in Setup below, then Pull Latest &amp; Match to fetch the live balance.
              </div>
            </div>
          )}

          {/* Date range picker */}
          <div className="bg-white border border-gray-200 rounded-xl p-3 flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1 border border-gray-300 rounded-lg pl-2 pr-1 py-1">
              <Calendar className="w-3 h-3 text-gray-400" />
              <input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)}
                className="text-xs outline-none bg-transparent w-[120px]" />
              <span className="text-gray-400 text-xs">→</span>
              <input type="date" value={toDate} onChange={e => setToDate(e.target.value)}
                className="text-xs outline-none bg-transparent w-[120px]" />
            </div>
            <button
              onClick={() => {
                const now = new Date();
                const firstOfThisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
                const lastEnd = new Date(firstOfThisMonth.getTime() - 86400000);
                const lastStart = new Date(lastEnd.getFullYear(), lastEnd.getMonth(), 1);
                setFromDate(lastStart.toISOString().slice(0, 10));
                setToDate(lastEnd.toISOString().slice(0, 10));
              }}
              className="text-[10px] px-2 py-1 text-gray-500 hover:bg-gray-100 rounded">Last mo</button>
            <button
              onClick={() => {
                const now = new Date();
                setFromDate(new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10));
                setToDate(today());
              }}
              className="text-[10px] px-2 py-1 text-gray-500 hover:bg-gray-100 rounded">MTD</button>
            <button
              onClick={() => {
                if (baseline?.as_of_date) setFromDate(baseline.as_of_date);
                setToDate(today());
              }}
              className="text-[10px] px-2 py-1 text-gray-500 hover:bg-gray-100 rounded">Since baseline</button>
            <div className="flex-1" />
            <label className="flex items-center gap-1 text-[11px] text-gray-600 cursor-pointer"
              title="Show Plaid feeds + any rows materialized from a statement PDF. Hides legacy OFX/CSV imports from prior mis-uploads. Leave on unless you're intentionally reviewing pre-Plaid data.">
              <input
                type="checkbox"
                checked={plaidOnly}
                onChange={e => setPlaidOnly(e.target.checked)}
                className="rounded"
              />
              Plaid only
            </label>
            <div className="flex items-center gap-1 text-[11px]">
              <label className="text-gray-500">Tolerance</label>
              <select value={dateTolerance} onChange={e => setDateTolerance(parseInt(e.target.value))}
                className="border border-gray-300 rounded px-1.5 py-0.5 text-[11px]">
                {[1, 2, 3, 5, 7].map(d => <option key={d} value={d}>{d}d</option>)}
              </select>
            </div>
            <button
              onClick={async () => {
                const loaded = await loadLedger();
                if (loaded.length > 0) await runMatch(loaded);
              }}
              disabled={loading || matching}
              className="px-3 py-1.5 bg-white border border-emerald-300 text-emerald-700 rounded-lg text-xs font-medium hover:bg-emerald-50 disabled:opacity-50 flex items-center gap-1"
            >
              {loading || matching ? <Loader2 className="w-3 h-3 animate-spin" /> : <FileCheck className="w-3 h-3" />}
              Load &amp; Match
            </button>
          </div>

          {/* Tie-out card */}
          {(baseline || bankEnding !== null) && (
            <div className={`border rounded-xl p-4 ${
              tieOutVariance === null ? 'bg-gray-50 border-gray-200'
                : isReconciled ? 'bg-emerald-50 border-emerald-300'
                  : 'bg-amber-50 border-amber-300'
            }`}>
              <div className="flex items-start justify-between gap-4 flex-wrap">
                <div className="flex items-center gap-2">
                  {tieOutVariance === null ? <AlertCircle className="w-5 h-5 text-gray-400" />
                    : isReconciled ? <CheckCircle className="w-5 h-5 text-emerald-600" />
                      : <AlertTriangle className="w-5 h-5 text-amber-600" />}
                  <div>
                    <p className={`text-sm font-semibold ${
                      tieOutVariance === null ? 'text-gray-600' : isReconciled ? 'text-emerald-700' : 'text-amber-700'
                    }`}>
                      {tieOutVariance === null ? 'Tie-out not ready'
                        : isReconciled ? 'Reconciled — NS ties out to bank'
                          : `Out of balance by ${fmtCurrency(Math.abs(tieOutVariance))}`}
                    </p>
                    <p className="text-[11px] text-gray-500 mt-0.5">
                      {!baseline ? 'Set a baseline in v1 to enable NS-side calculation.'
                        : !matchSummary ? 'Click Pull Latest & Match or Load & Match.'
                          : bankEnding === null ? 'Bank ending balance unknown (source didn\'t carry it).'
                            : isReconciled ? 'Baseline + matched NS activity = bank ending balance.'
                              : 'Delta = bank rows not yet posted in NS. Match or create them below.'}
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-4 text-right text-sm">
                  <div>
                    <p className="text-[10px] text-gray-500 uppercase">Baseline</p>
                    <p className="font-semibold text-gray-700">{baseline ? fmtCurrency(Number(baseline.statement_balance)) : '—'}</p>
                    {baseline && <p className="text-[10px] text-gray-400">{baseline.as_of_date}</p>}
                  </div>
                  <div>
                    <p className="text-[10px] text-gray-500 uppercase">+ Matched NS = NS Ending</p>
                    <p className="font-semibold text-gray-700">{nsEnding !== null ? fmtCurrency(nsEnding) : '—'}</p>
                    {matchSummary && <p className="text-[10px] text-gray-400">net {fmtCurrency(Number(matchSummary.matched_ns_total || 0))}</p>}
                  </div>
                  <div>
                    <p className="text-[10px] text-gray-500 uppercase">Bank Ending</p>
                    <p className="font-semibold text-gray-700">{bankEnding !== null ? fmtCurrency(bankEnding) : '—'}</p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Auto-rules — learned patterns worth adopting. Issues
              panel removed in v2 (too noisy); phantom rows surface
              naturally in the Unmatched filter. */}
          <AutoRuleCandidates
            account={selected}
            refreshKey={issuesRefreshKey}
            onAdopted={() => setIssuesRefreshKey(k => k + 1)}
          />

          {/* Match results */}
          {matchResults && filteredResults && (
            <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
              <div className="px-4 py-2 border-b border-gray-200 flex items-center gap-2 flex-wrap">
                <Filter className="w-4 h-4 text-gray-400" />
                {(['unmatched', 'matched', 'all'] as FilterMode[]).map(m => {
                  const count = m === 'all' ? matchResults.length
                    : m === 'matched' ? matchResults.filter(isResolved).length
                      : matchResults.filter(isUnmatched).length;
                  return (
                    <button key={m} onClick={() => setFilterMode(m)}
                      className={`px-3 py-1 rounded-lg text-xs font-medium ${filterMode === m ? 'bg-cls-navy text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
                      {m.charAt(0).toUpperCase() + m.slice(1)} ({count})
                    </button>
                  );
                })}
              </div>
              <table className="w-full text-sm">
                <thead className="bg-gray-50 border-b border-gray-200">
                  <tr>
                    <th className="text-left px-3 py-2 text-xs font-medium text-gray-500">Date</th>
                    <th className="text-left px-3 py-2 text-xs font-medium text-gray-500">Description</th>
                    <th className="text-right px-3 py-2 text-xs font-medium text-gray-500">Amount</th>
                    <th className="text-center px-3 py-2 text-xs font-medium text-gray-500">Status</th>
                    <th className="text-left px-3 py-2 text-xs font-medium text-gray-500">NS Match</th>
                    <th className="text-center px-3 py-2 text-xs font-medium text-gray-500 w-20">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredResults.length === 0 && (
                    <tr><td colSpan={6} className="px-3 py-6 text-center text-sm text-gray-400">
                      Nothing in this filter.
                    </td></tr>
                  )}
                  {filteredResults.map(r => {
                    const isGroup = r.status === 'matched_group';
                    const isMatched = r.status === 'matched' || r.status === 'manual' || isGroup;
                    const bg = isGroup ? 'bg-indigo-50/40' : isMatched ? 'bg-green-50/30' : 'bg-red-50/30';
                    return (
                      <Fragment key={r.txn_index}>
                      <tr className={bg}>
                        <td className="px-3 py-2 text-xs text-gray-600">{r.transaction.date}</td>
                        <td className="px-3 py-2 text-xs text-gray-700 max-w-[260px] truncate"
                          title={`Source: ${r.transaction.source_format || 'unknown'}${r.transaction.source_filename ? ' · ' + r.transaction.source_filename : ''}\n${r.transaction.description}`}>
                          {r.transaction.source_format && (
                            <span className={`text-[9px] uppercase font-semibold mr-1.5 px-1 py-0.5 rounded ${
                              r.transaction.source_format === 'plaid' ? 'bg-cls-navy/10 text-cls-navy'
                                : r.transaction.source_format === 'ofx' ? 'bg-blue-100 text-blue-700'
                                  : r.transaction.source_format === 'csv' ? 'bg-gray-100 text-gray-600'
                                    : 'bg-amber-100 text-amber-700'
                            }`}>{r.transaction.source_format}</span>
                          )}
                          {r.transaction.description}
                        </td>
                        <td className={`px-3 py-2 text-xs text-right font-medium ${r.transaction.amount < 0 ? 'text-red-600' : 'text-green-600'}`}>
                          {r.transaction.amount < 0 ? '-' : ''}{fmtCurrency(r.transaction.amount)}
                        </td>
                        <td className="px-3 py-2 text-center">
                          {isGroup ? (
                            <span className="text-[10px] bg-indigo-100 text-indigo-700 px-2 py-0.5 rounded-full font-medium">Group matched</span>
                          ) : isMatched ? (
                            <span className="text-[10px] bg-green-100 text-green-700 px-2 py-0.5 rounded-full font-medium">
                              {r.status === 'manual' ? 'Manual' : 'Auto'} {r.match_confidence && `${r.match_confidence}%`}
                            </span>
                          ) : r.transaction.persisted_created_ns_id ? (
                            <button
                              type="button"
                              onClick={() => {
                                const editableTypes = ['check', 'credit_card_charge', 'deposit', 'vendor_bill'];
                                const t = (r.transaction.persisted_created_ns_type || '').toLowerCase();
                                if (!editableTypes.includes(t)) return;
                                setEditTxn({
                                  ns_id: r.transaction.persisted_created_ns_id!,
                                  ns_type: t as 'check' | 'credit_card_charge' | 'deposit' | 'vendor_bill',
                                  ns_tranid: r.transaction.persisted_created_ns_tranid || '',
                                });
                              }}
                              className="text-[10px] bg-blue-100 text-blue-700 hover:bg-blue-200 px-2 py-0.5 rounded-full font-medium cursor-pointer"
                              title="Click to fix the expense account / segments on this record"
                            >
                              Created {r.transaction.persisted_created_ns_tranid || ''} ✎
                            </button>
                          ) : (
                            <span className="text-[10px] bg-red-100 text-red-700 px-2 py-0.5 rounded-full font-medium">Unmatched</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-xs text-gray-600">
                          {r.ns_match ? (
                            <span>
                              <span className="font-medium text-blue-600">{r.ns_match.document_number || '—'}</span>
                              <span className="text-gray-400 ml-1">{r.ns_match.transaction_type}</span>
                              {r.ns_match.cleared === 'Yes' && <span className="ml-1 text-green-500 text-[10px]">CLR</span>}
                            </span>
                          ) : r.group_ns_internal_ids?.length ? (
                            <span className="text-indigo-700 font-medium">
                              {r.group_ns_internal_ids.length} NS rows (group)
                            </span>
                          ) : r.rule_suggestion ? (
                            <span
                              className="text-[10px] bg-purple-100 text-purple-700 px-2 py-0.5 rounded-full font-medium inline-flex items-center gap-1"
                              title={`Rule: ${r.rule_suggestion.name || 'unnamed'} → ${r.rule_suggestion.action_kind.replace('_', ' ')}`}
                            >
                              <Sparkles className="w-3 h-3" />
                              Rule: {r.rule_suggestion.default_vendor_name || r.rule_suggestion.name || r.rule_suggestion.action_kind.replace('_', ' ')}
                            </span>
                          ) : '—'}
                        </td>
                        <td className="px-3 py-2 text-center">
                          <div className="flex items-center gap-0.5 justify-center">
                            {isMatched && !isGroup && (
                              <button onClick={() => handleUnmatch(r.txn_index)} title="Unmatch"
                                className="p-1 hover:bg-red-100 rounded text-gray-400 hover:text-red-500"><Unlink className="w-3.5 h-3.5" /></button>
                            )}
                            {!isMatched && (r.suggested_matches?.length || outstandingNs.length > 0) && (
                              <button
                                onClick={() => setShowSuggestionsFor(showSuggestionsFor === r.txn_index ? null : r.txn_index)}
                                title="Manually pick an NS match"
                                className="p-1 hover:bg-blue-100 rounded text-gray-400 hover:text-blue-500"
                              >
                                <Link2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {!isMatched && r.rule_suggestion && !r.transaction.persisted_created_ns_id && (
                              <button onClick={() => handleCreate(r, true)}
                                title={`Apply rule: ${r.rule_suggestion.name || 'unnamed'}`}
                                className="p-1 hover:bg-purple-100 rounded text-purple-500">
                                <Sparkles className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {!isMatched && !r.transaction.persisted_created_ns_id && (
                              <button onClick={() => handleCreate(r, false)} title="Create in NetSuite"
                                className="p-1 hover:bg-green-100 rounded text-gray-400 hover:text-green-600">
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                      {/* Inline suggestion picker — expanded when the user
                          clicks the Link icon on an unmatched row. Lists
                          match-engine suggestions first, then every
                          remaining orphan NS row as a fallback so the
                          user always has a way to pick something. */}
                      {!isMatched && showSuggestionsFor === r.txn_index && (
                        <tr>
                          <td colSpan={6} className="bg-blue-50/60 border-t border-blue-100 px-4 py-3">
                            <p className="text-[11px] font-medium text-blue-700 mb-2">
                              Pick an NS row to match against this bank row (${Math.abs(r.transaction.amount).toFixed(2)}):
                            </p>
                            <div className="space-y-1 max-h-60 overflow-y-auto">
                              {(() => {
                                const suggestedIds = new Set((r.suggested_matches || []).map(s => s.id));
                                const orphansNotSuggested = outstandingNs.filter(n => !suggestedIds.has(n.id));
                                const all = [...(r.suggested_matches || []), ...orphansNotSuggested];
                                if (all.length === 0) {
                                  return <p className="text-xs text-gray-500 italic">No orphan NS rows to pick from.</p>;
                                }
                                return all.map((ns, idx) => {
                                  const isSuggested = idx < (r.suggested_matches?.length || 0);
                                  const amtDiff = Math.abs(Number(ns.amount) - r.transaction.amount);
                                  return (
                                    <button
                                      key={ns.id}
                                      onClick={() => applyManualMatch(r.txn_index, ns.id)}
                                      className="w-full flex items-center justify-between bg-white border border-blue-100 hover:border-blue-400 rounded px-3 py-1.5 text-xs transition-colors"
                                    >
                                      <div className="flex items-center gap-3 min-w-0">
                                        {isSuggested && (
                                          <span className="text-[9px] bg-blue-100 text-blue-700 px-1 py-0.5 rounded uppercase font-semibold flex-shrink-0">Suggested</span>
                                        )}
                                        <span className="text-gray-500 whitespace-nowrap">{ns.trandate}</span>
                                        <span className="font-medium text-blue-600 whitespace-nowrap">{ns.document_number || '—'}</span>
                                        <span className="text-gray-600 whitespace-nowrap">{ns.transaction_type}</span>
                                        {ns.cleared === 'Yes' && <span className="text-green-500 text-[10px]">CLR</span>}
                                      </div>
                                      <div className="flex items-center gap-2 flex-shrink-0">
                                        <span className={`font-medium ${ns.amount < 0 ? 'text-red-600' : 'text-green-600'}`}>
                                          {fmtCurrency(ns.amount)}
                                        </span>
                                        {amtDiff > 0.01 && (
                                          <span className="text-[10px] text-amber-600">Δ {fmtCurrency(amtDiff)}</span>
                                        )}
                                        <ChevronRight className="w-3 h-3 text-blue-400" />
                                      </div>
                                    </button>
                                  );
                                });
                              })()}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Empty state when no ledger loaded yet */}
          {!matchResults && !loading && !matching && !pulling && txns.length === 0 && (
            <div className="bg-white border border-gray-200 rounded-xl p-6 text-center">
              <p className="text-sm text-gray-700">Ready to reconcile <strong>{selected}</strong>.</p>
              <p className="text-xs text-gray-500 mt-1">
                Click <strong>Pull Latest &amp; Match</strong> above — Plaid will sync the latest transactions
                for this account and auto-match against NetSuite.
              </p>
            </div>
          )}

          {/* Group match — side-by-side unmatched bank rows and
              orphan NS rows. Pick N bank + M NS; when sums align,
              "Match Group" writes the link to
              reconciliation_group_matches and stamps both sides. */}
          {matchResults && (outstandingNs.length > 0 || matchResults.some(r => r.status === 'unmatched')) && (
            <div className="bg-white border border-gray-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <p className="text-sm font-semibold text-cls-navy">Group match</p>
                  <p className="text-[11px] text-gray-500">
                    Pick N bank rows on the left + M NS rows on the right. When the sums agree, Match Group posts the link on both sides.
                  </p>
                </div>
                <div className="flex items-center gap-3 text-xs">
                  <span className="text-gray-500">Bank selected:</span>
                  <span className="font-semibold">{fmtCurrency(groupBankSum)}</span>
                  <span className="text-gray-400">↔</span>
                  <span className="text-gray-500">NS selected:</span>
                  <span className="font-semibold">{fmtCurrency(groupNsSum)}</span>
                  {(groupBankSel.size > 0 || groupNsSel.size > 0) && (
                    <span className={`px-2 py-0.5 rounded font-medium ${
                      Math.abs(groupDiff) < 0.01 ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'
                    }`}>
                      {Math.abs(groupDiff) < 0.01 ? 'Balanced ✓' : `diff ${fmtCurrency(Math.abs(groupDiff))}`}
                    </span>
                  )}
                  <button
                    onClick={runGroupMatch}
                    disabled={!groupReady || groupMatching}
                    className="px-3 py-1.5 bg-cls-navy text-white rounded-lg text-xs font-semibold hover:bg-cls-navy/90 disabled:bg-gray-300 flex items-center gap-1"
                  >
                    {groupMatching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />}
                    Match Group
                  </button>
                  {(groupBankSel.size > 0 || groupNsSel.size > 0) && (
                    <button
                      onClick={() => { setGroupBankSel(new Set()); setGroupNsSel(new Set()); }}
                      className="text-[11px] text-gray-500 hover:text-cls-navy"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {/* Unmatched bank rows */}
                <div className="border border-red-200 rounded-lg overflow-hidden">
                  <div className="bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 border-b border-red-200">
                    Bank rows with no NS match · {matchResults.filter(isUnmatched).length}
                  </div>
                  <div className="max-h-[360px] overflow-y-auto">
                    <table className="w-full text-xs">
                      <tbody className="divide-y divide-red-100">
                        {matchResults.filter(isUnmatched).length === 0 && (
                          <tr><td className="px-3 py-4 text-center text-gray-400">No unmatched bank rows</td></tr>
                        )}
                        {matchResults.filter(isUnmatched).map(r => {
                          const isSel = groupBankSel.has(r.txn_index);
                          return (
                            <tr key={r.txn_index} className={`hover:bg-red-50/60 ${isSel ? 'bg-blue-50' : ''}`}>
                              <td className="px-2 py-1.5 w-6">
                                <input
                                  type="checkbox"
                                  checked={isSel}
                                  onChange={() => toggleBankSel(r.txn_index)}
                                  className="rounded"
                                />
                              </td>
                              <td className="px-2 py-1.5 text-gray-500 whitespace-nowrap">{r.transaction.date}</td>
                              <td className="px-2 py-1.5 text-gray-700 truncate max-w-[220px]" title={r.transaction.description}>
                                {r.transaction.source_format && (
                                  <span className={`text-[9px] uppercase font-semibold mr-1 px-1 py-0.5 rounded ${
                                    r.transaction.source_format === 'plaid' ? 'bg-cls-navy/10 text-cls-navy' : 'bg-blue-100 text-blue-700'
                                  }`}>{r.transaction.source_format}</span>
                                )}
                                {r.transaction.description}
                              </td>
                              <td className={`px-2 py-1.5 text-right font-medium whitespace-nowrap ${r.transaction.amount < 0 ? 'text-red-600' : 'text-green-600'}`}>
                                {r.transaction.amount < 0 ? '-' : ''}{fmtCurrency(r.transaction.amount)}
                              </td>
                              <td className="px-1 py-1.5 w-6 text-center">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    if (!selected) return;
                                    const fitid = r.transaction.fitid;
                                    if (!fitid) {
                                      alert('This row has no fitid — cannot dismiss. Try a Plaid-sourced row.');
                                      return;
                                    }
                                    if (!confirm('Dismiss this bank row from the unmatched list?')) return;
                                    // Fire-and-forget; reload after to refresh the view.
                                    // Inline async without await so the React render
                                    // queue stays clean and we don't await a stale
                                    // loadLedger closure.
                                    fetch('/api/reconciliation/skip-bank-row', {
                                      method: 'POST',
                                      headers: { 'Content-Type': 'application/json' },
                                      body: JSON.stringify({
                                        bank_account: selected,
                                        fitid,
                                        reason: 'dismissed from group-match panel',
                                      }),
                                    })
                                      .then(res => res.json())
                                      .then(j => {
                                        // eslint-disable-next-line no-console
                                        console.log('[dismiss] response:', j);
                                        if (j.success) {
                                          // Optimistic local update so the row disappears
                                          // instantly without reloading the page. The DB
                                          // is already updated (status='skip') so the next
                                          // page load won't show it either.
                                          const dismissedIdx = r.txn_index;
                                          setMatchResults(prev =>
                                            prev ? prev.filter(x => x.txn_index !== dismissedIdx) : prev
                                          );
                                          setTxns(prev => prev.filter((_, i) => i !== dismissedIdx));
                                          // Clear it from the group-match selection if it
                                          // was selected before being dismissed.
                                          setGroupBankSel(prev => {
                                            const next = new Set(prev);
                                            next.delete(dismissedIdx);
                                            return next;
                                          });
                                        } else {
                                          alert('Dismiss failed: ' + (j.error || 'unknown'));
                                        }
                                      })
                                      .catch(err => {
                                        // eslint-disable-next-line no-console
                                        console.error('[dismiss] error:', err);
                                        alert('Dismiss failed: ' + (err instanceof Error ? err.message : 'network error'));
                                      });
                                  }}
                                  title="Dismiss — hide this bank row (duplicate, already handled, etc.)"
                                  className="text-gray-400 hover:text-red-600 text-base leading-none px-1"
                                >
                                  ×
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
                {/* NS rows with no bank match */}
                <div className="border border-amber-200 rounded-lg overflow-hidden">
                  <div className="bg-amber-50 px-3 py-1.5 text-xs text-amber-700 border-b border-amber-200 flex items-center justify-between flex-wrap gap-2">
                    <span className="font-semibold">
                      NS rows with no bank match · {(() => {
                        const visibleCount = outstandingNs.filter(ns => {
                          if (hidePreBaselineNs && baseline?.as_of_date && ns.trandate && ns.trandate < baseline.as_of_date) return false;
                          if (hideClearedNs && ns.cleared === 'Yes') return false;
                          // Statement scope — when an active statement is set,
                          // hide NS rows outside its [period_start, period_end]
                          // window so the working view stays clean.
                          if (activeStatement && ns.trandate) {
                            if (ns.trandate > activeStatement.period_end) return false;
                            if (activeStatement.period_start && ns.trandate < activeStatement.period_start) return false;
                          }
                          return true;
                        }).length;
                        return visibleCount;
                      })()}
                      {activeStatement && (
                        <span className="ml-2 text-[10px] bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded font-normal">
                          in statement window
                        </span>
                      )}
                    </span>
                    <div className="flex items-center gap-3 text-[10px] font-normal">
                      <label className="flex items-center gap-1 cursor-pointer" title="Hide NS rows dated before the baseline — they're out of scope.">
                        <input type="checkbox" checked={hidePreBaselineNs} onChange={e => setHidePreBaselineNs(e.target.checked)} className="rounded" />
                        Hide pre-baseline
                      </label>
                      <label className="flex items-center gap-1 cursor-pointer" title="Hide NS rows already cleared against some other bank row.">
                        <input type="checkbox" checked={hideClearedNs} onChange={e => setHideClearedNs(e.target.checked)} className="rounded" />
                        Hide cleared
                      </label>
                      {skippedRows.length > 0 && (
                        <button onClick={() => setShowSkipped(v => !v)} className="text-amber-700 hover:text-amber-900 underline">
                          {skippedRows.length} skipped — {showSkipped ? 'hide' : 'view'}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="max-h-[360px] overflow-y-auto">
                    <table className="w-full text-xs">
                      <tbody className="divide-y divide-amber-100">
                        {(() => {
                          const visible = outstandingNs.filter(ns => {
                            if (hidePreBaselineNs && baseline?.as_of_date && ns.trandate && ns.trandate < baseline.as_of_date) return false;
                            if (hideClearedNs && ns.cleared === 'Yes') return false;
                            // Same statement-window clamp as the count above.
                            if (activeStatement && ns.trandate) {
                              if (ns.trandate > activeStatement.period_end) return false;
                              if (activeStatement.period_start && ns.trandate < activeStatement.period_start) return false;
                            }
                            return true;
                          });
                          if (visible.length === 0) {
                            return <tr><td className="px-3 py-4 text-center text-gray-400">No orphan NS rows in this filter</td></tr>;
                          }
                          return visible.map(ns => {
                            const isSel = groupNsSel.has(ns.id);
                            const isPre = baseline?.as_of_date && ns.trandate && ns.trandate < baseline.as_of_date;
                            return (
                              <tr key={ns.id} className={`hover:bg-amber-50/60 ${isSel ? 'bg-blue-50' : ''}`}>
                                <td className="px-2 py-1.5 w-6">
                                  <input
                                    type="checkbox"
                                    checked={isSel}
                                    onChange={() => toggleNsSel(ns.id)}
                                    className="rounded"
                                  />
                                </td>
                                <td className="px-2 py-1.5 text-gray-500 whitespace-nowrap">
                                  {ns.trandate}
                                  {isPre && <span className="ml-1 text-[9px] bg-gray-200 text-gray-600 px-1 rounded">PRE</span>}
                                  {ns.cleared === 'Yes' && <span className="ml-1 text-[9px] bg-emerald-100 text-emerald-700 px-1 rounded">CLR</span>}
                                </td>
                                <td className="px-2 py-1.5 text-blue-600 font-medium whitespace-nowrap">{ns.document_number || '—'}</td>
                                <td className="px-2 py-1.5 text-gray-700 whitespace-nowrap">{ns.transaction_type}</td>
                                <td className={`px-2 py-1.5 text-right font-medium whitespace-nowrap ${ns.amount < 0 ? 'text-red-600' : 'text-green-600'}`}>
                                  {fmtCurrency(ns.amount)}
                                </td>
                                <td className="px-1 py-1.5 w-6">
                                  <button
                                    onClick={() => skipNsRow(ns, isPre ? 'Pre-baseline' : undefined)}
                                    title="Skip — hide this NS row from the orphan list. Undo from the Skipped panel."
                                    className="p-0.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded"
                                  >
                                    <XCircle className="w-3 h-3" />
                                  </button>
                                </td>
                              </tr>
                            );
                          });
                        })()}
                      </tbody>
                    </table>
                  </div>
                  {showSkipped && skippedRows.length > 0 && (
                    <div className="bg-gray-50 border-t border-amber-200 max-h-[200px] overflow-y-auto">
                      <p className="px-3 py-1.5 text-[10px] uppercase font-semibold text-gray-500">Skipped NS rows · audit trail</p>
                      <table className="w-full text-xs">
                        <tbody className="divide-y divide-gray-200">
                          {skippedRows.map(s => (
                            <tr key={s.id} className="hover:bg-white">
                              <td className="px-2 py-1.5 text-gray-500 whitespace-nowrap">{s.ns_trandate || '—'}</td>
                              <td className="px-2 py-1.5 text-blue-600 whitespace-nowrap">{s.ns_document_number || '—'}</td>
                              <td className="px-2 py-1.5 text-gray-600 whitespace-nowrap">{s.ns_type || ''}</td>
                              <td className={`px-2 py-1.5 text-right whitespace-nowrap ${Number(s.ns_amount) < 0 ? 'text-red-600' : 'text-green-600'}`}>
                                {s.ns_amount ? fmtCurrency(Number(s.ns_amount)) : '—'}
                              </td>
                              <td className="px-2 py-1.5 text-[10px] text-gray-400 italic truncate max-w-[140px]" title={s.reason || ''}>
                                {s.reason || '—'} · {new Date(s.skipped_at).toLocaleDateString()}
                              </td>
                              <td className="px-1 py-1.5 w-14">
                                <button
                                  onClick={() => unskipNs(s.ns_internal_id)}
                                  title="Undo skip — brings this NS row back into the orphan list."
                                  className="text-[10px] text-blue-600 hover:text-blue-800 underline"
                                >
                                  Undo
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Transactions loaded but no match yet — explicit CTA so the
              user isn't staring at a gap between tie-out and setup. */}
          {txns.length > 0 && !matchResults && !matching && (
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 flex items-center justify-between flex-wrap gap-3">
              <div className="text-sm text-blue-900">
                <strong>{txns.length}</strong> transactions loaded from the ledger.
                Run match to compare against NetSuite.
              </div>
              <button
                onClick={() => runMatch()}
                disabled={matching}
                className="px-3 py-1.5 bg-cls-navy text-white rounded-lg text-xs font-semibold hover:bg-cls-navy/90 disabled:opacity-50 flex items-center gap-1.5"
              >
                {matching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle className="w-3.5 h-3.5" />}
                Run match
              </button>
            </div>
          )}

          {/* Reconciliation history — every past reconcile on this
              account, with the latest's "reconciled through X" badge
              prominent in the panel header. Always renders so the
              user has a permanent audit trail visible. */}
          <ReconciliationHistoryPanel
            bankAccount={selected}
            refreshKey={activeStatement?.id || lastReconciledStmt?.id || 0}
            onView={s => {
              setActiveStatement(s);
              setShowStatement(true);
            }}
            onReopen={() => {
              if (selected) loadActiveStatement(selected);
            }}
          />

          {/* Setup drawer — Plaid Connect, Ledger Audit, danger zone */}
          <div className="bg-white border border-gray-200 rounded-xl">
            <button
              type="button"
              onClick={() => setShowSetup(v => !v)}
              className="w-full px-4 py-2.5 flex items-center justify-between hover:bg-gray-50"
            >
              <div className="flex items-center gap-2">
                {showSetup ? <ChevronDown className="w-4 h-4 text-gray-500" /> : <ChevronRight className="w-4 h-4 text-gray-500" />}
                <span className="text-sm font-semibold text-gray-700">Setup &amp; Tools</span>
                <span className="text-[11px] text-gray-500">· Connected banks, audit, reset</span>
              </div>
            </button>
            {showSetup && (
              <div className="border-t border-gray-200 p-4 space-y-3">
                <PlaidHealthPanel />
                <PlaidConnectPanel
                  knownBankAccounts={knownAccounts}
                  onSynced={() => { setIssuesRefreshKey(k => k + 1); loadAccounts(); }}
                />
                <LedgerAuditPanel
                  account={selected}
                  refreshKey={issuesRefreshKey}
                  onPurged={() => {
                    setIssuesRefreshKey(k => k + 1);
                    if (txns.length > 0) loadLedger();
                  }}
                />
                <DangerZone
                  account={selected}
                  onReset={() => {
                    setIssuesRefreshKey(k => k + 1);
                    setTxns([]); setMatchResults(null); setMatchSummary(null);
                  }}
                />
              </div>
            )}
          </div>
        </>
      ) : (
        <BankReconHome
          knownBankAccounts={knownAccounts}
          refreshKey={issuesRefreshKey}
          onChanged={() => { setIssuesRefreshKey(k => k + 1); loadAccounts(); }}
          onOpen={(acc) => setSelected(acc)}
        />
      )}

      <ReconRulesModal open={showRules} onClose={() => setShowRules(false)} bankAccount={selected || null} />
      <FindDuplicatesModal
        open={showDupes}
        onClose={() => setShowDupes(false)}
        bankAccount={selected || null}
        onDismissed={() => { if (selected) loadLedger(); }}
      />
      <ReconcileStatementModal
        open={showStatement}
        onClose={() => setShowStatement(false)}
        bankAccount={selected || null}
        activeStatement={activeStatement}
        // Diff = bank ending balance − statement target ending. Goes
        // toward zero as the user matches rows. Live Plaid balance
        // makes this real-time without re-querying NS.
        currentDiff={
          activeStatement && plaidBalance !== null
            ? Math.round((plaidBalance - activeStatement.ending_balance) * 100) / 100
            : null
        }
        onCreated={s => { setActiveStatement(s); if (selected) loadLedger(); }}
        onReconciled={() => {
          setActiveStatement(null);
          if (selected) {
            loadBaseline(selected);
            loadLedger();
          }
        }}
      />

      {editTxn && (
        <EditNsRecordModal
          open={true}
          onClose={() => setEditTxn(null)}
          onSaved={() => { setEditTxn(null); if (txns.length > 0) setTimeout(() => runMatch(), 300); }}
          ns_id={editTxn.ns_id}
          ns_type={editTxn.ns_type}
          ns_tranid={editTxn.ns_tranid}
        />
      )}

      <CreateNsRecordModal
        open={createTxn !== null}
        onClose={() => {
          setCreateTxn(null); setCreatePrefill(null);
          if (txns.length > 0) setTimeout(() => runMatch(), 300);
        }}
        txn={createTxn}
        bankAccountName={selected}
        prefill={createPrefill}
        onSuccess={() => { /* don't auto-close so Save-as-rule can render */ }}
      />

      {/* Floating chat agent — bottom-right of the viewport. Only
          shows when an account is selected so the conversation has
          real context to operate on. */}
      <ReconAgentChat account={selected || null} />
    </div>
  );
}

// ─── Danger zone inline component ───────────────────────────

function DangerZone({ account, onReset }: { account: string; onReset: () => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const hardReset = async () => {
    const typed = prompt(
      `HARD RESET "${account}":\n\n` +
      'Deletes every bank_statement_transactions row on this account AND resets the Plaid cursor on every Item feeding it. NetSuite untouched.\n\n' +
      'Type RESET to confirm:'
    );
    if (typed !== 'RESET') return;
    setBusy(true); setErr(null); setMsg(null);
    try {
      const res = await fetch('/api/reconciliation/hard-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bank_account: account, confirm: 'RESET' }),
      });
      const json = await res.json();
      if (!json.success) { setErr(json.error || 'Reset failed'); return; }
      setMsg(`Reset done: ${json.ledger_rows_deleted} rows deleted, ${json.plaid_cursors_reset} cursor(s) reset.`);
      onReset();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Reset failed');
    } finally {
      setBusy(false);
    }
  };

  const resetAll = async () => {
    const typed = prompt(
      'RESET EVERYTHING:\n\n' +
      'Deletes the entire bank ledger across ALL accounts and resets every Plaid cursor. Preserves NetSuite, baselines, rules, Plaid credentials.\n\n' +
      'Type RESET EVERYTHING to confirm:'
    );
    if (typed !== 'RESET EVERYTHING') return;
    setBusy(true); setErr(null); setMsg(null);
    try {
      const res = await fetch('/api/reconciliation/reset-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: 'RESET EVERYTHING' }),
      });
      const json = await res.json();
      if (!json.success) { setErr(json.error || 'Reset failed'); return; }
      setMsg(`Reset done: ${json.ledger_rows_deleted} rows, ${json.plaid_cursors_reset} cursors, ${json.group_matches_cleared} groups.`);
      onReset();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Reset failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="border border-red-200 bg-red-50/40 rounded-lg p-3 space-y-2">
      <div className="flex items-center gap-2 text-sm font-semibold text-red-700">
        <AlertTriangle className="w-4 h-4" />
        Danger zone
      </div>
      {err && <div className="text-xs text-red-700 bg-red-100 px-2 py-1 rounded">{err}</div>}
      {msg && <div className="text-xs text-emerald-700 bg-emerald-100 px-2 py-1 rounded">{msg}</div>}
      <div className="flex gap-2 flex-wrap">
        <button
          onClick={hardReset}
          disabled={busy || !account}
          className="px-3 py-1.5 bg-white border border-red-300 text-red-700 rounded-lg text-xs font-medium hover:bg-red-50 disabled:opacity-50 flex items-center gap-1"
        >
          {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
          Hard reset this account
        </button>
        <button
          onClick={resetAll}
          disabled={busy}
          className="px-3 py-1.5 bg-red-600 text-white rounded-lg text-xs font-bold hover:bg-red-700 disabled:opacity-50 flex items-center gap-1"
        >
          {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <AlertTriangle className="w-3 h-3" />}
          ☢️ Reset EVERYTHING
        </button>
      </div>
      <p className="text-[11px] text-red-700/70">
        Hard reset = this account only. Reset everything = all accounts. Both only affect the bank ledger — NetSuite is untouched.
      </p>
    </div>
  );
}
