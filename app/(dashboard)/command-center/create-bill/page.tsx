'use client';

import { useState, useEffect, useCallback, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowLeft, Loader2, Plus, Trash2, Search, Check, DollarSign,
  FileText, AlertCircle, CheckCircle2, X, Mail, Paperclip,
} from 'lucide-react';

interface COAAccount {
  id: string;
  number: string;
  name: string;
  display_name: string;
  type: string;
  description: string;
}

interface Vendor {
  id: string;
  name: string;
  company_name: string;
  email: string;
}

interface ExpenseLine {
  id: number;
  account_id: string;
  account_name: string;
  amount: string;
  memo: string;
}

function CreateBillContent() {
  const searchParams = useSearchParams();

  // Source email context (when coming from email-todo)
  const sourceEmailId = searchParams.get('email_id');
  const sourceVendor = searchParams.get('vendor') || '';
  const sourceSubject = searchParams.get('subject') || '';
  const sourceMailbox = searchParams.get('mailbox') || '';
  const sourceMessageId = searchParams.get('messageId') || '';

  // Vendor
  const [vendorSearch, setVendorSearch] = useState(sourceVendor);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [vendorLoading, setVendorLoading] = useState(false);
  const [selectedVendor, setSelectedVendor] = useState<Vendor | null>(null);
  const [showVendorDropdown, setShowVendorDropdown] = useState(false);

  // Bill details
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(new Date().toISOString().split('T')[0]);
  const [dueDate, setDueDate] = useState('');
  const [memo, setMemo] = useState(sourceSubject ? `From email: ${sourceSubject}` : '');

  // Expense lines
  const [lines, setLines] = useState<ExpenseLine[]>([
    { id: 1, account_id: '', account_name: '', amount: '', memo: '' },
  ]);
  const [nextLineId, setNextLineId] = useState(2);

  // COA search
  const [coaSearch, setCoaSearch] = useState('');
  const [coaResults, setCoaResults] = useState<COAAccount[]>([]);
  const [coaLoading, setCoaLoading] = useState(false);
  const [activeLineId, setActiveLineId] = useState<number | null>(null);
  const [coaTypes, setCoaTypes] = useState<{ type: string; count: number }[]>([]);
  const [coaTypeFilter, setCoaTypeFilter] = useState('');

  // Submission
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<{ success: boolean; bill_number?: string; error?: string } | null>(null);

  // Sync COA on first load
  const [coaSynced, setCoaSynced] = useState(false);
  useEffect(() => {
    // Check if COA has data
    fetch('/api/netsuite?action=coa&search=')
      .then(r => r.json())
      .then(d => {
        if (d.success && d.count > 0) {
          setCoaSynced(true);
        }
      })
      .catch(() => {});
    // Load COA types
    fetch('/api/netsuite?action=coa-types')
      .then(r => r.json())
      .then(d => { if (d.success) setCoaTypes(d.types || []); })
      .catch(() => {});
    // Auto-search vendor if coming from email
    if (sourceVendor) {
      setShowVendorDropdown(true);
      fetch(`/api/netsuite?action=vendors&search=${encodeURIComponent(sourceVendor)}`)
        .then(r => r.json())
        .then(d => {
          if (d.success && d.vendors?.length > 0) {
            setVendors(d.vendors);
          }
        })
        .catch(() => {});
    }
  }, []);

  // Vendor search
  const searchVendors = useCallback(async (text: string) => {
    if (text.length < 2) { setVendors([]); return; }
    setVendorLoading(true);
    try {
      const res = await fetch(`/api/netsuite?action=vendors&search=${encodeURIComponent(text)}`);
      const data = await res.json();
      if (data.success) setVendors(data.vendors || []);
    } catch (err) { console.error(err); }
    setVendorLoading(false);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => { if (vendorSearch && !selectedVendor) searchVendors(vendorSearch); }, 300);
    return () => clearTimeout(timer);
  }, [vendorSearch, selectedVendor, searchVendors]);

  // COA search
  const searchCOA = useCallback(async (text: string) => {
    if (text.length < 1) { setCoaResults([]); return; }
    setCoaLoading(true);
    try {
      const typeParam = coaTypeFilter ? `&type=${encodeURIComponent(coaTypeFilter)}` : '';
      const res = await fetch(`/api/netsuite?action=coa&search=${encodeURIComponent(text)}${typeParam}`);
      const data = await res.json();
      if (data.success) setCoaResults(data.accounts || []);
    } catch (err) { console.error(err); }
    setCoaLoading(false);
  }, [coaTypeFilter]);

  useEffect(() => {
    const timer = setTimeout(() => { if (coaSearch) searchCOA(coaSearch); }, 300);
    return () => clearTimeout(timer);
  }, [coaSearch, searchCOA]);

  // Sync COA from NetSuite
  const syncCOA = async () => {
    setCoaLoading(true);
    try {
      const res = await fetch('/api/netsuite?action=sync-coa');
      const data = await res.json();
      if (data.success) setCoaSynced(true);
    } catch (err) { console.error(err); }
    setCoaLoading(false);
  };

  // Line management
  const addLine = () => {
    setLines([...lines, { id: nextLineId, account_id: '', account_name: '', amount: '', memo: '' }]);
    setNextLineId(nextLineId + 1);
  };

  const removeLine = (id: number) => {
    if (lines.length <= 1) return;
    setLines(lines.filter(l => l.id !== id));
  };

  const updateLine = (id: number, field: keyof ExpenseLine, value: string) => {
    setLines(lines.map(l => l.id === id ? { ...l, [field]: value } : l));
  };

  const selectAccount = (lineId: number, account: COAAccount) => {
    setLines(lines.map(l => l.id === lineId ? { ...l, account_id: account.id, account_name: `${account.number} ${account.name}` } : l));
    setActiveLineId(null);
    setCoaSearch('');
    setCoaResults([]);
  };

  // Total
  const total = lines.reduce((sum, l) => sum + (parseFloat(l.amount) || 0), 0);

  // Submit
  const handleSubmit = async () => {
    if (!selectedVendor) return;
    const validLines = lines.filter(l => l.account_id && parseFloat(l.amount) > 0);
    if (validLines.length === 0) return;

    setSubmitting(true);
    setResult(null);
    try {
      const res = await fetch('/api/netsuite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create-standalone-bill',
          vendor_id: selectedVendor.id,
          invoice_number: invoiceNumber || undefined,
          invoice_date: invoiceDate || undefined,
          due_date: dueDate || undefined,
          memo: memo || undefined,
          expense_lines: validLines.map(l => ({
            account_id: l.account_id,
            amount: parseFloat(l.amount),
            memo: l.memo || undefined,
          })),
        }),
      });
      const data = await res.json();
      setResult(data);
      // If bill created successfully and came from an email, mark it as resolved
      if (data.success && sourceEmailId) {
        try {
          await fetch('/api/agent/email', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'resolve',
              id: parseInt(sourceEmailId),
              resolved: true,
              note: `Bill #${data.bill_number} created in NetSuite`,
            }),
          });
        } catch (e) { /* best effort */ }
      }
    } catch (err: any) {
      setResult({ success: false, error: err.message });
    }
    setSubmitting(false);
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Header */}
      <div>
        <Link href="/command-center" className="text-sm text-blue-600 hover:text-blue-800 flex items-center gap-1 mb-2">
          <ArrowLeft className="w-3.5 h-3.5" /> Command Center
        </Link>
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
          <div className="w-10 h-10 bg-emerald-100 rounded-xl flex items-center justify-center">
            <FileText className="w-5 h-5 text-emerald-600" />
          </div>
          Create Bill (No PO)
        </h1>
        <p className="text-sm text-gray-500 mt-1">Create a vendor bill coded to GL accounts — for utilities, services, and misc expenses</p>
      </div>

      {/* Email source context */}
      {sourceEmailId && (
        <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 flex items-center gap-3">
          <Mail className="w-5 h-5 text-blue-500 flex-shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-blue-900 truncate">{sourceSubject || 'Email'}</p>
            <p className="text-xs text-blue-600">From: {sourceVendor} &middot; {sourceMailbox}</p>
          </div>
          {sourceMailbox && sourceMessageId && (
            <Link
              href={`/command-center/email?mailbox=${encodeURIComponent(sourceMailbox)}&messageId=${encodeURIComponent(sourceMessageId)}`}
              className="text-xs text-blue-700 font-medium hover:text-blue-900 flex items-center gap-1 flex-shrink-0"
            >
              <Paperclip className="w-3 h-3" /> View Email
            </Link>
          )}
        </div>
      )}

      {/* COA sync notice */}
      {!coaSynced && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-amber-600" />
            <span className="text-sm text-amber-700">Chart of Accounts not synced yet</span>
          </div>
          <button onClick={syncCOA} disabled={coaLoading}
            className="px-3 py-1.5 text-xs bg-amber-600 text-white rounded-lg hover:bg-amber-700 disabled:opacity-50">
            {coaLoading ? 'Syncing...' : 'Sync from NetSuite'}
          </button>
        </div>
      )}

      {/* Result */}
      {result && (
        <div className={`rounded-xl p-4 flex items-center justify-between ${result.success ? 'bg-emerald-50 border border-emerald-200' : 'bg-red-50 border border-red-200'}`}>
          <div className="flex items-center gap-2">
            {result.success ? <CheckCircle2 className="w-5 h-5 text-emerald-600" /> : <AlertCircle className="w-5 h-5 text-red-600" />}
            <span className={`text-sm font-medium ${result.success ? 'text-emerald-700' : 'text-red-700'}`}>
              {result.success ? `Bill #${result.bill_number} created successfully` : result.error}
            </span>
          </div>
          <button onClick={() => setResult(null)}><X className="w-4 h-4 text-gray-400" /></button>
        </div>
      )}

      {/* Vendor selection */}
      <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
        <h2 className="text-sm font-semibold text-gray-700 uppercase tracking-wide mb-4">Vendor</h2>
        {selectedVendor ? (
          <div className="flex items-center gap-3 p-3 bg-blue-50 border border-blue-200 rounded-xl">
            <div className="w-8 h-8 bg-blue-100 rounded-full flex items-center justify-center text-blue-700 font-bold text-sm">
              {selectedVendor.name.charAt(0)}
            </div>
            <div className="flex-1">
              <p className="text-sm font-medium text-gray-900">{selectedVendor.name}</p>
              {selectedVendor.email && <p className="text-xs text-gray-500">{selectedVendor.email}</p>}
            </div>
            <button onClick={() => { setSelectedVendor(null); setVendorSearch(''); }}
              className="text-xs text-blue-600 hover:text-blue-800 font-medium">Change</button>
          </div>
        ) : (
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input
              type="text"
              placeholder="Search vendors by name..."
              value={vendorSearch}
              onChange={(e) => { setVendorSearch(e.target.value); setShowVendorDropdown(true); }}
              onFocus={() => setShowVendorDropdown(true)}
              className="w-full pl-10 pr-4 py-3 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
            />
            {vendorLoading && <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 animate-spin text-gray-400" />}
            {showVendorDropdown && vendors.length > 0 && (
              <div className="absolute z-20 left-0 right-0 top-full mt-1 bg-white border border-gray-200 rounded-xl shadow-lg max-h-60 overflow-y-auto">
                {vendors.map(v => (
                  <button key={v.id}
                    onClick={() => { setSelectedVendor(v); setShowVendorDropdown(false); setVendorSearch(v.name); }}
                    className="w-full text-left px-4 py-2.5 hover:bg-blue-50 text-sm flex items-center gap-3 transition-colors"
                  >
                    <div className="w-7 h-7 bg-gray-100 rounded-full flex items-center justify-center text-gray-600 font-semibold text-xs">
                      {v.name.charAt(0)}
                    </div>
                    <div>
                      <p className="text-gray-900 font-medium">{v.name}</p>
                      {v.email && <p className="text-xs text-gray-400">{v.email}</p>}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bill details */}
      <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
        <h2 className="text-sm font-semibold text-gray-700 uppercase tracking-wide mb-4">Bill Details</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Invoice #</label>
            <input type="text" value={invoiceNumber} onChange={e => setInvoiceNumber(e.target.value)}
              placeholder="e.g. INV-12345"
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400" />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Invoice Date</label>
            <input type="date" value={invoiceDate} onChange={e => setInvoiceDate(e.target.value)}
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400" />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Due Date</label>
            <input type="date" value={dueDate} onChange={e => setDueDate(e.target.value)}
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400" />
          </div>
        </div>
        <div className="mt-4">
          <label className="block text-xs font-medium text-gray-600 mb-1">Memo</label>
          <input type="text" value={memo} onChange={e => setMemo(e.target.value)}
            placeholder="Optional description..."
            className="w-full px-3 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400" />
        </div>
      </div>

      {/* Expense lines */}
      <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-semibold text-gray-700 uppercase tracking-wide">Expense Lines</h2>
          <div className="flex items-center gap-2">
            {coaTypes.length > 0 && (
              <select value={coaTypeFilter} onChange={e => setCoaTypeFilter(e.target.value)}
                className="text-xs border border-gray-300 rounded-lg px-2 py-1">
                <option value="">All account types</option>
                {coaTypes.map(t => (
                  <option key={t.type} value={t.type}>{t.type} ({t.count})</option>
                ))}
              </select>
            )}
            <button onClick={addLine}
              className="flex items-center gap-1 px-3 py-1.5 text-xs bg-blue-50 text-blue-700 rounded-lg hover:bg-blue-100 font-medium">
              <Plus className="w-3.5 h-3.5" /> Add Line
            </button>
          </div>
        </div>

        <div className="space-y-3">
          {lines.map((line, idx) => (
            <div key={line.id} className="flex items-start gap-3 p-3 bg-gray-50 rounded-xl border border-gray-100">
              <span className="text-xs text-gray-400 font-mono mt-3 w-5">{idx + 1}</span>

              {/* Account picker */}
              <div className="flex-1 relative">
                <label className="block text-[10px] font-semibold text-gray-500 uppercase mb-1">GL Account</label>
                {line.account_id ? (
                  <div className="flex items-center gap-2 px-3 py-2 bg-white border border-gray-200 rounded-lg">
                    <span className="text-xs text-gray-800 flex-1">{line.account_name}</span>
                    <button onClick={() => updateLine(line.id, 'account_id', '')} className="text-gray-400 hover:text-red-500">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <div className="relative">
                    <input
                      type="text"
                      placeholder="Search by name or number..."
                      value={activeLineId === line.id ? coaSearch : ''}
                      onFocus={() => { setActiveLineId(line.id); setCoaSearch(''); }}
                      onChange={e => setCoaSearch(e.target.value)}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                    />
                    {activeLineId === line.id && coaResults.length > 0 && (
                      <div className="absolute z-30 left-0 right-0 top-full mt-1 bg-white border border-gray-200 rounded-xl shadow-lg max-h-48 overflow-y-auto">
                        {coaResults.map(acc => (
                          <button key={acc.id}
                            onClick={() => selectAccount(line.id, acc)}
                            className="w-full text-left px-3 py-2 hover:bg-blue-50 text-xs flex items-center gap-2 transition-colors border-b border-gray-50"
                          >
                            <span className="font-mono text-gray-400 w-12">{acc.number}</span>
                            <span className="text-gray-800 flex-1">{acc.name}</span>
                            <span className="text-[10px] text-gray-400">{acc.type}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Amount */}
              <div className="w-32">
                <label className="block text-[10px] font-semibold text-gray-500 uppercase mb-1">Amount</label>
                <div className="relative">
                  <DollarSign className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
                  <input
                    type="number"
                    step="0.01"
                    value={line.amount}
                    onChange={e => updateLine(line.id, 'amount', e.target.value)}
                    placeholder="0.00"
                    className="w-full pl-7 pr-2 py-2 border border-gray-300 rounded-lg text-xs font-mono focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                  />
                </div>
              </div>

              {/* Memo */}
              <div className="w-40">
                <label className="block text-[10px] font-semibold text-gray-500 uppercase mb-1">Line Memo</label>
                <input
                  type="text"
                  value={line.memo}
                  onChange={e => updateLine(line.id, 'memo', e.target.value)}
                  placeholder="Optional..."
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                />
              </div>

              {/* Remove */}
              <button onClick={() => removeLine(line.id)} disabled={lines.length <= 1}
                className="mt-6 p-1.5 text-gray-300 hover:text-red-500 disabled:opacity-30">
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>

        {/* Total */}
        <div className="mt-4 flex items-center justify-end gap-4 pt-4 border-t border-gray-200">
          <span className="text-sm text-gray-500">Total:</span>
          <span className="text-xl font-bold text-gray-900">
            ${total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </span>
        </div>
      </div>

      {/* Submit */}
      <div className="flex items-center justify-between pb-8">
        <p className="text-xs text-gray-400">
          {!selectedVendor ? 'Select a vendor to continue' :
           lines.every(l => !l.account_id || !l.amount) ? 'Add at least one coded expense line' :
           'Ready to create bill in NetSuite'}
        </p>
        <button
          onClick={handleSubmit}
          disabled={submitting || !selectedVendor || lines.every(l => !l.account_id || !parseFloat(l.amount))}
          className="flex items-center gap-2 px-6 py-3 bg-emerald-600 text-white font-semibold rounded-xl hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed shadow-sm transition-colors"
        >
          {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
          {submitting ? 'Creating Bill...' : 'Create Bill in NetSuite'}
        </button>
      </div>
    </div>
  );
}

export default function CreateBillPage() {
  return (
    <Suspense fallback={<div className="flex items-center justify-center py-16"><Loader2 className="w-6 h-6 animate-spin text-gray-400" /></div>}>
      <CreateBillContent />
    </Suspense>
  );
}
