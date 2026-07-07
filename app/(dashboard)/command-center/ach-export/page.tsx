'use client';

import { useState } from 'react';
import {
  Download, Loader2, DollarSign, ArrowLeft, CheckCircle,
  AlertTriangle, Building2, Search,
} from 'lucide-react';
import Link from 'next/link';

interface ACHBill {
  bill_id: string;
  bill_number: string;
  vendor_name: string;
  vendor_id: string;
  trandate: string;
  due_date: string;
  status: string;
  amount: number;
  memo: string;
  payee_id: string;
  payee_account_number: string;
  payee_type: string;
  enabled_pay_types: string;
  has_payee: boolean;
}

interface FetchResult {
  success: boolean;
  bills: ACHBill[];
  unmapped_vendors: ACHBill[];
  total_count: number;
  mapped_count: number;
  unmapped_count: number;
  total_amount: number;
  error?: string;
}

export default function ACHExportPage() {
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [result, setResult] = useState<FetchResult | null>(null);
  const [selectedBills, setSelectedBills] = useState<Set<string>>(new Set());
  const [includeOpen, setIncludeOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchBills = async () => {
    setLoading(true);
    setError(null);
    setResult(null);
    setSelectedBills(new Set());

    try {
      const params = new URLSearchParams();
      if (includeOpen) params.set('include_open', 'true');

      const res = await fetch(`/api/ach/export?${params.toString()}`);
      const data = await res.json();

      if (!data.success) {
        setError(data.error || 'Failed to fetch bills');
        return;
      }

      setResult(data);
      // Select all mapped bills by default
      setSelectedBills(new Set(data.bills.map((b: ACHBill) => b.bill_id)));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const toggleBill = (billId: string) => {
    setSelectedBills(prev => {
      const next = new Set(prev);
      if (next.has(billId)) next.delete(billId);
      else next.add(billId);
      return next;
    });
  };

  const toggleAll = () => {
    if (!result) return;
    if (selectedBills.size === result.bills.length) {
      setSelectedBills(new Set());
    } else {
      setSelectedBills(new Set(result.bills.map(b => b.bill_id)));
    }
  };

  const selectedTotal = result
    ? result.bills.filter(b => selectedBills.has(b.bill_id)).reduce((sum, b) => sum + b.amount, 0)
    : 0;

  const exportCSV = async () => {
    if (!result || selectedBills.size === 0) return;
    setExporting(true);

    try {
      const selectedBillData = result.bills.filter(b => selectedBills.has(b.bill_id));
      const res = await fetch('/api/ach/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bills: selectedBillData }),
      });

      const data = await res.json();
      if (!data.success) {
        setError(data.error);
        return;
      }

      // Download the CSV
      const blob = new Blob([data.csv], { type: 'text/csv' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = data.filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="p-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex items-center gap-4 mb-6">
        <Link href="/command-center" className="text-gray-400 hover:text-white">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2">
            <Building2 className="w-6 h-6 text-yellow-500" />
            ACH Export — South State
          </h1>
          <p className="text-gray-400 text-sm mt-1">
            Export approved vendor bills as ACH batch for South State import
          </p>
        </div>
      </div>

      {/* Controls */}
      <div className="bg-gray-800 rounded-lg p-4 mb-6 flex items-center gap-4 flex-wrap">
        <label className="flex items-center gap-2 text-sm text-gray-300">
          <input
            type="checkbox"
            checked={includeOpen}
            onChange={e => setIncludeOpen(e.target.checked)}
            className="rounded"
          />
          Include Open/Pending bills
        </label>

        <button
          onClick={fetchBills}
          disabled={loading}
          className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg flex items-center gap-2 disabled:opacity-50"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
          {loading ? 'Loading...' : 'Fetch Approved Bills'}
        </button>

        {result && selectedBills.size > 0 && (
          <button
            onClick={exportCSV}
            disabled={exporting}
            className="px-4 py-2 bg-green-600 hover:bg-green-700 text-white rounded-lg flex items-center gap-2 disabled:opacity-50 ml-auto"
          >
            {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            Export CSV ({selectedBills.size} bills — ${selectedTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })})
          </button>
        )}
      </div>

      {error && (
        <div className="bg-red-900/30 border border-red-700 rounded-lg p-4 mb-6 text-red-300">
          {error}
        </div>
      )}

      {/* Summary Cards */}
      {result && (
        <div className="grid grid-cols-4 gap-4 mb-6">
          <div className="bg-gray-800 rounded-lg p-4">
            <div className="text-gray-400 text-xs uppercase">Total Bills</div>
            <div className="text-2xl font-bold text-white">{result.total_count}</div>
          </div>
          <div className="bg-gray-800 rounded-lg p-4">
            <div className="text-gray-400 text-xs uppercase flex items-center gap-1">
              <CheckCircle className="w-3 h-3 text-green-500" /> ACH Ready
            </div>
            <div className="text-2xl font-bold text-green-400">{result.mapped_count}</div>
          </div>
          <div className="bg-gray-800 rounded-lg p-4">
            <div className="text-gray-400 text-xs uppercase flex items-center gap-1">
              <AlertTriangle className="w-3 h-3 text-yellow-500" /> Missing Payee
            </div>
            <div className="text-2xl font-bold text-yellow-400">{result.unmapped_count}</div>
          </div>
          <div className="bg-gray-800 rounded-lg p-4">
            <div className="text-gray-400 text-xs uppercase flex items-center gap-1">
              <DollarSign className="w-3 h-3 text-blue-500" /> Selected Total
            </div>
            <div className="text-2xl font-bold text-blue-400">
              ${selectedTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })}
            </div>
          </div>
        </div>
      )}

      {/* ACH-Ready Bills Table */}
      {result && result.bills.length > 0 && (
        <div className="bg-gray-800 rounded-lg overflow-hidden mb-6">
          <div className="px-4 py-3 border-b border-gray-700 flex items-center justify-between">
            <h2 className="text-white font-semibold flex items-center gap-2">
              <CheckCircle className="w-4 h-4 text-green-500" />
              ACH-Ready Bills ({result.mapped_count})
            </h2>
            <button onClick={toggleAll} className="text-sm text-blue-400 hover:text-blue-300">
              {selectedBills.size === result.bills.length ? 'Deselect All' : 'Select All'}
            </button>
          </div>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-gray-400 text-xs uppercase border-b border-gray-700">
                <th className="px-4 py-2 text-left w-8"></th>
                <th className="px-4 py-2 text-left">Bill #</th>
                <th className="px-4 py-2 text-left">Vendor</th>
                <th className="px-4 py-2 text-left">Payee ID</th>
                <th className="px-4 py-2 text-left">Date</th>
                <th className="px-4 py-2 text-left">Due Date</th>
                <th className="px-4 py-2 text-left">Status</th>
                <th className="px-4 py-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {result.bills.map(bill => (
                <tr
                  key={bill.bill_id}
                  className={`border-b border-gray-700/50 hover:bg-gray-700/30 cursor-pointer ${
                    selectedBills.has(bill.bill_id) ? 'bg-blue-900/20' : ''
                  }`}
                  onClick={() => toggleBill(bill.bill_id)}
                >
                  <td className="px-4 py-2">
                    <input
                      type="checkbox"
                      checked={selectedBills.has(bill.bill_id)}
                      onChange={() => toggleBill(bill.bill_id)}
                      className="rounded"
                    />
                  </td>
                  <td className="px-4 py-2 text-white font-mono">{bill.bill_number}</td>
                  <td className="px-4 py-2 text-gray-300">{bill.vendor_name}</td>
                  <td className="px-4 py-2 text-green-400 font-mono text-xs">{bill.payee_id}</td>
                  <td className="px-4 py-2 text-gray-400">{bill.trandate}</td>
                  <td className="px-4 py-2 text-gray-400">{bill.due_date || '—'}</td>
                  <td className="px-4 py-2">
                    <span className="px-2 py-0.5 rounded text-xs bg-green-900/50 text-green-300">
                      {bill.status}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-right text-white font-mono">
                    ${bill.amount.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Unmapped Vendors */}
      {result && result.unmapped_vendors.length > 0 && (
        <div className="bg-gray-800 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-700">
            <h2 className="text-yellow-400 font-semibold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4" />
              Missing South State Payee ID ({result.unmapped_count})
            </h2>
            <p className="text-gray-400 text-xs mt-1">
              These vendors need a Southstate Payee ID set on their NetSuite vendor record
            </p>
          </div>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-gray-400 text-xs uppercase border-b border-gray-700">
                <th className="px-4 py-2 text-left">Bill #</th>
                <th className="px-4 py-2 text-left">Vendor</th>
                <th className="px-4 py-2 text-left">Date</th>
                <th className="px-4 py-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {result.unmapped_vendors.map(bill => (
                <tr key={bill.bill_id} className="border-b border-gray-700/50">
                  <td className="px-4 py-2 text-gray-300 font-mono">{bill.bill_number}</td>
                  <td className="px-4 py-2 text-yellow-300">{bill.vendor_name}</td>
                  <td className="px-4 py-2 text-gray-400">{bill.trandate}</td>
                  <td className="px-4 py-2 text-right text-gray-300 font-mono">
                    ${bill.amount.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Empty State */}
      {!result && !loading && (
        <div className="bg-gray-800 rounded-lg p-12 text-center">
          <Building2 className="w-12 h-12 text-gray-600 mx-auto mb-4" />
          <h3 className="text-gray-400 text-lg mb-2">ACH Batch Export</h3>
          <p className="text-gray-500 text-sm mb-4">
            Click &quot;Fetch Approved Bills&quot; to load vendor bills ready for ACH payment.
            <br />
            Bills will be matched to South State payee IDs for CSV export.
          </p>
        </div>
      )}
    </div>
  );
}
