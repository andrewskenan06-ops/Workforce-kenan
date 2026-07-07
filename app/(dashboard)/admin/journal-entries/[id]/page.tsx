'use client';

// Journal Entry detail — debit/credit lines with account info and linked source doc.

import { useEffect, useState, use } from 'react';
import Link from 'next/link';
import { ArrowLeft, Loader2, FileText, ExternalLink } from 'lucide-react';

interface JournalEntryHeader {
  id: number;
  entry_number: string;
  entry_date: string;
  memo: string | null;
  source: string | null;
  source_type: string | null;
  source_id: string | null;
  status: string;
  is_reversing: boolean;
  reversed_by_id: number | null;
  total_debit: number;
  total_credit: number;
  posted_at: string | null;
  posted_by: string | null;
  created_by: string | null;
}

interface JournalEntryLine {
  id: number;
  line_number: number;
  account_id: number;
  account_number: string | null;
  account_name: string | null;
  account_type: string | null;
  debit: number;
  credit: number;
  memo: string | null;
  entity_type: string | null;
  entity_id: number | null;
}

const formatMoney = (n: number | null) =>
  n == null ? '—' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n));

const SOURCE_LABELS: Record<string, { label: string; pathPrefix: string }> = {
  item_receipt: { label: 'Item Receipt', pathPrefix: '/admin/item-receipts' },
  vendor_bill:  { label: 'Vendor Bill',  pathPrefix: '/admin/vendor-bills' },
  bill_payment: { label: 'Bill Payment', pathPrefix: '/admin/bill-payments' },
  customer_payment: { label: 'Customer Payment', pathPrefix: '/admin/customer-payments' },
  ar_invoice:   { label: 'AR Invoice',   pathPrefix: '/admin/ar-invoices' },
};

export default function JournalEntryDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: idStr } = use(params);
  const id = parseInt(idStr, 10);

  const [header, setHeader] = useState<JournalEntryHeader | null>(null);
  const [lines, setLines] = useState<JournalEntryLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/erp/journal-entries/${id}`);
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Failed to load journal entry');
        }
        const data = await res.json();
        if (cancelled) return;
        setHeader(data.journal_entry);
        setLines(data.lines ?? []);
      } catch (err: unknown) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load');
      }
      if (!cancelled) setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [id]);

  if (loading) {
    return (
      <div className="p-16 text-center text-gray-400 flex flex-col items-center gap-3">
        <Loader2 className="w-6 h-6 animate-spin" />
        <span className="text-sm">Loading journal entry…</span>
      </div>
    );
  }

  if (!header) {
    return (
      <div className="max-w-3xl mx-auto p-8 text-center">
        <p className="text-red-600">{error || 'Journal entry not found.'}</p>
        <Link href="/admin/journal-entries" className="text-sm text-blue-700 hover:underline mt-4 inline-block">
          ← Back to journal entries
        </Link>
      </div>
    );
  }

  const sourceMeta = header.source_type ? SOURCE_LABELS[header.source_type] : null;
  const balanced = Math.abs(Number(header.total_debit) - Number(header.total_credit)) < 0.01;

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div>
        <Link href="/admin/journal-entries" className="text-sm text-gray-500 hover:text-gray-700 inline-flex items-center gap-1 mb-2">
          <ArrowLeft className="w-3.5 h-3.5" /> Back to journal entries
        </Link>
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
          <FileText className="w-6 h-6 text-blue-600" />
          {header.entry_number}
          <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${
            header.status === 'posted'
              ? 'bg-emerald-100 text-emerald-700 border-emerald-200'
              : 'bg-gray-100 text-gray-700 border-gray-200'
          }`}>
            {header.status}
          </span>
          {header.is_reversing && (
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-red-100 text-red-700 border border-red-200">
              Reversing
            </span>
          )}
        </h1>
        <p className="text-sm text-gray-500 mt-1">
          Posted {new Date(header.entry_date).toLocaleDateString()}
          {header.posted_at && <> at {new Date(header.posted_at).toLocaleTimeString()}</>}
          {header.posted_by && <> by {header.posted_by}</>}
        </p>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card label="Total debits" value={formatMoney(header.total_debit)} />
        <Card label="Total credits" value={formatMoney(header.total_credit)} />
        <Card
          label="Balanced"
          value={balanced ? '✓ Yes' : '⚠ No'}
          highlight={!balanced}
        />
      </div>

      {/* Source link */}
      {header.source_type && header.source_id && sourceMeta && (
        <Link
          href={`${sourceMeta.pathPrefix}/${header.source_id}`}
          className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm flex items-center gap-3 hover:bg-gray-50 transition-colors"
        >
          <FileText className="w-5 h-5 text-blue-600" />
          <div className="flex-1">
            <div className="text-sm font-semibold text-gray-900">
              {sourceMeta.label} #{header.source_id}
            </div>
            <p className="text-xs text-gray-500">Click to view the source document</p>
          </div>
          <ExternalLink className="w-4 h-4 text-gray-400" />
        </Link>
      )}

      {/* Memo */}
      {header.memo && (
        <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm">
          <div className="text-xs text-gray-500 uppercase tracking-wide mb-1">Memo</div>
          <p className="text-sm text-gray-700">{header.memo}</p>
        </div>
      )}

      {/* Lines */}
      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-100">
          <h3 className="text-sm font-semibold text-gray-700">Lines</h3>
        </div>
        <table className="min-w-full text-sm">
          <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
            <tr>
              <th className="px-3 py-2 text-left font-semibold w-10">#</th>
              <th className="px-3 py-2 text-left font-semibold">Account</th>
              <th className="px-3 py-2 text-left font-semibold">Memo</th>
              <th className="px-3 py-2 text-right font-semibold w-32">Debit</th>
              <th className="px-3 py-2 text-right font-semibold w-32">Credit</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {lines.map((l) => (
              <tr key={l.id}>
                <td className="px-3 py-2 text-xs text-gray-400">{l.line_number}</td>
                <td className="px-3 py-2">
                  <div className="text-xs font-mono text-gray-500">{l.account_number ?? '—'}</div>
                  <div className="text-sm text-gray-900">{l.account_name ?? 'Unknown account'}</div>
                  {l.account_type && <div className="text-[10px] text-gray-400 uppercase tracking-wide">{l.account_type}</div>}
                </td>
                <td className="px-3 py-2 text-xs text-gray-600">{l.memo ?? '—'}</td>
                <td className="px-3 py-2 text-right font-mono text-sm">
                  {Number(l.debit) > 0 ? formatMoney(l.debit) : <span className="text-gray-300">—</span>}
                </td>
                <td className="px-3 py-2 text-right font-mono text-sm">
                  {Number(l.credit) > 0 ? formatMoney(l.credit) : <span className="text-gray-300">—</span>}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="bg-gray-50 border-t-2 border-gray-200">
            <tr>
              <td colSpan={3} className="px-3 py-3 text-right text-xs font-semibold text-gray-600 uppercase">Totals</td>
              <td className="px-3 py-3 text-right font-mono font-bold">{formatMoney(header.total_debit)}</td>
              <td className="px-3 py-3 text-right font-mono font-bold">{formatMoney(header.total_credit)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

function Card({ label, value, highlight = false }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className={`bg-white border rounded-2xl p-4 shadow-sm ${highlight ? 'border-red-300' : 'border-gray-200'}`}>
      <div className="text-xs text-gray-500 uppercase tracking-wide">{label}</div>
      <div className={`text-xl font-bold mt-1 ${highlight ? 'text-red-700' : 'text-gray-900'}`}>{value}</div>
    </div>
  );
}
