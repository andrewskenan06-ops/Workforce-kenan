'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import {
  MessageSquare, ArrowLeft, Loader2, RefreshCw, AlertCircle,
  CheckCircle, Clock, ChevronDown,
} from 'lucide-react';

interface Case {
  id: number;
  case_number: string;
  customer_name: string;
  customer_email: string;
  subject: string;
  issue_type: string;
  priority: string;
  summary: string;
  suggested_resolution: string;
  assigned_to: string | null;
  status: string;
  resolution_note: string | null;
  created_at: string;
  updated_at: string;
}

const priorityColors: Record<string, string> = {
  critical: 'bg-red-100 text-red-700',
  high: 'bg-orange-100 text-orange-700',
  normal: 'bg-blue-100 text-blue-700',
  low: 'bg-gray-100 text-gray-600',
};

const issueLabels: Record<string, string> = {
  complaint: 'Complaint',
  delivery_issue: 'Delivery Issue',
  product_quality: 'Product Quality',
  pricing_dispute: 'Pricing Dispute',
  order_problem: 'Order Problem',
  return_request: 'Return Request',
  damage_claim: 'Damage Claim',
  billing_question: 'Billing Question',
  general_inquiry: 'General Inquiry',
};

function fmtDate(dateStr: string) {
  const d = new Date(dateStr);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function timeAgo(dateStr: string) {
  const diff = Date.now() - new Date(dateStr).getTime();
  const hours = Math.floor(diff / 3600000);
  if (hours < 1) return 'just now';
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export default function CasesPage() {
  const [cases, setCases] = useState<Case[]>([]);
  const [summary, setSummary] = useState<Record<string, Record<string, number>>>({});
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'open' | 'resolved' | 'all'>('open');
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [updating, setUpdating] = useState<number | null>(null);

  async function fetchCases() {
    setLoading(true);
    try {
      const res = await fetch(`/api/agent/autopilot?action=cases&status=${filter}`);
      const data = await res.json();
      if (data.success) {
        setCases(data.cases || []);
        setSummary(data.summary || {});
      }
    } catch (err) {
      console.error('Failed to fetch cases:', err);
    }
    setLoading(false);
  }

  useEffect(() => { fetchCases(); }, [filter]);

  async function resolveCase(id: number) {
    setUpdating(id);
    try {
      await fetch('/api/agent/autopilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'update-case', id, status: 'resolved', resolution_note: 'Resolved from dashboard' }),
      });
      await fetchCases();
    } catch (err) {
      console.error('Failed to update case:', err);
    }
    setUpdating(null);
  }

  const openCount = Object.values(summary.open || {}).reduce((s, n) => s + n, 0);
  const criticalCount = (summary.open?.critical || 0);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link href="/command-center" className="p-2 hover:bg-gray-100 rounded-lg">
            <ArrowLeft className="w-5 h-5 text-gray-500" />
          </Link>
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Customer Cases</h1>
            <p className="text-sm text-gray-500">Auto-created from customer emails by autopilot</p>
          </div>
        </div>
        <button onClick={fetchCases} className="flex items-center gap-2 px-3 py-2 bg-white border rounded-lg hover:bg-gray-50 text-sm">
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white border rounded-xl p-4 border-t-4 border-t-blue-500">
          <div className="text-xs text-gray-500 uppercase font-semibold mb-1">Open Cases</div>
          <div className="text-2xl font-bold text-blue-600">{openCount}</div>
        </div>
        <div className="bg-white border rounded-xl p-4 border-t-4 border-t-red-500">
          <div className="text-xs text-gray-500 uppercase font-semibold mb-1">Critical</div>
          <div className="text-2xl font-bold text-red-600">{criticalCount}</div>
        </div>
        <div className="bg-white border rounded-xl p-4 border-t-4 border-t-green-500">
          <div className="text-xs text-gray-500 uppercase font-semibold mb-1">Resolved</div>
          <div className="text-2xl font-bold text-green-600">
            {Object.values(summary.resolved || {}).reduce((s, n) => s + n, 0)}
          </div>
        </div>
      </div>

      {/* Filter tabs */}
      <div className="flex gap-2">
        {(['open', 'resolved', 'all'] as const).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
              filter === f ? 'bg-blue-600 text-white' : 'bg-white border text-gray-600 hover:bg-gray-50'
            }`}
          >
            {f.charAt(0).toUpperCase() + f.slice(1)}
          </button>
        ))}
      </div>

      {/* Cases list */}
      <div className="space-y-3">
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="w-6 h-6 animate-spin text-gray-400" />
          </div>
        ) : cases.length === 0 ? (
          <div className="text-center py-16 text-gray-400 bg-white border rounded-xl">
            <MessageSquare className="w-10 h-10 mx-auto mb-2 opacity-50" />
            <p>No {filter === 'all' ? '' : filter} cases found</p>
          </div>
        ) : (
          cases.map((c) => (
            <div key={c.id} className="bg-white border rounded-xl overflow-hidden">
              <div
                className="flex items-center gap-4 px-4 py-3 cursor-pointer hover:bg-gray-50"
                onClick={() => setExpandedId(expandedId === c.id ? null : c.id)}
              >
                <div className="flex-shrink-0">
                  {c.status === 'resolved' ? (
                    <CheckCircle className="w-5 h-5 text-green-500" />
                  ) : c.priority === 'critical' ? (
                    <AlertCircle className="w-5 h-5 text-red-500" />
                  ) : (
                    <Clock className="w-5 h-5 text-amber-500" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-0.5">
                    <span className="text-xs font-mono text-gray-400">{c.case_number}</span>
                    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${priorityColors[c.priority] || priorityColors.normal}`}>
                      {c.priority}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-600">
                      {issueLabels[c.issue_type] || c.issue_type}
                    </span>
                  </div>
                  <p className="text-sm font-medium text-gray-900 truncate">{c.subject}</p>
                  <p className="text-xs text-gray-500">{c.customer_name} &middot; {timeAgo(c.created_at)}</p>
                </div>
                <div className="flex items-center gap-2">
                  {c.assigned_to && (
                    <span className="text-xs text-gray-500 bg-gray-100 px-2 py-0.5 rounded">{c.assigned_to}</span>
                  )}
                  <ChevronDown className={`w-4 h-4 text-gray-400 transition-transform ${expandedId === c.id ? 'rotate-180' : ''}`} />
                </div>
              </div>

              {expandedId === c.id && (
                <div className="px-4 py-3 border-t bg-gray-50 space-y-3">
                  <div>
                    <div className="text-xs font-semibold text-gray-500 uppercase mb-1">Summary</div>
                    <p className="text-sm text-gray-700">{c.summary}</p>
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-gray-500 uppercase mb-1">Suggested Resolution</div>
                    <p className="text-sm text-gray-700">{c.suggested_resolution}</p>
                  </div>
                  <div className="flex items-center gap-3 text-xs text-gray-500">
                    <span>From: {c.customer_email}</span>
                    <span>Created: {fmtDate(c.created_at)}</span>
                  </div>
                  {c.status === 'open' && (
                    <button
                      onClick={(e) => { e.stopPropagation(); resolveCase(c.id); }}
                      disabled={updating === c.id}
                      className="text-xs px-4 py-1.5 rounded-lg bg-green-600 text-white hover:bg-green-700 disabled:opacity-50"
                    >
                      {updating === c.id ? 'Saving...' : 'Mark Resolved'}
                    </button>
                  )}
                  {c.resolution_note && (
                    <div>
                      <div className="text-xs font-semibold text-gray-500 uppercase mb-1">Resolution</div>
                      <p className="text-sm text-gray-700">{c.resolution_note}</p>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
