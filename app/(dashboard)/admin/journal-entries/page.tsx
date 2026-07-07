'use client';

// Journal Entries — list view with link to detail.

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { FileText, RefreshCw, X, Search } from 'lucide-react';

interface JERow {
  id: number;
  entry_number: string;
  entry_date: string;
  memo: string | null;
  source: string | null;
  source_type: string | null;
  source_id: string | null;
  status: string;
  total_debit: number;
  total_credit: number;
  posted_at: string | null;
}

const formatMoney = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n));

const formatDate = (d: string | null) => {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

const SOURCE_LABELS: Record<string, string> = {
  item_receipt: 'Item Receipt',
  vendor_bill:  'Vendor Bill',
  bill_payment: 'Bill Payment',
  customer_payment: 'Customer Payment',
  ar_invoice:   'AR Invoice',
  manual:       'Manual',
};

export default function JournalEntriesPage() {
  const [entries, setEntries] = useState<JERow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');

  const fetchAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const url = search.trim() ? `/api/erp/journal-entries?q=${encodeURIComponent(search.trim())}` : '/api/erp/journal-entries';
      const res = await fetch(url);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) setError('You need to sign in.');
        else if (res.status === 403) setError('GL module is not enabled for your tenant.');
        else setError(data.error || 'Failed to load journal entries');
        setEntries([]);
      } else {
        const data = await res.json();
        setEntries(data.journal_entries ?? []);
      }
    } catch {
      setError('Network error');
    }
    setLoading(false);
  }, [search]);

  useEffect(() => {
    fetchAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
            <div className="w-10 h-10 bg-blue-100 rounded-xl flex items-center justify-center">
              <FileText className="w-5 h-5 text-blue-600" />
            </div>
            Journal Entries
          </h1>
          <p className="text-sm text-gray-500 mt-1">Every posted JE across the platform, newest first.</p>
        </div>
      </div>

      <form onSubmit={(e) => { e.preventDefault(); fetchAll(); }} className="flex gap-2">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text" value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search entry # or memo…"
            className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
          />
        </div>
        <button type="submit" className="px-4 py-2 text-sm text-gray-600 bg-gray-100 rounded-xl hover:bg-gray-200">
          Search
        </button>
      </form>

      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center justify-between">
          {error}
          <button onClick={() => setError('')}><X className="w-4 h-4" /></button>
        </div>
      )}

      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-16 text-center text-gray-400 flex flex-col items-center gap-3">
            <RefreshCw className="w-6 h-6 animate-spin" />
            <span className="text-sm">Loading journal entries…</span>
          </div>
        ) : entries.length === 0 ? (
          <div className="p-16 text-center text-gray-400">
            <FileText className="w-10 h-10 mx-auto mb-3 opacity-40" />
            <p className="font-medium">No journal entries yet</p>
            <p className="text-sm mt-1">Posting a receipt or bill will create one.</p>
          </div>
        ) : (
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Entry #</th>
                <th className="px-4 py-3 text-left font-semibold">Date</th>
                <th className="px-4 py-3 text-left font-semibold">Source</th>
                <th className="px-4 py-3 text-left font-semibold">Memo</th>
                <th className="px-4 py-3 text-right font-semibold">Debit</th>
                <th className="px-4 py-3 text-right font-semibold">Credit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {entries.map((je) => (
                <tr key={je.id} className="hover:bg-gray-50/50">
                  <td className="px-4 py-3">
                    <Link href={`/admin/journal-entries/${je.id}`} className="font-mono text-xs text-blue-700 hover:underline">
                      {je.entry_number}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-gray-500">{formatDate(je.entry_date)}</td>
                  <td className="px-4 py-3 text-xs text-gray-500">
                    {je.source_type && (
                      <>
                        {SOURCE_LABELS[je.source_type] ?? je.source_type}
                        {je.source_id && <span className="text-gray-400 ml-1">#{je.source_id}</span>}
                      </>
                    )}
                  </td>
                  <td className="px-4 py-3 text-gray-700 text-xs truncate max-w-md">{je.memo ?? '—'}</td>
                  <td className="px-4 py-3 text-right font-mono text-xs">{formatMoney(je.total_debit)}</td>
                  <td className="px-4 py-3 text-right font-mono text-xs">{formatMoney(je.total_credit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
