'use client';

// Payroll Items — register NetSuite payroll items in this app so the Edit
// Employee dropdowns can pick them up. Items are CREATED in NetSuite first;
// here you just enter the NS internal ID + name + type + master pay code.
// master_pay_code = "Overtime Premium" flags it as an OT item.

import Link from 'next/link';
import { useState, useEffect, useCallback } from 'react';
import { ArrowLeft, Plus, Loader2, AlertCircle, Tag, Power } from 'lucide-react';

interface PayrollItem {
  internal_id: number;
  name: string;
  item_type: string;
  master_pay_code: string;
  is_overtime: boolean;
  is_active: boolean;
  updated_at: string;
}

const ITEM_TYPES = ['Wage', 'Salary', 'Sick', 'Vacation', 'Holiday'] as const;
const MASTER_PAY_CODES = [
  'Regular',
  'Overtime Premium',
  'Holiday Pay',
  'Sick Pay',
  'Paid Time Off - Taxable',
] as const;

export default function PayrollItemsPage() {
  const [items, setItems] = useState<PayrollItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);

  const [internalId, setInternalId] = useState('');
  const [name, setName] = useState('');
  const [itemType, setItemType] = useState<typeof ITEM_TYPES[number]>('Wage');
  const [masterPayCode, setMasterPayCode] = useState<typeof MASTER_PAY_CODES[number]>('Regular');

  const fetchItems = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/workforce/netsuite-payroll-items?include_inactive=1');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load');
      setItems(data.items ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchItems(); }, [fetchItems]);

  const resetForm = () => {
    setInternalId('');
    setName('');
    setItemType('Wage');
    setMasterPayCode('Regular');
  };

  async function addItem() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/workforce/netsuite-payroll-items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          internal_id: Number(internalId),
          name,
          item_type: itemType,
          master_pay_code: masterPayCode,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to add');
      resetForm();
      setShowForm(false);
      await fetchItems();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to add');
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(item: PayrollItem) {
    setError(null);
    try {
      const res = await fetch('/api/workforce/netsuite-payroll-items', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ internal_id: item.internal_id, is_active: !item.is_active }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update');
      await fetchItems();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update');
    }
  }

  const regularItems = items.filter((i) => !i.is_overtime);
  const overtimeItems = items.filter((i) => i.is_overtime);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* header */}
      <div className="flex items-center justify-between">
        <div>
          <Link
            href="/admin/workforce/payroll"
            className="text-sm text-gray-500 hover:text-gray-700 flex items-center gap-1 mb-2"
          >
            <ArrowLeft className="w-4 h-4" /> Back to Payroll
          </Link>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
            <div className="w-10 h-10 bg-violet-100 rounded-xl flex items-center justify-center">
              <Tag className="w-5 h-5 text-violet-600" />
            </div>
            Payroll Items
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            Register NetSuite payroll items so they appear in the Edit Employee dropdowns. Create the item in
            NetSuite first, then enter the same <span className="font-mono">internal ID</span> here.
          </p>
        </div>
        <button
          onClick={() => setShowForm((v) => !v)}
          className="px-4 py-2.5 text-sm text-white bg-violet-600 rounded-xl hover:bg-violet-700 flex items-center gap-2 shadow-sm transition-colors"
        >
          <Plus className="w-4 h-4" /> Add item
        </button>
      </div>

      {/* error */}
      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />
          <p className="text-sm text-red-700">{error}</p>
        </div>
      )}

      {/* add form */}
      {showForm && (
        <div className="bg-white border border-gray-200 rounded-2xl shadow-sm p-6 space-y-4">
          <h2 className="text-sm font-semibold text-gray-900">Add Payroll Item</h2>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">NetSuite internal ID</label>
              <input
                type="number"
                inputMode="numeric"
                value={internalId}
                onChange={(e) => setInternalId(e.target.value)}
                placeholder="e.g. 115"
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Name</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Driver 6"
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Item Type</label>
              <select
                value={itemType}
                onChange={(e) => setItemType(e.target.value as typeof ITEM_TYPES[number])}
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
              >
                {ITEM_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Master Pay Code</label>
              <select
                value={masterPayCode}
                onChange={(e) => setMasterPayCode(e.target.value as typeof MASTER_PAY_CODES[number])}
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
              >
                {MASTER_PAY_CODES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
          </div>
          <p className="text-xs text-gray-500">
            Pick <span className="font-medium">Overtime Premium</span> for OT items — that's how the
            employee OT dropdown picks them up.
          </p>
          <div className="flex items-center gap-2 justify-end">
            <button
              onClick={() => { resetForm(); setShowForm(false); }}
              className="px-4 py-2 text-sm text-gray-700 bg-white border border-gray-200 rounded-xl hover:bg-gray-50"
            >
              Cancel
            </button>
            <button
              onClick={addItem}
              disabled={saving || !internalId || !name}
              className="px-4 py-2 text-sm text-white bg-violet-600 rounded-xl hover:bg-violet-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              Save
            </button>
          </div>
        </div>
      )}

      {/* lists */}
      {loading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="w-6 h-6 text-violet-600 animate-spin" />
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ItemTable title="Regular" items={regularItems} onToggle={toggleActive} />
          <ItemTable title="Overtime" items={overtimeItems} onToggle={toggleActive} />
        </div>
      )}
    </div>
  );
}

function ItemTable({
  title, items, onToggle,
}: {
  title: string;
  items: PayrollItem[];
  onToggle: (i: PayrollItem) => void;
}) {
  return (
    <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
      <div className="px-5 py-3 border-b border-gray-100 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
        <span className="text-xs text-gray-500">{items.length} item{items.length === 1 ? '' : 's'}</span>
      </div>
      <table className="w-full text-sm">
        <thead className="bg-gray-50 text-xs text-gray-500 uppercase tracking-wide">
          <tr>
            <th className="text-left px-4 py-2 font-medium">NS ID</th>
            <th className="text-left px-4 py-2 font-medium">Name</th>
            <th className="text-left px-4 py-2 font-medium">Type</th>
            <th className="text-left px-4 py-2 font-medium">Pay Code</th>
            <th className="text-right px-4 py-2 font-medium">Status</th>
          </tr>
        </thead>
        <tbody>
          {items.length === 0 ? (
            <tr><td colSpan={5} className="px-4 py-8 text-center text-gray-400">No items.</td></tr>
          ) : items.map((i) => (
            <tr key={i.internal_id} className={`border-t border-gray-100 ${i.is_active ? '' : 'opacity-50'}`}>
              <td className="px-4 py-2 font-mono text-xs text-gray-600">{i.internal_id}</td>
              <td className="px-4 py-2 text-gray-900">{i.name}</td>
              <td className="px-4 py-2 text-gray-600">{i.item_type}</td>
              <td className="px-4 py-2 text-gray-600">{i.master_pay_code}</td>
              <td className="px-4 py-2 text-right">
                <button
                  onClick={() => onToggle(i)}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium ${
                    i.is_active
                      ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                      : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  }`}
                  title={i.is_active ? 'Deactivate' : 'Reactivate'}
                >
                  <Power className="w-3 h-3" />
                  {i.is_active ? 'Active' : 'Inactive'}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
