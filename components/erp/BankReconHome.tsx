'use client';

// BankReconHome — landing page for the bank-rec module.
//
// Design intent:
//   - Cards-first. No top banner — every piece of state lives on
//     the card it relates to. Mapping is inline. Alerts are color-
//     coded borders + status pills.
//   - Three timestamp slots per card: Last Sync · Last Matched ·
//     Last Reconciled. Each tells the user a different kind of
//     "is this account up to date".
//   - Per-card kebab menu for exclude / re-include so the user can
//     hide accounts they don't reconcile (mortgages, HELOCs, etc.)
//     without disconnecting them from Plaid.
//   - Unmapped Plaid sub-accounts render as their own cards in a
//     "Needs mapping" section at the top, with an inline NS-account
//     dropdown. No more standalone banner.

import { useState, useEffect, useCallback, useRef } from 'react';
import {
  Building2, CreditCard, Landmark, ChevronRight, Loader2, CheckCircle,
  AlertTriangle, RefreshCw, MoreVertical, EyeOff, Eye, Settings, X,
} from 'lucide-react';

interface PlaidStub {
  account_id: string;
  name: string;
  mask: string;
  type: string;
  institution: string;
  enabled: boolean;
}

interface AccountOverview {
  account: string;
  account_type: string | null;
  uncleared_count: number;
  total_count: number;
  last_matched_at: string | null;
  last_reconciled_at: string | null;
  last_plaid_sync_at: string | null;
  plaid_last_error: string | null;
  plaid_balance: number | null;
  baseline_date: string | null;
  baseline_balance: number | null;
  unmatched_bank_count: number;
  excluded: boolean;
  plaid_accounts_here: PlaidStub[];
}

interface UnmappedPlaid extends PlaidStub {
  item_id: string;
}

interface Props {
  knownBankAccounts: string[];
  onOpen: (account: string) => void;
  onChanged?: () => void;
  refreshKey?: number;
}

function fmtCurrency(n: number | null): string {
  if (n == null) return '—';
  return '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2 });
}

function fmtRelative(s: string | null): string {
  if (!s) return 'never';
  const d = new Date(s);
  if (isNaN(d.getTime())) return s;
  const diff = Date.now() - d.getTime();
  const m = Math.round(diff / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const days = Math.round(h / 24);
  if (days < 30) return `${days}d ago`;
  return d.toLocaleDateString();
}

function bucketFor(type: string | null): 'bank' | 'cc' | 'loc' | 'other' {
  const t = (type || '').toLowerCase();
  if (t.includes('credit') && t.includes('card')) return 'cc';
  if (t === 'creditcard' || t === 'credcard') return 'cc';
  if (t === 'bank') return 'bank';
  if (t.includes('line') || t.includes('mortgage') || t.includes('long term') || t.includes('long-term')) return 'loc';
  return 'other';
}

const BUCKET_LABELS: Record<'bank' | 'cc' | 'loc' | 'other', { title: string; icon: typeof Building2 }> = {
  bank: { title: 'Bank Accounts', icon: Building2 },
  cc: { title: 'Credit Cards', icon: CreditCard },
  loc: { title: 'Lines of Credit & Loans', icon: Landmark },
  other: { title: 'Other Accounts', icon: Building2 },
};

/**
 * Determine the alert tier for an account card. Drives both border
 * color and status pill. Tiers (most-severe wins):
 *   error  — Plaid sync failed (last_error set)
 *   warn   — has unmatched bank rows OR uncleared NS rows
 *   stale  — never reconciled OR last reconciled > 45 days ago
 *   clean  — recently reconciled, nothing unmatched
 */
function alertTierFor(a: AccountOverview): 'error' | 'warn' | 'stale' | 'clean' {
  if (a.plaid_last_error) return 'error';
  if (a.unmatched_bank_count > 0 || a.uncleared_count > 0) return 'warn';
  if (!a.last_reconciled_at) return 'stale';
  const daysSinceReconcile = (Date.now() - new Date(a.last_reconciled_at).getTime()) / 86_400_000;
  if (daysSinceReconcile > 45) return 'stale';
  return 'clean';
}

const TIER_STYLES: Record<'error' | 'warn' | 'stale' | 'clean' | 'excluded', { border: string; ring: string; pill: string; dot: string; label: string }> = {
  error:    { border: 'border-red-300',     ring: 'hover:ring-red-200',     pill: 'bg-red-100 text-red-700',         dot: 'bg-red-500',     label: 'Sync error' },
  warn:     { border: 'border-amber-300',   ring: 'hover:ring-amber-200',   pill: 'bg-amber-100 text-amber-700',     dot: 'bg-amber-500',   label: 'Needs attention' },
  stale:    { border: 'border-gray-300',    ring: 'hover:ring-gray-200',    pill: 'bg-gray-100 text-gray-600',       dot: 'bg-gray-400',    label: 'Stale' },
  clean:    { border: 'border-emerald-200', ring: 'hover:ring-emerald-200', pill: 'bg-emerald-100 text-emerald-700', dot: 'bg-emerald-500', label: 'Clean' },
  excluded: { border: 'border-gray-200',    ring: 'hover:ring-gray-200',    pill: 'bg-gray-100 text-gray-500',       dot: 'bg-gray-300',    label: 'Excluded' },
};

export default function BankReconHome({ knownBankAccounts, onOpen, onChanged, refreshKey }: Props) {
  const [accounts, setAccounts] = useState<AccountOverview[]>([]);
  const [unmapped, setUnmapped] = useState<UnmappedPlaid[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showExcluded, setShowExcluded] = useState(false);
  // Mapping configuration is hidden behind a Settings button so the
  // home page stays clean. The unmapped count surfaces as a badge on
  // the button itself; clicking opens the modal with the mapping UI.
  const [showSettings, setShowSettings] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const res = await fetch('/api/reconciliation/accounts-overview');
      const json = await res.json();
      if (!json.success) {
        setError(json.error || 'Failed to load accounts');
        return;
      }
      setAccounts(json.accounts || []);
      setUnmapped(json.unmapped_plaid || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load accounts');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load, refreshKey]);

  const setMapping = async (accountId: string, label: string | null) => {
    await fetch('/api/bank-feeds/plaid/items', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account_id: accountId, bank_account_label: label }),
    });
    load();
    onChanged?.();
  };

  const setEnabled = async (accountId: string, enabled: boolean) => {
    await fetch('/api/bank-feeds/plaid/items', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account_id: accountId, enabled }),
    });
    load();
    onChanged?.();
  };

  const setExcluded = async (account: string, excluded: boolean) => {
    await fetch('/api/reconciliation/account-settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account, excluded }),
    });
    load();
  };

  // Group accounts into buckets, respecting the excluded filter.
  const visible = accounts.filter(a => showExcluded || !a.excluded);
  const buckets: Record<'bank' | 'cc' | 'loc' | 'other', AccountOverview[]> = {
    bank: [], cc: [], loc: [], other: [],
  };
  for (const a of visible) buckets[bucketFor(a.account_type)].push(a);
  const excludedCount = accounts.filter(a => a.excluded).length;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h2 className="text-lg font-semibold text-cls-navy">Your accounts</h2>
          <p className="text-xs text-gray-500 mt-0.5">
            Click an account to reconcile. Color border = state at a glance.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {excludedCount > 0 && (
            <button
              onClick={() => setShowExcluded(v => !v)}
              className="text-xs text-gray-500 hover:text-cls-navy underline"
            >
              {showExcluded ? `Hide ${excludedCount} excluded` : `Show ${excludedCount} excluded`}
            </button>
          )}
          <button
            onClick={() => setShowSettings(true)}
            className="px-3 py-1.5 bg-white border border-gray-300 text-gray-600 rounded-xl text-xs font-medium hover:bg-gray-50 flex items-center gap-1 relative"
            title="Plaid mapping + account configuration"
          >
            <Settings className="w-3.5 h-3.5" />
            Settings
            {unmapped.length > 0 && (
              <span className="absolute -top-1 -right-1 bg-amber-500 text-white text-[10px] font-bold rounded-full w-4 h-4 flex items-center justify-center">
                {unmapped.length}
              </span>
            )}
          </button>
          <button
            onClick={load}
            disabled={loading}
            className="px-3 py-1.5 bg-white border border-gray-300 text-gray-600 rounded-xl text-xs font-medium hover:bg-gray-50 disabled:opacity-50 flex items-center gap-1"
          >
            {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-700 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4" /> {error}
        </div>
      )}

      {loading && accounts.length === 0 && (
        <div className="text-center py-10 text-gray-400">
          <Loader2 className="w-6 h-6 animate-spin mx-auto" />
        </div>
      )}

      {/* Unmapped Plaid sub-accounts moved out of the home view —
          they live in the Settings modal now (button top-right). The
          badge on the Settings button shows the unmapped count so
          the user is reminded without seeing the orphan cards every
          time they land on the home. */}

      {!loading && accounts.length === 0 && !error && (
        <div className="bg-white border border-gray-200 rounded-2xl p-8 text-center">
          <p className="text-sm text-gray-700">No accounts found yet.</p>
          <p className="text-xs text-gray-500 mt-1">
            Sync NetSuite or connect a bank via Plaid (Setup &amp; Tools below) to see accounts here.
          </p>
        </div>
      )}

      {showSettings && (
        <SettingsModal
          unmapped={unmapped}
          mappedByLabel={accounts}
          knownBankAccounts={knownBankAccounts}
          onMap={setMapping}
          onPause={(id) => setEnabled(id, false)}
          onClose={() => setShowSettings(false)}
        />
      )}

      {(['bank', 'cc', 'loc', 'other'] as const).map(b => {
        const list = buckets[b];
        if (list.length === 0) return null;
        const meta = BUCKET_LABELS[b];
        const Icon = meta.icon;
        return (
          <div key={b} className="space-y-2">
            <div className="flex items-center gap-2 px-1">
              <Icon className="w-4 h-4 text-cls-navy" />
              <h3 className="text-sm font-semibold text-cls-navy">{meta.title}</h3>
              <span className="text-xs text-gray-500">· {list.length}</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {list.map(a => (
                <AccountCard
                  key={a.account}
                  account={a}
                  onOpen={() => onOpen(a.account)}
                  onExclude={() => setExcluded(a.account, true)}
                  onInclude={() => setExcluded(a.account, false)}
                />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function AccountCard({
  account,
  onOpen,
  onExclude,
  onInclude,
}: {
  account: AccountOverview;
  onOpen: () => void;
  onExclude: () => void;
  onInclude: () => void;
}) {
  const tier = account.excluded ? 'excluded' : alertTierFor(account);
  const styles = TIER_STYLES[tier];
  const isCC = bucketFor(account.account_type) === 'cc';
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    if (menuOpen) document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [menuOpen]);

  return (
    <div
      className={`bg-white border-2 ${styles.border} rounded-2xl p-4 flex flex-col gap-3 transition-all h-full ${account.excluded ? 'opacity-60' : 'hover:shadow-md hover:ring-4 ' + styles.ring}`}
    >
      {/* Header row — name + status pill + kebab */}
      <div className="flex items-start justify-between gap-2">
        <button
          onClick={onOpen}
          disabled={account.excluded}
          className="flex-1 min-w-0 text-left disabled:cursor-default"
        >
          <p className="text-sm font-semibold text-cls-navy truncate">{account.account}</p>
          <p className="text-[10px] text-gray-500 uppercase tracking-wide mt-0.5">
            {account.account_type || 'Account'}
          </p>
        </button>
        <div className="flex items-center gap-1 flex-shrink-0">
          <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${styles.pill}`}>
            <span className={`inline-block w-1.5 h-1.5 rounded-full ${styles.dot} mr-1`} />
            {styles.label}
          </span>
          <div className="relative" ref={menuRef}>
            <button
              onClick={(e) => { e.stopPropagation(); setMenuOpen(v => !v); }}
              className="p-1 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded"
              title="Account options"
            >
              <MoreVertical className="w-3.5 h-3.5" />
            </button>
            {menuOpen && (
              <div className="absolute z-20 right-0 mt-1 w-48 bg-white border border-gray-200 rounded-lg shadow-lg py-1 text-xs">
                {account.excluded ? (
                  <button
                    onClick={() => { setMenuOpen(false); onInclude(); }}
                    className="w-full text-left px-3 py-2 hover:bg-gray-50 flex items-center gap-2"
                  >
                    <Eye className="w-3.5 h-3.5" /> Re-include in home
                  </button>
                ) : (
                  <button
                    onClick={() => { setMenuOpen(false); onExclude(); }}
                    className="w-full text-left px-3 py-2 hover:bg-gray-50 text-gray-700 flex items-center gap-2"
                  >
                    <EyeOff className="w-3.5 h-3.5" /> Exclude from home
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Balance + delta */}
      <div>
        <p className="text-2xl font-bold text-gray-800">
          {fmtCurrency(account.plaid_balance)}
          {isCC && account.plaid_balance != null && account.plaid_balance < 0 && (
            <span className="text-xs font-normal text-gray-500 ml-1">owed</span>
          )}
        </p>
        {account.baseline_balance != null && account.plaid_balance != null && (
          <p className="text-[11px] text-gray-500 mt-0.5">
            {(account.plaid_balance - account.baseline_balance) >= 0 ? '+' : ''}
            {fmtCurrency(account.plaid_balance - account.baseline_balance)} since baseline ({account.baseline_date})
          </p>
        )}
      </div>

      {/* Status row — quick-glance count */}
      <div className="text-[11px] text-gray-600">
        {account.unmatched_bank_count > 0 ? (
          <span className="text-amber-700 font-medium">{account.unmatched_bank_count} bank rows to match</span>
        ) : account.uncleared_count > 0 ? (
          <span className="text-amber-700 font-medium">{account.uncleared_count} uncleared in NS</span>
        ) : (
          <span className="text-emerald-700 font-medium flex items-center gap-1">
            <CheckCircle className="w-3 h-3" /> Nothing pending
          </span>
        )}
      </div>

      {/* Three timestamp slots */}
      <div className="grid grid-cols-3 gap-2 text-[10px] pt-2 border-t border-gray-100">
        <div>
          <p className="text-gray-400 uppercase tracking-wide">Last sync</p>
          <p className={`font-medium ${account.plaid_last_error ? 'text-red-600' : 'text-gray-700'}`}>
            {account.last_plaid_sync_at ? fmtRelative(account.last_plaid_sync_at) : 'no Plaid'}
          </p>
        </div>
        <div>
          <p className="text-gray-400 uppercase tracking-wide">Last matched</p>
          <p className="font-medium text-gray-700">{fmtRelative(account.last_matched_at)}</p>
        </div>
        <div>
          <p className="text-gray-400 uppercase tracking-wide">Last reconciled</p>
          <p className="font-medium text-gray-700">{fmtRelative(account.last_reconciled_at)}</p>
        </div>
      </div>

      {account.plaid_last_error && (
        <p className="text-[10px] text-red-600 truncate" title={account.plaid_last_error}>
          ⚠ {account.plaid_last_error}
        </p>
      )}

      {/* Open button — anchored at the bottom of the card with
          mt-auto so cards stack to consistent heights regardless of
          how much content sits above. Mapping configuration moved
          to the Settings modal at the top of the home so the cards
          stay clean and the Open buttons line up. */}
      {!account.excluded && (
        <button
          onClick={onOpen}
          className="w-full mt-auto px-3 py-1.5 bg-cls-navy text-white rounded-xl text-xs font-semibold hover:bg-cls-navy/90 flex items-center justify-center gap-1"
        >
          Open <ChevronRight className="w-3 h-3" />
        </button>
      )}
    </div>
  );
}

// Settings modal — houses Plaid mapping (and any future per-account
// configuration) so the home view stays focused on the cards. Two
// sections:
//   1. Needs mapping  — orphan Plaid sub-accounts. Each row has an
//      NS account dropdown to attach it, or a Pause button to hide
//      it from sync without disconnecting the institution.
//   2. Mapped feeds   — review of Plaid stubs already attached to NS
//      accounts. Read-only here; remap by pausing then re-mapping.
function SettingsModal({
  unmapped,
  mappedByLabel,
  knownBankAccounts,
  onMap,
  onPause,
  onClose,
}: {
  unmapped: UnmappedPlaid[];
  mappedByLabel: AccountOverview[];
  knownBankAccounts: string[];
  onMap: (accountId: string, label: string | null) => Promise<void> | void;
  onPause: (accountId: string) => Promise<void> | void;
  onClose: () => void;
}) {
  const mappedStubs = mappedByLabel.flatMap(a =>
    (a.plaid_accounts_here || []).map(s => ({ ...s, ns_label: a.account })),
  );

  return (
    <div
      className="fixed inset-0 z-40 bg-black/40 flex items-start justify-center p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl my-8"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3 border-b border-gray-200">
          <div className="flex items-center gap-2">
            <Settings className="w-4 h-4 text-cls-navy" />
            <h3 className="text-sm font-semibold text-cls-navy">Bank rec settings</h3>
          </div>
          <button
            onClick={onClose}
            className="p-1 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* Needs mapping */}
          <section>
            <div className="flex items-center gap-2 mb-2">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              <h4 className="text-sm font-semibold text-cls-navy">Needs mapping</h4>
              <span className="text-xs text-gray-500">· {unmapped.length}</span>
            </div>
            {unmapped.length === 0 ? (
              <p className="text-xs text-gray-500 px-1">
                Every Plaid sub-account is mapped to an NS account. Nothing to do here.
              </p>
            ) : (
              <div className="space-y-2">
                {unmapped.map(u => (
                  <div
                    key={u.account_id}
                    className="border border-amber-200 bg-amber-50/50 rounded-xl p-3 flex items-center gap-3"
                  >
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-cls-navy truncate">
                        {u.name} <span className="text-gray-500">····{u.mask}</span>
                      </p>
                      <p className="text-[11px] text-gray-500">
                        {u.institution} · {u.type}
                      </p>
                    </div>
                    <select
                      defaultValue=""
                      onChange={(e) => {
                        const v = e.target.value;
                        if (v) onMap(u.account_id, v);
                      }}
                      className="text-xs border border-gray-300 rounded-md px-2 py-1 bg-white max-w-[180px]"
                    >
                      <option value="" disabled>Map to NS account…</option>
                      {knownBankAccounts.map(b => (
                        <option key={b} value={b}>{b}</option>
                      ))}
                    </select>
                    <button
                      onClick={() => onPause(u.account_id)}
                      className="text-[11px] text-gray-500 hover:text-gray-800 underline"
                      title="Stop syncing this Plaid sub-account"
                    >
                      Pause
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Mapped feeds */}
          <section>
            <div className="flex items-center gap-2 mb-2">
              <CheckCircle className="w-4 h-4 text-emerald-600" />
              <h4 className="text-sm font-semibold text-cls-navy">Mapped feeds</h4>
              <span className="text-xs text-gray-500">· {mappedStubs.length}</span>
            </div>
            {mappedStubs.length === 0 ? (
              <p className="text-xs text-gray-500 px-1">No Plaid feeds connected yet.</p>
            ) : (
              <div className="border border-gray-200 rounded-xl divide-y divide-gray-100">
                {mappedStubs.map(s => (
                  <div key={s.account_id} className="px-3 py-2 flex items-center gap-3 text-xs">
                    <div className="flex-1 min-w-0">
                      <p className="font-medium text-cls-navy truncate">
                        {s.name} <span className="text-gray-500">····{s.mask}</span>
                      </p>
                      <p className="text-[11px] text-gray-500">{s.institution}</p>
                    </div>
                    <span className="text-gray-500">→</span>
                    <span className="font-medium text-cls-navy truncate max-w-[180px]">{s.ns_label}</span>
                    <button
                      onClick={() => onPause(s.account_id)}
                      className="text-[11px] text-gray-400 hover:text-red-600 underline ml-2"
                      title="Pause this feed (re-map by pausing then mapping again)"
                    >
                      Pause
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        <div className="px-5 py-3 border-t border-gray-200 flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-1.5 bg-cls-navy text-white rounded-xl text-xs font-semibold hover:bg-cls-navy/90"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
