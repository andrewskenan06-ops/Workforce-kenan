'use client';

import { useState, useRef, useEffect } from 'react';
import Link from 'next/link';
import { Send, Loader2, Sparkles, ArrowUpRight } from 'lucide-react';

interface Message {
  role: 'user' | 'assistant';
  content: string;
}

const PROMPTS = [
  'Who is scheduled tomorrow?',
  'Show pending PTO requests',
  'Who is in OT this week?',
];

export default function HomeChat() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, loading]);

  async function send(text: string) {
    const trimmed = text.trim();
    if (!trimmed || loading) return;
    const next = [...messages, { role: 'user' as const, content: trimmed }];
    setMessages(next);
    setInput('');
    setLoading(true);
    try {
      const res = await fetch('/api/assistant/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: next }),
        credentials: 'include',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setMessages((m) => [
        ...m,
        { role: 'assistant', content: json.reply ?? 'No reply.' },
      ]);
    } catch {
      setMessages((m) => [
        ...m,
        { role: 'assistant', content: 'Sorry — something went wrong reaching the assistant.' },
      ]);
    } finally {
      setLoading(false);
    }
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    send(input);
  }

  const empty = messages.length === 0 && !loading;

  return (
    <div className="relative flex h-full flex-col rounded-xl bg-white/[0.06] ring-1 ring-white/15 backdrop-blur-sm overflow-hidden">
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-white/10">
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-md bg-teal-500/30 flex items-center justify-center ring-1 ring-teal-300/30">
            <Sparkles className="w-3.5 h-3.5 text-teal-200" />
          </div>
          <span className="text-[12px] font-semibold text-white">Assistant</span>
        </div>
        <Link
          href="/admin-portal/assistant"
          className="inline-flex items-center gap-0.5 text-[11px] text-slate-300 hover:text-white"
        >
          Open full
          <ArrowUpRight className="w-3 h-3" />
        </Link>
      </div>

      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-4 py-3 space-y-2.5 min-h-[140px] max-h-[180px]"
      >
        {empty ? (
          <div className="space-y-2">
            <p className="text-[12px] text-slate-300">Ask about scheduling, PTO, hours, or staffing.</p>
            <div className="flex flex-wrap gap-1.5">
              {PROMPTS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => send(p)}
                  className="text-[11px] text-slate-200 bg-white/5 hover:bg-white/10 ring-1 ring-white/10 rounded-full px-2.5 py-1 transition-colors"
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m, i) => (
            <div
              key={i}
              className={
                m.role === 'user'
                  ? 'text-[13px] text-white bg-teal-500/20 ring-1 ring-teal-400/30 rounded-lg px-3 py-2 ml-6'
                  : 'text-[13px] text-slate-100 bg-white/5 ring-1 ring-white/10 rounded-lg px-3 py-2 mr-6 whitespace-pre-wrap'
              }
            >
              {m.content}
            </div>
          ))
        )}
        {loading && (
          <div className="flex items-center gap-2 text-[12px] text-slate-300 mr-6 px-3 py-2 bg-white/5 ring-1 ring-white/10 rounded-lg w-fit">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            Thinking…
          </div>
        )}
      </div>

      <form onSubmit={onSubmit} className="flex items-center gap-2 px-3 py-2.5 border-t border-white/10 bg-black/20">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask the assistant…"
          disabled={loading}
          className="flex-1 bg-transparent text-[13px] text-white placeholder-slate-400 focus:outline-none disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="p-1.5 rounded-md bg-teal-500 hover:bg-teal-400 disabled:bg-white/10 disabled:text-slate-500 text-white transition-colors"
          aria-label="Send"
        >
          <Send className="w-3.5 h-3.5" />
        </button>
      </form>
    </div>
  );
}
