'use client';

// CAO Agent Chat — interactive chat with approval gate.
//
// Two flows:
//   1. Type a message, click Send → server runs the agent loop.
//   2. If the agent calls a write tool, the response includes pending_approvals.
//      The composer gets disabled, approval cards render below the chat. The
//      user clicks Approve/Deny on each, then "Continue" to send decisions
//      back to the server, which resumes the loop.

import { useState, useRef, useEffect } from 'react';
import {
  Send,
  Bot,
  User as UserIcon,
  Loader2,
  RefreshCw,
  Sparkles,
  ShieldAlert,
  Check,
  X,
} from 'lucide-react';

interface Message {
  role: 'user' | 'assistant';
  content: string | Array<Record<string, unknown>>;
}

interface DisplayMessage {
  role: 'user' | 'assistant';
  text: string;
  toolCalls?: Array<{ name: string; input: Record<string, unknown> }>;
}

interface UsageInfo {
  iterations: number;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  tool_calls: number;
}

interface PendingApproval {
  tool_use_id: string;
  tool_name: string;
  module: string;
  input: Record<string, unknown>;
}

type ApprovalDecision = 'approve' | 'deny' | null;

function flattenMessage(m: Message): DisplayMessage {
  if (typeof m.content === 'string') {
    return { role: m.role, text: m.content };
  }
  const text = m.content
    .filter((b) => (b as { type?: string }).type === 'text')
    .map((b) => (b as { text?: string }).text ?? '')
    .join('');
  const toolCalls = m.content
    .filter((b) => (b as { type?: string }).type === 'tool_use')
    .map((b) => {
      const block = b as { name?: string; input?: Record<string, unknown> };
      return { name: block.name ?? '', input: block.input ?? {} };
    });
  return { role: m.role, text, toolCalls };
}

export default function CAOChatPage() {
  const [history, setHistory] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [lastUsage, setLastUsage] = useState<UsageInfo | null>(null);
  const [pendingApprovals, setPendingApprovals] = useState<PendingApproval[]>([]);
  const [decisions, setDecisions] = useState<Record<string, ApprovalDecision>>({});
  const [denyReason, setDenyReason] = useState<Record<string, string>>({});
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [history, sending, pendingApprovals]);

  const isAwaitingApproval = pendingApprovals.length > 0;
  const allDecided =
    isAwaitingApproval &&
    pendingApprovals.every((p) => decisions[p.tool_use_id] != null);

  async function sendMessage() {
    const message = input.trim();
    if (!message || sending || isAwaitingApproval) return;
    setSending(true);
    setError(null);
    setInput('');

    try {
      const res = await fetch('/api/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, session_id: sessionId, history }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? `HTTP ${res.status}`);
        return;
      }
      setSessionId(data.session_id);
      setHistory(data.history);
      setLastUsage(data.usage);
      setPendingApprovals(data.pending_approvals ?? []);
      setDecisions({});
      setDenyReason({});
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  }

  async function submitDecisions() {
    if (!allDecided || sending) return;
    setSending(true);
    setError(null);

    const payload = pendingApprovals.map((p) => ({
      tool_use_id: p.tool_use_id,
      decision: decisions[p.tool_use_id] as 'approve' | 'deny',
      reason: decisions[p.tool_use_id] === 'deny' ? denyReason[p.tool_use_id] : undefined,
    }));

    try {
      const res = await fetch('/api/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: sessionId, history, decisions: payload }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? `HTTP ${res.status}`);
        return;
      }
      setHistory(data.history);
      setLastUsage(data.usage);
      setPendingApprovals(data.pending_approvals ?? []);
      setDecisions({});
      setDenyReason({});
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  }

  function reset() {
    setHistory([]);
    setSessionId(null);
    setLastUsage(null);
    setError(null);
    setPendingApprovals([]);
    setDecisions({});
    setDenyReason({});
  }

  // Filter to display: drop pure tool_result messages from the visible thread.
  const visible: DisplayMessage[] = history
    .filter((m) => {
      if (typeof m.content === 'string') return true;
      const isPureToolResult = m.content.every(
        (b) => (b as { type?: string }).type === 'tool_result'
      );
      return !isPureToolResult;
    })
    .map(flattenMessage)
    .filter((m) => m.text.length > 0 || (m.toolCalls && m.toolCalls.length > 0));

  return (
    <div className="max-w-4xl mx-auto h-full flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-cls-blue rounded-lg flex items-center justify-center">
            <Sparkles className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-cls-navy">CAO Agent</h1>
            <p className="text-xs text-gray-500">v6 — full AP loop + on-hand ledger + GL drill-down + roadmap self-awareness</p>
          </div>
        </div>
        <button
          onClick={reset}
          disabled={sending || history.length === 0}
          className="flex items-center gap-2 px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-100 rounded-lg disabled:opacity-50"
        >
          <RefreshCw className="w-4 h-4" />
          New chat
        </button>
      </div>

      {/* Message list */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto bg-white border border-gray-200 rounded-lg p-4 space-y-4 mb-4 min-h-[400px]"
      >
        {visible.length === 0 && (
          <div className="text-center text-gray-400 py-12">
            <Bot className="w-12 h-12 mx-auto mb-3 text-gray-300" />
            <p className="text-sm">
              Ask CAO about vendors, items, POs, item receipts, vendor bills, the chart of
              accounts, or customers. CAO can create/approve/cancel POs and create vendor bills
              against unbilled receipts — with your approval.
            </p>
            <p className="text-xs mt-2 text-gray-300">
              e.g. &quot;what can we bill Luck Stone for right now?&quot; · &quot;simulate a bill for Luck
              Stone invoice 54321 dated today&quot; · &quot;create a draft PO for 50 tons of #57&quot;
            </p>
          </div>
        )}
        {visible.map((m, i) => (
          <div key={i} className={`flex gap-3 ${m.role === 'user' ? 'flex-row-reverse' : ''}`}>
            <div
              className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 ${
                m.role === 'user' ? 'bg-cls-blue' : 'bg-purple-100'
              }`}
            >
              {m.role === 'user' ? (
                <UserIcon className="w-4 h-4 text-white" />
              ) : (
                <Bot className="w-4 h-4 text-purple-600" />
              )}
            </div>
            <div className={`flex-1 max-w-[80%] ${m.role === 'user' ? 'text-right' : ''}`}>
              {m.text && (
                <div
                  className={`inline-block text-left px-4 py-2 rounded-lg whitespace-pre-wrap text-sm ${
                    m.role === 'user' ? 'bg-cls-blue text-white' : 'bg-gray-100 text-gray-900'
                  }`}
                >
                  {m.text}
                </div>
              )}
              {m.toolCalls && m.toolCalls.length > 0 && (
                <div className="mt-1 space-y-1">
                  {m.toolCalls.map((tc, j) => (
                    <div key={j} className="text-xs text-gray-500 text-left">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-purple-50 text-purple-700 rounded font-mono">
                        {tc.name}
                        {Object.keys(tc.input).length > 0 && (
                          <span className="text-purple-400">
                            ({JSON.stringify(tc.input)})
                          </span>
                        )}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ))}
        {sending && (
          <div className="flex gap-3">
            <div className="w-8 h-8 rounded-full bg-purple-100 flex items-center justify-center">
              <Bot className="w-4 h-4 text-purple-600" />
            </div>
            <div className="px-4 py-2 bg-gray-100 rounded-lg flex items-center gap-2 text-sm text-gray-500">
              <Loader2 className="w-4 h-4 animate-spin" /> Thinking…
            </div>
          </div>
        )}
        {error && (
          <div className="px-4 py-3 bg-red-50 text-red-700 text-sm rounded-lg border border-red-200">
            {error}
          </div>
        )}

        {/* Approval cards */}
        {isAwaitingApproval && (
          <div className="border-t border-gray-200 pt-4 mt-4">
            <div className="flex items-center gap-2 mb-3 text-sm font-semibold text-amber-700">
              <ShieldAlert className="w-4 h-4" />
              CAO wants to make {pendingApprovals.length}{' '}
              {pendingApprovals.length === 1 ? 'change' : 'changes'} — review and approve.
            </div>
            <div className="space-y-3">
              {pendingApprovals.map((p) => {
                const decision = decisions[p.tool_use_id];
                return (
                  <div
                    key={p.tool_use_id}
                    className={`border rounded-lg p-3 ${
                      decision === 'approve'
                        ? 'border-green-300 bg-green-50'
                        : decision === 'deny'
                          ? 'border-red-300 bg-red-50'
                          : 'border-amber-300 bg-amber-50'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <div className="font-mono text-sm font-semibold text-gray-800">
                        {p.tool_name}
                        <span className="ml-2 text-xs text-gray-500 font-normal">
                          [{p.module}]
                        </span>
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() =>
                            setDecisions((d) => ({ ...d, [p.tool_use_id]: 'approve' }))
                          }
                          className={`flex items-center gap-1 px-3 py-1 rounded text-xs font-medium ${
                            decision === 'approve'
                              ? 'bg-green-600 text-white'
                              : 'bg-white border border-green-400 text-green-700 hover:bg-green-100'
                          }`}
                        >
                          <Check className="w-3 h-3" /> Approve
                        </button>
                        <button
                          onClick={() =>
                            setDecisions((d) => ({ ...d, [p.tool_use_id]: 'deny' }))
                          }
                          className={`flex items-center gap-1 px-3 py-1 rounded text-xs font-medium ${
                            decision === 'deny'
                              ? 'bg-red-600 text-white'
                              : 'bg-white border border-red-400 text-red-700 hover:bg-red-100'
                          }`}
                        >
                          <X className="w-3 h-3" /> Deny
                        </button>
                      </div>
                    </div>
                    <pre className="text-xs bg-white border border-gray-200 rounded p-2 overflow-x-auto text-gray-700">
                      {JSON.stringify(p.input, null, 2)}
                    </pre>
                    {decision === 'deny' && (
                      <input
                        type="text"
                        placeholder="Optional: tell CAO why (so it can adjust its approach)"
                        value={denyReason[p.tool_use_id] ?? ''}
                        onChange={(e) =>
                          setDenyReason((r) => ({ ...r, [p.tool_use_id]: e.target.value }))
                        }
                        className="mt-2 w-full px-2 py-1 text-xs border border-red-200 rounded focus:outline-none focus:border-red-400"
                      />
                    )}
                  </div>
                );
              })}
            </div>
            <button
              onClick={submitDecisions}
              disabled={!allDecided || sending}
              className="mt-3 w-full px-4 py-2 bg-cls-blue text-white rounded-lg hover:bg-cls-blue/90 disabled:opacity-50 disabled:cursor-not-allowed text-sm font-medium"
            >
              {sending
                ? 'Submitting…'
                : allDecided
                  ? 'Continue with these decisions'
                  : `Decide on all ${pendingApprovals.length} ${pendingApprovals.length === 1 ? 'action' : 'actions'} first`}
            </button>
          </div>
        )}
      </div>

      {/* Composer */}
      <div className="flex gap-2">
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              sendMessage();
            }
          }}
          placeholder={
            isAwaitingApproval
              ? 'Resolve the pending approval(s) above before sending a new message…'
              : 'Ask CAO about vendors, POs, items… (Enter to send, Shift+Enter for newline)'
          }
          className="flex-1 px-4 py-2 border border-gray-300 rounded-lg resize-none focus:outline-none focus:ring-2 focus:ring-cls-blue focus:border-transparent text-sm disabled:bg-gray-50"
          rows={2}
          disabled={sending || isAwaitingApproval}
        />
        <button
          onClick={sendMessage}
          disabled={sending || !input.trim() || isAwaitingApproval}
          className="px-4 py-2 bg-cls-blue text-white rounded-lg hover:bg-cls-blue/90 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
        >
          <Send className="w-4 h-4" />
          Send
        </button>
      </div>

      {/* Usage footer */}
      {lastUsage && (
        <div className="mt-2 text-xs text-gray-400 flex items-center justify-between">
          <span>Session #{sessionId}</span>
          <span>
            Last turn: {lastUsage.iterations} iter · {lastUsage.tool_calls}{' '}
            {lastUsage.tool_calls === 1 ? 'tool call' : 'tool calls'} ·{' '}
            {lastUsage.input_tokens.toLocaleString()} in /{' '}
            {lastUsage.output_tokens.toLocaleString()} out · ${lastUsage.cost_usd.toFixed(4)}
          </span>
        </div>
      )}
    </div>
  );
}
