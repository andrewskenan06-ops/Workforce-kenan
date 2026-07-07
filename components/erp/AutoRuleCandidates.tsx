'use client';

// AutoRuleCandidates — surfaces patterns the system has learned from
// user behavior and proposes one-click rule adoption. Shows only when
// there's a candidate ready to accept, so the panel stays out of the
// way until it has something to say.

import { useState, useEffect, useCallback } from 'react';
import { Brain, Check, X, Loader2, ChevronDown, ChevronRight, Sparkles } from 'lucide-react';

interface Candidate {
  pattern: string;
  count: number;
  total_amount: number;
  avg_amount: number;
  vendor_name: string | null;
  vendor_id: string | null;
  account_name: string | null;
  account_id: string | null;
  suggested_memo: string | null;
  action_kind: 'check' | 'bill_payment' | 'deposit';
  sample_descriptions: string[];
}

interface Props {
  account: string | null;
  refreshKey?: number;
  onAdopted?: () => void;
}

function fmt(n: number | null | undefined): string {
  if (n == null) return '—';
  return '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2 });
}

export default function AutoRuleCandidates({ account, refreshKey, onAdopted }: Props) {
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [adopting, setAdopting] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(true);

  const load = useCallback(async () => {
    if (!account) { setCandidates([]); return; }
    setLoading(true); setError(null);
    try {
      const res = await fetch(`/api/reconciliation/auto-rule-candidates?account=${encodeURIComponent(account)}`);
      const json = await res.json();
      if (!json.success) {
        setError(json.error || 'Failed');
        return;
      }
      setCandidates(json.candidates || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed');
    } finally {
      setLoading(false);
    }
  }, [account]);

  useEffect(() => { load(); }, [load, refreshKey]);

  const adopt = async (c: Candidate) => {
    if (!account) return;
    setAdopting(c.pattern);
    try {
      const res = await fetch('/api/reconciliation/rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bank_account: account,
          name: c.vendor_name || c.pattern,
          pattern: c.pattern,
          pattern_kind: 'contains',
          action_kind: c.action_kind,
          default_vendor_id: c.vendor_id,
          default_vendor_name: c.vendor_name,
          default_account_id: c.account_id,
          default_account_name: c.account_name,
          default_memo: c.suggested_memo,
          enabled: true,
        }),
      });
      const json = await res.json();
      if (!json.success) {
        setError(json.error || 'Adopt failed');
        return;
      }
      // Remove the adopted candidate from view and refetch in the
      // background so any dependent panels update.
      setCandidates(prev => prev.filter(x => x.pattern !== c.pattern));
      onAdopted?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Adopt failed');
    } finally {
      setAdopting(null);
    }
  };

  const dismiss = (pattern: string) => {
    setDismissed(prev => new Set(prev).add(pattern));
  };

  const visible = candidates.filter(c => !dismissed.has(c.pattern));

  if (!account) return null;
  if (visible.length === 0 && !loading) return null;

  return (
    <div className="bg-gradient-to-r from-purple-50 to-indigo-50 border border-purple-200 rounded-xl">
      <button
        type="button"
        onClick={() => setExpanded(v => !v)}
        className="w-full px-4 py-3 flex items-center justify-between"
      >
        <div className="flex items-center gap-2 min-w-0">
          <Brain className="w-5 h-5 text-purple-600 flex-shrink-0" />
          <div className="text-left">
            <p className="text-sm font-semibold text-purple-800">
              {loading ? 'Checking for learned patterns...' : `${visible.length} rule${visible.length === 1 ? '' : 's'} learned from your coding`}
            </p>
            <p className="text-[11px] text-purple-600">
              Patterns you&apos;ve coded 3+ times the same way — one click adopts them so the next match auto-suggests.
            </p>
          </div>
        </div>
        {expanded ? <ChevronDown className="w-4 h-4 text-purple-600" /> : <ChevronRight className="w-4 h-4 text-purple-600" />}
      </button>

      {expanded && (
        <div className="border-t border-purple-200 divide-y divide-purple-100">
          {error && (
            <div className="px-4 py-2 text-xs text-red-700 bg-red-50">{error}</div>
          )}
          {visible.map(c => (
            <div key={c.pattern} className="px-4 py-3 bg-white/60">
              <div className="flex items-start gap-3">
                <Sparkles className="w-4 h-4 text-purple-500 flex-shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-gray-800">
                      {c.vendor_name || c.pattern}
                    </span>
                    <span className="text-[10px] bg-indigo-100 text-indigo-700 px-1.5 py-0.5 rounded font-medium uppercase">
                      {c.action_kind.replace('_', ' ')}
                    </span>
                    <span className="text-[10px] text-gray-500">
                      · {c.count}× · avg {fmt(c.avg_amount)}
                    </span>
                  </div>
                  <p className="text-xs text-gray-600 mt-1 font-mono truncate">
                    Pattern: &ldquo;{c.pattern}&rdquo;
                  </p>
                  {c.account_name && (
                    <p className="text-[11px] text-gray-500 mt-0.5">
                      → <span className="text-gray-700 font-medium">{c.account_name}</span>
                      {c.suggested_memo && (
                        <> · memo: <span className="text-gray-600 italic">&ldquo;{c.suggested_memo}&rdquo;</span></>
                      )}
                    </p>
                  )}
                  {c.sample_descriptions.length > 1 && (
                    <p className="text-[10px] text-gray-400 mt-0.5">
                      seen as: {c.sample_descriptions.slice(0, 3).map(d => `"${d.slice(0, 40)}"`).join(' · ')}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-1 flex-shrink-0">
                  <button
                    onClick={() => adopt(c)}
                    disabled={adopting === c.pattern}
                    className="px-2.5 py-1 bg-purple-600 text-white rounded-md text-xs font-medium hover:bg-purple-700 disabled:bg-gray-300 flex items-center gap-1"
                  >
                    {adopting === c.pattern ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                    Adopt
                  </button>
                  <button
                    onClick={() => dismiss(c.pattern)}
                    title="Dismiss for this session"
                    className="p-1 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
