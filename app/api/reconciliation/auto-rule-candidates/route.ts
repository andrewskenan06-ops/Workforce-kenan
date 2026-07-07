// /api/reconciliation/auto-rule-candidates — watches the bank ledger
// for patterns the user has coded consistently without saving a rule,
// and proposes each as a candidate rule ready to one-click accept.
//
// Trigger: a derived pattern (description with digit-runs stripped)
// that appears on 3+ bank rows, all resolved to the same vendor +
// account via either match or create — but no active rule covers it.
//
// Why: /rules + the "Save as rule" CTA already let the user create
// rules manually. In practice, most users forget. This endpoint
// surfaces the patterns we *know* are recurring so one click adopts
// them and the system keeps getting smarter on its own.
//
// Response: [{ pattern, count, vendor_name, vendor_id, account_name,
//              account_id, suggested_memo, sample_descriptions }]
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';
import { loadActiveRules, ruleMatches } from '@/app/api/reconciliation/rules/route';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const THRESHOLD = 3;
const LOOKBACK_DAYS = 365;

/**
 * Derive a stable pattern from a bank description. Strips long digit
 * runs (IDs / dates) and trailing whitespace so repeat transactions
 * collapse to the same key. Mirrors the heuristic in the Create modal.
 */
function derivePattern(desc: string): string {
  if (!desc) return '';
  return desc
    .replace(/\s*\d{6,}\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase()
    .slice(0, 120);
}

interface Candidate {
  pattern: string;
  count: number;
  total_amount: number;
  avg_amount: number;
  vendor_name: string | null;
  vendor_id: string | null;
  account_name: string | null;
  account_id: string | null;
  suggested_memo: string | null;
  action_kind: 'check' | 'bill_payment' | 'deposit';
  sample_descriptions: string[];
}

export async function GET(request: NextRequest) {
  const startTime = Date.now();
  try {
    const { searchParams } = new URL(request.url);
    const account = searchParams.get('account');
    if (!account) {
      return NextResponse.json({ success: false, error: 'account required' }, { status: 400 });
    }

    // Pull every bank row for this account that was resolved to an NS
    // record (either created or matched), along with the NS internal_id
    // so we can look up its vendor + account via general_ledger.
    const { rows: bankRows } = await pool.query<{
      description: string;
      amount: string;
      ns_internal_id: string;
      ns_type: string | null;
      source: 'created' | 'matched';
    }>(
      `SELECT description, amount::text,
              COALESCE(created_ns_id, matched_ns_id) as ns_internal_id,
              COALESCE(created_ns_type, matched_ns_type) as ns_type,
              CASE WHEN created_ns_id IS NOT NULL THEN 'created' ELSE 'matched' END as source
       FROM bank_statement_transactions
       WHERE bank_account = $1
         AND (created_ns_id IS NOT NULL OR matched_ns_id IS NOT NULL)
         AND posted_date >= CURRENT_DATE - INTERVAL '${LOOKBACK_DAYS} days'`,
      [account]
    );

    if (bankRows.length === 0) {
      return NextResponse.json({ success: true, account, candidates: [], executionTimeMs: Date.now() - startTime });
    }

    // Group bank rows by derived pattern. Each pattern collects
    // { descriptions, amounts, ns_internal_ids }.
    const groups: Record<string, {
      descriptions: Set<string>;
      amounts: number[];
      ns_ids: string[];
    }> = {};
    for (const r of bankRows) {
      const p = derivePattern(r.description);
      if (!p) continue;
      (groups[p] ||= { descriptions: new Set(), amounts: [], ns_ids: [] });
      groups[p].descriptions.add(r.description);
      groups[p].amounts.push(parseFloat(r.amount));
      if (r.ns_internal_id) groups[p].ns_ids.push(r.ns_internal_id);
    }

    // Keep only patterns above threshold.
    const qualifying = Object.entries(groups).filter(([, g]) => g.ns_ids.length >= THRESHOLD);
    if (qualifying.length === 0) {
      return NextResponse.json({ success: true, account, candidates: [], executionTimeMs: Date.now() - startTime });
    }

    // Look up vendor + account for each NS internal_id via general_ledger.
    // The GL mirror carries vendor_name + account + account_id together,
    // which is exactly what a rule needs as defaults.
    const allNsIds = qualifying.flatMap(([, g]) => g.ns_ids);
    const { rows: glRows } = await pool.query<{
      netsuite_internal_id: string;
      vendor_name: string | null;
      customer_name: string | null;
      account: string | null;
      account_id: string | null;
      type: string | null;
      memo: string | null;
    }>(
      `SELECT netsuite_internal_id,
              vendor_name,
              customer_name,
              account,
              account_id,
              type,
              memo
       FROM general_ledger
       WHERE netsuite_internal_id = ANY($1::text[])`,
      [allNsIds]
    ).catch(() => ({ rows: [] as any[] }));

    const glById = new Map<string, typeof glRows[0]>();
    for (const r of glRows) glById.set(r.netsuite_internal_id, r);

    // Filter out patterns already covered by an active rule (exact or
    // substring hit). Avoids proposing duplicates.
    const rules = await loadActiveRules(account).catch(() => []);

    const candidates: Candidate[] = [];
    for (const [pattern, group] of qualifying) {
      // Determine consensus vendor + account across the group. If 80%+
      // of entries point to the same (vendor, account) tuple, we treat
      // that as the consensus.
      const tupleCounts = new Map<string, { count: number; vendor_name: string | null; vendor_id: string | null; account_name: string | null; account_id: string | null; memo: string | null; type: string | null; }>();
      for (const nsId of group.ns_ids) {
        const gl = glById.get(nsId);
        if (!gl) continue;
        const vendorName = gl.vendor_name || gl.customer_name;
        const key = `${vendorName || ''}|${gl.account_id || ''}`;
        const entry = tupleCounts.get(key) || {
          count: 0, vendor_name: vendorName, vendor_id: null,
          account_name: gl.account, account_id: gl.account_id,
          memo: gl.memo, type: gl.type,
        };
        entry.count++;
        tupleCounts.set(key, entry);
      }
      if (tupleCounts.size === 0) continue;
      // Pick the mode.
      let top: { count: number; vendor_name: string | null; vendor_id: string | null; account_name: string | null; account_id: string | null; memo: string | null; type: string | null } | null = null;
      for (const v of tupleCounts.values()) {
        if (!top || v.count > top.count) top = v;
      }
      if (!top) continue;
      const coverage = top.count / group.ns_ids.length;
      if (coverage < 0.8) continue; // too inconsistent

      // Skip if an active rule already matches this pattern.
      const sampleRow = { description: Array.from(group.descriptions)[0], amount: group.amounts[0] || 0 };
      const covered = rules.some(rule => ruleMatches(rule, sampleRow));
      if (covered) continue;

      const avg = group.amounts.reduce((s, n) => s + n, 0) / group.amounts.length;
      const kind: 'check' | 'bill_payment' | 'deposit' =
        top.type && /Bill Payment/i.test(top.type) ? 'bill_payment'
          : avg < 0 ? 'check'
            : 'deposit';

      candidates.push({
        pattern,
        count: group.ns_ids.length,
        total_amount: Math.round(group.amounts.reduce((s, n) => s + n, 0) * 100) / 100,
        avg_amount: Math.round(avg * 100) / 100,
        vendor_name: top.vendor_name,
        vendor_id: null, // GL doesn't carry the vendor internalid; resolved at rule-save time
        account_name: top.account_name,
        account_id: top.account_id,
        suggested_memo: top.memo,
        action_kind: kind,
        sample_descriptions: Array.from(group.descriptions).slice(0, 3),
      });
    }

    // Rank: highest count first, then biggest dollar impact.
    candidates.sort((a, b) => b.count - a.count || Math.abs(b.total_amount) - Math.abs(a.total_amount));

    return NextResponse.json({
      success: true,
      account,
      count: candidates.length,
      candidates,
      executionTimeMs: Date.now() - startTime,
    });
  } catch (err: unknown) {
    console.error('[auto-rule-candidates]', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
