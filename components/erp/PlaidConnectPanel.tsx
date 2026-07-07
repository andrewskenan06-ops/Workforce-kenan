'use client';

// PlaidConnectPanel — lightweight panel showing connected Plaid Items
// with a "Connect bank" button that opens Plaid Link, a "Sync now"
// button per Item, and per-account bank_account_label editing so each
// Plaid account maps to the right row in our existing bank_account
// dropdown.
//
// Sign convention: Plaid transactions land in bank_statement_transactions
// with the same schema as OFX/CSV uploads (signs flipped inside the
// sync route), so the match engine / rules / tie-out all work the same.

import { useEffect, useState, useCallback } from 'react';
import { usePlaidLink } from 'react-plaid-link';
import { Loader2, RefreshCw, Plus, Trash2, Edit3, Check, X, AlertTriangle, Building2, ToggleLeft, ToggleRight, ChevronDown, ChevronRight } from 'lucide-react';

interface PlaidAccount {
  item_id: string;
  account_id: string;
  name: string | null;
  official_name: string | null;
  mask: string | null;
  type: string | null;
  subtype: string | null;
  bank_account_label: string | null;
  current_balance: number | null;
  available_balance: number | null;
  iso_currency_code: string | null;
  enabled: boolean;
  last_seen_at: string;
}

interface PlaidItem {
  id: number;
  item_id: string;
  institution_id: string | null;
  institution_name: string | null;
  status: string;
  last_sync_at: string | null;
  last_error: string | null;
  created_at: string;
  accounts: PlaidAccount[];
}

interface Props {
  /** Account names to offer as options in the bank_account_label
   * dropdown — comes from the existing bank_cc_transactions accounts
   * list on the parent page. Free-form input is also allowed. */
  knownBankAccounts?: string[];
  /** Fires after a successful sync so the parent can refresh its own
   * view of bank_statement_transactions. */
  onSynced?: () => void;
}

function fmtDT(s: string | null): string {
  if (!s) return 'never';
  const d = new Date(s);
  if (isNaN(d.getTime())) return s;
  const diffMs = Date.now() - d.getTime();
  const mins = Math.round(diffMs / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return d.toLocaleDateString();
}

function fmtCurrency(n: number | null): string {
  if (n == null) return '—';
  return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2 });
}

export default function PlaidConnectPanel({ knownBankAccounts = [], onSynced }: Props) {
  const [linkToken, setLinkToken] = useState<string | null>(null);
  const [items, setItems] = useState<PlaidItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState<{ account_id: string; value: string } | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  /** When the user pauses an account we hide it from the panel by
   * default — the common case is "get it out of my way, I don't want
   * to see my mortgage here". Expanding this set per Item brings them
   * back so the user can re-enable. */
  const [showDisabledFor, setShowDisabledFor] = useState<Set<string>>(new Set());
  /** Which institutions are expanded. Collapsed by default so a
   *  long list of connected banks stays compact; user clicks the
   *  header to reveal accounts. */
  const [expandedItems, setExpandedItems] = useState<Set<string>>(new Set());

  // Load linked items on mount.
  const loadItems = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/bank-feeds/plaid/items');
      const json = await res.json();
      if (json.success) setItems(json.items || []);
      else setError(json.error || 'Failed to load items');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load items');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadItems(); }, [loadItems]);

  // Fetch a Link token right before opening Plaid Link.
  /** Fetch a Link token. If `forItemId` is passed, we mint an
   * "update mode" token that reopens the existing Item to let the user
   * re-auth (ITEM_LOGIN_REQUIRED flow). */
  const fetchLinkToken = async (forItemId?: string) => {
    setError(null);
    try {
      let accessToken: string | undefined;
      if (forItemId) {
        // Server endpoint needs access_token for update mode. Since we
        // never expose the token to the client, we add a server helper
        // — /link-token accepts { item_id } and resolves it server-side.
        accessToken = forItemId; // placeholder; route resolves this
      }
      const res = await fetch('/api/bank-feeds/plaid/link-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(forItemId ? { item_id: forItemId } : {}),
      });
      const json = await res.json();
      if (!json.success) {
        setError(json.error || 'Link token failed');
        return null;
      }
      // Stash for the OAuth redirect flow. Chase / Capital One / USAA
      // / Wells Business bounce the user through their own site; when
      // they return to /oauth-return, that page reads this token back
      // to resume the Link session.
      if (typeof window !== 'undefined') {
        try { window.sessionStorage.setItem('plaid_link_token', json.link_token); }
        catch { /* quota */ }
      }
      setLinkToken(json.link_token);
      return json.link_token as string;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Link token failed');
      return null;
    }
  };

  const reconnectItem = async (itemId: string) => {
    await fetchLinkToken(itemId);
    // useEffect fires open() once ready
  };

  // Plaid Link SDK hook — lazily initialized once linkToken is set.
  const { open, ready } = usePlaidLink({
    token: linkToken,
    onSuccess: async (public_token, metadata) => {
      try {
        const res = await fetch('/api/bank-feeds/plaid/exchange', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ public_token, metadata }),
        });
        const json = await res.json();
        if (!json.success) {
          setError(json.error || 'Exchange failed');
          return;
        }
        setSavedMsg(`Connected ${json.institution_name || 'bank'} · ${json.accounts?.length || 0} accounts`);
        setLinkToken(null);
        await loadItems();
        // Auto-sync the just-connected Item so transactions land immediately.
        if (json.item_id) await syncOne(json.item_id);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Exchange failed');
      }
    },
    onExit: () => { setLinkToken(null); },
  });

  // Reopen Plaid Link as soon as `ready` flips true after a token fetch.
  useEffect(() => {
    if (linkToken && ready) open();
  }, [linkToken, ready, open]);

  const handleConnect = async () => {
    const tok = await fetchLinkToken();
    if (!tok) return;
    // The useEffect above will fire open() once `ready` is true.
  };

  const syncOne = async (itemId: string) => {
    setSyncing(itemId); setError(null);
    try {
      const res = await fetch(`/api/bank-feeds/plaid/sync?item_id=${encodeURIComponent(itemId)}`);
      const json = await res.json();
      if (!json.success) {
        setError(json.error || 'Sync failed');
      } else {
        setSavedMsg(`Synced ${json.added || 0} new · ${json.modified || 0} modified · ${json.removed || 0} removed`);
        onSynced?.();
      }
      await loadItems();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sync failed');
    } finally {
      setSyncing(null);
    }
  };

  const syncAll = async () => {
    setSyncing('ALL'); setError(null);
    try {
      const res = await fetch('/api/bank-feeds/plaid/sync');
      const json = await res.json();
      if (!json.success) setError(json.error || 'Sync all failed');
      else {
        setSavedMsg(`Synced ${json.items_synced} items · +${json.totals?.added || 0} / ~${json.totals?.modified || 0} / -${json.totals?.removed || 0}`);
        onSynced?.();
      }
      await loadItems();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sync all failed');
    } finally {
      setSyncing(null);
    }
  };

  const disconnectItem = async (itemId: string, name: string | null) => {
    if (!confirm(`Disconnect ${name || 'this bank'}? Existing transactions stay in the ledger but new ones won't be pulled.`)) return;
    try {
      await fetch(`/api/bank-feeds/plaid/items?item_id=${encodeURIComponent(itemId)}`, { method: 'DELETE' });
      await loadItems();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Disconnect failed');
    }
  };

  const saveLabel = async (account_id: string, value: string) => {
    try {
      await fetch('/api/bank-feeds/plaid/items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account_id, bank_account_label: value || null }),
      });
      setEditLabel(null);
      await loadItems();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed');
    }
  };

  /** Toggle sync on/off for a single account. Disabled accounts are
   * skipped by /sync — mortgages, HELOCs, line-of-credit accounts
   * the user doesn't reconcile against day-to-day can stay connected
   * (preserving balance visibility) without polluting the bank ledger. */
  const toggleAccountEnabled = async (a: PlaidAccount) => {
    try {
      await fetch('/api/bank-feeds/plaid/items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account_id: a.account_id, enabled: !a.enabled }),
      });
      await loadItems();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Toggle failed');
    }
  };

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-4 space-y-3">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <Building2 className="w-4 h-4 text-cls-navy" />
          <h3 className="text-sm font-semibold text-cls-navy">Connected banks (Plaid)</h3>
          {items.length > 0 && (
            <span className="text-xs text-gray-500">· {items.length} connected</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {items.length > 0 && (
            <button
              onClick={syncAll}
              disabled={syncing !== null}
              className="px-3 py-1.5 bg-white border border-gray-300 text-gray-600 rounded-lg text-xs font-medium hover:bg-blue-50 hover:border-blue-300 disabled:opacity-50 flex items-center gap-1"
            >
              {syncing === 'ALL' ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
              Sync all
            </button>
          )}
          <button
            onClick={handleConnect}
            className="px-3 py-1.5 bg-cls-navy text-white rounded-lg text-xs font-medium hover:bg-cls-navy/90 flex items-center gap-1"
          >
            <Plus className="w-3 h-3" />
            Connect bank
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700 flex items-start gap-2">
          <AlertTriangle className="w-3.5 h-3.5 mt-0.5" />
          <span>{error}</span>
          <button onClick={() => setError(null)} className="ml-auto underline">Dismiss</button>
        </div>
      )}
      {savedMsg && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 text-xs text-emerald-700 flex items-center gap-2">
          <Check className="w-3.5 h-3.5" />
          <span>{savedMsg}</span>
          <button onClick={() => setSavedMsg(null)} className="ml-auto underline">Dismiss</button>
        </div>
      )}

      {loading ? (
        <div className="py-3 text-center text-gray-400">
          <Loader2 className="w-4 h-4 animate-spin mx-auto" />
        </div>
      ) : items.length === 0 ? (
        <p className="text-xs text-gray-500 py-2">
          No banks connected yet. Click <strong>Connect bank</strong> to link an account via Plaid. Transactions sync nightly and land in the same ledger as CSV/OFX uploads.
        </p>
      ) : (
        <div className="space-y-2">
          {items.map(it => {
            const isExpanded = expandedItems.has(it.item_id);
            const enabledCount = it.accounts.filter(a => a.enabled !== false).length;
            const totalCount = it.accounts.length;
            const enabledBalanceTotal = it.accounts
              .filter(a => a.enabled !== false && typeof a.current_balance === 'number')
              .reduce((sum, a) => sum + (a.current_balance || 0), 0);
            return (
            <div key={it.item_id} className="border border-gray-200 rounded-lg overflow-hidden">
              <div
                role="button"
                tabIndex={0}
                onClick={(e) => {
                  // Don't toggle when clicking a nested action button.
                  if ((e.target as HTMLElement).closest('[data-prevent-toggle]')) return;
                  setExpandedItems(prev => {
                    const next = new Set(prev);
                    if (next.has(it.item_id)) next.delete(it.item_id); else next.add(it.item_id);
                    return next;
                  });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setExpandedItems(prev => {
                      const next = new Set(prev);
                      if (next.has(it.item_id)) next.delete(it.item_id); else next.add(it.item_id);
                      return next;
                    });
                  }
                }}
                className={`w-full px-3 py-2 flex items-center justify-between text-left hover:bg-gray-100/60 transition-colors cursor-pointer ${
                  it.status === 'login_required' ? 'bg-amber-50 border-b border-amber-200'
                    : it.status === 'error' ? 'bg-red-50 border-b border-red-200'
                      : 'bg-gray-50'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {isExpanded ? <ChevronDown className="w-4 h-4 text-gray-500 flex-shrink-0" /> : <ChevronRight className="w-4 h-4 text-gray-500 flex-shrink-0" />}
                  <Building2 className="w-4 h-4 text-gray-500 flex-shrink-0" />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-gray-800 truncate flex items-center gap-2">
                      {it.institution_name || 'Unknown institution'}
                      <span className="text-[11px] font-normal text-gray-500">
                        · {enabledCount}/{totalCount} active · {fmtCurrency(enabledBalanceTotal)}
                      </span>
                      {it.status === 'login_required' && (
                        <span className="text-[10px] bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded uppercase font-medium">Reconnect needed</span>
                      )}
                      {it.status === 'error' && (
                        <span className="text-[10px] bg-red-100 text-red-700 px-1.5 py-0.5 rounded uppercase font-medium">Error</span>
                      )}
                    </p>
                    <p className="text-[10px] text-gray-500">
                      Last sync: <span className={it.last_error ? 'text-red-600' : ''}>{fmtDT(it.last_sync_at)}</span>
                      {it.last_error && <span className="ml-2 text-red-600">· {it.last_error}</span>}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1" data-prevent-toggle>
                  {it.status === 'login_required' ? (
                    <button
                      onClick={() => reconnectItem(it.item_id)}
                      className="px-2 py-1 bg-amber-600 text-white rounded text-xs font-medium hover:bg-amber-700 flex items-center gap-1"
                      title="Re-authenticate with your bank (Plaid opens Link in update mode)"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Reconnect
                    </button>
                  ) : (
                    <button
                      onClick={() => syncOne(it.item_id)}
                      disabled={syncing !== null}
                      className="p-1 text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded disabled:opacity-50"
                      title="Sync this bank now"
                    >
                      {syncing === it.item_id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                    </button>
                  )}
                  <button
                    onClick={() => disconnectItem(it.item_id, it.institution_name)}
                    className="p-1 text-gray-500 hover:text-red-600 hover:bg-red-50 rounded"
                    title="Disconnect"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              {isExpanded && (
              <div className="divide-y divide-gray-100">
                {(() => {
                  const showDisabled = showDisabledFor.has(it.item_id);
                  const enabledAccts = it.accounts.filter(a => a.enabled !== false);
                  const disabledAccts = it.accounts.filter(a => a.enabled === false);
                  const visible = showDisabled ? it.accounts : enabledAccts;
                  return (
                    <>
                {visible.map(a => {
                  const isEditing = editLabel?.account_id === a.account_id;
                  const defaultLabel = a.bank_account_label || `${it.institution_name || 'Plaid'} ${a.mask ? '**' + a.mask : ''}`.trim();
                  return (
                    <div
                      key={a.account_id}
                      className={`px-3 py-2 flex items-center justify-between text-xs ${a.enabled === false ? 'bg-gray-50/60 opacity-60' : ''}`}
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <button
                          onClick={() => toggleAccountEnabled(a)}
                          className={`flex-shrink-0 ${a.enabled === false ? 'text-gray-400' : 'text-emerald-600'} hover:brightness-110`}
                          title={a.enabled === false
                            ? 'This account is NOT syncing. Click to turn on.'
                            : 'This account is syncing. Click to pause (keeps it connected but skips sync).'}
                        >
                          {a.enabled === false
                            ? <ToggleLeft className="w-5 h-5" />
                            : <ToggleRight className="w-5 h-5" />}
                        </button>
                        <span className="text-gray-500 flex-shrink-0">{a.name || a.subtype || a.type}{a.mask ? ` **${a.mask}` : ''}</span>
                        {isEditing ? (
                          <div className="flex items-center gap-1 flex-1">
                            <select
                              value={editLabel!.value}
                              onChange={e => setEditLabel({ account_id: a.account_id, value: e.target.value })}
                              onKeyDown={e => {
                                if (e.key === 'Escape') setEditLabel(null);
                              }}
                              className="flex-1 border border-cls-navy/40 rounded px-1.5 py-1 text-xs focus:ring-1 focus:ring-cls-navy/30 outline-none bg-white"
                              autoFocus
                            >
                              <option value="">— Unlink (don&apos;t map to any NS account) —</option>
                              {knownBankAccounts.map(n => (
                                <option key={n} value={n}>{n}</option>
                              ))}
                              {/* If the current label isn't in the known
                                   NS list (e.g. old free-form entry),
                                   keep it available so the user can
                                   rescue it until they pick a real one. */}
                              {editLabel!.value && !knownBankAccounts.includes(editLabel!.value) && (
                                <option value={editLabel!.value}>
                                  {editLabel!.value} (custom)
                                </option>
                              )}
                            </select>
                            <button onClick={() => saveLabel(a.account_id, editLabel!.value)}
                              className="text-emerald-600 hover:bg-emerald-50 p-0.5 rounded"
                              title="Save link"><Check className="w-3 h-3" /></button>
                            <button onClick={() => setEditLabel(null)}
                              className="text-gray-500 hover:bg-gray-100 p-0.5 rounded"
                              title="Cancel"><X className="w-3 h-3" /></button>
                          </div>
                        ) : (
                          <button
                            onClick={() => setEditLabel({ account_id: a.account_id, value: a.bank_account_label || '' })}
                            className={`text-xs flex items-center gap-1 hover:underline ${
                              a.bank_account_label
                                ? 'text-cls-navy font-medium'
                                : 'text-amber-600 italic font-medium'
                            }`}
                            title={a.bank_account_label
                              ? 'Linked to NetSuite account — click to change'
                              : 'Not linked to any NetSuite account yet. Click to link.'}
                          >
                            → {a.bank_account_label || 'Link to NetSuite account…'}
                            <Edit3 className="w-2.5 h-2.5 opacity-60" />
                          </button>
                        )}
                      </div>
                      <div className="text-right flex-shrink-0 ml-2">
                        <span className="text-gray-700 font-medium">{fmtCurrency(a.current_balance)}</span>
                      </div>
                    </div>
                  );
                })}
                {disabledAccts.length > 0 && (
                  <button
                    onClick={() => {
                      setShowDisabledFor(prev => {
                        const next = new Set(prev);
                        if (next.has(it.item_id)) next.delete(it.item_id); else next.add(it.item_id);
                        return next;
                      });
                    }}
                    className="w-full px-3 py-1.5 text-[11px] text-gray-500 hover:bg-gray-50 hover:text-cls-navy text-left"
                  >
                    {showDisabled
                      ? `Hide ${disabledAccts.length} paused account${disabledAccts.length === 1 ? '' : 's'}`
                      : `Show ${disabledAccts.length} paused account${disabledAccts.length === 1 ? '' : 's'}`}
                  </button>
                )}
                    </>
                  );
                })()}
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
