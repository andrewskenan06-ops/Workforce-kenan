'use client';

import { useState, useEffect, useRef } from 'react';
import {
  DollarSign, ArrowLeft, Loader2, Send, Download,
  AlertTriangle, TrendingDown, Building2, CreditCard,
  Banknote, Clock, MessageSquare, RefreshCw,
} from 'lucide-react';
import Link from 'next/link';

interface APSummary {
  total_cash: number;
  total_ap_owed: number;
  total_overdue: number;
  total_credit_card: number;
  bill_count: number;
  vendor_count: number;
  cash_after_ap: number;
}

interface AgingBucket {
  bucket: string;
  bill_count: number;
  total_amount: number;
}

interface CashAccount {
  account: string;
  balance: number;
}

interface VendorAging {
  vendor_name: string;
  bill_count: number;
  total_owed: number;
  overdue_amount: number;
  current_amount: number;
  oldest_bill: string;
  earliest_due: string;
}

interface Bill {
  bill_id: string;
  bill_number: string;
  vendor_name: string;
  vendor_id: string;
  bill_date: string;
  due_date: string;
  amount: number;
  status: string;
  memo: string;
  days_overdue: number;
}

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

function fmtCurrency(val: number) {
  return '$' + Math.abs(val).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function APDashboard() {
  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState<APSummary | null>(null);
  const [agingBuckets, setAgingBuckets] = useState<AgingBucket[]>([]);
  const [cashAccounts, setCashAccounts] = useState<CashAccount[]>([]);
  const [vendorAging, setVendorAging] = useState<VendorAging[]>([]);
  const [bills, setBills] = useState<Bill[]>([]);
  const [error, setError] = useState<string | null>(null);

  // Chat
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [budget, setBudget] = useState('');
  const chatEndRef = useRef<HTMLDivElement>(null);

  const fetchSnapshot = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/agent/ap');
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      setSummary(data.summary);
      setAgingBuckets(data.aging_buckets || []);
      setCashAccounts(data.cash_accounts || []);
      setVendorAging(data.vendor_aging || []);
      setBills(data.bills || []);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchSnapshot(); }, []);
  useEffect(() => { chatEndRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages]);

  const sendMessage = async (text?: string) => {
    const msg = text || input.trim();
    if (!msg) return;

    const userMsg: ChatMessage = { role: 'user', content: msg };
    setMessages(prev => [...prev, userMsg]);
    setInput('');
    setChatLoading(true);

    try {
      const res = await fetch('/api/agent/ap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: msg, budget: budget || undefined }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);

      setMessages(prev => [...prev, { role: 'assistant', content: data.answer }]);
    } catch (err: any) {
      setMessages(prev => [...prev, { role: 'assistant', content: `Error: ${err.message}` }]);
    } finally {
      setChatLoading(false);
    }
  };

  const quickQuestions = [
    'What should we pay this week?',
    'Show me overdue bills',
    'Which vendors are most critical to pay?',
    'How much cash do we have vs what we owe?',
    'Generate a payment recommendation for $25,000',
  ];

  const bucketColor = (bucket: string) => {
    if (bucket.includes('90+')) return 'text-red-400';
    if (bucket.includes('61-90')) return 'text-orange-400';
    if (bucket.includes('31-60')) return 'text-yellow-400';
    if (bucket.includes('1-30')) return 'text-amber-300';
    return 'text-green-400';
  };

  if (loading) {
    return (
      <div className="p-6 flex items-center justify-center h-96">
        <Loader2 className="w-8 h-8 animate-spin text-blue-500" />
        <span className="ml-3 text-gray-400">Loading AP data...</span>
      </div>
    );
  }

  return (
    <div className="p-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-4">
          <Link href="/command-center" className="text-gray-400 hover:text-white">
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div>
            <h1 className="text-2xl font-bold text-white flex items-center gap-2">
              <DollarSign className="w-6 h-6 text-green-500" />
              Accounts Payable
            </h1>
            <p className="text-gray-400 text-sm">Cash position, aging, and AI payment advisor</p>
          </div>
        </div>
        <div className="flex gap-2">
          <Link href="/command-center/ach-export"
            className="px-3 py-2 bg-yellow-600 hover:bg-yellow-700 text-white rounded-lg text-sm flex items-center gap-2">
            <Download className="w-4 h-4" /> ACH Export
          </Link>
          <button onClick={fetchSnapshot}
            className="px-3 py-2 bg-gray-700 hover:bg-gray-600 text-white rounded-lg text-sm flex items-center gap-2">
            <RefreshCw className="w-4 h-4" /> Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-red-900/30 border border-red-700 rounded-lg p-4 mb-6 text-red-300">{error}</div>
      )}

      {/* Summary Cards */}
      {summary && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
          <SummaryCard icon={<Banknote className="w-5 h-5 text-green-500" />} label="Cash Available"
            value={fmtCurrency(summary.total_cash)} color="green" />
          <SummaryCard icon={<TrendingDown className="w-5 h-5 text-red-500" />} label="Total AP Owed"
            value={fmtCurrency(summary.total_ap_owed)} color="red" />
          <SummaryCard icon={<AlertTriangle className="w-5 h-5 text-yellow-500" />} label="Overdue"
            value={fmtCurrency(summary.total_overdue)} subtitle={`${summary.bill_count} bills`} color="yellow" />
          <SummaryCard icon={<CreditCard className="w-5 h-5 text-purple-500" />} label="Credit Cards"
            value={fmtCurrency(summary.total_credit_card)} color="purple" />
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-6">
        {/* Cash Accounts */}
        <div className="bg-gray-800 rounded-lg p-4">
          <h2 className="text-white font-semibold mb-3 flex items-center gap-2">
            <Banknote className="w-4 h-4 text-green-500" /> Bank Accounts
          </h2>
          {cashAccounts.map((a, i) => (
            <div key={i} className="flex justify-between py-2 border-b border-gray-700 last:border-0">
              <span className="text-gray-300 text-sm truncate mr-2">{a.account}</span>
              <span className={`font-mono text-sm ${a.balance >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                {fmtCurrency(a.balance)}
              </span>
            </div>
          ))}
        </div>

        {/* Aging Buckets */}
        <div className="bg-gray-800 rounded-lg p-4">
          <h2 className="text-white font-semibold mb-3 flex items-center gap-2">
            <Clock className="w-4 h-4 text-yellow-500" /> AP Aging
          </h2>
          {agingBuckets.map((b, i) => (
            <div key={i} className="flex justify-between py-2 border-b border-gray-700 last:border-0">
              <span className={`text-sm ${bucketColor(b.bucket)}`}>{b.bucket}</span>
              <div className="text-right">
                <span className="font-mono text-sm text-white">{fmtCurrency(b.total_amount)}</span>
                <span className="text-gray-500 text-xs ml-2">({b.bill_count})</span>
              </div>
            </div>
          ))}
        </div>

        {/* Top Vendors Owed */}
        <div className="bg-gray-800 rounded-lg p-4">
          <h2 className="text-white font-semibold mb-3 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-blue-500" /> Top Vendors Owed
          </h2>
          <div className="max-h-64 overflow-y-auto">
            {vendorAging.slice(0, 15).map((v, i) => (
              <div key={i} className="flex justify-between py-1.5 border-b border-gray-700/50 last:border-0">
                <div className="truncate mr-2">
                  <span className="text-gray-300 text-sm">{v.vendor_name}</span>
                  {v.overdue_amount !== 0 && (
                    <span className="text-red-400 text-xs ml-1">overdue</span>
                  )}
                </div>
                <span className="font-mono text-sm text-white whitespace-nowrap">{fmtCurrency(v.total_owed)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* AI Agent Chat */}
      <div className="bg-gray-800 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-700 flex items-center justify-between">
          <h2 className="text-white font-semibold flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-blue-500" />
            AP Payment Advisor
          </h2>
          <div className="flex items-center gap-2">
            <label className="text-xs text-gray-400">Budget:</label>
            <input
              type="text"
              placeholder="e.g. 25000"
              value={budget}
              onChange={e => setBudget(e.target.value)}
              className="w-24 px-2 py-1 text-sm bg-gray-700 border border-gray-600 rounded text-white"
            />
          </div>
        </div>

        {/* Quick questions */}
        <div className="px-4 py-2 border-b border-gray-700/50 flex flex-wrap gap-2">
          {quickQuestions.map((q, i) => (
            <button key={i} onClick={() => sendMessage(q)}
              className="px-3 py-1 text-xs bg-gray-700 hover:bg-gray-600 text-gray-300 rounded-full">
              {q}
            </button>
          ))}
        </div>

        {/* Messages */}
        <div className="h-96 overflow-y-auto p-4 space-y-4">
          {messages.length === 0 && (
            <div className="text-center text-gray-500 mt-12">
              <MessageSquare className="w-10 h-10 mx-auto mb-3 opacity-30" />
              <p>Ask me about your accounts payable.</p>
              <p className="text-sm mt-1">I can recommend what to pay, show overdue bills, or generate ACH files.</p>
            </div>
          )}
          {messages.map((msg, i) => (
            <div key={i} className={`${msg.role === 'user' ? 'ml-12' : 'mr-4'}`}>
              <div className={`rounded-lg p-3 ${
                msg.role === 'user'
                  ? 'bg-blue-600 text-white'
                  : 'bg-gray-700 text-gray-200'
              }`}>
                <div className="text-sm whitespace-pre-wrap">{msg.content}</div>
              </div>
            </div>
          ))}
          {chatLoading && (
            <div className="flex items-center gap-2 text-gray-400">
              <Loader2 className="w-4 h-4 animate-spin" /> Analyzing AP data...
            </div>
          )}
          <div ref={chatEndRef} />
        </div>

        {/* Input */}
        <div className="px-4 py-3 border-t border-gray-700 flex gap-2">
          <input
            type="text"
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && !e.shiftKey && sendMessage()}
            placeholder="Ask about AP, payments, or cash position..."
            className="flex-1 px-4 py-2 bg-gray-700 border border-gray-600 rounded-lg text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            disabled={chatLoading}
          />
          <button onClick={() => sendMessage()} disabled={chatLoading || !input.trim()}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg disabled:opacity-50">
            <Send className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Bills Table */}
      {bills.length > 0 && (
        <div className="bg-gray-800 rounded-lg overflow-hidden mt-6">
          <div className="px-4 py-3 border-b border-gray-700">
            <h2 className="text-white font-semibold">All Unpaid Bills ({bills.length})</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-gray-400 text-xs uppercase border-b border-gray-700">
                  <th className="px-4 py-2 text-left">Bill #</th>
                  <th className="px-4 py-2 text-left">Vendor</th>
                  <th className="px-4 py-2 text-left">Bill Date</th>
                  <th className="px-4 py-2 text-left">Due Date</th>
                  <th className="px-4 py-2 text-left">Status</th>
                  <th className="px-4 py-2 text-right">Amount</th>
                  <th className="px-4 py-2 text-right">Days Overdue</th>
                </tr>
              </thead>
              <tbody>
                {bills.map((bill, i) => (
                  <tr key={i} className="border-b border-gray-700/50 hover:bg-gray-700/30">
                    <td className="px-4 py-2 text-white font-mono">{bill.bill_number || '—'}</td>
                    <td className="px-4 py-2 text-gray-300">{bill.vendor_name}</td>
                    <td className="px-4 py-2 text-gray-400">{bill.bill_date}</td>
                    <td className="px-4 py-2 text-gray-400">{bill.due_date || '—'}</td>
                    <td className="px-4 py-2">
                      <span className="px-2 py-0.5 rounded text-xs bg-gray-700 text-gray-300">{bill.status}</span>
                    </td>
                    <td className="px-4 py-2 text-right text-white font-mono">{fmtCurrency(bill.amount)}</td>
                    <td className="px-4 py-2 text-right">
                      {bill.days_overdue > 0 ? (
                        <span className={`font-mono ${bill.days_overdue > 60 ? 'text-red-400' : bill.days_overdue > 30 ? 'text-yellow-400' : 'text-amber-300'}`}>
                          {bill.days_overdue}d
                        </span>
                      ) : (
                        <span className="text-green-400 text-xs">current</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function SummaryCard({ icon, label, value, subtitle, color }: {
  icon: React.ReactNode; label: string; value: string; subtitle?: string; color: string;
}) {
  const borderColor = {
    green: 'border-green-500', red: 'border-red-500',
    yellow: 'border-yellow-500', purple: 'border-purple-500', blue: 'border-blue-500',
  }[color] || 'border-gray-500';

  return (
    <div className={`bg-gray-800 rounded-lg p-4 border-t-2 ${borderColor}`}>
      <div className="flex items-center gap-2 mb-1">{icon}<span className="text-gray-400 text-xs uppercase">{label}</span></div>
      <div className="text-xl font-bold text-white">{value}</div>
      {subtitle && <div className="text-xs text-gray-500 mt-1">{subtitle}</div>}
    </div>
  );
}
