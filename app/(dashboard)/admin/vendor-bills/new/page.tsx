'use client';

// New Vendor Bill — 3-way match flow.
//
// Flow:
//   1. Pick a vendor
//   2. Page loads "billable items" for that vendor:
//      - Open receipt lines (item bills, clear GR/IR)
//      - Open landed cost rows (freight bills, clear Landed Cost Accrual)
//   3. Check the lines you want to bill
//   4. Optionally override unit cost on item lines (variance → PPV)
//   5. Optionally add expense lines (free-form GL accounts)
//   6. Enter bill date / due date / vendor's bill number
//   7. Post → creates bill + JE, marks underlying receipt rows as billed

export const dynamic = 'force-dynamic';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Plus, Trash2, Check, Loader2, AlertCircle, Receipt, Truck, Banknote } from 'lucide-react';

interface VendorOption {
  id: number;
  name: string;
  vendor_number: string;
  payment_terms: string | null;
}

interface BillableItemLine {
  receipt_line_id: number;
  receipt_id: number;
  receipt_number: string;
  receipt_date: string;
  po_id: number | null;
  po_number: string | null;
  item_id: number;
  item_number: string | null;
  item_name: string | null;
  qty_received: number;
  unit_cost: number;
  extended_cost: number;
  billed_amount: number;
  billable_amount: number;
  po_unit_cost: number | null;
}

interface BillableLandedCost {
  receipt_landed_cost_id: number;
  receipt_id: number;
  receipt_number: string;
  receipt_date: string;
  cost_type: string;
  truck_type: string | null;
  amount: number;
  description: string | null;
  accrual_account_name: string | null;
}

interface GlAccountOption {
  id: number;
  account_number: string;
  name: string;
  account_type: string;
}

interface ItemLineDraft {
  receipt_line_id: number;
  selected: boolean;
  unit_cost: string;       // editable
  extended: string;        // editable (defaults to billable_amount)
  billable_amount: number; // for reference
  po_unit_cost: number | null;
  qty_received: number;
}

interface LandedLineDraft {
  receipt_landed_cost_id: number;
  selected: boolean;
  amount: string;
}

interface ExpenseLineDraft {
  gl_account_id: string;
  description: string;
  amount: string;
}

const today = () => new Date().toISOString().slice(0, 10);

const formatMoney = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n);

const formatDate = (d: string) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

export default function NewVendorBillPage() {
  const router = useRouter();

  const [vendors, setVendors] = useState<VendorOption[]>([]);
  const [glAccounts, setGlAccounts] = useState<GlAccountOption[]>([]);
  const [loadingMasters, setLoadingMasters] = useState(true);

  const [vendorId, setVendorId] = useState<number | null>(null);
  const [billable, setBillable] = useState<{ item_lines: BillableItemLine[]; landed_costs: BillableLandedCost[] } | null>(null);
  const [loadingBillable, setLoadingBillable] = useState(false);

  const [itemDrafts, setItemDrafts] = useState<ItemLineDraft[]>([]);
  const [landedDrafts, setLandedDrafts] = useState<LandedLineDraft[]>([]);
  const [expenseDrafts, setExpenseDrafts] = useState<ExpenseLineDraft[]>([]);

  const [billDate, setBillDate] = useState(today());
  const [dueDate, setDueDate] = useState('');
  const [vendorBillNumber, setVendorBillNumber] = useState('');
  const [memo, setMemo] = useState('');

  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  // Load vendors + GL accounts on mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [vRes, gRes] = await Promise.all([
          fetch('/api/erp/vendors?limit=2000'),
          fetch('/api/erp/gl-accounts?limit=2000'),
        ]);
        if (cancelled) return;
        const vData = vRes.ok ? await vRes.json() : { vendors: [] };
        const gData = gRes.ok ? await gRes.json() : { accounts: [] };
        setVendors(vData.vendors ?? []);
        setGlAccounts(gData.accounts ?? []);
      } catch {
        if (!cancelled) setError('Failed to load vendors / GL accounts');
      } finally {
        if (!cancelled) setLoadingMasters(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // When vendor selected, load billable lines
  useEffect(() => {
    if (vendorId == null) {
      setBillable(null);
      setItemDrafts([]);
      setLandedDrafts([]);
      return;
    }
    let cancelled = false;
    (async () => {
      setLoadingBillable(true);
      setError('');
      try {
        const res = await fetch(`/api/erp/vendor-bills/billable?vendor_id=${vendorId}`);
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Failed to load billable items');
        }
        const data = await res.json();
        if (cancelled) return;
        setBillable(data);
        setItemDrafts(
          (data.item_lines as BillableItemLine[]).map((l) => ({
            receipt_line_id: l.receipt_line_id,
            selected: false,
            unit_cost: String(l.unit_cost),
            extended: String(l.billable_amount),
            billable_amount: Number(l.billable_amount),
            po_unit_cost: l.po_unit_cost,
            qty_received: Number(l.qty_received),
          }))
        );
        setLandedDrafts(
          (data.landed_costs as BillableLandedCost[]).map((c) => ({
            receipt_landed_cost_id: c.receipt_landed_cost_id,
            selected: false,
            amount: String(c.amount),
          }))
        );
      } catch (err: unknown) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load billable items');
      } finally {
        if (!cancelled) setLoadingBillable(false);
      }
    })();
    return () => { cancelled = true; };
  }, [vendorId]);

  const totals = useMemo(() => {
    const itemTotal = itemDrafts
      .filter((d) => d.selected)
      .reduce((s, d) => s + (Number(d.extended) || 0), 0);
    const landedTotal = landedDrafts
      .filter((d) => d.selected)
      .reduce((s, d) => s + (Number(d.amount) || 0), 0);
    const expenseTotal = expenseDrafts.reduce((s, d) => s + (Number(d.amount) || 0), 0);
    return {
      itemTotal,
      landedTotal,
      expenseTotal,
      total: itemTotal + landedTotal + expenseTotal,
    };
  }, [itemDrafts, landedDrafts, expenseDrafts]);

  const billType = useMemo(() => {
    const hasItem = itemDrafts.some((d) => d.selected);
    const hasLanded = landedDrafts.some((d) => d.selected);
    const hasExpense = expenseDrafts.some((d) => Number(d.amount) > 0);
    if ([hasItem, hasLanded, hasExpense].filter(Boolean).length > 1) return 'mixed';
    if (hasItem) return 'item';
    if (hasLanded) return 'freight';
    if (hasExpense) return 'expense';
    return 'item';
  }, [itemDrafts, landedDrafts, expenseDrafts]);

  function setItemDraft(idx: number, patch: Partial<ItemLineDraft>) {
    setItemDrafts((ds) => ds.map((d, i) => (i === idx ? { ...d, ...patch } : d)));
  }

  function setLandedDraft(idx: number, patch: Partial<LandedLineDraft>) {
    setLandedDrafts((ds) => ds.map((d, i) => (i === idx ? { ...d, ...patch } : d)));
  }

  function setExpenseDraft(idx: number, patch: Partial<ExpenseLineDraft>) {
    setExpenseDrafts((ds) => ds.map((d, i) => (i === idx ? { ...d, ...patch } : d)));
  }

  function addExpenseLine() {
    setExpenseDrafts((ds) => [...ds, { gl_account_id: '', description: '', amount: '0' }]);
  }

  function removeExpenseLine(idx: number) {
    setExpenseDrafts((ds) => ds.filter((_, i) => i !== idx));
  }

  async function handleSubmit() {
    setError('');
    if (vendorId == null) {
      setError('Pick a vendor first');
      return;
    }

    const lines: Array<Record<string, unknown>> = [];
    for (const d of itemDrafts) {
      if (!d.selected) continue;
      lines.push({
        line_type: 'item',
        receipt_line_id: d.receipt_line_id,
        unit_cost: Number(d.unit_cost),
        extended: Number(d.extended),
      });
    }
    for (const d of landedDrafts) {
      if (!d.selected) continue;
      lines.push({
        line_type: 'landed_cost',
        receipt_landed_cost_id: d.receipt_landed_cost_id,
        extended: Number(d.amount),
      });
    }
    for (const d of expenseDrafts) {
      if (Number(d.amount) <= 0 || !d.gl_account_id) continue;
      lines.push({
        line_type: 'expense',
        gl_account_id: parseInt(d.gl_account_id, 10),
        description: d.description || null,
        extended: Number(d.amount),
      });
    }

    if (lines.length === 0) {
      setError('Select at least one line to bill');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/erp/vendor-bills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vendor_id: vendorId,
          vendor_bill_number: vendorBillNumber || null,
          bill_date: billDate,
          due_date: dueDate || null,
          bill_type: billType,
          memo: memo || null,
          lines,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Bill creation failed');
      router.push(`/admin/vendor-bills/${data.id}`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Bill creation failed');
      setSaving(false);
    }
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div>
        <Link href="/admin/vendor-bills" className="text-sm text-gray-500 hover:text-gray-700 inline-flex items-center gap-1 mb-2">
          <ArrowLeft className="w-3.5 h-3.5" /> Back to bills
        </Link>
        <h1 className="text-2xl font-bold text-gray-900">New Vendor Bill</h1>
      </div>

      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Vendor + header */}
      <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
        <h2 className="text-lg font-semibold text-gray-900 mb-5">Bill Header</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Vendor" required>
            <select
              value={vendorId ?? ''}
              onChange={(e) => setVendorId(e.target.value ? parseInt(e.target.value, 10) : null)}
              disabled={loadingMasters}
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-rose-500/20 focus:border-rose-400"
            >
              <option value="">{loadingMasters ? 'Loading…' : '— select vendor —'}</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>{v.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Vendor's bill #">
            <input
              type="text" value={vendorBillNumber}
              onChange={(e) => setVendorBillNumber(e.target.value)}
              placeholder="From the vendor's invoice"
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-rose-500/20 focus:border-rose-400"
            />
          </Field>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-4">
          <Field label="Bill date" required>
            <input
              type="date" value={billDate}
              onChange={(e) => setBillDate(e.target.value)}
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-rose-500/20 focus:border-rose-400"
            />
          </Field>
          <Field label="Due date">
            <input
              type="date" value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-rose-500/20 focus:border-rose-400"
            />
          </Field>
        </div>
      </div>

      {/* Billable items */}
      {vendorId && (
        <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-100 flex items-center gap-2">
            <Receipt className="w-4 h-4 text-gray-400" />
            <h3 className="text-sm font-semibold text-gray-700">Open receipt lines</h3>
            <span className="text-xs text-gray-400">— item bills clear GR/IR Clearing</span>
          </div>
          {loadingBillable ? (
            <div className="p-12 text-center text-gray-400 flex flex-col items-center gap-2">
              <Loader2 className="w-6 h-6 animate-spin" />
              <span className="text-sm">Loading billable items…</span>
            </div>
          ) : !billable || billable.item_lines.length === 0 ? (
            <div className="p-8 text-center text-gray-400 text-sm">
              No open receipt lines for this vendor.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
                  <tr>
                    <th className="px-3 py-2 text-left font-semibold w-8"></th>
                    <th className="px-3 py-2 text-left font-semibold">Receipt</th>
                    <th className="px-3 py-2 text-left font-semibold">PO</th>
                    <th className="px-3 py-2 text-left font-semibold">Item</th>
                    <th className="px-3 py-2 text-right font-semibold">Qty</th>
                    <th className="px-3 py-2 text-right font-semibold w-28">Unit cost</th>
                    <th className="px-3 py-2 text-right font-semibold">PO cost</th>
                    <th className="px-3 py-2 text-right font-semibold">Billable</th>
                    <th className="px-3 py-2 text-right font-semibold w-32">Bill amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {billable.item_lines.map((l, idx) => {
                    const draft = itemDrafts[idx];
                    if (!draft) return null;
                    const variance =
                      draft.po_unit_cost != null
                        ? (Number(draft.unit_cost) - Number(draft.po_unit_cost)) * draft.qty_received
                        : 0;
                    return (
                      <tr key={l.receipt_line_id} className={draft.selected ? 'bg-rose-50/30' : ''}>
                        <td className="px-3 py-2">
                          <input
                            type="checkbox" checked={draft.selected}
                            onChange={(e) => setItemDraft(idx, { selected: e.target.checked })}
                            className="rounded border-gray-300 text-rose-600 focus:ring-rose-500"
                          />
                        </td>
                        <td className="px-3 py-2 font-mono text-xs text-teal-700">
                          {l.receipt_number}
                          <div className="text-[10px] text-gray-400">{formatDate(l.receipt_date)}</div>
                        </td>
                        <td className="px-3 py-2 font-mono text-xs text-cyan-700">{l.po_number ?? '—'}</td>
                        <td className="px-3 py-2">
                          <div className="text-xs font-mono text-gray-500">{l.item_number}</div>
                          <div className="text-xs text-gray-700">{l.item_name}</div>
                        </td>
                        <td className="px-3 py-2 text-right text-xs">{l.qty_received}</td>
                        <td className="px-3 py-2">
                          <input
                            type="number" step="0.0001" value={draft.unit_cost}
                            onChange={(e) => setItemDraft(idx, { unit_cost: e.target.value })}
                            disabled={!draft.selected}
                            className="w-full px-2 py-1.5 border border-gray-200 rounded-lg text-xs text-right disabled:bg-gray-50"
                          />
                          {draft.selected && Math.abs(variance) > 0.01 && (
                            <div className={`text-[10px] mt-0.5 text-right ${variance > 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                              {variance > 0 ? '+' : ''}{formatMoney(variance)} PPV
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right text-xs text-gray-400 font-mono">
                          {l.po_unit_cost != null ? formatMoney(Number(l.po_unit_cost)) : '—'}
                        </td>
                        <td className="px-3 py-2 text-right text-xs font-mono text-gray-700">
                          {formatMoney(Number(l.billable_amount))}
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="number" step="0.01" value={draft.extended}
                            onChange={(e) => setItemDraft(idx, { extended: e.target.value })}
                            disabled={!draft.selected}
                            className="w-full px-2 py-1.5 border border-gray-200 rounded-lg text-xs text-right disabled:bg-gray-50"
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Billable landed costs */}
      {vendorId && billable && billable.landed_costs.length > 0 && (
        <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-100 flex items-center gap-2">
            <Truck className="w-4 h-4 text-gray-400" />
            <h3 className="text-sm font-semibold text-gray-700">Open landed costs (this vendor as carrier)</h3>
            <span className="text-xs text-gray-400">— freight bills clear Landed Cost Accrual</span>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold w-8"></th>
                  <th className="px-3 py-2 text-left font-semibold">Receipt</th>
                  <th className="px-3 py-2 text-left font-semibold">Type</th>
                  <th className="px-3 py-2 text-left font-semibold">Truck</th>
                  <th className="px-3 py-2 text-left font-semibold">Accrual account</th>
                  <th className="px-3 py-2 text-right font-semibold">Accrued</th>
                  <th className="px-3 py-2 text-right font-semibold w-32">Bill amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {billable.landed_costs.map((c, idx) => {
                  const draft = landedDrafts[idx];
                  if (!draft) return null;
                  return (
                    <tr key={c.receipt_landed_cost_id} className={draft.selected ? 'bg-rose-50/30' : ''}>
                      <td className="px-3 py-2">
                        <input
                          type="checkbox" checked={draft.selected}
                          onChange={(e) => setLandedDraft(idx, { selected: e.target.checked })}
                          className="rounded border-gray-300 text-rose-600 focus:ring-rose-500"
                        />
                      </td>
                      <td className="px-3 py-2 font-mono text-xs text-teal-700">
                        {c.receipt_number}
                        <div className="text-[10px] text-gray-400">{formatDate(c.receipt_date)}</div>
                      </td>
                      <td className="px-3 py-2 text-xs">{c.cost_type}</td>
                      <td className="px-3 py-2 text-xs text-gray-500">{c.truck_type ?? '—'}</td>
                      <td className="px-3 py-2 text-xs text-gray-500">{c.accrual_account_name ?? '—'}</td>
                      <td className="px-3 py-2 text-right text-xs font-mono text-gray-700">{formatMoney(Number(c.amount))}</td>
                      <td className="px-3 py-2">
                        <input
                          type="number" step="0.01" value={draft.amount}
                          onChange={(e) => setLandedDraft(idx, { amount: e.target.value })}
                          disabled={!draft.selected}
                          className="w-full px-2 py-1.5 border border-gray-200 rounded-lg text-xs text-right disabled:bg-gray-50"
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Expense lines */}
      {vendorId && (
        <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Banknote className="w-4 h-4 text-gray-400" />
              <h3 className="text-sm font-semibold text-gray-700">Expense lines (free-form GL)</h3>
              <span className="text-xs text-gray-400">— for bills not tied to a receipt</span>
            </div>
            <button
              type="button" onClick={addExpenseLine}
              className="px-3 py-1.5 text-xs text-rose-700 bg-rose-50 rounded-lg hover:bg-rose-100 flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" /> Add expense line
            </button>
          </div>
          {expenseDrafts.length === 0 ? (
            <div className="p-6 text-center text-gray-400 text-sm">No expense lines.</div>
          ) : (
            <table className="min-w-full text-sm">
              <thead className="bg-gray-50 text-xs uppercase text-gray-500 tracking-wide">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold">GL account</th>
                  <th className="px-3 py-2 text-left font-semibold">Description</th>
                  <th className="px-3 py-2 text-right font-semibold w-32">Amount</th>
                  <th className="px-3 py-2 w-10"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {expenseDrafts.map((d, idx) => (
                  <tr key={idx}>
                    <td className="px-3 py-2">
                      <select
                        value={d.gl_account_id}
                        onChange={(e) => setExpenseDraft(idx, { gl_account_id: e.target.value })}
                        className="w-full px-2 py-1.5 border border-gray-200 rounded-lg text-xs"
                      >
                        <option value="">— select account —</option>
                        {glAccounts
                          .filter((a) => ['expense', 'cogs', 'other_expense', 'asset', 'liability'].includes(a.account_type))
                          .map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.account_number} — {a.name}
                            </option>
                          ))}
                      </select>
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="text" value={d.description}
                        onChange={(e) => setExpenseDraft(idx, { description: e.target.value })}
                        className="w-full px-2 py-1.5 border border-gray-200 rounded-lg text-xs"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="number" step="0.01" value={d.amount}
                        onChange={(e) => setExpenseDraft(idx, { amount: e.target.value })}
                        className="w-full px-2 py-1.5 border border-gray-200 rounded-lg text-xs text-right"
                      />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button" onClick={() => removeExpenseLine(idx)}
                        className="p-1 text-gray-300 hover:text-red-500 hover:bg-red-50 rounded"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Totals + memo + save */}
      {vendorId && (
        <>
          <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
            <div className="flex justify-end">
              <div className="w-full max-w-xs space-y-2 text-sm">
                {totals.itemTotal > 0 && <Row label="Items" value={formatMoney(totals.itemTotal)} />}
                {totals.landedTotal > 0 && <Row label="Landed cost" value={formatMoney(totals.landedTotal)} />}
                {totals.expenseTotal > 0 && <Row label="Expense" value={formatMoney(totals.expenseTotal)} />}
                <div className="border-t border-gray-200 pt-2">
                  <Row
                    label={<span className="font-semibold text-gray-900">Bill total</span>}
                    value={<span className="font-bold text-lg">{formatMoney(totals.total)}</span>}
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
            <label className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">Memo</label>
            <textarea
              value={memo} onChange={(e) => setMemo(e.target.value)} rows={2}
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-rose-500/20 focus:border-rose-400"
            />
          </div>

          <div className="flex gap-3">
            <button
              onClick={handleSubmit} disabled={saving || totals.total <= 0}
              className="px-5 py-2.5 text-sm text-white bg-rose-600 rounded-xl hover:bg-rose-700 disabled:opacity-50 flex items-center gap-2 shadow-sm"
            >
              <Check className="w-4 h-4" /> {saving ? 'Posting…' : 'Post bill'}
            </button>
            <button
              type="button"
              onClick={() => router.push('/admin/vendor-bills')}
              className="px-5 py-2.5 text-sm text-gray-600 bg-gray-100 rounded-xl hover:bg-gray-200"
            >
              Cancel
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">
        {label}
        {required && <span className="text-red-500 ml-0.5">*</span>}
      </label>
      {children}
    </div>
  );
}

function Row({ label, value }: { label: React.ReactNode; value: React.ReactNode }) {
  return (
    <div className="flex justify-between items-center">
      <span className="text-gray-500">{label}</span>
      <span className="font-mono text-gray-900">{value}</span>
    </div>
  );
}
