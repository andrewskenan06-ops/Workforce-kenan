'use client';

import { useState, useEffect, Fragment } from 'react';
import Link from 'next/link';
import {
  Target, ArrowLeft, CheckCircle, XCircle, AlertTriangle,
  Loader2, ChevronDown, ChevronUp, Truck as TruckIcon,
  EyeOff, DollarSign, Send, X, RotateCcw, CheckSquare, Square,
  Download,
} from 'lucide-react';
import AgentLearningsPanel, { type LearningCandidate } from '@/components/agent/AgentLearningsPanel';

interface Receipt {
  netsuite_internal_id: string;
  document_number: string;
  receive_date: string;
  po_number: string;
  vendor_name: string;
  items: string;
  total_quantity: number;
  total_amount: number;
  truck: string;
  truck_id: string;
  shipping_rate_cls: string;
  shipping_rate: string;
  freight_rate_po: string;
  landed_cost_c: string;
  total_landed_cost: string;
  ticket_number: string;
  created_from: string;
  created_from_id: string;
  line_count: number;
  receipt_shipping_rate: number;
  po_shipping_rate: number;
  landed_cost_total: number;
  issues: string[];
  has_issues: boolean;
}

interface ApiResponse {
  success: boolean;
  error?: string;
  summary: {
    total: number;
    missing_landed_cost: number;
    has_landed_cost: number;
    missing_truck: number;
    rate_mismatch: number;
    dismissed_count: number;
  };
  last_synced?: string;
  missing_landed_cost: Receipt[];
  has_landed_cost: Receipt[];
  auto_rules?: AutoRule[];
}

interface AutoRule {
  id: number;
  vendor_pattern: string;
  truck_pattern: string;
  item_pattern: string;
  reason: string;
  created_at: string;
}

const TRUCK_MAPPING: { truck: string; field: string }[] = [
  { truck: 'Sub_Flatbed_#1', field: 'landedcostamount5' },
  { truck: 'Sub Dump Truck #1', field: 'landedcostamount5' },
  { truck: 'Sub Dump Truck #2', field: 'landedcostamount5' },
  { truck: 'Sub Contract', field: 'landedcostamount5' },
  { truck: 'Item Vendor', field: 'landedcostamount7' },
  { truck: 'FB#8', field: 'landedcostamount10' },
  { truck: 'SA#9', field: 'landedcostamount11' },
  { truck: 'SA#7', field: 'landedcostamount13' },
  { truck: 'TA#12', field: 'landedcostamount18' },
  { truck: 'TA#13', field: 'landedcostamount19' },
  { truck: 'FB#14', field: 'landedcostamount20' },
  { truck: 'Rental (Flatbed1)', field: 'landedcostamount21' },
  { truck: 'FB#15', field: 'landedcostamount22' },
];

const LC_FIELD_OPTIONS = [
  ...new Set(TRUCK_MAPPING.map((m) => m.field)),
].sort();

function getTruckField(truckName: string | null): string | null {
  if (!truckName) return null;
  const match = TRUCK_MAPPING.find(
    (m) => truckName.toLowerCase().includes(m.truck.toLowerCase()) || m.truck.toLowerCase() === truckName.toLowerCase()
  );
  return match ? match.field : null;
}

function getStatus(receipt: Receipt): 'ok' | 'missing' | 'warning' {
  const totalLC = parseFloat(receipt.total_landed_cost) || 0;
  if (totalLC > 0) return 'ok';
  const rate = parseFloat(receipt.shipping_rate_cls) || 0;
  if (rate > 0) return 'ok';
  if (!receipt.truck || receipt.truck === '' || receipt.truck === 'TBD') return 'warning';
  return 'missing';
}

const DISMISS_REASONS = [
  'Picked up by customer',
  'No freight — vendor delivered',
  'Internal transfer',
  'Already billed separately',
  'Other',
];

export default function LandedCostPage() {
  const [data, setData] = useState<ApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'missing' | 'has'>('all');
  const [expandedRow, setExpandedRow] = useState<number | null>(null);
  const [showMapping, setShowMapping] = useState(false);
  const [showRules, setShowRules] = useState(false);

  // Action state
  const [actionRow, setActionRow] = useState<string | null>(null);
  const [actionType, setActionType] = useState<'dismiss' | 'set_lc' | null>(null);
  const [dismissReason, setDismissReason] = useState('');
  const [lcAmount, setLcAmount] = useState('');
  const [lcField, setLcField] = useState('');
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [actionResult, setActionResult] = useState<{ id: string; success: boolean; message: string } | null>(null);

  // Multi-select state
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkLoading, setBulkLoading] = useState(false);
  const [bulkReason, setBulkReason] = useState('');

  // Auto-dismiss rules
  const [autoRules, setAutoRules] = useState<AutoRule[]>([]);
  const [newRule, setNewRule] = useState({ vendor_pattern: '', truck_pattern: '', item_pattern: '', reason: 'No freight — vendor delivered' });

  // Sync state
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<{ success: boolean; message: string } | null>(null);
  const [lastSynced, setLastSynced] = useState<string | null>(null);

  const fetchData = () => {
    setLoading(true);
    setError(null);
    fetch('/api/admin/landed-cost-check')
      .then((res) => res.json())
      .then((json) => {
        if (json.success) {
          setData(json);
          if (json.auto_rules) setAutoRules(json.auto_rules);
          if (json.last_synced) setLastSynced(json.last_synced);
        } else {
          setError(json.error || 'Failed to load data');
        }
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => { fetchData(); }, []);

  const handleSync = async () => {
    setSyncing(true);
    setSyncResult(null);
    try {
      const res = await fetch('/api/admin/landed-cost-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync', days: 30 }),
      });
      const json = await res.json();
      if (json.success) {
        setSyncResult({
          success: true,
          message: `Synced ${json.fetched || 0} records from NetSuite (last ${json.days || 30} days)`,
        });
        fetchData(); // Refresh data after sync
      } else {
        setSyncResult({ success: false, message: json.error || 'Sync failed' });
      }
    } catch (err: any) {
      setSyncResult({ success: false, message: err.message });
    } finally {
      setSyncing(false);
      setTimeout(() => setSyncResult(null), 8000);
    }
  };

  const handleDismiss = async (receiptId: string, reason?: string) => {
    setActionLoading(receiptId);
    setActionResult(null);
    try {
      const res = await fetch('/api/admin/landed-cost-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'dismiss',
          receipt_id: receiptId,
          reason: reason || dismissReason || 'No landed cost needed',
        }),
      });
      const json = await res.json();
      if (json.success) {
        setActionResult({ id: receiptId, success: true, message: 'Dismissed' });
        if (data) {
          setData({
            ...data,
            missing_landed_cost: data.missing_landed_cost.filter((r) => r.netsuite_internal_id !== receiptId),
            has_landed_cost: data.has_landed_cost.filter((r) => r.netsuite_internal_id !== receiptId),
            summary: {
              ...data.summary,
              total: data.summary.total - 1,
              missing_landed_cost: data.missing_landed_cost.filter((r) => r.netsuite_internal_id !== receiptId).length,
              has_landed_cost: data.has_landed_cost.filter((r) => r.netsuite_internal_id !== receiptId).length,
              dismissed_count: data.summary.dismissed_count + 1,
            },
          });
        }
        selected.delete(receiptId);
        setSelected(new Set(selected));
        resetAction();
      } else {
        setActionResult({ id: receiptId, success: false, message: json.error || 'Failed' });
      }
    } catch (err: any) {
      setActionResult({ id: receiptId, success: false, message: err.message });
    } finally {
      setActionLoading(null);
    }
  };

  const handleBulkDismiss = async () => {
    if (selected.size === 0 || !bulkReason) return;
    setBulkLoading(true);
    try {
      const res = await fetch('/api/admin/landed-cost-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'bulk_dismiss',
          receipt_ids: Array.from(selected),
          reason: bulkReason,
        }),
      });
      const json = await res.json();
      if (json.success) {
        // Remove all dismissed from local state
        if (data) {
          const dismissed = new Set(selected);
          setData({
            ...data,
            missing_landed_cost: data.missing_landed_cost.filter((r) => !dismissed.has(r.netsuite_internal_id)),
            has_landed_cost: data.has_landed_cost.filter((r) => !dismissed.has(r.netsuite_internal_id)),
            summary: {
              ...data.summary,
              total: data.summary.total - dismissed.size,
              missing_landed_cost: data.missing_landed_cost.filter((r) => !dismissed.has(r.netsuite_internal_id)).length,
              has_landed_cost: data.has_landed_cost.filter((r) => !dismissed.has(r.netsuite_internal_id)).length,
              dismissed_count: data.summary.dismissed_count + dismissed.size,
            },
          });
        }
        setSelected(new Set());
        setBulkReason('');
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBulkLoading(false);
    }
  };

  const handleAddRule = async () => {
    if (!newRule.vendor_pattern && !newRule.truck_pattern && !newRule.item_pattern) return;
    try {
      const res = await fetch('/api/admin/landed-cost-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'add_auto_rule', ...newRule }),
      });
      const json = await res.json();
      if (json.success) {
        setAutoRules([...autoRules, json.rule]);
        setNewRule({ vendor_pattern: '', truck_pattern: '', item_pattern: '', reason: 'No freight — vendor delivered' });
        // Re-fetch to apply new rule
        fetchData();
      }
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleDeleteRule = async (ruleId: number) => {
    try {
      const res = await fetch('/api/admin/landed-cost-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete_auto_rule', rule_id: ruleId }),
      });
      const json = await res.json();
      if (json.success) {
        setAutoRules(autoRules.filter((r) => r.id !== ruleId));
      }
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleSetLandedCost = async (receiptId: string) => {
    if (!lcField || !lcAmount) return;
    setActionLoading(receiptId);
    setActionResult(null);
    try {
      const res = await fetch('/api/admin/landed-cost-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_landed_cost',
          receipt_id: receiptId,
          landed_cost_field: lcField,
          amount: parseFloat(lcAmount),
        }),
      });
      const text = await res.text();
      let json: any;
      try {
        json = JSON.parse(text);
      } catch {
        setActionResult({ id: receiptId, success: false, message: `Bad response: ${text.substring(0, 200)}` });
        return;
      }
      if (json.success) {
        // Move the row from missing to has_landed_cost immediately
        if (data) {
          const movedReceipt = data.missing_landed_cost.find(r => r.netsuite_internal_id === receiptId);
          setData({
            ...data,
            missing_landed_cost: data.missing_landed_cost.filter(r => r.netsuite_internal_id !== receiptId),
            has_landed_cost: movedReceipt
              ? [{ ...movedReceipt, shipping_rate_cls: lcAmount, total_landed_cost: lcAmount }, ...data.has_landed_cost]
              : data.has_landed_cost,
            summary: {
              ...data.summary,
              missing_landed_cost: data.summary.missing_landed_cost - 1,
              has_landed_cost: data.summary.has_landed_cost + 1,
            },
          });
        }
        resetAction();
        // Background refresh to sync latest data
        setTimeout(fetchData, 5000);
      } else {
        setActionResult({ id: receiptId, success: false, message: json.error || 'Failed to update' });
      }
    } catch (err: any) {
      setActionResult({ id: receiptId, success: false, message: `Network error: ${err.message}` });
    } finally {
      setActionLoading(null);
    }
  };

  const resetAction = () => {
    setActionRow(null);
    setActionType(null);
    setDismissReason('');
    setLcAmount('');
    setLcField('');
  };

  const startAction = (receiptId: string, type: 'dismiss' | 'set_lc', truck?: string) => {
    setActionRow(receiptId);
    setActionType(type);
    setActionResult(null);
    setDismissReason('');
    setLcAmount('');
    if (type === 'set_lc' && truck) {
      const field = getTruckField(truck);
      setLcField(field || '');
    }
  };

  const toggleSelect = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };

  const toggleSelectAll = () => {
    if (selected.size === receipts.length) {
      setSelected(new Set());
    } else {
      setSelected(new Set(receipts.map((r) => r.netsuite_internal_id)));
    }
  };

  const receipts: Receipt[] =
    filter === 'missing'
      ? data?.missing_landed_cost || []
      : filter === 'has'
        ? data?.has_landed_cost || []
        : [...(data?.missing_landed_cost || []), ...(data?.has_landed_cost || [])];

  return (
    <div className="space-y-6 max-w-7xl">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <Link
            href="/command-center"
            className="text-sm text-blue-600 hover:text-blue-800 flex items-center gap-1 mb-2"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Command Center
          </Link>
          <h1 className="text-2xl font-bold text-cls-navy flex items-center gap-2">
            <Target className="w-6 h-6 text-amber-500" />
            Landed Cost Checker
          </h1>
          <p className="text-sm text-gray-500 mt-0.5">
            Item receipts missing landed cost assignments
          </p>
        </div>
        <div className="flex items-center gap-2">
          {lastSynced && (
            <span className="text-[10px] text-gray-400 mr-1">
              Data as of {new Date(lastSynced).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
            </span>
          )}
          <button
            onClick={handleSync}
            disabled={syncing}
            className="text-xs px-3 py-1.5 bg-blue-600 text-white border border-blue-700 rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center gap-1.5"
          >
            {syncing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            {syncing ? 'Syncing...' : 'Sync from NetSuite'}
          </button>
          <button
            onClick={fetchData}
            className="text-xs px-3 py-1.5 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Refresh
          </button>
          <button
            onClick={() => { setShowRules(!showRules); setShowMapping(false); }}
            className={`text-xs px-3 py-1.5 border rounded-lg flex items-center gap-1.5 ${showRules ? 'bg-blue-50 border-blue-300 text-blue-700' : 'bg-white border-gray-300 hover:bg-gray-50'}`}
          >
            <EyeOff className="w-3.5 h-3.5" />
            Auto-Clear Rules
            {showRules ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>
          <button
            onClick={() => { setShowMapping(!showMapping); setShowRules(false); }}
            className="text-xs px-3 py-1.5 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 flex items-center gap-1.5"
          >
            <TruckIcon className="w-3.5 h-3.5" />
            Truck Mapping
            {showMapping ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>
        </div>
      </div>

      {/* Sync result banner */}
      {syncResult && (
        <div className={`text-xs px-4 py-2 rounded-lg flex items-center gap-2 ${syncResult.success ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-red-50 text-red-700 border border-red-200'}`}>
          {syncResult.success ? <CheckCircle className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
          {syncResult.message}
        </div>
      )}

      {/* Learnings — Nathan-detected patterns from your past Set/Clear/
          Dismiss actions on item receipts. Adopt → creates a matching
          auto-clear rule via the existing add_auto_rule endpoint. */}
      <AgentLearningsPanel
        module="landed_cost"
        describe={(c: LearningCandidate) => {
          const f = c.features as { vendor?: string | null; truck?: string | null; item?: string | null };
          const verb = c.action === 'clear_landed_cost' ? 'cleared landed cost'
            : c.action === 'set_landed_cost' ? 'set landed cost'
              : c.action === 'dismiss_landed_cost_alert' ? 'dismissed the LC alert'
                : c.action.replace(/_/g, ' ');
          const subject = f.vendor ? `from ${f.vendor}`
            : f.truck ? `on truck ${f.truck}`
              : f.item ? `for ${f.item}`
                : 'on similar receipts';
          return <>You {verb} <strong>{subject}</strong> — {c.net} times.</>;
        }}
        onAdopt={async (c) => {
          const f = c.features as { vendor?: string | null; truck?: string | null; item?: string | null };
          // Only the "clear" + "dismiss" patterns map cleanly to an
          // auto-clear rule. "set_landed_cost" learnings need a
          // different rule type which the LC module doesn't have yet
          // — surface a friendly message instead of silently failing.
          if (c.action !== 'clear_landed_cost' && c.action !== 'dismiss_landed_cost_alert') {
            alert('Set-LC patterns aren\'t yet supported as auto-rules — coming soon.');
            return;
          }
          const reason = `Auto-clear: pattern Nathan learned (${c.net} repeats)`;
          const res = await fetch('/api/admin/landed-cost-check', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'add_auto_rule',
              vendor_pattern: f.vendor || '',
              truck_pattern: f.truck || '',
              item_pattern: f.item || '',
              reason,
            }),
          });
          const json = await res.json();
          if (!json.success) throw new Error(json.error || 'Adopt failed');
        }}
      />

      {/* Auto-Clear Rules */}
      {showRules && (
        <div className="bg-white border border-gray-200 rounded-xl p-5">
          <h3 className="text-sm font-semibold text-cls-navy mb-1">Auto-Clear Rules</h3>
          <p className="text-xs text-gray-500 mb-3">Receipts matching these patterns will be automatically dismissed on refresh. Leave a field blank to match anything.</p>

          {autoRules.length > 0 && (
            <div className="space-y-1.5 mb-4">
              {autoRules.map((rule) => (
                <div key={rule.id} className="flex items-center gap-3 bg-gray-50 rounded-lg px-3 py-2 text-xs">
                  {rule.vendor_pattern && <span><span className="text-gray-500">Vendor:</span> <span className="font-medium">{rule.vendor_pattern}</span></span>}
                  {rule.truck_pattern && <span><span className="text-gray-500">Truck:</span> <span className="font-medium">{rule.truck_pattern}</span></span>}
                  {rule.item_pattern && <span><span className="text-gray-500">Item:</span> <span className="font-medium">{rule.item_pattern}</span></span>}
                  <span className="text-gray-400 ml-auto">{rule.reason}</span>
                  <button
                    onClick={() => handleDeleteRule(rule.id)}
                    className="text-red-400 hover:text-red-600"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center gap-2 flex-wrap">
            <input
              type="text"
              value={newRule.vendor_pattern}
              onChange={(e) => setNewRule({ ...newRule, vendor_pattern: e.target.value })}
              placeholder="Vendor pattern..."
              className="text-xs border border-gray-300 rounded-lg px-2 py-1.5 w-36"
            />
            <input
              type="text"
              value={newRule.truck_pattern}
              onChange={(e) => setNewRule({ ...newRule, truck_pattern: e.target.value })}
              placeholder="Truck pattern..."
              className="text-xs border border-gray-300 rounded-lg px-2 py-1.5 w-36"
            />
            <input
              type="text"
              value={newRule.item_pattern}
              onChange={(e) => setNewRule({ ...newRule, item_pattern: e.target.value })}
              placeholder="Item pattern..."
              className="text-xs border border-gray-300 rounded-lg px-2 py-1.5 w-36"
            />
            <select
              value={newRule.reason}
              onChange={(e) => setNewRule({ ...newRule, reason: e.target.value })}
              className="text-xs border border-gray-300 rounded-lg px-2 py-1.5"
            >
              {DISMISS_REASONS.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
            <button
              onClick={handleAddRule}
              disabled={!newRule.vendor_pattern && !newRule.truck_pattern && !newRule.item_pattern}
              className="text-xs px-3 py-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
            >
              Add Rule
            </button>
          </div>
        </div>
      )}

      {/* Truck Mapping Reference */}
      {showMapping && (
        <div className="bg-white border border-gray-200 rounded-xl p-5">
          <h3 className="text-sm font-semibold text-cls-navy mb-3">Truck to Landed Cost Field Mapping</h3>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2">
            {TRUCK_MAPPING.map((m) => (
              <div key={m.truck + m.field} className="flex items-center justify-between bg-gray-50 rounded-lg px-3 py-2 text-xs">
                <span className="font-medium text-gray-700">{m.truck}</span>
                <span className="text-blue-600 font-mono">{m.field}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Loading */}
      {loading && (
        <div className="border border-gray-200 rounded-xl p-12 text-center">
          <Loader2 className="w-10 h-10 text-blue-500 animate-spin mx-auto mb-4" />
          <p className="text-lg font-medium text-gray-600">Loading item receipts...</p>
        </div>
      )}

      {/* Error */}
      {error && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-4 text-sm text-red-700">
          <XCircle className="w-4 h-4 inline mr-2" />
          {error}
        </div>
      )}

      {/* Summary Stats */}
      {data && (
        <>
          <div className="bg-white border border-gray-200 rounded-xl p-5">
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              <div className="bg-gray-50 rounded-lg p-3 text-center">
                <p className="text-2xl font-bold text-cls-navy">{data.summary.total}</p>
                <p className="text-xs text-gray-500">Total Receipts</p>
              </div>
              <div
                className={`rounded-lg p-3 text-center cursor-pointer ${
                  data.summary.missing_landed_cost > 0 ? 'bg-red-50' : 'bg-gray-50'
                }`}
                onClick={() => setFilter(filter === 'missing' ? 'all' : 'missing')}
              >
                <p className={`text-2xl font-bold ${data.summary.missing_landed_cost > 0 ? 'text-red-700' : 'text-gray-400'}`}>
                  {data.summary.missing_landed_cost}
                </p>
                <p className={`text-xs ${data.summary.missing_landed_cost > 0 ? 'text-red-600' : 'text-gray-400'}`}>
                  Missing Landed Cost
                </p>
              </div>
              <div
                className="bg-green-50 rounded-lg p-3 text-center cursor-pointer"
                onClick={() => setFilter(filter === 'has' ? 'all' : 'has')}
              >
                <p className="text-2xl font-bold text-green-700">{data.summary.has_landed_cost}</p>
                <p className="text-xs text-green-600">Has Landed Cost</p>
              </div>
              <div className={`rounded-lg p-3 text-center ${data.summary.missing_truck > 0 ? 'bg-amber-50' : 'bg-gray-50'}`}>
                <p className={`text-2xl font-bold ${data.summary.missing_truck > 0 ? 'text-amber-700' : 'text-gray-400'}`}>
                  {data.summary.missing_truck}
                </p>
                <p className={`text-xs ${data.summary.missing_truck > 0 ? 'text-amber-600' : 'text-gray-400'}`}>
                  Missing Truck
                </p>
              </div>
              <div className={`rounded-lg p-3 text-center ${data.summary.dismissed_count > 0 ? 'bg-slate-100' : 'bg-gray-50'}`}>
                <p className={`text-2xl font-bold ${data.summary.dismissed_count > 0 ? 'text-slate-600' : 'text-gray-400'}`}>
                  {data.summary.dismissed_count}
                </p>
                <p className={`text-xs ${data.summary.dismissed_count > 0 ? 'text-slate-500' : 'text-gray-400'}`}>
                  Dismissed
                </p>
              </div>
            </div>
          </div>

          {/* Filter Tabs + Bulk Actions */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              {[
                { key: 'all' as const, label: 'All', count: data.summary.total },
                { key: 'missing' as const, label: 'Missing Landed Cost', count: data.summary.missing_landed_cost },
                { key: 'has' as const, label: 'Has Landed Cost', count: data.summary.has_landed_cost },
              ].map((tab) => (
                <button
                  key={tab.key}
                  onClick={() => { setFilter(tab.key); setSelected(new Set()); }}
                  className={`text-xs px-3 py-1.5 rounded-full border transition-colors ${
                    filter === tab.key
                      ? 'bg-cls-navy text-white border-cls-navy'
                      : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'
                  }`}
                >
                  {tab.label} ({tab.count})
                </button>
              ))}
            </div>
            {selected.size > 0 && (
              <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5">
                <span className="text-xs font-medium text-slate-700">{selected.size} selected</span>
                <select
                  value={bulkReason}
                  onChange={(e) => setBulkReason(e.target.value)}
                  className="text-xs border border-slate-300 rounded px-2 py-1 bg-white"
                >
                  <option value="">Reason...</option>
                  {DISMISS_REASONS.map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
                <button
                  onClick={handleBulkDismiss}
                  disabled={bulkLoading || !bulkReason}
                  className="text-xs px-2.5 py-1 bg-slate-600 text-white rounded hover:bg-slate-700 disabled:opacity-50 flex items-center gap-1"
                >
                  {bulkLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : <EyeOff className="w-3 h-3" />}
                  Clear {selected.size}
                </button>
                <button
                  onClick={() => setSelected(new Set())}
                  className="text-xs text-slate-500 hover:text-slate-700"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Table */}
          <div className="border border-gray-200 rounded-xl overflow-hidden">
            <table className="w-full text-sm table-fixed">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  <th className="px-2 py-2.5 w-[32px]">
                    <button onClick={toggleSelectAll} className="text-gray-400 hover:text-gray-600">
                      {selected.size === receipts.length && receipts.length > 0
                        ? <CheckSquare className="w-3.5 h-3.5" />
                        : <Square className="w-3.5 h-3.5" />}
                    </button>
                  </th>
                  <th className="text-left px-2 py-2.5 text-xs font-medium text-gray-500 w-[72px]">Date</th>
                  <th className="text-left px-2 py-2.5 text-xs font-medium text-gray-500 w-[48px]">#</th>
                  <th className="text-left px-2 py-2.5 text-xs font-medium text-gray-500 w-[14%]">Vendor</th>
                  <th className="text-left px-2 py-2.5 text-xs font-medium text-gray-500">Item</th>
                  <th className="text-left px-2 py-2.5 text-xs font-medium text-gray-500 w-[12%]">Truck</th>
                  <th className="text-right px-2 py-2.5 text-xs font-medium text-gray-500 w-[50px]">Rate</th>
                  <th className="text-right px-2 py-2.5 text-xs font-medium text-gray-500 w-[130px]"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {receipts.map((r, i) => {
                  const status = getStatus(r);
                  const isExpanded = expandedRow === i;
                  const truckField = getTruckField(r.truck);
                  const shippingRate = parseFloat(r.shipping_rate_cls) || 0;
                  const totalLC = parseFloat(r.total_landed_cost) || 0;
                  const displayRate = totalLC;
                  const isActioning = actionRow === r.netsuite_internal_id;
                  const isLoading = actionLoading === r.netsuite_internal_id;
                  const result = actionResult?.id === r.netsuite_internal_id ? actionResult : null;
                  const isSelected = selected.has(r.netsuite_internal_id);

                  const rowBg =
                    isSelected
                      ? 'bg-blue-50/50'
                      : status === 'ok'
                        ? 'bg-white'
                        : status === 'missing'
                          ? 'bg-red-50/40'
                          : 'bg-amber-50/40';

                  return (
                    <Fragment key={`${r.netsuite_internal_id}-${i}`}>
                      <tr
                        className={`hover:bg-gray-50/50 cursor-pointer ${rowBg}`}
                        onClick={() => setExpandedRow(isExpanded ? null : i)}
                      >
                        <td className="px-2 py-2 text-center" onClick={(e) => e.stopPropagation()}>
                          <button onClick={() => toggleSelect(r.netsuite_internal_id)} className="text-gray-400 hover:text-gray-600">
                            {isSelected
                              ? <CheckSquare className="w-3.5 h-3.5 text-blue-600" />
                              : <Square className="w-3.5 h-3.5" />}
                          </button>
                        </td>
                        <td className="px-2 py-2 text-xs text-gray-600 whitespace-nowrap">
                          {r.receive_date ? r.receive_date.split('T')[0] : '-'}
                        </td>
                        <td className="px-2 py-2 text-xs">
                          <span className="font-medium text-blue-600">{r.document_number || '-'}</span>
                        </td>
                        <td className="px-2 py-2 text-xs text-gray-700 truncate">
                          {r.vendor_name || '-'}
                        </td>
                        <td className="px-2 py-2 text-xs text-gray-700 truncate">
                          {r.items || '-'}
                        </td>
                        <td className="px-2 py-2 text-xs text-gray-600 truncate">
                          {r.truck || <span className="text-amber-500 italic">TBD</span>}
                        </td>
                        <td className="px-2 py-2 text-xs text-right text-gray-600 whitespace-nowrap">
                          {displayRate > 0 ? `$${displayRate.toFixed(2)}` : '-'}
                        </td>
                        <td className="px-2 py-1.5 text-right" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center gap-1 justify-end">
                            {!isActioning && (
                              <>
                                <button
                                  onClick={() => startAction(r.netsuite_internal_id, 'dismiss')}
                                  title="Dismiss"
                                  className="text-[11px] px-1.5 py-1 rounded-md border border-gray-300 bg-white hover:bg-gray-100 text-gray-500 hover:text-gray-700 flex items-center gap-0.5"
                                >
                                  <EyeOff className="w-3 h-3" />
                                  Clear
                                </button>
                                <button
                                  onClick={() => startAction(r.netsuite_internal_id, 'set_lc', r.truck)}
                                  title="Set landed cost in NetSuite"
                                  className="text-[11px] px-1.5 py-1 rounded-md border border-blue-300 bg-blue-50 hover:bg-blue-100 text-blue-600 hover:text-blue-700 flex items-center gap-0.5"
                                >
                                  <DollarSign className="w-3 h-3" />
                                  Set LC
                                </button>
                              </>
                            )}
                            {isActioning && (
                              <button
                                onClick={() => resetAction()}
                                className="text-[11px] px-1.5 py-1 rounded-md border border-gray-300 bg-white hover:bg-gray-100 text-gray-500 flex items-center gap-0.5"
                              >
                                <X className="w-3 h-3" />
                                Cancel
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>

                      {/* Action panel: Dismiss */}
                      {isActioning && actionType === 'dismiss' && (
                        <tr>
                          <td colSpan={8} className="p-0">
                            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center gap-3">
                              <span className="text-xs font-medium text-slate-600">Dismiss reason:</span>
                              <select
                                value={dismissReason}
                                onChange={(e) => setDismissReason(e.target.value)}
                                className="text-xs border border-slate-300 rounded-lg px-2 py-1.5 bg-white"
                              >
                                <option value="">Select reason...</option>
                                {DISMISS_REASONS.map((reason) => (
                                  <option key={reason} value={reason}>{reason}</option>
                                ))}
                              </select>
                              <button
                                onClick={() => handleDismiss(r.netsuite_internal_id)}
                                disabled={isLoading || !dismissReason}
                                className="text-xs px-3 py-1.5 bg-slate-600 text-white rounded-lg hover:bg-slate-700 disabled:opacity-50 flex items-center gap-1.5"
                              >
                                {isLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : <EyeOff className="w-3 h-3" />}
                                Dismiss
                              </button>
                              {result && (
                                <span className={`text-xs ${result.success ? 'text-green-600' : 'text-red-600'}`}>
                                  {result.message}
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}

                      {/* Action panel: Set Landed Cost */}
                      {isActioning && actionType === 'set_lc' && (
                        <tr>
                          <td colSpan={8} className="p-0">
                            <div className="px-4 py-3 bg-blue-50 border-t border-blue-200 flex items-center gap-3 flex-wrap">
                              <span className="text-xs font-medium text-blue-700">Set Landed Cost:</span>
                              <div className="flex items-center gap-1.5">
                                <label className="text-xs text-blue-600">Field:</label>
                                <select
                                  value={lcField}
                                  onChange={(e) => setLcField(e.target.value)}
                                  className="text-xs border border-blue-300 rounded-lg px-2 py-1.5 bg-white font-mono"
                                >
                                  <option value="">Select field...</option>
                                  {LC_FIELD_OPTIONS.map((f) => (
                                    <option key={f} value={f}>{f}</option>
                                  ))}
                                </select>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <label className="text-xs text-blue-600">Amount:</label>
                                <div className="relative">
                                  <span className="absolute left-2 top-1/2 -translate-y-1/2 text-xs text-gray-400">$</span>
                                  <input
                                    type="number"
                                    step="0.01"
                                    value={lcAmount}
                                    onChange={(e) => setLcAmount(e.target.value)}
                                    placeholder={shippingRate > 0 ? shippingRate.toFixed(2) : '0.00'}
                                    className="text-xs border border-blue-300 rounded-lg pl-5 pr-2 py-1.5 w-24 bg-white"
                                  />
                                </div>
                                {shippingRate > 0 && !lcAmount && (
                                  <button
                                    onClick={() => setLcAmount(shippingRate.toFixed(2))}
                                    className="text-[10px] px-1.5 py-0.5 bg-blue-100 text-blue-700 rounded hover:bg-blue-200"
                                  >
                                    Use ${shippingRate.toFixed(2)}
                                  </button>
                                )}
                              </div>
                              <button
                                onClick={() => handleSetLandedCost(r.netsuite_internal_id)}
                                disabled={isLoading || !lcField || !lcAmount}
                                className="text-xs px-3 py-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center gap-1.5"
                              >
                                {isLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3" />}
                                Update NetSuite
                              </button>
                              {result && (
                                <span className={`text-xs ${result.success ? 'text-green-600' : 'text-red-600'}`}>
                                  {result.message}
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}

                      {/* Expanded detail */}
                      {isExpanded && (
                        <tr>
                          <td colSpan={8} className="p-0">
                            <div className="px-4 py-3 bg-blue-50/30 border-t border-blue-100">
                              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                                <div>
                                  <span className="text-gray-500">Ticket #:</span>{' '}
                                  <span className="font-medium">{r.ticket_number || 'N/A'}</span>
                                </div>
                                <div>
                                  <span className="text-gray-500">Created From:</span>{' '}
                                  <span className="font-medium">{r.created_from || 'N/A'}</span>
                                </div>
                                <div>
                                  <span className="text-gray-500">Truck ID:</span>{' '}
                                  <span className="font-medium">{r.truck_id || 'N/A'}</span>
                                </div>
                                <div>
                                  <span className="text-gray-500">Receipt Shipping Rate:</span>{' '}
                                  <span className={`font-medium ${shippingRate > 0 ? 'text-green-600' : 'text-red-600'}`}>
                                    {shippingRate > 0 ? `$${shippingRate.toFixed(2)}` : 'Not set'}
                                  </span>
                                </div>
                                <div>
                                  <span className="text-gray-500">PO Freight Rate:</span>{' '}
                                  <span className="font-medium">
                                    {r.freight_rate_po && parseFloat(r.freight_rate_po) > 0 ? `$${parseFloat(r.freight_rate_po).toFixed(2)}` : 'N/A'}
                                  </span>
                                </div>
                                <div>
                                  <span className="text-gray-500">Landed Cost Total:</span>{' '}
                                  <span className={`font-medium ${Number(r.landed_cost_total) > 0 ? 'text-green-600' : 'text-red-600'}`}>
                                    {Number(r.landed_cost_total) > 0 ? `$${Number(r.landed_cost_total).toFixed(2)}` : 'Not set'}
                                  </span>
                                </div>
                                {r.issues && r.issues.length > 0 && (
                                  <div className="col-span-2">
                                    <span className="text-gray-500">Issues:</span>{' '}
                                    {r.issues.map((issue: string, idx: number) => (
                                      <span key={idx} className="text-xs px-1.5 py-0.5 rounded bg-red-100 text-red-700 font-medium mr-1">
                                        {issue === 'no_truck' ? 'No Truck' : issue === 'no_shipping_rate' ? 'No Shipping Rate' : issue === 'rate_mismatch' ? 'Rate Mismatch' : issue}
                                      </span>
                                    ))}
                                  </div>
                                )}
                                <div>
                                  <span className="text-gray-500">Truck Mapping:</span>{' '}
                                  {truckField ? (
                                    <span className="font-medium text-blue-600">{truckField}</span>
                                  ) : r.truck ? (
                                    <span className="font-medium text-amber-600">No mapping found</span>
                                  ) : (
                                    <span className="font-medium text-gray-400">No truck assigned</span>
                                  )}
                                </div>
                                <div>
                                  <span className="text-gray-500">NS Internal ID:</span>{' '}
                                  <span className="font-medium font-mono">{r.netsuite_internal_id || 'N/A'}</span>
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>

            {receipts.length === 0 && !loading && (
              <div className="text-center py-12 text-gray-400 text-sm">
                No receipts found for the selected filter.
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between bg-gray-50 rounded-lg px-4 py-3 text-sm">
            <span className="text-gray-500">
              Showing {receipts.length} of {data.summary.total} receipts
              {data.summary.dismissed_count > 0 && (
                <span className="text-slate-400 ml-2">({data.summary.dismissed_count} dismissed)</span>
              )}
            </span>
            <span className="font-bold text-cls-navy">
              Missing: {data.summary.missing_landed_cost} | Has: {data.summary.has_landed_cost}
            </span>
          </div>
        </>
      )}
    </div>
  );
}
