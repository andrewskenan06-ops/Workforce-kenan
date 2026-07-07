'use client';

// Classic reconcile page — side-by-side Bank vs NetSuite.
//
// Layout: one row per "pair". Left half = bank txn (or "—" if NS-only).
// Right half = NS entry (or "—" if bank-only). Single checkbox per row
// drives the cleared state.
//
// AI Auto-match runs the existing /match engine on the bank rows and
// persists pairings via /commit-matches. After the run, pairs that
// were bank_only / ns_only collapse into matched rows.
//
// "Easier to reconcile" principles:
//   • Amount is the loudest column — leftmost after the checkbox,
//     coloured red/green, large font.
//   • Source counts in the header so the user can see "did we pull
//     everything from both sides?".
//   • Pairing counts (matched / bank-only / ns-only) so they know
//     where the work is.
//   • One filter bar for the common slices instead of section tabs.
import { useState, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import {
  Loader2, CheckCircle, AlertTriangle, Save, Sparkles, ArrowLeft,
  Search, AlertCircle,
} from 'lucide-react';

interface BankRow {
  id: number;
  fitid: string | null;
  date: string;
  amount: number;
  description: string;
  reference: string;
  source_format: string;
  status: string;
  matched_ns_id: string | null;
}

interface NsRow {
  id: number;
  ns_internal_id: string;
  date: string;
  type: string;
  document_number: string;
  amount: number;
  cleared_ns: boolean;
  reconciled_ns: boolean;
}

type MatchStatus = 'matched' | 'bank_only' | 'ns_only';

interface Pair {
  key: string;
  bank: BankRow | null;
  ns: NsRow | null;
  match_status: MatchStatus;
}

interface Totals {
  deposits_count: number;
  deposits_total: number;
  checks_count: number;
  checks_total: number;
  matched_count: number;
  bank_only_count: number;
  ns_only_count: number;
  cleared_total: number;
  last_reconciled_balance: number;
  ending_balance: number | null;
  difference: number | null;
}

interface ClassicResponse {
  success: boolean;
  account: string;
  from: string;
  to: string;
  statement: { id: number; period_start: string | null; period_end: string; ending_balance: number; status: string } | null;
  baseline: { as_of_date: string; statement_balance: number } | null;
  bank_sources: { plaid: number; statement_pdf: number; total: number };
  ns_source: { rows: number; raw_rows: number; duplicates_removed: number };
  pairs: Pair[];
  totals: Totals;
}

type FilterMode = 'all' | 'matched' | 'bank_only' | 'ns_only' | 'uncleared';

function fmtCurrency(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
}

export default function ClassicReconcilePage() {
  interface AccountRow { account: string }
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [account, setAccount] = useState<string>('');
  const [from, setFrom] = useState<string>(daysAgo(30));
  const [to, setTo] = useState<string>(today());
  const [data, setData] = useState<ClassicResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [matching, setMatching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  // Per-NS-entry pending cleared changes (override server state until Save).
  const [overrides, setOverrides] = useState<Map<string, boolean>>(new Map());

  // Editable ending balance — auto-fills from active statement.
  const [endingBalanceInput, setEndingBalanceInput] = useState<string>('');

  // Filter + search
  const [filter, setFilter] = useState<FilterMode>('all');
  const [search, setSearch] = useState('');

  // ── Load accounts list ──
  useEffect(() => {
    fetch('/api/reconciliation/match')
      .then(r => r.json())
      .then(j => {
        if (Array.isArray(j.accounts)) setAccounts(j.accounts);
        if (!account && j.accounts?.length) setAccount(j.accounts[0].account);
      })
      .catch(() => { /* ignore */ });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Load pairs when account/period changes ──
  const loadEntries = useCallback(async () => {
    if (!account || !from || !to) return;
    setLoading(true);
    setError(null);
    setOverrides(new Map());
    try {
      const qs = new URLSearchParams({ account, from, to });
      const res = await fetch(`/api/reconciliation/classic-entries?${qs.toString()}`);
      const j = await res.json();
      if (!j.success) {
        setError(j.error || 'Load failed');
        setData(null);
      } else {
        setData(j);
        if (j.statement?.ending_balance != null) {
          setEndingBalanceInput(String(j.statement.ending_balance));
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Load failed');
    } finally {
      setLoading(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account, from, to]);

  useEffect(() => { loadEntries(); }, [loadEntries]);

  // ── Effective per-pair cleared state ──
  // A pair is cleared when:
  //   • match_status='matched' AND (no override OR override=true), OR
  //   • NS-side cleared_ns is true AND no override clears it, OR
  //   • user explicitly checked it (override=true)
  const isCleared = useCallback((p: Pair): boolean => {
    const nsId = p.ns?.ns_internal_id;
    if (nsId && overrides.has(nsId)) return overrides.get(nsId)!;
    if (p.match_status === 'matched') return true;
    if (p.ns?.cleared_ns) return true;
    return false;
  }, [overrides]);

  // ── Filtering + search ──
  const visiblePairs = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.pairs.filter(p => {
      if (filter === 'matched' && p.match_status !== 'matched') return false;
      if (filter === 'bank_only' && p.match_status !== 'bank_only') return false;
      if (filter === 'ns_only' && p.match_status !== 'ns_only') return false;
      if (filter === 'uncleared' && isCleared(p)) return false;
      if (q) {
        const hay = [
          p.bank?.description, p.bank?.reference,
          p.ns?.type, p.ns?.document_number,
          String(p.bank?.amount ?? ''), String(p.ns?.amount ?? ''),
        ].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data, filter, search, isCleared]);

  // ── Live totals respecting overrides ──
  const liveTotals = useMemo(() => {
    if (!data) return null;
    let clearedTotal = 0;
    for (const p of data.pairs) {
      if (isCleared(p) && p.ns) clearedTotal += p.ns.amount;
    }
    const round = (n: number) => Math.round(n * 100) / 100;
    const endingBalanceNum = endingBalanceInput
      ? Number(endingBalanceInput)
      : data.totals.ending_balance;
    const baselineNum = data.totals.last_reconciled_balance;
    const difference = endingBalanceNum !== null && Number.isFinite(endingBalanceNum)
      ? round(endingBalanceNum - (baselineNum + clearedTotal))
      : null;
    return {
      cleared_total: round(clearedTotal),
      ending_balance: endingBalanceNum,
      last_reconciled_balance: baselineNum,
      difference,
    };
  }, [data, isCleared, endingBalanceInput]);

  const inBalance = liveTotals?.difference !== null && liveTotals?.difference !== undefined
    && Math.abs(liveTotals.difference) < 0.005;

  // ── Toggle a single pair ──
  const toggle = (p: Pair) => {
    if (!p.ns) return; // bank-only pairs can't be cleared until NS exists
    const current = isCleared(p);
    setOverrides(prev => {
      const next = new Map(prev);
      next.set(p.ns!.ns_internal_id, !current);
      return next;
    });
  };

  // ── Bulk actions ──
  const markAllVisible = () => {
    setOverrides(prev => {
      const next = new Map(prev);
      for (const p of visiblePairs) if (p.ns) next.set(p.ns.ns_internal_id, true);
      return next;
    });
  };
  const unmarkAllVisible = () => {
    setOverrides(prev => {
      const next = new Map(prev);
      for (const p of visiblePairs) if (p.ns) next.set(p.ns.ns_internal_id, false);
      return next;
    });
  };

  // ── AI Auto-match ──
  // Mirrors the modern page flow: send bank rows to /match, commit
  // resulting pairings to bank_statement_transactions, then reload.
  const aiAutoMatch = async () => {
    if (!data || !account) return;
    const bankTxns = data.pairs
      .map(p => p.bank)
      .filter((b): b is BankRow => b !== null)
      .map(b => ({
        date: b.date,
        amount: b.amount,
        description: b.description,
        reference: b.reference,
        type: '',
        balance: null,
        fitid: b.fitid || undefined,
      }));
    if (bankTxns.length === 0) {
      setMsg('No bank rows to match against.');
      return;
    }
    setMatching(true);
    setError(null);
    setMsg(null);
    try {
      const dates = bankTxns.map(t => t.date).sort();
      const res = await fetch('/api/reconciliation/match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transactions: bankTxns,
          account,
          date_from: dates[0],
          date_to: dates[dates.length - 1],
          date_tolerance: 3,
          live: true,
        }),
      });
      const j = await res.json();
      if (!j.success) {
        setError(j.error || 'Match failed');
        return;
      }
      // Commit matches so they stick on the bank rows.
      interface MatchResult {
        transaction: { fitid?: string };
        status: string;
        ns_match: { netsuite_internal_id?: string; id?: number; transaction_type?: string } | null;
      }
      const matchesToCommit: Array<{ fitid?: string; bank_account: string; ns_internal_id: string; ns_type?: string }> = [];
      const unmatches: Array<{ fitid?: string; bank_account: string }> = [];
      for (const r of (j.results || []) as MatchResult[]) {
        if (!r.transaction.fitid) continue;
        const base = { fitid: r.transaction.fitid, bank_account: account };
        if (r.ns_match && r.status === 'matched') {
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
        await fetch('/api/reconciliation/commit-matches', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ matches: matchesToCommit, unmatches }),
        }).catch(() => { /* non-fatal */ });
      }
      setMsg(`AI matched ${matchesToCommit.length} pair${matchesToCommit.length === 1 ? '' : 's'}.`);
      await loadEntries();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'AI match failed');
    } finally {
      setMatching(false);
    }
  };

  // ── Save cleared state ──
  const save = async () => {
    if (!data || overrides.size === 0) {
      setMsg('Nothing to save.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const cleared: string[] = [];
      const uncleared: string[] = [];
      const nsById = new Map<string, NsRow>();
      for (const p of data.pairs) if (p.ns) nsById.set(p.ns.ns_internal_id, p.ns);
      for (const [nsId, want] of overrides) {
        const n = nsById.get(nsId);
        if (!n) continue;
        // Persist only if the override actually differs from server.
        const serverCleared = n.cleared_ns;
        if (want === serverCleared) continue;
        if (want) cleared.push(nsId);
        else uncleared.push(nsId);
      }
      if (cleared.length === 0 && uncleared.length === 0) {
        setMsg('No net changes to save.');
        setSaving(false);
        return;
      }
      const res = await fetch('/api/reconciliation/classic-clear', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          account,
          cleared_ns_ids: cleared,
          uncleared_ns_ids: uncleared,
          statement_id: data.statement?.id,
        }),
      });
      const j = await res.json();
      if (!j.success) {
        setError(j.error || 'Save failed');
        return;
      }
      setMsg(`Saved: ${j.cleared} cleared, ${j.uncleared} uncleared.`);
      await loadEntries();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  // ── Source health pill ──
  function SourcePill({ ok, label }: { ok: boolean; label: string }) {
    return (
      <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] ${
        ok ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'
      }`}>
        {ok ? <CheckCircle className="w-2.5 h-2.5" /> : <AlertCircle className="w-2.5 h-2.5" />}
        {label}
      </span>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Top bar — mode toggle */}
      <div className="bg-white border-b border-gray-200 px-4 py-2 flex items-center gap-3 sticky top-0 z-20">
        <Link href="/command-center/bank-reconciliation"
              className="text-xs text-gray-600 hover:text-cls-navy inline-flex items-center gap-1">
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Modern
        </Link>
        <div className="flex-1" />
        <div className="inline-flex rounded-lg border border-gray-300 overflow-hidden text-xs">
          <Link href="/command-center/bank-reconciliation"
                className="px-3 py-1.5 hover:bg-gray-50 text-gray-700">Modern</Link>
          <span className="px-3 py-1.5 bg-cls-navy text-white font-semibold">Classic</span>
        </div>
      </div>

      <div className="px-4 py-4">
        <h1 className="text-xl font-bold text-cls-navy mb-3">Reconcile Bank Statement</h1>

        {/* Header form + summary */}
        <div className="bg-white border border-gray-200 rounded-lg p-4 mb-3 grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-4">
          <div className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="text-xs font-medium text-gray-600">Account *</label>
                <select
                  value={account}
                  onChange={e => setAccount(e.target.value)}
                  className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                >
                  <option value="">— pick an account —</option>
                  {accounts.map(a => <option key={a.account} value={a.account}>{a.account}</option>)}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-gray-600">Start Date</label>
                <input
                  type="date"
                  value={from}
                  onChange={e => setFrom(e.target.value)}
                  className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-gray-600">Statement Date *</label>
                <input
                  type="date"
                  value={to}
                  onChange={e => setTo(e.target.value)}
                  className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div>
              <label className="text-xs font-medium text-gray-600">Ending Statement Balance *</label>
              <input
                type="number"
                step="0.01"
                value={endingBalanceInput}
                onChange={e => setEndingBalanceInput(e.target.value)}
                placeholder="e.g. 75295.03"
                className="mt-1 w-full md:w-64 border border-gray-300 rounded-lg px-3 py-2 text-sm"
              />
              {data?.statement && (
                <p className="text-[11px] text-gray-500 mt-1">
                  Auto-filled from open statement #{data.statement.id} (period ending {data.statement.period_end}).
                </p>
              )}
            </div>

            {/* Source + pairing health */}
            {data && (
              <div className="text-[11px] text-gray-700 space-y-1 pt-2 border-t border-gray-100">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-gray-500">Sources:</span>
                  <SourcePill ok={data.bank_sources.total > 0}
                    label={`Bank ${data.bank_sources.total} (Plaid ${data.bank_sources.plaid} · PDF ${data.bank_sources.statement_pdf})`} />
                  <SourcePill ok={data.ns_source.rows > 0}
                    label={`NS ${data.ns_source.rows}${data.ns_source.duplicates_removed > 0 ? ` (${data.ns_source.duplicates_removed} dupes hidden)` : ''}`} />
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-gray-500">Pairing:</span>
                  <span className="bg-emerald-50 text-emerald-700 px-1.5 py-0.5 rounded">
                    {data.totals.matched_count} matched
                  </span>
                  <span className="bg-amber-50 text-amber-700 px-1.5 py-0.5 rounded">
                    {data.totals.bank_only_count} bank only
                  </span>
                  <span className="bg-blue-50 text-blue-700 px-1.5 py-0.5 rounded">
                    {data.totals.ns_only_count} NS only
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className="bg-gray-50 border border-gray-200 rounded-lg p-3 space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-gray-600">Last Reconciled Balance</span>
              <span className="font-semibold">{fmtCurrency(liveTotals?.last_reconciled_balance ?? null)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-600">Reconciled This Statement</span>
              <span className="font-semibold">{fmtCurrency(liveTotals?.cleared_total ?? null)}</span>
            </div>
            <div className="border-t border-gray-300 pt-2 flex justify-between items-center">
              <span className="text-gray-700 font-medium">Difference</span>
              <span className={`text-lg font-bold ${inBalance ? 'text-emerald-600' : 'text-amber-700'}`}>
                {fmtCurrency(liveTotals?.difference ?? null)}
              </span>
            </div>
            {liveTotals?.difference !== null && liveTotals?.difference !== undefined && (
              <div className={`text-xs rounded px-2 py-1 inline-flex items-center gap-1 ${inBalance ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}>
                {inBalance ? <CheckCircle className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
                {inBalance ? 'In balance — safe to save' : 'Out of balance'}
              </div>
            )}
            {data?.baseline ? (
              <p className="text-[11px] text-gray-500 pt-1">Baseline as of {data.baseline.as_of_date}.</p>
            ) : (
              <p className="text-[11px] text-red-600 pt-1">⚠ No baseline set — last-reconciled defaulted to $0. Set one from Modern view to make the math right.</p>
            )}
          </div>
        </div>

        {/* Action bar */}
        <div className="bg-white border border-gray-200 rounded-lg p-2 mb-3 flex items-center gap-2 flex-wrap text-xs">
          <button
            onClick={aiAutoMatch}
            disabled={matching || loading || !data}
            className="bg-cls-navy text-white font-semibold px-3 py-1.5 rounded inline-flex items-center gap-1.5 hover:brightness-110 disabled:opacity-50"
            title="Run the matcher on bank rows + persist pairings"
          >
            {matching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            AI Auto-match
          </button>
          <div className="w-px h-5 bg-gray-300" />
          <button onClick={markAllVisible} disabled={!data} className="px-2 py-1 border border-gray-300 rounded hover:bg-gray-50 disabled:opacity-50">Mark all visible</button>
          <button onClick={unmarkAllVisible} disabled={!data} className="px-2 py-1 border border-gray-300 rounded hover:bg-gray-50 disabled:opacity-50">Unmark all visible</button>

          <div className="w-px h-5 bg-gray-300" />

          {/* Filter pills */}
          {(['all', 'matched', 'bank_only', 'ns_only', 'uncleared'] as FilterMode[]).map(m => (
            <button
              key={m}
              onClick={() => setFilter(m)}
              className={`px-2 py-1 rounded ${filter === m ? 'bg-cls-navy text-white font-semibold' : 'border border-gray-300 hover:bg-gray-50'}`}
            >
              {m === 'all' ? 'All' : m === 'matched' ? 'Matched' : m === 'bank_only' ? 'Bank only' : m === 'ns_only' ? 'NS only' : 'Uncleared'}
            </button>
          ))}

          <div className="flex-1" />

          {/* Search */}
          <div className="relative">
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search amount, desc, doc#…"
              className="border border-gray-300 rounded px-7 py-1 text-xs w-56"
            />
          </div>

          <span className="text-gray-500">
            {overrides.size > 0 && `${overrides.size} pending`}
          </span>

          <button
            onClick={save}
            disabled={saving || loading || overrides.size === 0}
            className="bg-emerald-600 text-white font-semibold px-3 py-1.5 rounded inline-flex items-center gap-1 hover:brightness-110 disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            Save
          </button>
        </div>

        {error && (
          <div className="mb-3 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg p-2">{error}</div>
        )}
        {msg && (
          <div className="mb-3 text-sm text-blue-700 bg-blue-50 border border-blue-200 rounded-lg p-2">{msg}</div>
        )}

        {/* Side-by-side table */}
        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          {/* Sticky header */}
          <div className="grid grid-cols-[40px_1fr_1fr] text-[11px] font-semibold text-gray-600 bg-gray-50 border-b border-gray-200 sticky top-0 z-10">
            <div className="px-2 py-2 text-center">Clear</div>
            <div className="px-2 py-2 border-l border-gray-200">
              <span className="text-cls-navy">BANK</span>
              <span className="ml-1 text-gray-400 font-normal">(Plaid + Statement)</span>
            </div>
            <div className="px-2 py-2 border-l border-gray-200">
              <span className="text-cls-navy">NETSUITE</span>
              <span className="ml-1 text-gray-400 font-normal">(bank_cc_transactions)</span>
            </div>
          </div>

          {/* Body */}
          <div className="max-h-[65vh] overflow-y-auto">
            {loading ? (
              <div className="p-10 text-center text-gray-500 inline-flex items-center gap-2 w-full justify-center">
                <Loader2 className="w-4 h-4 animate-spin" /> Loading…
              </div>
            ) : !data || visiblePairs.length === 0 ? (
              <div className="p-10 text-center text-gray-500 text-sm">
                {data ? 'No rows match the filter / search.' : 'Pick an account + date range to load.'}
              </div>
            ) : (
              visiblePairs.map(p => {
                const cleared = isCleared(p);
                const dirty = p.ns && overrides.has(p.ns.ns_internal_id) && overrides.get(p.ns.ns_internal_id) !== p.ns.cleared_ns;
                const rowBg = dirty ? 'bg-amber-50/70' : cleared ? 'bg-emerald-50/40' : '';
                const matchedBadge = p.match_status === 'matched';
                const bankOnly = p.match_status === 'bank_only';
                const nsOnly = p.match_status === 'ns_only';
                return (
                  <div key={p.key} className={`grid grid-cols-[40px_1fr_1fr] border-b border-gray-100 hover:bg-gray-50 ${rowBg}`}>
                    {/* Checkbox */}
                    <div className="px-2 py-2 flex items-center justify-center border-r border-gray-100">
                      <input
                        type="checkbox"
                        checked={cleared}
                        disabled={!p.ns}
                        onChange={() => toggle(p)}
                        title={p.ns ? 'Toggle cleared on the NS entry' : 'No NS entry to clear yet'}
                        className="rounded"
                      />
                    </div>

                    {/* Bank side */}
                    <div className="px-2 py-2 border-r border-gray-100 text-xs">
                      {p.bank ? (
                        <div className="flex items-start gap-2">
                          <span className={`font-bold tabular-nums whitespace-nowrap ${p.bank.amount < 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                            {p.bank.amount < 0 ? '-' : ''}{fmtCurrency(Math.abs(p.bank.amount))}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 text-gray-500">
                              <span>{p.bank.date}</span>
                              <span className={`text-[9px] px-1 rounded ${p.bank.source_format === 'plaid' ? 'bg-blue-100 text-blue-700' : 'bg-purple-100 text-purple-700'}`}>
                                {p.bank.source_format === 'plaid' ? 'Plaid' : 'PDF'}
                              </span>
                              {bankOnly && (
                                <span className="text-[9px] px-1 rounded bg-amber-100 text-amber-700">no NS match</span>
                              )}
                            </div>
                            <div className="text-gray-700 truncate" title={p.bank.description}>
                              {p.bank.description}
                            </div>
                            {p.bank.reference && (
                              <div className="text-gray-400 text-[10px]">ref {p.bank.reference}</div>
                            )}
                          </div>
                        </div>
                      ) : (
                        <span className="text-gray-300 text-[11px] italic">— no bank txn pulled —</span>
                      )}
                    </div>

                    {/* NS side */}
                    <div className="px-2 py-2 text-xs">
                      {p.ns ? (
                        <div className="flex items-start gap-2">
                          <span className={`font-bold tabular-nums whitespace-nowrap ${p.ns.amount < 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                            {p.ns.amount < 0 ? '-' : ''}{fmtCurrency(Math.abs(p.ns.amount))}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 text-gray-500">
                              <span>{p.ns.date}</span>
                              {matchedBadge && (
                                <span className="text-[9px] px-1 rounded bg-emerald-100 text-emerald-700 inline-flex items-center gap-0.5">
                                  <Sparkles className="w-2 h-2" /> matched
                                </span>
                              )}
                              {nsOnly && (
                                <span className="text-[9px] px-1 rounded bg-blue-100 text-blue-700">no bank match</span>
                              )}
                              {p.ns.reconciled_ns && (
                                <span className="text-[9px] px-1 rounded bg-gray-200 text-gray-700">NS reconciled</span>
                              )}
                            </div>
                            <div className="text-gray-700 truncate" title={`${p.ns.type} #${p.ns.document_number}`}>
                              {p.ns.type}{p.ns.document_number ? ` #${p.ns.document_number}` : ''}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <span className="text-gray-300 text-[11px] italic">— no NS entry yet —</span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Footer count */}
          {data && (
            <div className="border-t border-gray-200 px-3 py-2 text-[11px] text-gray-500 bg-gray-50">
              Showing {visiblePairs.length} of {data.pairs.length} rows
              {' · '}{data.pairs.filter(isCleared).length} cleared
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
