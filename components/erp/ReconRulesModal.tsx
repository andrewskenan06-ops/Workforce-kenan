'use client';

// ReconRulesModal — manage the learned/manual rules that the match
// engine uses to auto-suggest NS entries for recurring bank rows
// (fees, interest, monthly ACH, etc.). Scoped per bank account; a NULL
// account makes the rule global.
//
// The UI is deliberately light: list rules, toggle enabled, create a
// new one, delete. The "Save as rule" hook lives in CreateNsRecordModal
// — this modal is for review/edit.

import { useState, useEffect, useCallback } from 'react';
import { X, Plus, Trash2, Loader2, ToggleLeft, ToggleRight, Save } from 'lucide-react';

export type RuleActionKind = 'check' | 'bill_payment' | 'deposit' | 'mark_matched' | 'skip';
export type RulePatternKind = 'contains' | 'starts_with' | 'equals' | 'regex';

export interface ReconRule {
  id: number;
  bank_account: string | null;
  name: string | null;
  pattern: string;
  pattern_kind: RulePatternKind;
  amount_min: number | null;
  amount_max: number | null;
  action_kind: RuleActionKind;
  default_vendor_id: string | null;
  default_vendor_name: string | null;
  default_account_id: string | null;
  default_account_name: string | null;
  default_memo: string | null;
  enabled: boolean;
  match_count: number;
  last_matched_at: string | null;
}

interface Props {
  open: boolean;
  onClose: () => void;
  bankAccount: string | null;
}

const emptyDraft = (bankAccount: string | null): Partial<ReconRule> => ({
  bank_account: bankAccount,
  name: '',
  pattern: '',
  pattern_kind: 'contains',
  amount_min: null,
  amount_max: null,
  action_kind: 'check',
  default_vendor_name: '',
  default_account_name: '',
  default_memo: '',
  enabled: true,
});

export default function ReconRulesModal({ open, onClose, bankAccount }: Props) {
  const [rules, setRules] = useState<ReconRule[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Partial<ReconRule> | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = bankAccount ? `?account=${encodeURIComponent(bankAccount)}` : '';
      const res = await fetch(`/api/reconciliation/rules${qs}`);
      const json = await res.json();
      if (json.success) setRules(json.rules || []);
      else setError(json.error || 'Load failed');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Load failed');
    } finally {
      setLoading(false);
    }
  }, [bankAccount]);

  useEffect(() => {
    if (open) {
      setError(null);
      setDraft(null);
      load();
    }
  }, [open, load]);

  const saveDraft = async () => {
    if (!draft) return;
    if (!draft.pattern?.trim()) { setError('Pattern required'); return; }
    setSaving(true); setError(null);
    try {
      const res = await fetch('/api/reconciliation/rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      const json = await res.json();
      if (!json.success) { setError(json.error || 'Save failed'); return; }
      setDraft(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const toggleEnabled = async (rule: ReconRule) => {
    try {
      await fetch('/api/reconciliation/rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...rule, enabled: !rule.enabled }),
      });
      load();
    } catch { /* ignore */ }
  };

  const deleteRule = async (id: number) => {
    if (!confirm('Delete this rule? Future uploads will stop auto-suggesting this pattern.')) return;
    try {
      await fetch(`/api/reconciliation/rules?id=${id}`, { method: 'DELETE' });
      load();
    } catch { /* ignore */ }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-gray-200 px-5 py-3">
          <div>
            <h2 className="text-lg font-semibold text-cls-navy">Reconciliation Rules</h2>
            <p className="text-xs text-gray-500">
              {bankAccount ? <>Rules for <span className="font-medium text-gray-700">{bankAccount}</span> + global rules</> : 'All rules'}
            </p>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-sm text-red-700">{error}</div>
          )}

          {/* New rule button / draft form */}
          {!draft ? (
            <button
              onClick={() => setDraft(emptyDraft(bankAccount))}
              className="w-full border-2 border-dashed border-gray-300 rounded-lg py-3 text-sm text-gray-600 hover:border-cls-navy hover:text-cls-navy flex items-center justify-center gap-2"
            >
              <Plus className="w-4 h-4" /> New rule
            </button>
          ) : (
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-gray-600 block mb-1">Rule name (optional)</label>
                  <input
                    value={draft.name || ''}
                    onChange={e => setDraft({ ...draft, name: e.target.value })}
                    placeholder="e.g. Monthly bank service fee"
                    className="w-full border border-gray-300 rounded-md px-2 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs text-gray-600 block mb-1">Action</label>
                  <select
                    value={draft.action_kind}
                    onChange={e => setDraft({ ...draft, action_kind: e.target.value as RuleActionKind })}
                    className="w-full border border-gray-300 rounded-md px-2 py-1.5 text-sm"
                  >
                    <option value="check">Create Check</option>
                    <option value="bill_payment">Pay Bill</option>
                    <option value="deposit">Create Deposit</option>
                    <option value="mark_matched">Mark Matched (no NS entry)</option>
                    <option value="skip">Skip (hide from unmatched)</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs text-gray-600 block mb-1">Pattern kind</label>
                  <select
                    value={draft.pattern_kind}
                    onChange={e => setDraft({ ...draft, pattern_kind: e.target.value as RulePatternKind })}
                    className="w-full border border-gray-300 rounded-md px-2 py-1.5 text-sm"
                  >
                    <option value="contains">Contains</option>
                    <option value="starts_with">Starts with</option>
                    <option value="equals">Equals</option>
                    <option value="regex">Regex</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs text-gray-600 block mb-1">Pattern *</label>
                  <input
                    value={draft.pattern || ''}
                    onChange={e => setDraft({ ...draft, pattern: e.target.value })}
                    placeholder="e.g. SOUTHSTATE SERVICE FEE"
                    className="w-full border border-gray-300 rounded-md px-2 py-1.5 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="text-xs text-gray-600 block mb-1">Amount min (optional)</label>
                  <input
                    type="number" step="0.01"
                    value={draft.amount_min ?? ''}
                    onChange={e => setDraft({ ...draft, amount_min: e.target.value ? parseFloat(e.target.value) : null })}
                    className="w-full border border-gray-300 rounded-md px-2 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs text-gray-600 block mb-1">Amount max (optional)</label>
                  <input
                    type="number" step="0.01"
                    value={draft.amount_max ?? ''}
                    onChange={e => setDraft({ ...draft, amount_max: e.target.value ? parseFloat(e.target.value) : null })}
                    className="w-full border border-gray-300 rounded-md px-2 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs text-gray-600 block mb-1">Default vendor</label>
                  <input
                    value={draft.default_vendor_name || ''}
                    onChange={e => setDraft({ ...draft, default_vendor_name: e.target.value })}
                    placeholder="Vendor name shown in NS"
                    className="w-full border border-gray-300 rounded-md px-2 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs text-gray-600 block mb-1">Default account</label>
                  <input
                    value={draft.default_account_name || ''}
                    onChange={e => setDraft({ ...draft, default_account_name: e.target.value })}
                    placeholder="e.g. 676 Bank Fees"
                    className="w-full border border-gray-300 rounded-md px-2 py-1.5 text-sm"
                  />
                </div>
                <div className="col-span-2">
                  <label className="text-xs text-gray-600 block mb-1">Default memo</label>
                  <input
                    value={draft.default_memo || ''}
                    onChange={e => setDraft({ ...draft, default_memo: e.target.value })}
                    placeholder="e.g. Monthly account service fee"
                    className="w-full border border-gray-300 rounded-md px-2 py-1.5 text-sm"
                  />
                </div>
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-blue-200">
                <label className="text-xs text-gray-600 flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={draft.bank_account == null}
                    onChange={e => setDraft({ ...draft, bank_account: e.target.checked ? null : bankAccount })}
                  />
                  Apply to all accounts (global)
                </label>
                <div className="flex gap-2">
                  <button
                    onClick={() => setDraft(null)}
                    className="px-3 py-1.5 text-sm text-gray-600 hover:text-gray-800"
                  >Cancel</button>
                  <button
                    onClick={saveDraft}
                    disabled={saving}
                    className="px-3 py-1.5 text-sm bg-cls-navy text-white rounded-md hover:bg-cls-navy/90 disabled:bg-gray-300 flex items-center gap-1"
                  >
                    {saving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}
                    Save rule
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Rules list */}
          {loading ? (
            <div className="text-center py-8 text-gray-400">
              <Loader2 className="w-5 h-5 animate-spin mx-auto" />
            </div>
          ) : rules.length === 0 ? (
            <div className="text-center py-8 text-gray-400 text-sm">
              No rules yet. Create one above or use &quot;Save as rule&quot; when entering a recurring NS record.
            </div>
          ) : (
            <div className="divide-y divide-gray-200 border border-gray-200 rounded-lg overflow-hidden">
              {rules.map(rule => (
                <div key={rule.id} className={`flex items-start gap-3 px-3 py-2.5 ${rule.enabled ? 'bg-white' : 'bg-gray-50 opacity-60'}`}>
                  <button
                    onClick={() => toggleEnabled(rule)}
                    title={rule.enabled ? 'Disable' : 'Enable'}
                    className="mt-0.5 text-gray-500 hover:text-cls-navy"
                  >
                    {rule.enabled ? <ToggleRight className="w-5 h-5 text-emerald-600" /> : <ToggleLeft className="w-5 h-5" />}
                  </button>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-medium text-gray-800">{rule.name || rule.pattern}</span>
                      <span className="text-[10px] bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded uppercase">{rule.action_kind.replace('_', ' ')}</span>
                      {rule.bank_account == null && (
                        <span className="text-[10px] bg-purple-100 text-purple-700 px-1.5 py-0.5 rounded uppercase">Global</span>
                      )}
                      {rule.match_count > 0 && (
                        <span className="text-[10px] text-gray-500">Fired {rule.match_count}×</span>
                      )}
                    </div>
                    <p className="text-xs text-gray-500 mt-0.5 font-mono truncate">
                      {rule.pattern_kind}: <span className="text-gray-700">&quot;{rule.pattern}&quot;</span>
                      {(rule.amount_min != null || rule.amount_max != null) && (
                        <> · ${rule.amount_min ?? '−∞'} to ${rule.amount_max ?? '∞'}</>
                      )}
                    </p>
                    {(rule.default_vendor_name || rule.default_account_name || rule.default_memo) && (
                      <p className="text-[11px] text-gray-500 mt-0.5">
                        {rule.default_vendor_name && <>Vendor: <span className="text-gray-700">{rule.default_vendor_name}</span> · </>}
                        {rule.default_account_name && <>Acct: <span className="text-gray-700">{rule.default_account_name}</span> · </>}
                        {rule.default_memo && <>Memo: <span className="text-gray-700 italic">&quot;{rule.default_memo}&quot;</span></>}
                      </p>
                    )}
                  </div>
                  <button
                    onClick={() => deleteRule(rule.id)}
                    title="Delete rule"
                    className="text-gray-400 hover:text-red-600"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
