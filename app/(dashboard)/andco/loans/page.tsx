'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Plus, Coins } from 'lucide-react';

interface Loan {
  id: number;
  loan_number: string;
  borrower_id: number;
  borrower_name: string;
  principal_amount: string;
  interest_rate_annual: string;
  current_principal: string;
  origination_date: string;
  maturity_date: string;
  payment_frequency: string;
  amortization_type: string;
  status: string;
}

function money(n: number | string): string {
  return Number(n).toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function pct(n: number | string): string {
  return (Number(n) * 100).toFixed(3) + '%';
}

const STATUS_CLS: Record<string, string> = {
  active: 'bg-emerald-50 text-emerald-700',
  delinquent: 'bg-red-50 text-red-700',
  paid: 'bg-gray-100 text-gray-600',
  defaulted: 'bg-red-100 text-red-800',
  written_off: 'bg-gray-100 text-gray-500',
  draft: 'bg-amber-50 text-amber-700',
  restructured: 'bg-blue-50 text-blue-700',
};

export default function LoansListPage() {
  const [loans, setLoans] = useState<Loan[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('');

  useEffect(() => {
    const qs = statusFilter ? `?status=${statusFilter}` : '';
    fetch(`/api/andco/loans${qs}`)
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        if (d) setLoans(d.loans ?? []);
        setLoading(false);
      });
  }, [statusFilter]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Coins className="w-6 h-6 text-emerald-600" />
          <h1 className="text-2xl font-semibold text-gray-900">Loans</h1>
        </div>
        <Link
          href="/andco/loans/new"
          className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700"
        >
          <Plus className="w-4 h-4" /> New loan
        </Link>
      </div>

      <div className="flex gap-2">
        {['', 'active', 'delinquent', 'paid', 'defaulted'].map(s => (
          <button
            key={s || 'all'}
            onClick={() => setStatusFilter(s)}
            className={`px-3 py-1 rounded-full text-xs font-medium ${
              statusFilter === s ? 'bg-cls-navy text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            {s || 'All'}
          </button>
        ))}
      </div>

      <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 text-sm text-gray-500">Loading…</div>
        ) : loans.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm text-gray-500">No loans yet.</p>
            <Link href="/andco/loans/new" className="inline-block mt-3 text-sm text-emerald-600 hover:underline">
              Record your first loan
            </Link>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="text-left px-4 py-3">Loan #</th>
                <th className="text-left px-4 py-3">Borrower</th>
                <th className="text-right px-4 py-3">Principal</th>
                <th className="text-right px-4 py-3">Outstanding</th>
                <th className="text-right px-4 py-3">Rate</th>
                <th className="text-left px-4 py-3">Type</th>
                <th className="text-left px-4 py-3">Maturity</th>
                <th className="text-left px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {loans.map(l => (
                <tr key={l.id} className="border-t border-gray-100 hover:bg-gray-50">
                  <td className="px-4 py-3">
                    <Link href={`/andco/loans/${l.id}`} className="text-cls-blue hover:underline font-medium">
                      {l.loan_number}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-gray-900">{l.borrower_name}</td>
                  <td className="px-4 py-3 text-right">{money(l.principal_amount)}</td>
                  <td className="px-4 py-3 text-right">{money(l.current_principal)}</td>
                  <td className="px-4 py-3 text-right">{pct(l.interest_rate_annual)}</td>
                  <td className="px-4 py-3 text-gray-600 capitalize">{l.amortization_type.replace(/_/g, ' ')}</td>
                  <td className="px-4 py-3 text-gray-600">{l.maturity_date}</td>
                  <td className="px-4 py-3">
                    <span className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${STATUS_CLS[l.status] ?? 'bg-gray-100 text-gray-600'}`}>
                      {l.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
