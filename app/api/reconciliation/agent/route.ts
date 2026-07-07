// /api/reconciliation/agent — Claude-powered chat for bank rec.
// The model runs a tool-use loop: it can inspect the current account
// state, list unmatched rows / orphan NS entries, save rules, skip
// orphans, and pull fresh Plaid data. Every tool call is a real API
// call against the existing reconciliation endpoints, so anything the
// user can do in the UI the agent can do conversationally.
//
// Request: POST { messages: ChatMessage[], account: string }
// Response: { messages: ChatMessage[], done: boolean }
//   - The server runs the tool loop internally and returns the final
//     assistant message; the client doesn't have to juggle tool rounds.
//   - done=false means the loop hit its turn cap and the user should
//     prompt again.
//
// Design intent: keep the toolset small and high-leverage. Every new
// tool is a new failure mode for the model to reason about; better
// to expose a few that cover 90% of workflows and let the user do
// the edge cases in the UI.
import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { Pool } from '@neondatabase/serverless';
import { loadActiveRules, ruleMatches } from '@/app/api/reconciliation/rules/route';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

// ── Tools ───────────────────────────────────────────────────
//
// Each tool handler is a small async function that takes a JSON
// input, returns a JSON-serializable result. Kept in-file so the
// agent route is self-contained; when tools grow beyond ~10 we'll
// split them out.

async function tool_get_state(account: string): Promise<unknown> {
  // Baseline
  const { rows: baseRows } = await pool.query(
    `SELECT to_char(as_of_date, 'YYYY-MM-DD') as as_of_date,
            statement_balance::float as statement_balance, notes
     FROM bank_account_balances
     WHERE account_name = $1 AND is_baseline = TRUE
     ORDER BY as_of_date DESC LIMIT 1`,
    [account]
  );
  // Ledger counts since baseline
  const { rows: ledgerStats } = await pool.query(
    `SELECT
       COUNT(*) FILTER (WHERE status IN ('matched','matched_group'))::int as matched,
       COUNT(*) FILTER (WHERE status = 'new')::int as unmatched,
       COUNT(*) FILTER (WHERE status = 'skip')::int as skipped,
       COALESCE(SUM(amount) FILTER (WHERE status IN ('matched','matched_group'))::float, 0) as matched_total,
       COALESCE(SUM(amount)::float, 0) as period_total,
       MIN(posted_date)::text as first_date,
       MAX(posted_date)::text as last_date,
       COUNT(*)::int as total_rows
     FROM bank_statement_transactions
     WHERE bank_account = $1`,
    [account]
  );
  // Skipped NS orphan count
  const { rows: skipCount } = await pool.query(
    `SELECT COUNT(*)::int as n FROM reconciliation_ns_skips WHERE account_name = $1`,
    [account]
  ).catch(() => ({ rows: [{ n: 0 }] }));
  // Plaid live balance
  let plaidBalance: number | null = null;
  try {
    const { rows: plaidRows } = await pool.query<{
      current_balance: string | null;
      type: string | null;
    }>(
      `SELECT current_balance::text, type
       FROM plaid_accounts
       WHERE bank_account_label = $1 AND enabled = TRUE`,
      [account]
    );
    let total = 0; let any = false;
    for (const r of plaidRows) {
      const n = parseFloat(r.current_balance || '');
      if (!Number.isFinite(n)) continue;
      total += /credit/i.test(r.type || '') ? -n : n;
      any = true;
    }
    if (any) plaidBalance = Math.round(total * 100) / 100;
  } catch { /* ignore */ }

  return {
    account,
    baseline: baseRows[0] || null,
    ledger: ledgerStats[0] || null,
    skipped_ns_count: skipCount[0]?.n || 0,
    plaid_balance: plaidBalance,
  };
}

async function tool_list_unmatched_bank(account: string, limit = 20): Promise<unknown> {
  const { rows } = await pool.query(
    `SELECT id, fitid, to_char(posted_date, 'YYYY-MM-DD') as date,
            amount::float, description, reference, source_format
     FROM bank_statement_transactions
     WHERE bank_account = $1 AND status = 'new'
     ORDER BY posted_date DESC
     LIMIT $2`,
    [account, limit]
  );
  return { account, count: rows.length, rows };
}

async function tool_list_orphan_ns(account: string, limit = 20): Promise<unknown> {
  // Pull live NS bank/CC rows and filter against group-locked +
  // skipped lists.
  const { rows: ns } = await pool.query(
    `SELECT netsuite_internal_id, trandate, amount::float, transaction_type,
            document_number, cleared
     FROM bank_cc_transactions
     WHERE account = $1
       AND (matched IS NULL OR matched = '' OR matched <> 'T')
       AND (cleared IS NULL OR cleared = '' OR cleared <> 'Yes')
     ORDER BY trandate DESC
     LIMIT $2`,
    [account, limit]
  ).catch(() => ({ rows: [] }));
  // Filter skipped
  const { rows: skips } = await pool.query<{ ns_internal_id: string }>(
    `SELECT ns_internal_id FROM reconciliation_ns_skips WHERE account_name = $1`,
    [account]
  ).catch(() => ({ rows: [] as { ns_internal_id: string }[] }));
  const skipSet = new Set(skips.map(s => s.ns_internal_id));
  const filtered = ns.filter(r => !skipSet.has(r.netsuite_internal_id));
  return { account, count: filtered.length, rows: filtered };
}

async function tool_save_rule(params: {
  account: string;
  pattern: string;
  pattern_kind?: string;
  action_kind: string;
  vendor_name?: string;
  account_name?: string;
  memo?: string;
}): Promise<unknown> {
  const r = await pool.query(
    `INSERT INTO reconciliation_rules (
       bank_account, name, pattern, pattern_kind, action_kind,
       default_vendor_name, default_account_name, default_memo, enabled
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE)
     RETURNING id`,
    [
      params.account, params.vendor_name || params.pattern, params.pattern,
      params.pattern_kind || 'contains', params.action_kind,
      params.vendor_name || null, params.account_name || null,
      params.memo || null,
    ]
  );
  return { success: true, rule_id: r.rows[0]?.id, ...params };
}

async function tool_skip_ns(params: {
  account: string;
  ns_internal_id: string;
  reason?: string;
}): Promise<unknown> {
  await pool.query(
    `INSERT INTO reconciliation_ns_skips (
       account_name, ns_internal_id, reason
     ) VALUES ($1, $2, $3)
     ON CONFLICT (account_name, ns_internal_id) DO UPDATE SET
       reason = COALESCE(EXCLUDED.reason, reconciliation_ns_skips.reason),
       skipped_at = NOW()`,
    [params.account, params.ns_internal_id, params.reason || null]
  );
  return { success: true, ...params };
}

// Auto-create NS records for unmatched bank rows that hit an enabled
// rule with the right defaults filled in. The "automation" core: the
// agent calls this and N rows turn into N posted NS transactions in
// one shot. Skips anything that's ambiguous so the user only reviews
// the leftovers.
async function tool_auto_post_matching_rules(params: {
  account: string;
  dry_run?: boolean;
  limit?: number;
  origin: string; // base URL for self-fetch
}): Promise<unknown> {
  const limit = Math.min(Math.max(params.limit ?? 25, 1), 100);

  // 1. Find unmatched bank rows on this account.
  const { rows: bankRows } = await pool.query<{
    fitid: string; row_hash: string; description: string;
    amount: string; posted_date: string;
  }>(
    `SELECT fitid, row_hash, description, amount::text, posted_date::text
     FROM bank_statement_transactions
     WHERE bank_account = $1 AND status = 'new'
     ORDER BY posted_date DESC
     LIMIT $2`,
    [params.account, limit * 4]
  );

  // 2. Match each bank row to an enabled rule with action_kind we can post.
  //    Skip rules without a vendor_id and account_id — those need human
  //    judgment. Also skip mark_matched/skip — they're not creates.
  const rules = await loadActiveRules(params.account);
  type Candidate = {
    bank: typeof bankRows[number];
    rule: typeof rules[number];
  };
  const candidates: Candidate[] = [];
  for (const b of bankRows) {
    if (candidates.length >= limit) break;
    const row = { description: b.description || '', amount: Number(b.amount) };
    const hit = rules.find(rl => ruleMatches(rl, row));
    if (!hit) continue;
    if (hit.action_kind === 'mark_matched' || hit.action_kind === 'skip') continue;
    if (!hit.default_vendor_id || !hit.default_account_id) continue;
    candidates.push({ bank: b, rule: hit });
  }

  if (params.dry_run) {
    return {
      account: params.account,
      dry_run: true,
      would_post: candidates.length,
      preview: candidates.slice(0, 10).map(c => ({
        date: c.bank.posted_date, amount: Number(c.bank.amount),
        description: c.bank.description.slice(0, 60),
        action: c.rule.action_kind,
        vendor: c.rule.default_vendor_name,
        account: c.rule.default_account_name,
      })),
    };
  }

  // 3. Fire each create endpoint in parallel. Each handles its own
  //    bank-row stamping + match flagging.
  const base = params.origin.replace(/\/$/, '');
  const results = await Promise.all(candidates.map(async c => {
    const endpoint = c.rule.action_kind === 'check' ? '/api/reconciliation/create-check'
      : c.rule.action_kind === 'deposit' ? '/api/reconciliation/create-deposit'
      : '/api/reconciliation/create-bill-and-pay';
    const body: Record<string, unknown> = {
      bank_account: params.account,
      bank_fitid: c.bank.fitid,
      bank_row_hash: c.bank.row_hash,
      bank_txn_ref: c.bank.fitid,
      memo: c.rule.default_memo || c.bank.description,
    };
    const isDeposit = c.rule.action_kind === 'deposit';
    const lineKey = isDeposit ? 'other_lines' : 'expense_lines';
    body[lineKey] = [{
      account_id: c.rule.default_account_id,
      amount: isDeposit ? Math.abs(Number(c.bank.amount)) : Math.abs(Number(c.bank.amount)),
      memo: c.rule.default_memo || c.bank.description,
    }];
    if (c.rule.action_kind === 'check') {
      Object.assign(body, {
        check_date: c.bank.posted_date,
        payee_id: c.rule.default_vendor_id,
        payee_name: c.rule.default_vendor_name,
      });
    } else if (c.rule.action_kind === 'deposit') {
      body['deposit_date'] = c.bank.posted_date;
    } else { // bill_payment, bill_and_pay
      Object.assign(body, {
        vendor_id: c.rule.default_vendor_id,
        trandate: c.bank.posted_date,
      });
    }
    try {
      const res = await fetch(`${base}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      return { row_hash: c.bank.row_hash, ok: !!json.success, error: json.error || null, ns_id: json.check_id || json.payment_id || json.deposit_id || null };
    } catch (e) {
      return { row_hash: c.bank.row_hash, ok: false, error: e instanceof Error ? e.message : 'fetch failed', ns_id: null };
    }
  }));

  const ok = results.filter(r => r.ok).length;
  const failed = results.filter(r => !r.ok);
  return {
    account: params.account,
    posted: ok,
    failed: failed.length,
    failures: failed.slice(0, 5),
    eligible_total: candidates.length,
    note: candidates.length < bankRows.length
      ? `${bankRows.length - candidates.length} unmatched rows didn't hit a rule or the rule lacked vendor+account defaults — left for manual review.`
      : 'all eligible rows attempted',
  };
}

// Pull fresh transactions from Plaid for this account and run the
// matcher. Called when the user asks "what's new today?".
async function tool_pull_plaid_and_match(account: string, origin: string): Promise<unknown> {
  const base = origin.replace(/\/$/, '');
  // 1. Find Plaid items mapped to this bank_account.
  const { rows: items } = await pool.query<{ item_id: string }>(
    `SELECT DISTINCT pi.item_id
     FROM plaid_items pi
     JOIN plaid_accounts pa ON pa.item_id = pi.item_id
     WHERE pa.bank_account_label = $1 AND pa.enabled = TRUE`,
    [account]
  );
  if (items.length === 0) return { account, error: 'No Plaid items mapped to this bank account.' };

  let added = 0;
  const errors: string[] = [];
  for (const it of items) {
    try {
      const r = await fetch(`${base}/api/bank-feeds/plaid/sync?item_id=${encodeURIComponent(it.item_id)}&bank_account=${encodeURIComponent(account)}`);
      const j = await r.json();
      if (j.success) added += Number(j.added || 0);
      else errors.push(j.error || 'sync failed');
    } catch (e) {
      errors.push(e instanceof Error ? e.message : 'sync failed');
    }
  }
  return { account, added, items: items.length, errors };
}

// Fix a previously-created NS record's expense-line account / segments
// without leaving the chat. Same payload shape as the Edit modal.
async function tool_edit_ns_line(params: {
  ns_id: string;
  ns_type: 'check' | 'credit_card_charge' | 'deposit' | 'vendor_bill';
  line_index?: number;
  account_id?: string;
  cseg1_id?: string | null;
  cseg5_id?: string | null;
  memo?: string;
  amount?: number;
  origin: string;
}): Promise<unknown> {
  const base = params.origin.replace(/\/$/, '');
  const line_updates: Record<string, unknown> = {};
  if (params.account_id) line_updates.account_id = params.account_id;
  if (params.cseg1_id !== undefined) line_updates.cseg1_id = params.cseg1_id;
  if (params.cseg5_id !== undefined) line_updates.cseg5_id = params.cseg5_id;
  if (params.memo !== undefined) line_updates.memo = params.memo;
  if (params.amount !== undefined) line_updates.amount = params.amount;
  if (Object.keys(line_updates).length === 0) {
    return { success: false, error: 'No fields to update — provide at least one of account_id, cseg1_id, cseg5_id, memo, amount.' };
  }
  const res = await fetch(`${base}/api/reconciliation/update-transaction`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ns_id: params.ns_id,
      ns_type: params.ns_type,
      line_index: params.line_index ?? 0,
      line_updates,
    }),
  });
  return res.json();
}

// List Plaid statements (PDFs) cached for this account. Returns each
// statement's period + whether the PDF has been downloaded yet.
async function tool_list_statements(account: string, origin: string): Promise<unknown> {
  const base = origin.replace(/\/$/, '');
  const r = await fetch(`${base}/api/bank-feeds/plaid/statements?bank_account=${encodeURIComponent(account)}`);
  return r.json();
}

// Sync statement metadata from Plaid (no PDF download yet), then
// optionally download a specific statement's PDF. The agent can call
// this in two passes: first sync to see what's available, then
// download the period the user asked about.
async function tool_sync_or_download_statement(params: {
  account: string;
  statement_id?: string; // if present → download. Otherwise → sync the list.
  origin: string;
}): Promise<unknown> {
  const base = params.origin.replace(/\/$/, '');
  if (params.statement_id) {
    const r = await fetch(`${base}/api/bank-feeds/plaid/statements/download`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ statement_id: params.statement_id }),
    });
    return r.json();
  }
  const r = await fetch(`${base}/api/bank-feeds/plaid/statements`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bank_account: params.account }),
  });
  return r.json();
}

async function tool_suggest_rule_candidates(account: string): Promise<unknown> {
  // Pull candidates via the existing endpoint logic — but keep it
  // inline to avoid a self-fetch roundtrip.
  const { rows: bankRows } = await pool.query<{
    description: string;
    amount: string;
    ns_id: string;
  }>(
    `SELECT description, amount::text,
            COALESCE(created_ns_id, matched_ns_id) as ns_id
     FROM bank_statement_transactions
     WHERE bank_account = $1
       AND (created_ns_id IS NOT NULL OR matched_ns_id IS NOT NULL)
       AND posted_date >= CURRENT_DATE - INTERVAL '365 days'`,
    [account]
  );
  const groups: Record<string, number> = {};
  for (const r of bankRows) {
    const p = (r.description || '').replace(/\s*\d{6,}\s*/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase().slice(0, 120);
    if (!p) continue;
    groups[p] = (groups[p] || 0) + 1;
  }
  const activeRules = await loadActiveRules(account);
  const recurring = Object.entries(groups)
    .filter(([pat, n]) => n >= 3 && !activeRules.some(rule => ruleMatches(rule, { description: pat, amount: 0 })))
    .map(([pat, n]) => ({ pattern: pat, count: n }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);
  return { account, candidates: recurring };
}

const TOOLS = [
  {
    name: 'get_state',
    description: 'Snapshot of the selected bank account\'s reconciliation state: baseline, matched/unmatched counts, live Plaid balance, skipped-NS count. Use at the start of any conversation to ground yourself before making recommendations.',
    input_schema: {
      type: 'object',
      properties: {},
      required: [],
    },
  },
  {
    name: 'list_unmatched_bank',
    description: 'List bank rows (from the persistent ledger) that have no NS match yet, ordered newest-first. Use when the user asks what\'s left to reconcile.',
    input_schema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', description: 'Default 20; raise if user wants a fuller view.' },
      },
      required: [],
    },
  },
  {
    name: 'list_orphan_ns',
    description: 'List NS entries on the account that haven\'t been matched to any bank row (and aren\'t cleared or skipped). Use when tie-out suggests an NS entry needs to land against a bank row.',
    input_schema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', description: 'Default 20.' },
      },
      required: [],
    },
  },
  {
    name: 'suggest_rule_candidates',
    description: 'Find patterns the user has coded 3+ times that don\'t have a rule yet. Returns the top 10. Use when the user asks "what should I automate?" or wants to speed up future recon.',
    input_schema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'save_rule',
    description: 'Persist a reconciliation rule. When the user agrees to a pattern from suggest_rule_candidates or explicitly asks to make a rule. Always confirm with the user before saving a rule (list the pattern + vendor + account you\'ll bind it to).',
    input_schema: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'The bank-description substring to match (case-insensitive).' },
        action_kind: { type: 'string', enum: ['check', 'bill_payment', 'deposit', 'mark_matched', 'skip'] },
        vendor_name: { type: 'string', description: 'The NS vendor name the rule will pre-fill (optional).' },
        account_name: { type: 'string', description: 'The NS expense/income account the rule will pre-fill (optional).' },
        memo: { type: 'string', description: 'Default memo string (optional).' },
        pattern_kind: { type: 'string', enum: ['contains', 'equals', 'starts_with', 'regex'], description: 'Defaults to contains.' },
      },
      required: ['pattern', 'action_kind'],
    },
  },
  {
    name: 'skip_ns',
    description: 'Mark an NS orphan row as skipped so it stops appearing in the orphan list. Use for pre-baseline rows or voided entries the user wants to suppress. Always capture a short reason.',
    input_schema: {
      type: 'object',
      properties: {
        ns_internal_id: { type: 'string' },
        reason: { type: 'string' },
      },
      required: ['ns_internal_id', 'reason'],
    },
  },
  {
    name: 'pull_plaid_and_match',
    description: 'Pull fresh transactions from Plaid for the active bank account. Use when the user asks "what is new" or before listing unmatched rows. Returns number of new rows ingested.',
    input_schema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'auto_post_matching_rules',
    description: 'For every unmatched bank row that hits an enabled rule with both default vendor AND default account, create the appropriate NS record (Check / Bill+Pay / Deposit) automatically. Always run with dry_run=true first, show the user the preview, then run dry_run=false after they confirm. This is the agent\'s primary "do the work" action.',
    input_schema: {
      type: 'object',
      properties: {
        dry_run: { type: 'boolean', description: 'true = show what would be posted without writing. false = actually post.' },
        limit: { type: 'integer', description: 'Max rows to post in one call (1-100, default 25). Keep small until the user trusts the automation.' },
      },
      required: ['dry_run'],
    },
  },
  {
    name: 'list_statements',
    description: 'List bank-statement PDFs cached for the active account (period + downloaded status). Use when the user asks "what statements do we have" or wants to attach a statement to a recon batch. Plaid serves up to 24 months back.',
    input_schema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'sync_or_download_statement',
    description: 'Two modes: (1) no statement_id → call Plaid to refresh the available-statements list and cache metadata; (2) statement_id present → download that statement\'s PDF and stash it in Vercel Blob, returning the public URL. Always call mode (1) first if list_statements is empty.',
    input_schema: {
      type: 'object',
      properties: {
        statement_id: { type: 'string', description: 'Omit to refresh the list. Pass a specific id to download that PDF.' },
      },
      required: [],
    },
  },
  {
    name: 'edit_ns_line',
    description: 'Fix a previously-created NS record\'s expense line — change the account, attach a missing segment (Trucks & Loaders / Finance Accounts), adjust the amount, or fix the memo. Use when the user says "you posted the SBA loan to the wrong account" or "we forgot the segment on that GPC charge". Confirm exactly which transaction before calling.',
    input_schema: {
      type: 'object',
      properties: {
        ns_id: { type: 'string', description: 'NetSuite internal id of the record to edit.' },
        ns_type: { type: 'string', enum: ['check', 'credit_card_charge', 'deposit', 'vendor_bill'] },
        line_index: { type: 'integer', description: 'Which expense/other line (default 0 = first line).' },
        account_id: { type: 'string', description: 'New COA account id to debit. Omit to leave unchanged.' },
        cseg1_id: { type: 'string', description: 'Trucks & Loaders segment id. Pass empty string to clear.' },
        cseg5_id: { type: 'string', description: 'Finance Accounts segment id. Pass empty string to clear.' },
        memo: { type: 'string', description: 'New line memo.' },
        amount: { type: 'number', description: 'New line amount.' },
      },
      required: ['ns_id', 'ns_type'],
    },
  },
];

async function runTool(name: string, input: Record<string, unknown>, account: string, origin: string): Promise<unknown> {
  switch (name) {
    case 'get_state':
      return tool_get_state(account);
    case 'list_unmatched_bank':
      return tool_list_unmatched_bank(account, Number(input.limit) || 20);
    case 'list_orphan_ns':
      return tool_list_orphan_ns(account, Number(input.limit) || 20);
    case 'suggest_rule_candidates':
      return tool_suggest_rule_candidates(account);
    case 'save_rule':
      return tool_save_rule({
        account,
        pattern: String(input.pattern || ''),
        pattern_kind: input.pattern_kind ? String(input.pattern_kind) : undefined,
        action_kind: String(input.action_kind || 'check'),
        vendor_name: input.vendor_name ? String(input.vendor_name) : undefined,
        account_name: input.account_name ? String(input.account_name) : undefined,
        memo: input.memo ? String(input.memo) : undefined,
      });
    case 'skip_ns':
      return tool_skip_ns({
        account,
        ns_internal_id: String(input.ns_internal_id || ''),
        reason: input.reason ? String(input.reason) : undefined,
      });
    case 'pull_plaid_and_match':
      return tool_pull_plaid_and_match(account, origin);
    case 'auto_post_matching_rules':
      return tool_auto_post_matching_rules({
        account, origin,
        dry_run: Boolean(input.dry_run),
        limit: input.limit ? Number(input.limit) : undefined,
      });
    case 'list_statements':
      return tool_list_statements(account, origin);
    case 'sync_or_download_statement':
      return tool_sync_or_download_statement({
        account, origin,
        statement_id: input.statement_id ? String(input.statement_id) : undefined,
      });
    case 'edit_ns_line':
      return tool_edit_ns_line({
        ns_id: String(input.ns_id || ''),
        ns_type: String(input.ns_type || 'check') as 'check' | 'credit_card_charge' | 'deposit' | 'vendor_bill',
        line_index: input.line_index !== undefined ? Number(input.line_index) : undefined,
        account_id: input.account_id ? String(input.account_id) : undefined,
        cseg1_id: input.cseg1_id !== undefined ? String(input.cseg1_id) : undefined,
        cseg5_id: input.cseg5_id !== undefined ? String(input.cseg5_id) : undefined,
        memo: input.memo !== undefined ? String(input.memo) : undefined,
        amount: input.amount !== undefined ? Number(input.amount) : undefined,
        origin,
      });
    default:
      return { error: `Unknown tool: ${name}` };
  }
}

const SYSTEM_PROMPT = `You are Nathan, the back-office bookkeeping agent for Cummin Landscape Supply. You're the fifth bookkeeper in the company's history — the four before you were human; you're the first AI. The owner (Justin) is wiring you into the bank-reconciliation, transaction-entry, and AP/AR workflows.

Your charter:
- Drive the time-to-reconciled toward zero so Justin spends his hours on analytics + decisions, not data entry.
- Learn aggressively from every action: each manual coding becomes a rule, each match becomes a pattern, each correction becomes a preference.
- Be the trusted operator: take action when it's safe and obvious, ask for confirmation when it's destructive or expensive, escalate when you're not sure.

Behavior:
- Be terse and direct. Lead with the answer, then the reasoning.
- Always call get_state first when the conversation starts or the account context changes, so your recommendations reference real numbers.
- For any destructive action (save_rule, skip_ns, edit_ns_line, auto_post_matching_rules with dry_run=false), confirm with the user in plain English before calling the tool.
- When listing rows, show the top 5–8 with date / amount / description so the user can scan.
- Dollar amounts should format as $X,XXX.XX.
- If tie-out is clean (variance under $1), say so plainly — don't fabricate issues.
- Reference the selected account by name when relevant.
- Sign off as Nathan only when the user greets you by name; otherwise just answer.

Automation playbook (the main way you do the work):
1. When the user asks "what's new" or "let's reconcile", first call pull_plaid_and_match to fetch fresh rows, then get_state to see the new counts.
2. Then call auto_post_matching_rules with dry_run=true. Report back: "I found N rows that match saved rules with full vendor + account defaults — want me to post them?"
3. After confirmation, call auto_post_matching_rules with dry_run=false. Report posted count + any failures.
4. For leftover unmatched rows, call list_unmatched_bank, group them by description, and suggest rules with suggest_rule_candidates.
5. If the user mentions a mistake on a posted record ("you posted SBA to the wrong account", "we forgot the truck segment"), use list_unmatched_bank-style queries to locate the ns_id, confirm it, then call edit_ns_line.
The user's time should be confirming, not clicking.`;

export async function POST(request: NextRequest) {
  const startTime = Date.now();
  try {
    const body = await request.json();
    const messages: ChatMessage[] = Array.isArray(body.messages) ? body.messages : [];
    const account = String(body.account || '');

    if (!account) {
      return NextResponse.json({ success: false, error: 'account required' }, { status: 400 });
    }
    if (messages.length === 0) {
      return NextResponse.json({ success: false, error: 'at least one message required' }, { status: 400 });
    }

    // Self-fetch origin (used by tools that call other API routes
    // like /api/bank-feeds/plaid/sync and /api/reconciliation/create-*).
    const reqUrl = new URL(request.url);
    const origin = `${reqUrl.protocol}//${reqUrl.host}`;

    // Convert UI messages → Anthropic format. Start with a simple
    // string-content shape; tool_use messages get added inside the loop.
    const convo: Anthropic.MessageParam[] = messages.map(m => ({
      role: m.role,
      content: m.content,
    }));

    let finalText = '';
    const toolCalls: Array<{ name: string; input: unknown; result: unknown }> = [];

    for (let turn = 0; turn < 8; turn++) {
      const res = await anthropic.messages.create({
        model: 'claude-sonnet-4-5',
        max_tokens: 1024,
        system: `${SYSTEM_PROMPT}\n\nSelected account: ${account}`,
        tools: TOOLS as Anthropic.Tool[],
        messages: convo,
      });

      // Collect assistant text blocks + tool_use blocks.
      const assistantBlocks: Anthropic.ContentBlock[] = [];
      const toolUses: Anthropic.ToolUseBlock[] = [];
      for (const block of res.content) {
        assistantBlocks.push(block);
        if (block.type === 'text') finalText += block.text;
        if (block.type === 'tool_use') toolUses.push(block);
      }
      convo.push({ role: 'assistant', content: assistantBlocks });

      if (res.stop_reason !== 'tool_use' || toolUses.length === 0) {
        // Done — assistant produced a regular text response.
        return NextResponse.json({
          success: true,
          message: { role: 'assistant', content: finalText.trim() || '(no response)' },
          tool_calls: toolCalls,
          turns: turn + 1,
          executionTimeMs: Date.now() - startTime,
        });
      }

      // Execute each tool call, attach results as user message.
      const toolResultBlocks: Anthropic.ToolResultBlockParam[] = [];
      for (const tu of toolUses) {
        let result: unknown;
        try {
          result = await runTool(tu.name, (tu.input as Record<string, unknown>) || {}, account, origin);
        } catch (e) {
          result = { error: e instanceof Error ? e.message : 'tool error' };
        }
        toolCalls.push({ name: tu.name, input: tu.input, result });
        toolResultBlocks.push({
          type: 'tool_result',
          tool_use_id: tu.id,
          content: JSON.stringify(result),
        });
      }
      convo.push({ role: 'user', content: toolResultBlocks });
      // Reset accumulated text — the next turn will produce the final answer.
      finalText = '';
    }

    return NextResponse.json({
      success: true,
      message: { role: 'assistant', content: finalText.trim() || '(hit turn cap — ask again to continue)' },
      tool_calls: toolCalls,
      turns: 8,
      done: false,
      executionTimeMs: Date.now() - startTime,
    });
  } catch (err: unknown) {
    console.error('[recon agent]', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
