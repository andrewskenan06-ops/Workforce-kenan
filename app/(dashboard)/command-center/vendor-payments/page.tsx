'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import {
  ArrowLeft, Loader2, RefreshCw, Upload, Building2,
  CheckCircle, AlertTriangle, Search, Plus, Zap,
} from 'lucide-react';

interface Recipient {
  id: number;
  vendor_name: string;
  vendor_id: string | null;
  mercury_recipient_id: string | null;
  mercury_recipient_name: string | null;
  account_number: string | null;
  routing_number: string | null;
  account_type: string;
  payee_type: string;
  southstate_payee_id: string | null;
  status: string;
  created_at: string;
}

interface UnmappedVendor {
  vendor_name: string;
  vendor_id: string;
  bill_count: number;
  total_owed: number;
}

// South State payee data from the PDF report
const SOUTHSTATE_PAYEES = [
  { vendor_name: 'Justin Andrews', payee_id: '159', payee_type: 'INDIVIDUAL', account_number: '1010226150998' },
  { vendor_name: '7 Rave Inc.', payee_id: '7 Rave Inc.', payee_type: 'BUSINESS', account_number: '7200062' },
  { vendor_name: 'Action Tire', payee_id: 'Action Tire', payee_type: 'BUSINESS', account_number: '8160013465' },
  { vendor_name: 'Atlanta Fuel', payee_id: 'Atlanta Fuel', payee_type: 'BUSINESS', account_number: '0005244620134' },
  { vendor_name: 'Atlanta Forkilift', payee_id: 'Atl Forklift', payee_type: 'BUSINESS', account_number: '800109044750' },
  { vendor_name: 'Battle Lumber', payee_id: 'Battle Lumber', payee_type: 'BUSINESS', account_number: '1021471352' },
  { vendor_name: 'Bonn Properties, LLC', payee_id: 'CIBC', payee_type: 'BUSINESS', account_number: '291037693930' },
  { vendor_name: 'Butler Sand', payee_id: 'Butler', payee_type: 'BUSINESS', account_number: '2048620385' },
  { vendor_name: 'CMtn Stone', payee_id: 'Cumberland', payee_type: 'BUSINESS', account_number: '13080767' },
  { vendor_name: 'Contivio Corp', payee_id: 'Contivio', payee_type: 'BUSINESS', account_number: '872-280-433' },
  { vendor_name: 'Cooks PineStraw', payee_id: 'Cookss', payee_type: 'BUSINESS', account_number: '000109635293' },
  { vendor_name: 'Complete Resource M', payee_id: 'CRM', payee_type: 'BUSINESS', account_number: '5026307' },
  { vendor_name: 'Crusher Works', payee_id: 'Crusher', payee_type: 'BUSINESS', account_number: '1110191325' },
  { vendor_name: 'Custominted Creative', payee_id: 'Kara', payee_type: 'INDIVIDUAL', account_number: '7103611260' },
  { vendor_name: 'Custom Stone Handlers', payee_id: 'CSH', payee_type: 'BUSINESS', account_number: '0007331' },
  { vendor_name: 'Delaware', payee_id: 'Delaware Q', payee_type: 'BUSINESS', account_number: '2000271790927' },
  { vendor_name: 'Elmore Sand & Gravel', payee_id: 'Elmore Sand', payee_type: 'BUSINESS', account_number: '1001653906' },
  { vendor_name: 'Garick LLC', payee_id: 'Garick', payee_type: 'BUSINESS', account_number: '01663362304' },
  { vendor_name: 'Ga Soil Co', payee_id: 'Ga Soil', payee_type: 'BUSINESS', account_number: '2577631' },
  { vendor_name: 'Grier Bros', payee_id: 'Grier', payee_type: 'BUSINESS', account_number: '1110024443713' },
  { vendor_name: 'High Bridge', payee_id: 'High Bridge', payee_type: 'BUSINESS', account_number: '1770003703' },
  { vendor_name: 'Lewis Contracting', payee_id: 'Lewis', payee_type: 'BUSINESS', account_number: '2049431998' },
  { vendor_name: 'National Cement', payee_id: 'Natcem', payee_type: 'BUSINESS', account_number: '0079076254' },
  { vendor_name: 'Natures Choice', payee_id: 'Natures Choice', payee_type: 'BUSINESS', account_number: '04030176' },
  { vendor_name: 'Nextran', payee_id: 'Nextran', payee_type: 'BUSINESS', account_number: '2000660891275' },
  { vendor_name: 'Oracle', payee_id: 'Oracle Finance', payee_type: 'BUSINESS', account_number: '1499827093' },
  { vendor_name: 'Palmetto Industries', payee_id: 'Palmetto', payee_type: 'BUSINESS', account_number: '0245773408' },
  { vendor_name: 'Rockmart', payee_id: 'Rock', payee_type: 'BUSINESS', account_number: '147492' },
  { vendor_name: 'Silvara Stone', payee_id: 'Silvara', payee_type: 'BUSINESS', account_number: '86636972' },
  { vendor_name: 'SLD Transport, Inc', payee_id: 'SLD', payee_type: 'BUSINESS', account_number: '2202877' },
  { vendor_name: 'Solid Ground Services', payee_id: 'Solid Ground', payee_type: 'BUSINESS', account_number: '1017516095' },
  { vendor_name: 'SRW Products', payee_id: 'SRW', payee_type: 'BUSINESS', account_number: '635591' },
  { vendor_name: 'Toyota Materials', payee_id: 'Toyota', payee_type: 'BUSINESS', account_number: '7782859008' },
  { vendor_name: 'Urban Industries', payee_id: 'Urban Ind', payee_type: 'BUSINESS', account_number: '700474852' },
  { vendor_name: 'Wells Fargo Equipment Finance, Inc', payee_id: 'WF Bank', payee_type: 'BUSINESS', account_number: '4175553957' },
];

export default function VendorPaymentsPage() {
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [unmapped, setUnmapped] = useState<UnmappedVendor[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchFilter, setSearchFilter] = useState('');
  const [tab, setTab] = useState<'all' | 'active' | 'needs_routing' | 'unmapped'>('all');

  // Import state
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<string | null>(null);

  // Create recipients state
  const [creating, setCreating] = useState(false);
  const [createResult, setCreateResult] = useState<string | null>(null);

  // Inline edit
  const [editingRouting, setEditingRouting] = useState<string | null>(null);
  const [routingInput, setRoutingInput] = useState('');

  // Add new vendor
  const [showAdd, setShowAdd] = useState(false);
  const [newVendor, setNewVendor] = useState({ vendor_name: '', routing_number: '', account_number: '', account_type: 'checking' });
  const [addLoading, setAddLoading] = useState(false);

  async function fetchData() {
    setLoading(true);
    try {
      const [recipRes, unmappedRes] = await Promise.all([
        fetch('/api/mercury/recipients?action=list'),
        fetch('/api/mercury/recipients?action=unmapped'),
      ]);
      const recipData = await recipRes.json();
      const unmappedData = await unmappedRes.json();
      if (recipData.success) setRecipients(recipData.recipients || []);
      if (unmappedData.success) setUnmapped(unmappedData.unmapped_vendors || []);
    } catch (err) {
      console.error('Fetch error:', err);
    }
    setLoading(false);
  }

  useEffect(() => { fetchData(); }, []);

  // Import South State payees
  async function importSouthState() {
    setImporting(true);
    setImportResult(null);
    try {
      const res = await fetch('/api/mercury/recipients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'bulk_import', payees: SOUTHSTATE_PAYEES }),
      });
      const data = await res.json();
      if (data.success) {
        setImportResult(`Imported ${data.imported} vendors. ${data.errors?.length || 0} errors.`);
        await fetchData();
      } else {
        setImportResult(`Error: ${data.error}`);
      }
    } catch (err: any) {
      setImportResult(`Error: ${err.message}`);
    }
    setImporting(false);
  }

  // Save routing number
  async function saveRouting(vendorName: string) {
    if (!routingInput.trim()) return;
    try {
      const res = await fetch('/api/mercury/recipients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'update_routing', vendor_name: vendorName, routing_number: routingInput.trim() }),
      });
      const data = await res.json();
      if (data.success) {
        setEditingRouting(null);
        setRoutingInput('');
        await fetchData();
      }
    } catch (err) {
      console.error('Save routing error:', err);
    }
  }

  // Bulk create Mercury recipients
  async function bulkCreateRecipients() {
    setCreating(true);
    setCreateResult(null);
    try {
      const res = await fetch('/api/mercury/recipients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'bulk_create' }),
      });
      const data = await res.json();
      if (data.success) {
        setCreateResult(`Created ${data.created} Mercury recipients. ${data.errors?.length || 0} errors.`);
        await fetchData();
      } else {
        setCreateResult(`Error: ${data.error}`);
      }
    } catch (err: any) {
      setCreateResult(`Error: ${err.message}`);
    }
    setCreating(false);
  }

  // Add new vendor
  async function addVendor() {
    if (!newVendor.vendor_name || !newVendor.routing_number || !newVendor.account_number) return;
    setAddLoading(true);
    try {
      const res = await fetch('/api/mercury/recipients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'create', ...newVendor }),
      });
      const data = await res.json();
      if (data.success) {
        setShowAdd(false);
        setNewVendor({ vendor_name: '', routing_number: '', account_number: '', account_type: 'checking' });
        await fetchData();
      }
    } catch (err) {
      console.error('Add vendor error:', err);
    }
    setAddLoading(false);
  }

  // Filter
  const filteredRecipients = recipients.filter(r => {
    if (searchFilter && !r.vendor_name.toLowerCase().includes(searchFilter.toLowerCase())) return false;
    if (tab === 'active') return r.status === 'active';
    if (tab === 'needs_routing') return !r.routing_number;
    return true;
  });

  const activeCount = recipients.filter(r => r.status === 'active').length;
  const needsRoutingCount = recipients.filter(r => !r.routing_number).length;
  const readyCount = recipients.filter(r => r.routing_number && !r.mercury_recipient_id).length;

  return (
    <div className="space-y-4 max-w-6xl">
      {/* Header */}
      <div>
        <Link href="/command-center/open-bills" className="text-sm text-blue-600 hover:text-blue-800 flex items-center gap-1 mb-2">
          <ArrowLeft className="w-3.5 h-3.5" /> Open Bills
        </Link>
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
              <Building2 className="w-6 h-6 text-indigo-500" /> Vendor Payment Setup
            </h1>
            <p className="text-sm text-gray-500 mt-0.5">Map vendors to Mercury recipients for ACH payments</p>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={() => setShowAdd(!showAdd)}
              className="px-3 py-1.5 bg-blue-600 text-white rounded-lg text-xs font-medium hover:bg-blue-700 flex items-center gap-1">
              <Plus className="w-3 h-3" /> Add Vendor
            </button>
            <button onClick={fetchData} disabled={loading}
              className="px-3 py-1.5 bg-white border border-gray-300 text-gray-600 rounded-lg text-xs font-medium hover:bg-gray-50 flex items-center gap-1">
              {loading ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />} Refresh
            </button>
          </div>
        </div>
      </div>

      {/* Alerts */}
      {importResult && (
        <div className={`rounded-lg px-4 py-2 text-xs flex items-center justify-between ${importResult.includes('Error') ? 'bg-red-50 text-red-700' : 'bg-green-50 text-green-700'}`}>
          {importResult}
          <button onClick={() => setImportResult(null)} className="underline ml-2">Dismiss</button>
        </div>
      )}
      {createResult && (
        <div className={`rounded-lg px-4 py-2 text-xs flex items-center justify-between ${createResult.includes('Error') ? 'bg-red-50 text-red-700' : 'bg-green-50 text-green-700'}`}>
          {createResult}
          <button onClick={() => setCreateResult(null)} className="underline ml-2">Dismiss</button>
        </div>
      )}

      {/* Add vendor form */}
      {showAdd && (
        <div className="bg-blue-50 border border-blue-200 rounded-xl p-4">
          <h3 className="text-sm font-semibold text-blue-800 mb-3">Add New Vendor Recipient</h3>
          <div className="grid grid-cols-4 gap-3">
            <input type="text" placeholder="Vendor name" value={newVendor.vendor_name}
              onChange={e => setNewVendor(prev => ({ ...prev, vendor_name: e.target.value }))}
              className="px-3 py-2 border border-gray-300 rounded-lg text-sm" />
            <input type="text" placeholder="Routing number" value={newVendor.routing_number}
              onChange={e => setNewVendor(prev => ({ ...prev, routing_number: e.target.value }))}
              className="px-3 py-2 border border-gray-300 rounded-lg text-sm" />
            <input type="text" placeholder="Account number" value={newVendor.account_number}
              onChange={e => setNewVendor(prev => ({ ...prev, account_number: e.target.value }))}
              className="px-3 py-2 border border-gray-300 rounded-lg text-sm" />
            <button onClick={addVendor} disabled={addLoading || !newVendor.vendor_name}
              className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 disabled:bg-gray-300 flex items-center justify-center gap-1">
              {addLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />} Create in Mercury
            </button>
          </div>
        </div>
      )}

      {/* Summary Cards */}
      <div className="grid grid-cols-4 gap-3">
        <div className="bg-white border border-gray-200 rounded-xl p-3 text-center">
          <p className="text-2xl font-bold text-gray-800">{recipients.length}</p>
          <p className="text-[10px] text-gray-500 uppercase">Total Vendors</p>
        </div>
        <div className="bg-green-50 border border-green-200 rounded-xl p-3 text-center">
          <p className="text-2xl font-bold text-green-700">{activeCount}</p>
          <p className="text-[10px] text-green-600 uppercase">Mercury Active</p>
        </div>
        <div className="bg-yellow-50 border border-yellow-200 rounded-xl p-3 text-center">
          <p className="text-2xl font-bold text-yellow-700">{needsRoutingCount}</p>
          <p className="text-[10px] text-yellow-600 uppercase">Need Routing #</p>
        </div>
        <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-center">
          <p className="text-2xl font-bold text-red-700">{unmapped.length}</p>
          <p className="text-[10px] text-red-600 uppercase">Unmapped (have bills)</p>
        </div>
      </div>

      {/* Action Buttons */}
      <div className="flex flex-wrap items-center gap-2 bg-white border border-gray-200 rounded-xl p-3">
        <button onClick={importSouthState} disabled={importing}
          className="px-3 py-1.5 bg-amber-50 border border-amber-300 text-amber-800 rounded-lg text-xs font-medium hover:bg-amber-100 disabled:bg-gray-100 flex items-center gap-1">
          {importing ? <Loader2 className="w-3 h-3 animate-spin" /> : <Upload className="w-3 h-3" />}
          Import South State Payees
        </button>
        {readyCount > 0 && (
          <button onClick={bulkCreateRecipients} disabled={creating}
            className="px-3 py-1.5 bg-green-50 border border-green-300 text-green-800 rounded-lg text-xs font-medium hover:bg-green-100 disabled:bg-gray-100 flex items-center gap-1">
            {creating ? <Loader2 className="w-3 h-3 animate-spin" /> : <Zap className="w-3 h-3" />}
            Create {readyCount} Mercury Recipients
          </button>
        )}
        <div className="flex-1" />
        <div className="flex gap-1">
          {(['all', 'active', 'needs_routing', 'unmapped'] as const).map(t => (
            <button key={t} onClick={() => setTab(t)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium ${tab === t ? 'bg-gray-800 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
              {t === 'all' ? 'All' : t === 'active' ? 'Active' : t === 'needs_routing' ? 'Need Routing' : 'Unmapped'}
            </button>
          ))}
        </div>
        <div className="relative min-w-[180px]">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input type="text" placeholder="Search..." value={searchFilter}
            onChange={e => setSearchFilter(e.target.value)}
            className="w-full border border-gray-300 rounded-lg pl-8 pr-3 py-1.5 text-sm" />
        </div>
      </div>

      {/* Content */}
      {loading ? (
        <div className="text-center py-12"><Loader2 className="w-8 h-8 text-blue-500 animate-spin mx-auto" /></div>
      ) : tab === 'unmapped' ? (
        /* Unmapped vendors with open bills */
        <div className="border border-gray-200 rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 bg-red-50 border-b border-red-200">
            <h3 className="text-sm font-semibold text-red-800 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5" /> Vendors with Bills but No Payment Setup ({unmapped.length})
            </h3>
          </div>
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                <th className="text-left px-4 py-2 text-xs font-medium text-gray-500">Vendor</th>
                <th className="text-right px-4 py-2 text-xs font-medium text-gray-500">Bills</th>
                <th className="text-right px-4 py-2 text-xs font-medium text-gray-500">Total Owed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {unmapped.map(v => (
                <tr key={v.vendor_name} className="hover:bg-gray-50">
                  <td className="px-4 py-2 text-sm font-medium text-gray-700">{v.vendor_name}</td>
                  <td className="px-4 py-2 text-sm text-gray-500 text-right">{v.bill_count}</td>
                  <td className="px-4 py-2 text-sm text-right font-medium text-gray-700">
                    ${Math.abs(v.total_owed).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        /* Recipient mappings table */
        <div className="border border-gray-200 rounded-xl overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                <th className="text-left px-3 py-2 text-xs font-medium text-gray-500">Vendor</th>
                <th className="text-left px-3 py-2 text-xs font-medium text-gray-500">Account #</th>
                <th className="text-left px-3 py-2 text-xs font-medium text-gray-500">Routing #</th>
                <th className="text-left px-3 py-2 text-xs font-medium text-gray-500">Mercury ID</th>
                <th className="text-center px-3 py-2 text-xs font-medium text-gray-500">Status</th>
                <th className="text-left px-3 py-2 text-xs font-medium text-gray-500">South State ID</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filteredRecipients.map(r => (
                <tr key={r.id} className="hover:bg-gray-50">
                  <td className="px-3 py-2 text-sm font-medium text-gray-700">{r.vendor_name}</td>
                  <td className="px-3 py-2 text-xs font-mono text-gray-500">
                    {r.account_number ? '••••' + r.account_number.slice(-4) : '—'}
                  </td>
                  <td className="px-3 py-2 text-xs">
                    {editingRouting === r.vendor_name ? (
                      <div className="flex gap-1">
                        <input type="text" value={routingInput}
                          onChange={e => setRoutingInput(e.target.value)}
                          placeholder="9 digits"
                          className="w-24 px-2 py-1 border border-gray-300 rounded text-xs" autoFocus
                          onKeyDown={e => e.key === 'Enter' && saveRouting(r.vendor_name)} />
                        <button onClick={() => saveRouting(r.vendor_name)} className="text-green-600 text-xs font-medium">Save</button>
                        <button onClick={() => setEditingRouting(null)} className="text-gray-400 text-xs">Cancel</button>
                      </div>
                    ) : r.routing_number ? (
                      <span className="font-mono text-gray-500">{r.routing_number}</span>
                    ) : (
                      <button onClick={() => { setEditingRouting(r.vendor_name); setRoutingInput(''); }}
                        className="text-yellow-600 text-xs font-medium hover:underline">
                        + Add routing
                      </button>
                    )}
                  </td>
                  <td className="px-3 py-2 text-xs font-mono text-gray-400">
                    {r.mercury_recipient_id ? r.mercury_recipient_id.slice(0, 12) + '...' : '—'}
                  </td>
                  <td className="px-3 py-2 text-center">
                    {r.status === 'active' ? (
                      <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-green-100 text-green-700 font-medium">
                        <CheckCircle className="w-2.5 h-2.5" /> Active
                      </span>
                    ) : r.status === 'ready' ? (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 font-medium">Ready</span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-yellow-100 text-yellow-700 font-medium">
                        <AlertTriangle className="w-2.5 h-2.5" /> {r.status || 'Pending'}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-xs text-gray-400">{r.southstate_payee_id || '—'}</td>
                </tr>
              ))}
              {filteredRecipients.length === 0 && (
                <tr><td colSpan={6} className="text-center py-8 text-gray-400 text-sm">
                  {recipients.length === 0 ? 'No vendors imported yet. Click "Import South State Payees" to start.' : 'No matching vendors'}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
