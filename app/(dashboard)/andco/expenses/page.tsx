'use client';

import { useEffect, useState, useCallback } from 'react';
import { Plus, Receipt, X } from 'lucide-react';

interface Expense {
  id: number;
  expense_date: string;
  category: string | null;
  vendor: string | null;
  amount: string;
  payment_method: string | null;
  reference: string | null;
  description: string | null;
  receipt_url: string | null;
}

function money(n: string | number): string {
  return Number(n).toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function ExpensesPage() {
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [loading, setLoading] = useState(true);
  const [showNew, setShowNew] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    fetch('/api/andco/expenses')
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        if (d) setExpenses(d.expenses ?? []);
        setLoading(false);
      });
  }, []);

  useEffect(() => { load(); }, [load]);

  const ytd = expenses
    .filter(e => e.expense_date >= `${new Date().getUTCFullYear()}-01-01`)
    .reduce((s, e) => s + Number(e.amount), 0);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Receipt className="w-6 h-6 text-emerald-600" />
          <div>
            <h1 className="text-2xl font-semibold text-gray-900">Operating expenses</h1>
            <p className="text-sm text-gray-500">YTD: {money(ytd)}</p>
          </div>
        </div>
        <button onClick={() => setShowNew(true)}
          className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700">
          <Plus className="w-4 h-4" /> New expense
        </button>
      </div>

      <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 text-sm text-gray-500">Loading…</div>
        ) : expenses.length === 0 ? (
          <div className="p-10 text-center text-sm text-gray-500">No expenses recorded yet.</div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="text-left px-4 py-3">Date</th>
                <th className="text-left px-4 py-3">Category</th>
                <th className="text-left px-4 py-3">Vendor</th>
                <th className="text-left px-4 py-3">Description</th>
                <th className="text-right px-4 py-3">Amount</th>
                <th className="text-left px-4 py-3">Method</th>
              </tr>
            </thead>
            <tbody>
              {expenses.map(e => (
                <tr key={e.id} className="border-t border-gray-100">
                  <td className="px-4 py-3">{e.expense_date}</td>
                  <td className="px-4 py-3 text-gray-600 capitalize">{e.category?.replace(/_/g, ' ') ?? '—'}</td>
                  <td className="px-4 py-3">{e.vendor ?? '—'}</td>
                  <td className="px-4 py-3 text-gray-600">{e.description ?? '—'}</td>
                  <td className="px-4 py-3 text-right font-medium">{money(e.amount)}</td>
                  <td className="px-4 py-3 text-gray-600">{e.payment_method ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {showNew && <NewExpenseModal onClose={() => setShowNew(false)} onSaved={() => { setShowNew(false); load(); }} />}
    </div>
  );
}

function NewExpenseModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [f, setF] = useState({
    expense_date: new Date().toISOString().slice(0, 10),
    category: 'legal',
    vendor: '',
    amount: '',
    payment_method: 'ach',
    reference: '',
    account: '',
    description: '',
    memo: '',
    receipt_url: '',
  });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true); setErr(null);
    try {
      const body: Record<string, unknown> = {
        expense_date: f.expense_date,
        amount: Number(f.amount),
      };
      for (const k of ['category', 'vendor', 'payment_method', 'reference', 'account', 'description', 'memo', 'receipt_url'] as const) {
        if (f[k]) body[k] = f[k];
      }
      const res = await fetch('/api/andco/expenses', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed');
      onSaved();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Error');
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <form onSubmit={submit} className="bg-white rounded-xl max-w-lg w-full p-6 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">New expense</h2>
          <button type="button" onClick={onClose}><X className="w-4 h-4 text-gray-400" /></button>
        </div>
        {err && <div className="bg-red-50 border border-red-200 rounded px-3 py-2 text-sm text-red-700">{err}</div>}
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="block text-xs font-medium text-gray-700 mb-1">Date *</span>
            <input type="date" required value={f.expense_date}
              onChange={e => setF({ ...f, expense_date: e.target.value })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
          </label>
          <label className="block">
            <span className="block text-xs font-medium text-gray-700 mb-1">Amount ($) *</span>
            <input type="number" step="0.01" required value={f.amount}
              onChange={e => setF({ ...f, amount: e.target.value })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
          </label>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="block text-xs font-medium text-gray-700 mb-1">Category</span>
            <select value={f.category} onChange={e => setF({ ...f, category: e.target.value })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm">
              <option value="legal">Legal</option>
              <option value="accounting">Accounting</option>
              <option value="tax">Tax</option>
              <option value="bank_fees">Bank fees</option>
              <option value="travel">Travel</option>
              <option value="office">Office</option>
              <option value="software">Software</option>
              <option value="insurance">Insurance</option>
              <option value="other">Other</option>
            </select>
          </label>
          <label className="block">
            <span className="block text-xs font-medium text-gray-700 mb-1">Method</span>
            <select value={f.payment_method} onChange={e => setF({ ...f, payment_method: e.target.value })}
              className="w-full border border-gray-300 rounded px-3 py-2 text-sm">
              <option value="ach">ACH</option>
              <option value="wire">Wire</option>
              <option value="check">Check</option>
              <option value="card">Card</option>
              <option value="cash">Cash</option>
            </select>
          </label>
        </div>
        <label className="block">
          <span className="block text-xs font-medium text-gray-700 mb-1">Vendor</span>
          <input value={f.vendor} onChange={e => setF({ ...f, vendor: e.target.value })}
            className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
        </label>
        <label className="block">
          <span className="block text-xs font-medium text-gray-700 mb-1">Description</span>
          <input value={f.description} onChange={e => setF({ ...f, description: e.target.value })}
            className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
        </label>
        <label className="block">
          <span className="block text-xs font-medium text-gray-700 mb-1">Reference / receipt URL</span>
          <input value={f.receipt_url} onChange={e => setF({ ...f, receipt_url: e.target.value })}
            placeholder="https://..."
            className="w-full border border-gray-300 rounded px-3 py-2 text-sm" />
        </label>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded border border-gray-300 text-sm">Cancel</button>
          <button type="submit" disabled={saving} className="px-4 py-2 rounded bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 disabled:opacity-50">
            {saving ? 'Saving…' : 'Record'}
          </button>
        </div>
      </form>
    </div>
  );
}
