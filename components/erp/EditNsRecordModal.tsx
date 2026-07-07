'use client';

// EditNsRecordModal — inline-edit one expense line of an already-created
// NS transaction. Common reasons: wrong expense/liability account picked,
// or forgot to tag a Trucks & Loaders / Finance Accounts custom segment
// at create time. Opens when the user clicks the "Created" badge on a
// bank-rec row whose persisted_created_ns_type is editable.
//
// Scope intentionally small: edits ONE line (the first expense/other
// line). For multi-line transactions, send them to the NS UI via the
// "Open in NetSuite" link.
import { useState, useEffect, useMemo } from 'react';
import { X, CheckCircle, AlertTriangle, Loader2, ExternalLink } from 'lucide-react';

interface NsTransactionLine {
  line_index: number;
  account_id: string;
  account_name: string;
  amount: number;
  memo: string;
  cseg1_id: string;
  cseg1_name: string;
  cseg5_id: string;
  cseg5_name: string;
}

interface COAAccount {
  id: string;
  number: string;
  name: string;
  type: string;
}

interface SegmentValue { id: string; name: string; }

export type EditableNsType = 'check' | 'credit_card_charge' | 'deposit' | 'vendor_bill';

export interface EditNsRecordModalProps {
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
  ns_id: string;
  ns_type: EditableNsType;
  ns_tranid?: string;
}

const NS_BASE = process.env.NEXT_PUBLIC_NETSUITE_BASE_URL || ''; // e.g. https://4523104.app.netsuite.com

function nsRecordUrl(ns_type: EditableNsType, ns_id: string): string | null {
  if (!NS_BASE) return null;
  // NS edit links per record type. Always opens the Edit form.
  const path = {
    check:               `/app/accounting/transactions/check.nl?id=${ns_id}&e=T`,
    credit_card_charge:  `/app/accounting/transactions/cardchrg.nl?id=${ns_id}&e=T`,
    deposit:             `/app/accounting/transactions/deposit.nl?id=${ns_id}&e=T`,
    vendor_bill:         `/app/accounting/transactions/vendbill.nl?id=${ns_id}&e=T`,
  }[ns_type];
  return path ? `${NS_BASE}${path}` : null;
}

export function EditNsRecordModal({
  open, onClose, onSaved, ns_id, ns_type, ns_tranid,
}: EditNsRecordModalProps) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const [lines, setLines] = useState<NsTransactionLine[]>([]);
  const [activeLine, setActiveLine] = useState(0);

  // Editable fields for the active line. Initialized from the line on load.
  const [accountId, setAccountId] = useState('');
  const [accountLabel, setAccountLabel] = useState('');
  const [accountQuery, setAccountQuery] = useState('');
  const [accountResults, setAccountResults] = useState<COAAccount[]>([]);
  const [amount, setAmount] = useState('');
  const [memo, setMemo] = useState('');
  const [cseg1Id, setCseg1Id] = useState('');
  const [cseg5Id, setCseg5Id] = useState('');

  const [trucksLoaders, setTrucksLoaders] = useState<SegmentValue[]>([]);
  const [financeAccounts, setFinanceAccounts] = useState<SegmentValue[]>([]);

  // Load existing line state when the modal opens.
  useEffect(() => {
    if (!open || !ns_id) return;
    let cancelled = false;
    setLoading(true); setError(null); setOk(null);
    (async () => {
      try {
        const res = await fetch(`/api/reconciliation/update-transaction?ns_id=${encodeURIComponent(ns_id)}&ns_type=${ns_type}`);
        const json = await res.json();
        if (cancelled) return;
        if (!json.success) {
          setError(json.error || 'Failed to load transaction');
          return;
        }
        const ls: NsTransactionLine[] = json.lines || [];
        setLines(ls);
        if (ls.length > 0) {
          setActiveLine(0);
          const l = ls[0];
          setAccountId(l.account_id || '');
          setAccountLabel(l.account_name || '');
          setAmount(l.amount?.toString() || '');
          setMemo(l.memo || '');
          setCseg1Id(l.cseg1_id || '');
          setCseg5Id(l.cseg5_id || '');
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Load failed');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [open, ns_id, ns_type]);

  // Re-prime the editable fields when the user picks a different line.
  useEffect(() => {
    const l = lines[activeLine];
    if (!l) return;
    setAccountId(l.account_id || '');
    setAccountLabel(l.account_name || '');
    setAmount(l.amount?.toString() || '');
    setMemo(l.memo || '');
    setCseg1Id(l.cseg1_id || '');
    setCseg5Id(l.cseg5_id || '');
  }, [activeLine, lines]);

  // Load segment dropdown values once per open. Hidden when empty (e.g.
  // the integration role lacks Custom Record View permission on the
  // segment record types).
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      try {
        const [tlRes, faRes] = await Promise.all([
          fetch('/api/netsuite?action=segments&segment=cseg1'),
          fetch('/api/netsuite?action=segments&segment=cseg5'),
        ]);
        const tlJson = await tlRes.json();
        const faJson = await faRes.json();
        if (cancelled) return;
        if (tlJson.success) setTrucksLoaders(tlJson.values || []);
        if (faJson.success) setFinanceAccounts(faJson.values || []);
      } catch { /* silent — segments are nice-to-have */ }
    })();
    return () => { cancelled = true; };
  }, [open]);

  // COA typeahead for the account field. Includes liability + fixed
  // asset + other expense so the user can correct from expense → loan
  // paydown, etc. Same widened type set as the Create modal.
  useEffect(() => {
    if (!open) return;
    if (!accountQuery || accountQuery.length < 2) { setAccountResults([]); return; }
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const type = ns_type === 'deposit' ? '' : 'expense,liability,fixedasset,cogs,other expense';
        const params = new URLSearchParams({ action: 'coa', search: accountQuery });
        if (type) params.set('type', type);
        const res = await fetch(`/api/netsuite?${params}`);
        const json = await res.json();
        if (!cancelled) setAccountResults(json.accounts || []);
      } catch { /* ignore */ }
    }, 250);
    return () => { cancelled = true; clearTimeout(t); };
  }, [accountQuery, open, ns_type]);

  const dirty = useMemo(() => {
    const l = lines[activeLine];
    if (!l) return false;
    return (
      accountId !== (l.account_id || '') ||
      cseg1Id !== (l.cseg1_id || '') ||
      cseg5Id !== (l.cseg5_id || '') ||
      memo !== (l.memo || '') ||
      Number(amount) !== Number(l.amount || 0)
    );
  }, [accountId, cseg1Id, cseg5Id, memo, amount, lines, activeLine]);

  const save = async () => {
    setSaving(true); setError(null); setOk(null);
    try {
      const line_updates: Record<string, unknown> = {};
      const l = lines[activeLine];
      if (accountId !== (l?.account_id || '')) line_updates.account_id = accountId;
      if (cseg1Id !== (l?.cseg1_id || '')) line_updates.cseg1_id = cseg1Id || null;
      if (cseg5Id !== (l?.cseg5_id || '')) line_updates.cseg5_id = cseg5Id || null;
      if (memo !== (l?.memo || '')) line_updates.memo = memo;
      if (Number(amount) !== Number(l?.amount || 0)) line_updates.amount = Number(amount);

      if (Object.keys(line_updates).length === 0) {
        setError('Nothing changed.');
        setSaving(false);
        return;
      }

      const res = await fetch('/api/reconciliation/update-transaction', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ns_id, ns_type, line_index: activeLine, line_updates }),
      });
      const json = await res.json();
      if (!json.success) {
        setError(json.error || 'Save failed');
        return;
      }
      setOk(`Saved. NS ${ns_tranid || ns_id} updated.`);
      if (onSaved) onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  const editUrl = nsRecordUrl(ns_type, ns_id);

  return (
    <div className="fixed inset-0 z-[60] bg-black/40 flex items-start justify-center pt-20" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-2xl max-h-[85vh] overflow-y-auto"
           onClick={e => e.stopPropagation()}>
        <div className="px-5 py-4 border-b border-gray-200 flex items-start justify-between sticky top-0 bg-white">
          <div>
            <h2 className="text-lg font-semibold text-cls-navy">Edit in NetSuite</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              {ns_type.replace(/_/g, ' ')} · {ns_tranid || ns_id}
            </p>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {loading && (
            <div className="flex items-center gap-2 text-sm text-gray-500">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading current values…
            </div>
          )}

          {!loading && lines.length === 0 && (
            <div className="text-sm text-gray-500">No editable lines on this transaction.</div>
          )}

          {!loading && lines.length > 1 && (
            <div>
              <label className="text-xs font-medium text-gray-600">Line</label>
              <select
                value={activeLine}
                onChange={e => setActiveLine(Number(e.target.value))}
                className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white"
              >
                {lines.map((l, i) => (
                  <option key={i} value={i}>
                    Line {i + 1} · {l.account_name || 'no account'} · ${l.amount?.toFixed(2)}
                  </option>
                ))}
              </select>
            </div>
          )}

          {!loading && lines.length > 0 && (
            <>
              <div>
                <label className="text-xs font-medium text-gray-600">Account (debit)</label>
                {accountId && accountLabel ? (
                  <div className="mt-1 flex items-center gap-2 bg-blue-50 border border-blue-200 rounded-lg px-3 py-2 text-sm">
                    <CheckCircle className="w-4 h-4 text-blue-600" />
                    <span className="flex-1 font-medium">{accountLabel}</span>
                    <button
                      onClick={() => { setAccountId(''); setAccountLabel(''); setAccountQuery(''); }}
                      className="text-blue-700 text-xs hover:underline"
                    >
                      Change
                    </button>
                  </div>
                ) : (
                  <div className="mt-1 relative">
                    <input
                      type="text"
                      value={accountQuery}
                      onChange={e => setAccountQuery(e.target.value)}
                      placeholder="Search expense / liability / fixed asset accounts…"
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                    />
                    {accountResults.length > 0 && (
                      <div className="absolute z-10 left-0 right-0 top-full bg-white border border-gray-300 rounded-lg shadow-xl mt-1 max-h-56 overflow-y-auto">
                        {accountResults.map(a => (
                          <button
                            key={a.id}
                            type="button"
                            onClick={() => {
                              setAccountId(a.id);
                              setAccountLabel(`${a.number} ${a.name}`);
                              setAccountQuery('');
                              setAccountResults([]);
                            }}
                            className="w-full text-left px-3 py-2 text-sm hover:bg-blue-50 border-b border-gray-100 last:border-b-0"
                          >
                            <div className="font-medium text-gray-900">{a.number} {a.name}</div>
                            <div className="text-xs text-gray-500">{a.type}</div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-gray-600">Amount</label>
                  <input
                    type="number"
                    step="0.01"
                    value={amount}
                    onChange={e => setAmount(e.target.value)}
                    className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-gray-600">Memo</label>
                  <input
                    type="text"
                    value={memo}
                    onChange={e => setMemo(e.target.value)}
                    className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
              </div>

              {(trucksLoaders.length > 0 || financeAccounts.length > 0) && (
                <div className="grid grid-cols-2 gap-3">
                  {financeAccounts.length > 0 && (
                    <div>
                      <label className="text-xs font-medium text-gray-600">Finance Account (cseg5)</label>
                      <select
                        value={cseg5Id}
                        onChange={e => setCseg5Id(e.target.value)}
                        className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white"
                      >
                        <option value="">— None —</option>
                        {financeAccounts.map(v => (
                          <option key={v.id} value={v.id}>{v.name}</option>
                        ))}
                      </select>
                    </div>
                  )}
                  {trucksLoaders.length > 0 && (
                    <div>
                      <label className="text-xs font-medium text-gray-600">Truck / Loader (cseg1)</label>
                      <select
                        value={cseg1Id}
                        onChange={e => setCseg1Id(e.target.value)}
                        className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white"
                      >
                        <option value="">— None —</option>
                        {trucksLoaders.map(v => (
                          <option key={v.id} value={v.id}>{v.name}</option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              )}

              {trucksLoaders.length === 0 && financeAccounts.length === 0 && (
                <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                  Segment dropdowns are hidden — grant <strong>Custom Record → View</strong> on Trucks &amp; Loaders Segment + Finance Accounts to your integration role.
                </div>
              )}
            </>
          )}

          {error && (
            <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg p-2">{error}</div>
          )}
          {ok && (
            <div className="text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg p-2">{ok}</div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-gray-200 flex items-center justify-between bg-gray-50 sticky bottom-0">
          {editUrl ? (
            <a href={editUrl} target="_blank" rel="noopener noreferrer"
               className="text-xs text-cls-navy hover:underline inline-flex items-center gap-1">
              <ExternalLink className="w-3 h-3" /> Open in NetSuite
            </a>
          ) : <div />}
          <div className="flex items-center gap-2">
            <button onClick={onClose} className="text-sm text-gray-600 hover:text-gray-800 px-3 py-1.5">
              Cancel
            </button>
            <button
              onClick={save}
              disabled={!dirty || saving || loading || lines.length === 0}
              className="bg-cls-navy text-white text-sm font-medium px-4 py-1.5 rounded-lg hover:bg-cls-navy/90 disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-2"
            >
              {saving && <Loader2 className="w-3 h-3 animate-spin" />}
              Save changes
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
