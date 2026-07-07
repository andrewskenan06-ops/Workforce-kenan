'use client';

// PlaidHealthPanel — runs /api/bank-feeds/plaid/health and shows the
// report inline on the bank-rec page so the user can see exactly
// what's wrong and the suggested fix for each item.
//
// Designed as a collapsible "Diagnose" card the user can expand when
// banks aren't syncing. Not part of the main flow.
import { useState } from 'react';
import { Loader2, ChevronDown, ChevronRight, AlertTriangle, CheckCircle, XCircle, Stethoscope } from 'lucide-react';

interface HealthReport {
  env: {
    PLAID_CLIENT_ID: boolean;
    PLAID_SECRET: boolean;
    PLAID_ENV: string | null;
    PLAID_PRODUCTS: string;
    has_statements_in_products: boolean;
  };
  overall: 'healthy' | 'partial' | 'broken' | 'unknown';
  items: Array<{
    item_id: string;
    institution_name: string | null;
    products?: string[];
    products_in_db?: string[];
    consented_products?: string[];
    billed_products?: string[];
    live_status: string;
    last_error_in_db?: string | null;
    error?: { error_type: string; error_code: string; error_message: string } | null;
    live_error?: { error_code?: string; error_message?: string };
    accounts: Array<{ mask: string | null; name: string | null; mapped_to: string | null; enabled: boolean }>;
    accounts_mapped: number;
    accounts_unmapped: number;
    last_sync_at: string | null;
    status_in_db: string;
  }>;
  suggestions: string[];
}

export function PlaidHealthPanel() {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState<HealthReport | null>(null);

  const run = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/bank-feeds/plaid/health');
      const j = await res.json();
      if (j.success) setReport(j.report);
    } catch {
      /* swallow */
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="border border-amber-200 bg-amber-50 rounded-xl">
      <button
        onClick={() => {
          setOpen(o => !o);
          if (!report && !loading) run();
        }}
        className="w-full px-4 py-3 flex items-center gap-2 text-left"
      >
        {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        <Stethoscope className="w-4 h-4 text-amber-600" />
        <span className="font-semibold text-sm text-amber-900">Plaid Health Check</span>
        {report && (
          <span className={`text-[10px] px-2 py-0.5 rounded uppercase font-bold ml-2 ${
            report.overall === 'healthy' ? 'bg-emerald-100 text-emerald-700'
              : report.overall === 'partial' ? 'bg-amber-200 text-amber-800'
              : 'bg-red-100 text-red-700'
          }`}>{report.overall}</span>
        )}
        <span className="ml-auto text-xs text-amber-700 hover:underline" onClick={e => { e.stopPropagation(); run(); }}>
          {loading ? <Loader2 className="w-3 h-3 animate-spin inline" /> : '↻ Re-check'}
        </span>
      </button>

      {open && (
        <div className="px-4 pb-4 space-y-3 text-sm text-amber-900">
          {loading && !report && (
            <div className="flex items-center gap-2 text-amber-700">
              <Loader2 className="w-4 h-4 animate-spin" /> Probing each connected bank…
            </div>
          )}

          {report && (
            <>
              {/* Env */}
              <div className="bg-white border border-amber-200 rounded-lg p-3">
                <div className="text-xs font-semibold mb-1">Environment</div>
                <ul className="text-xs space-y-0.5">
                  <li className="flex items-center gap-1.5">
                    {report.env.PLAID_CLIENT_ID
                      ? <CheckCircle className="w-3 h-3 text-emerald-600" />
                      : <XCircle className="w-3 h-3 text-red-600" />}
                    PLAID_CLIENT_ID {report.env.PLAID_CLIENT_ID ? 'set' : 'MISSING'}
                  </li>
                  <li className="flex items-center gap-1.5">
                    {report.env.PLAID_SECRET
                      ? <CheckCircle className="w-3 h-3 text-emerald-600" />
                      : <XCircle className="w-3 h-3 text-red-600" />}
                    PLAID_SECRET {report.env.PLAID_SECRET ? 'set' : 'MISSING'}
                  </li>
                  <li className="flex items-center gap-1.5">
                    <span className="text-gray-500">PLAID_ENV:</span> <code className="text-[11px]">{report.env.PLAID_ENV || '(unset, defaults to sandbox)'}</code>
                  </li>
                  <li className="flex items-center gap-1.5">
                    <span className="text-gray-500">PLAID_PRODUCTS:</span> <code className="text-[11px]">{report.env.PLAID_PRODUCTS}</code>
                    {!report.env.has_statements_in_products && (
                      <span className="text-amber-700 text-[10px]">(no statements scope)</span>
                    )}
                  </li>
                </ul>
              </div>

              {/* Suggestions */}
              {report.suggestions.length > 0 && (
                <div className="bg-white border border-amber-300 rounded-lg p-3">
                  <div className="text-xs font-semibold mb-1 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600" /> Suggested fixes
                  </div>
                  <ol className="text-xs space-y-1 list-decimal list-inside text-amber-900">
                    {report.suggestions.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ol>
                </div>
              )}

              {/* Per-item */}
              <div className="space-y-2">
                <div className="text-xs font-semibold">Connected items</div>
                {report.items.map(it => {
                  const broken = it.live_status !== 'ok' || it.error || it.live_error;
                  return (
                    <div key={it.item_id} className={`border rounded-lg p-3 ${broken ? 'bg-red-50 border-red-200' : 'bg-white border-gray-200'}`}>
                      <div className="flex items-center gap-2 text-xs">
                        {broken ? <XCircle className="w-3.5 h-3.5 text-red-600" /> : <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />}
                        <span className="font-semibold">{it.institution_name || it.item_id}</span>
                        <span className="text-gray-500">· {it.accounts_mapped}/{it.accounts_mapped + it.accounts_unmapped} mapped</span>
                        <span className="text-gray-400 ml-auto">last sync {it.last_sync_at || 'never'}</span>
                      </div>
                      {(it.products || []).length > 0 && (
                        <div className="text-[11px] text-gray-600 mt-1">
                          products: <code>{(it.products || []).join(', ')}</code>
                        </div>
                      )}
                      {(it.error || it.live_error) && (
                        <div className="text-[11px] text-red-700 mt-1">
                          {it.error?.error_code || it.live_error?.error_code}: {it.error?.error_message || it.live_error?.error_message}
                        </div>
                      )}
                      {it.last_error_in_db && (
                        <div className="text-[11px] text-red-600 mt-1">DB last_error: {it.last_error_in_db}</div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
