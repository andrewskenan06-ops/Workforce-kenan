'use client';

// PlaidMappingSetup — a prominent banner that only appears when any
// enabled Plaid sub-account has no bank_account_label. Forces the
// user to explicitly map each Plaid account to an NS account (or
// disable it) before sync will do anything for that account.
//
// Why this exists: sync now refuses to use fallback labels. Without
// a mapping, Plaid transactions don't touch the ledger at all — so
// if the user hasn't finished mapping, the bank rec page silently
// has no data. This banner makes the "you have work to do" state
// loud instead.

import { useState, useEffect, useCallback } from 'react';
import { AlertTriangle, Loader2, Check, X, Building2 } from 'lucide-react';

interface PlaidAccount {
  item_id: string;
  account_id: string;
  name: string | null;
  mask: string | null;
  type: string | null;
  subtype: string | null;
  bank_account_label: string | null;
  enabled: boolean;
  institution_name?: string | null;
}

interface PlaidItem {
  item_id: string;
  institution_name: string | null;
  status: string;
  accounts: PlaidAccount[];
}

interface Props {
  knownBankAccounts: string[];
  refreshKey?: number;
  onChanged?: () => void;
}

export default function PlaidMappingSetup({ knownBankAccounts, refreshKey, onChanged }: Props) {
  const [items, setItems] = useState<PlaidItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const res = await fetch('/api/bank-feeds/plaid/items');
      const json = await res.json();
      if (json.success) setItems(json.items || []);
      else setError(json.error || 'Load failed');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Load failed');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load, refreshKey]);

  // Flatten every unmapped + enabled Plaid sub-account across all Items.
  const pending = items.flatMap(it =>
    (it.accounts || [])
      .filter(a => a.enabled !== false && !a.bank_account_label)
      .map(a => ({ ...a, institution_name: it.institution_name }))
  );

  if (loading && items.length === 0) {
    return (
      <div className="bg-white border border-gray-200 rounded-xl px-4 py-3 text-xs text-gray-500 flex items-center gap-2">
        <Loader2 className="w-3.5 h-3.5 animate-spin" /> Checking Plaid mappings…
      </div>
    );
  }
  if (pending.length === 0) return null; // clean state — nothing to show

  const setMapping = async (account_id: string, value: string | null) => {
    setBusy(account_id); setError(null);
    try {
      const res = await fetch('/api/bank-feeds/plaid/items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account_id, bank_account_label: value }),
      });
      const json = await res.json();
      if (!json.success) {
        setError(json.error || 'Save failed');
        return;
      }
      await load();
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setBusy(null);
    }
  };

  const disableAccount = async (account_id: string) => {
    setBusy(account_id); setError(null);
    try {
      await fetch('/api/bank-feeds/plaid/items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account_id, enabled: false }),
      });
      await load();
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Disable failed');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="bg-amber-50 border-2 border-amber-300 rounded-xl p-4 space-y-3">
      <div className="flex items-center gap-2">
        <AlertTriangle className="w-5 h-5 text-amber-600 flex-shrink-0" />
        <div>
          <p className="text-sm font-semibold text-amber-900">
            Finish Plaid setup — {pending.length} account{pending.length === 1 ? '' : 's'} not yet mapped to NetSuite
          </p>
          <p className="text-[11px] text-amber-800 mt-0.5">
            Sync will skip these until each is either mapped to an NS account or explicitly paused. No data is pulled for unmapped accounts, so the ledger stays clean.
          </p>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700 flex items-center gap-2">
          <AlertTriangle className="w-3.5 h-3.5" />
          <span>{error}</span>
        </div>
      )}

      <div className="bg-white rounded-lg border border-amber-200 divide-y divide-amber-100">
        {pending.map(a => (
          <div key={a.account_id} className="px-3 py-2.5 flex items-center gap-3 text-xs">
            <Building2 className="w-4 h-4 text-gray-500 flex-shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="font-medium text-gray-800 truncate">
                {a.institution_name ? <span className="text-gray-500">{a.institution_name} · </span> : null}
                {a.name || a.subtype || a.type}
                {a.mask ? ` **${a.mask}` : ''}
              </p>
              <p className="text-[10px] text-gray-500">
                Plaid account_id {a.account_id.slice(0, 12)}…
              </p>
            </div>
            <select
              defaultValue=""
              disabled={busy !== null}
              onChange={e => {
                const v = e.target.value;
                if (v === '__disable__') disableAccount(a.account_id);
                else if (v) setMapping(a.account_id, v);
              }}
              className="flex-1 max-w-[360px] border border-amber-300 rounded px-2 py-1.5 text-xs bg-white focus:ring-2 focus:ring-amber-300 outline-none"
            >
              <option value="">Map to NS account…</option>
              {knownBankAccounts.map(name => (
                <option key={name} value={name}>{name}</option>
              ))}
              <option value="__disable__">— Pause this account (don&apos;t sync) —</option>
            </select>
            {busy === a.account_id && <Loader2 className="w-3.5 h-3.5 animate-spin text-gray-400" />}
          </div>
        ))}
      </div>
    </div>
  );
}
