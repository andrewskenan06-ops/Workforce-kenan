'use client';

// AgentLearningsPanel — generic UI for "the agent noticed you keep
// doing X" candidates. Hits /api/agent/learnings?module=X and
// renders one row per detected pattern with an Adopt action that
// the host page wires up (since rule-creation differs per module).
//
// Drop into any module's page:
//   <AgentLearningsPanel
//     module="landed_cost"
//     refreshKey={someTick}
//     onAdopt={(candidate) => createRuleFromCandidate(candidate)}
//   />
//
// The panel auto-hides when there's nothing to surface so it doesn't
// clutter pages where the user hasn't generated training data yet.

import { useState, useEffect, useCallback } from 'react';
import { Brain, Loader2, Check, X, ChevronDown, ChevronRight, AlertTriangle } from 'lucide-react';

export interface LearningCandidate {
  module: string;
  entity_type: string;
  action: string;
  features: Record<string, unknown>;
  count: number;
  reverted_count: number;
  net: number;
  last_seen: string;
  sample_entity_ids: string[];
}

interface Props {
  module: string;
  refreshKey?: number;
  /** Renderer for the human-readable summary line — module-specific
   *  feature schemas mean the panel can't pick perfect labels alone.
   *  Defaults to a JSON-ish dump that's good enough for a v1. */
  describe?: (c: LearningCandidate) => React.ReactNode;
  /** Called when the user clicks Adopt. Host module decides what
   *  "adopt" means (create a rule, mark a vendor preferred, etc.). */
  onAdopt: (c: LearningCandidate) => Promise<void> | void;
  /** Optional title override. Default: "What Nathan noticed". */
  title?: string;
}

function defaultDescribe(c: LearningCandidate): React.ReactNode {
  const featurePairs = Object.entries(c.features)
    .filter(([, v]) => v != null && v !== '')
    .map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`);
  return (
    <>
      <span className="font-mono text-[11px]">{c.action.replace(/_/g, ' ')}</span>
      {featurePairs.length > 0 && (
        <span className="text-gray-500"> · {featurePairs.join(' · ')}</span>
      )}
    </>
  );
}

export default function AgentLearningsPanel({
  module,
  refreshKey,
  describe = defaultDescribe,
  onAdopt,
  title = 'What Nathan noticed',
}: Props) {
  const [candidates, setCandidates] = useState<LearningCandidate[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adoptingKey, setAdoptingKey] = useState<string | null>(null);
  const [dismissedKeys, setDismissedKeys] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState(true);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const res = await fetch(`/api/agent/learnings?module=${encodeURIComponent(module)}`);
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
  }, [module]);

  useEffect(() => { load(); }, [load, refreshKey]);

  const adopt = async (c: LearningCandidate) => {
    const key = JSON.stringify(c.features) + c.action;
    setAdoptingKey(key);
    try {
      await onAdopt(c);
      setDismissedKeys(prev => new Set(prev).add(key));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Adopt failed');
    } finally {
      setAdoptingKey(null);
    }
  };

  const dismiss = (c: LearningCandidate) => {
    const key = JSON.stringify(c.features) + c.action;
    setDismissedKeys(prev => new Set(prev).add(key));
  };

  const visible = candidates.filter(c => !dismissedKeys.has(JSON.stringify(c.features) + c.action));
  if (visible.length === 0 && !loading) return null;

  return (
    <div className="bg-gradient-to-r from-purple-50 to-indigo-50 border border-purple-200 rounded-2xl">
      <button
        type="button"
        onClick={() => setExpanded(v => !v)}
        className="w-full px-4 py-3 flex items-center justify-between"
      >
        <div className="flex items-center gap-2">
          <Brain className="w-5 h-5 text-purple-600" />
          <div className="text-left">
            <p className="text-sm font-semibold text-purple-900">
              {loading ? 'Looking for patterns…' : `${title} — ${visible.length} pattern${visible.length === 1 ? '' : 's'}`}
            </p>
            <p className="text-[11px] text-purple-700">
              Repeated actions you&apos;ve taken. Adopt to teach the agent; dismiss to ignore.
            </p>
          </div>
        </div>
        {expanded ? <ChevronDown className="w-4 h-4 text-purple-600" /> : <ChevronRight className="w-4 h-4 text-purple-600" />}
      </button>

      {expanded && (
        <div className="border-t border-purple-200 divide-y divide-purple-100">
          {error && (
            <div className="px-4 py-2 text-xs text-red-700 bg-red-50 flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5" /> {error}
            </div>
          )}
          {visible.map(c => {
            const key = JSON.stringify(c.features) + c.action;
            return (
              <div key={key} className="px-4 py-3 bg-white/60 flex items-start gap-3">
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-gray-800">{describe(c)}</p>
                  <p className="text-[11px] text-gray-500 mt-0.5">
                    Seen {c.net}× (net of {c.reverted_count} reversal{c.reverted_count === 1 ? '' : 's'}) · last {new Date(c.last_seen).toLocaleDateString()}
                  </p>
                </div>
                <div className="flex items-center gap-1 flex-shrink-0">
                  <button
                    onClick={() => adopt(c)}
                    disabled={adoptingKey === key}
                    className="px-2.5 py-1 bg-purple-600 text-white rounded-md text-xs font-medium hover:bg-purple-700 disabled:bg-gray-300 flex items-center gap-1"
                  >
                    {adoptingKey === key ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                    Adopt
                  </button>
                  <button
                    onClick={() => dismiss(c)}
                    title="Dismiss for this session"
                    className="p-1 text-gray-400 hover:text-gray-700"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
