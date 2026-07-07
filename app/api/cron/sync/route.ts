import { NextResponse } from 'next/server';
import { getDaysSinceLastSync } from '@/app/api/sync/route';

// Cron job for automated syncs
// Configure in vercel.json: { "crons": [{ "path": "/api/cron/sync", "schedule": "0 6 * * *" }] }

const BASE_URL = process.env.VERCEL_PROJECT_PRODUCTION_URL
  ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  : process.env.VERCEL_URL
  ? `https://${process.env.VERCEL_URL}`
  : 'http://localhost:3000';

const SYNC_URL = `${BASE_URL}/api/sync`;

// Marketing API endpoints — syncs last 3 days to account for GSC 2-day lag
const MARKETING_SYNC_ROUTES = [
  '/api/sync/marketing/gsc?days=3',
  '/api/sync/marketing/ga4?days=3',
  '/api/sync/marketing/google-ads?days=3',
  '/api/sync/marketing?days=3',   // Facebook + orchestrator
];

// Email sync — checks Office 365 mailboxes
const EMAIL_SYNC_ROUTE = '/api/sync/email?action=check';

// AI Email Agent — categorize, summarize, dispatch
const EMAIL_AGENT_ROUTE = '/api/agent/email?action=process&max=50';

// Autopilot — auto-create customer cases + track bills due
const AUTOPILOT_ROUTE = '/api/agent/autopilot?action=run';

// Tables grouped by sync priority
const SYNC_GROUPS = {
  critical: ['general_ledger', 'sales_by_item', 'sales_transactions'],
  operations: ['truck_data', 'deliveries_shipped_detail', 'delivery_tat', 'production_data', 'fuel_bills', 'equipment_hours'],
  support: ['paycheck', 'employee_time', 'call_data', 'cases'],
  marketing: ['marketing_data', 'shopping_cart', 'google_search_console', 'engagement', 'marketing_actions', 'google_search_quarry'],
  orders: ['sales_orders', 'sales_order_detail', 'item_receipts'],
  purchasing: ['purchase_orders_open', 'vendor_bills', 'item_receipts_web', 'sub_contract', 'po_pending_bills'],
  reconciliation: ['bank_cc_transactions']
};

export async function GET(request: Request) {
  // Verify cron secret for security
  const authHeader = request.headers.get('authorization');
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const results: any[] = [];
  const startTime = Date.now();

  // Sync all groups — self-healing lookback per table
  // Normal day: days=1. After failures/outage: auto-expands to cover the gap.
  for (const [group, tables] of Object.entries(SYNC_GROUPS)) {
    for (const table of tables) {
      try {
        const days = await getDaysSinceLastSync(table);
        const response = await fetch(`${SYNC_URL}?action=${table}&days=${days}&source=cron`, {
          method: 'GET',
          headers: { 'Content-Type': 'application/json' }
        });

        const data = await response.json();
        results.push({
          group,
          table,
          days,
          success: data.success,
          upserted: data.upserted || 0,
          fetched: data.fetched || 0
        });
      } catch (error: any) {
        results.push({
          group,
          table,
          success: false,
          error: error.message
        });
      }
    }
  }

  // ---- Marketing API syncs (GA4, GSC, Google Ads, Facebook) ----
  const marketingResults: any[] = [];
  for (const route of MARKETING_SYNC_ROUTES) {
    const label = route.split('?')[0].replace('/api/sync/marketing', '') || '/orchestrator';
    try {
      const response = await fetch(`${BASE_URL}${route}`, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(30000),
      });
      const data = await response.json();
      marketingResults.push({
        route: label,
        success: !data.error,
        error: data.error || null,
        details: data.message || data.results || null,
      });
    } catch (error: any) {
      marketingResults.push({ route: label, success: false, error: error.message });
    }
  }

  // ---- Email sync (Office 365 mailboxes) ----
  let emailResult: any = { success: false, skipped: true };
  try {
    const emailResponse = await fetch(`${BASE_URL}${EMAIL_SYNC_ROUTE}`, {
      method: 'GET',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(30000),
    });
    emailResult = await emailResponse.json();
  } catch (error: any) {
    emailResult = { success: false, error: error.message };
  }

  // ---- AI Email Agent (categorize, summarize, dispatch) ----
  let agentResult: any = { success: false, skipped: true };
  try {
    const agentResponse = await fetch(`${BASE_URL}${EMAIL_AGENT_ROUTE}`, {
      method: 'GET',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(120000), // 2 min — AI processing takes longer
    });
    agentResult = await agentResponse.json();
  } catch (error: any) {
    agentResult = { success: false, error: error.message };
  }

  // ---- Autopilot (customer cases + bills due) ----
  let autopilotResult: any = { success: false, skipped: true };
  try {
    const autopilotResponse = await fetch(`${BASE_URL}${AUTOPILOT_ROUTE}`, {
      method: 'GET',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(120000),
    });
    autopilotResult = await autopilotResponse.json();
  } catch (error: any) {
    autopilotResult = { success: false, error: error.message };
  }

  const duration = Date.now() - startTime;
  const successCount = results.filter(r => r.success).length;
  const totalUpserted = results.reduce((sum, r) => sum + (r.upserted || 0), 0);
  const mktSuccess = marketingResults.filter(r => r.success).length;

  return NextResponse.json({
    success: true,
    timestamp: new Date().toISOString(),
    duration: `${duration}ms`,
    summary: {
      netsuite: { total: results.length, successful: successCount, failed: results.length - successCount, totalRecordsUpserted: totalUpserted },
      marketing: { total: marketingResults.length, successful: mktSuccess, failed: marketingResults.length - mktSuccess },
      email: { success: emailResult.success, mailboxes: emailResult.mailboxes?.length || 0 },
      agent: { success: agentResult.success, processed: agentResult.results?.reduce((s: number, r: any) => s + (r.processed || 0), 0) || 0 },
      autopilot: { success: autopilotResult.success, cases_created: autopilotResult.cases_created || 0, bills_tracked: autopilotResult.bills_tracked || 0 },
    },
    results,
    marketingResults,
    emailResult,
    agentResult,
    autopilotResult,
  });
}