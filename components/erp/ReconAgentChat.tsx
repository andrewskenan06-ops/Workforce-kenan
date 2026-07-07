'use client';

// ReconAgentChat — floating chat widget for the bank-rec page.
// Claude-powered agent has tools to inspect account state, list
// unmatched/orphan rows, propose rules, and skip NS orphans. Lives
// bottom-right, collapses to a bubble when idle.

import { useState, useRef, useEffect } from 'react';
import { Bot, Send, Loader2, X, MessageCircle, Sparkles, Zap } from 'lucide-react';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface ToolCall {
  name: string;
  input: unknown;
  result: unknown;
}

interface Props {
  account: string | null;
}

const SUGGESTED_PROMPTS = [
  'Where do I stand on this account?',
  'What should I automate next?',
  'What\'s left unmatched?',
  'What old NS orphans can I skip?',
];

export default function ReconAgentChat({ account }: Props) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastToolCalls, setLastToolCalls] = useState<ToolCall[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, sending]);

  const send = async (text?: string) => {
    const content = (text ?? input).trim();
    if (!content || !account) return;
    const next: ChatMessage[] = [...messages, { role: 'user', content }];
    setMessages(next);
    setInput('');
    setSending(true);
    setError(null);
    try {
      const res = await fetch('/api/reconciliation/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account, messages: next }),
      });
      const json = await res.json();
      if (!json.success) {
        setError(json.error || 'Agent call failed');
        return;
      }
      setMessages(prev => [...prev, json.message]);
      setLastToolCalls(json.tool_calls || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Agent call failed');
    } finally {
      setSending(false);
    }
  };

  if (!account) return null;

  return (
    <>
      {/* Floating trigger */}
      {!open && (
        <button
          onClick={() => setOpen(true)}
          className="fixed bottom-6 right-6 z-40 w-14 h-14 bg-gradient-to-br from-cls-navy to-blue-700 text-white rounded-full shadow-xl hover:scale-105 transition-transform flex items-center justify-center"
          title="Ask Nathan, your back-office agent"
        >
          <MessageCircle className="w-6 h-6" />
          {messages.length > 0 && (
            <span className="absolute -top-1 -right-1 bg-emerald-500 text-white text-[10px] font-bold rounded-full w-5 h-5 flex items-center justify-center">
              {messages.filter(m => m.role === 'assistant').length}
            </span>
          )}
        </button>
      )}

      {/* Panel */}
      {open && (
        <div className="fixed bottom-6 right-6 z-40 w-[420px] max-h-[72vh] bg-white border border-gray-200 rounded-xl shadow-2xl flex flex-col overflow-hidden">
          <div className="bg-gradient-to-r from-cls-navy to-blue-700 text-white px-4 py-3 flex items-center justify-between flex-shrink-0">
            <div className="flex items-center gap-2">
              <Bot className="w-5 h-5" />
              <div>
                <p className="text-sm font-semibold">Nathan</p>
                <p className="text-[10px] text-blue-200">On: {account}</p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              {messages.length > 0 && (
                <button
                  onClick={() => { setMessages([]); setLastToolCalls([]); setError(null); }}
                  className="text-[10px] text-blue-200 hover:text-white underline"
                >
                  Clear
                </button>
              )}
              <button onClick={() => setOpen(false)} className="p-1 text-blue-200 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-3 space-y-3 bg-gray-50">
            {messages.length === 0 && (
              <div className="text-center py-4">
                <Bot className="w-8 h-8 text-gray-400 mx-auto mb-2" />
                <p className="text-xs text-gray-500 mb-1">
                  Hi, I&apos;m Nathan — your back-office agent.
                </p>
                <p className="text-[10px] text-gray-400 mb-3">
                  Ask about this account&apos;s state, unmatched rows, or what to automate next.
                </p>
                <div className="space-y-1.5">
                  {SUGGESTED_PROMPTS.map(p => (
                    <button
                      key={p}
                      onClick={() => send(p)}
                      className="w-full text-left text-xs bg-white border border-gray-200 hover:border-cls-navy hover:bg-blue-50 rounded-lg px-3 py-2 text-gray-700 transition-colors"
                    >
                      <Sparkles className="inline w-3 h-3 text-cls-navy mr-1" />
                      {p}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m, i) => (
              <div
                key={i}
                className={`text-sm ${
                  m.role === 'user'
                    ? 'bg-cls-navy text-white rounded-2xl rounded-tr-sm px-3 py-2 ml-8'
                    : 'bg-white border border-gray-200 rounded-2xl rounded-tl-sm px-3 py-2 mr-4 text-gray-800'
                }`}
              >
                <p className="whitespace-pre-wrap break-words">{m.content}</p>
              </div>
            ))}
            {sending && (
              <div className="bg-white border border-gray-200 rounded-2xl rounded-tl-sm px-3 py-2 mr-4 text-gray-600 text-sm flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Thinking…
              </div>
            )}
            {error && (
              <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700">
                {error}
              </div>
            )}
            {lastToolCalls.length > 0 && (
              <details className="text-[10px] text-gray-500">
                <summary className="cursor-pointer hover:text-cls-navy flex items-center gap-1">
                  <Zap className="w-3 h-3" /> {lastToolCalls.length} tool call{lastToolCalls.length === 1 ? '' : 's'}
                </summary>
                <div className="mt-1 space-y-1">
                  {lastToolCalls.map((tc, i) => (
                    <div key={i} className="bg-gray-100 rounded px-2 py-1 font-mono">
                      {tc.name}({Object.keys(tc.input || {}).join(', ') || '—'})
                    </div>
                  ))}
                </div>
              </details>
            )}
          </div>

          <form
            onSubmit={e => { e.preventDefault(); void send(); }}
            className="border-t border-gray-200 p-3 flex items-center gap-2 flex-shrink-0 bg-white"
          >
            <input
              type="text"
              value={input}
              onChange={e => setInput(e.target.value)}
              disabled={sending}
              placeholder="Ask about this account…"
              className="flex-1 border border-gray-300 rounded-lg px-3 py-1.5 text-sm focus:ring-2 focus:ring-cls-navy/30 focus:border-cls-navy outline-none"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              className="px-3 py-1.5 bg-cls-navy text-white rounded-lg text-sm font-medium hover:bg-cls-navy/90 disabled:bg-gray-300"
            >
              {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            </button>
          </form>
        </div>
      )}
    </>
  );
}
