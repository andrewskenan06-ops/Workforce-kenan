// /api/reconciliation/match — Match bank statement transactions against NetSuite bank/CC data
// Uses bank_cc_transactions table synced from NetSuite (with cleared status)
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';
import crypto from 'crypto';
import { getBankCcLive } from '@/lib/po-verification/netsuite-client';
import { loadActiveRules, ruleMatches, recordRuleHits } from '@/app/api/reconciliation/rules/route';
import { loadSkippedNsIds } from '@/app/api/reconciliation/ns-skip/route';

/**
 * Deterministic CSV-row identifier. Mirrors /parse's rowHash exactly so
 * a row hashed client-side, server-side, and here all produce the same
 * value. Used for group-match lookup when the bank row has no FITID.
 */
function rowHash(date: string, amount: number, description: string, reference: string): string {
  const s = `${date}|${amount.toFixed(2)}|${(description || '').toLowerCase().trim()}|${(reference || '').toLowerCase().trim()}`;
  return crypto.createHash('sha256').update(s).digest('hex').slice(0, 32);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

interface BankTransaction {
  date: string;
  amount: number;
  description: string;
  reference: string;
  type: string;
  balance: number | null;
}

interface NSTransaction {
  id: number;
  netsuite_internal_id: string;
  trandate: string;
  account: string;
  account_internal_id: string;
  account_type: string;
  transaction_type: string;
  amount: number;
  document_number: string;
  cleared: string;
  created_by: string;
}

interface RuleSuggestion {
  rule_id: number;
  name: string | null;
  action_kind: string;
  default_vendor_id: string | null;
  default_vendor_name: string | null;
  default_account_id: string | null;
  default_account_name: string | null;
  default_memo: string | null;
}

interface MatchResult {
  transaction: BankTransaction;
  txn_index: number;
  status: 'matched' | 'unmatched' | 'manual' | 'excluded' | 'matched_group';
  ns_match: NSTransaction | null;
  match_type?: string;
  match_confidence?: number;
  suggested_matches?: NSTransaction[];
  /** Rule-engine suggestion for unmatched rows, when any rule fires. */
  rule_suggestion?: RuleSuggestion;
  /** When status='matched_group', the NS internal IDs in the group.
   *  Lets the UI show something meaningful in the NS Match column. */
  group_ns_internal_ids?: string[];
}

function normalize(s: string): string {
  return (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function similarity(a: string, b: string): number {
  const na = normalize(a);
  const nb = normalize(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const bigrams = (s: string): Set<string> => {
    const set = new Set<string>();
    for (let i = 0; i < s.length - 1; i++) set.add(s.substring(i, i + 2));
    return set;
  };
  const ba = bigrams(na);
  const bb = bigrams(nb);
  let intersection = 0;
  for (const b of ba) if (bb.has(b)) intersection++;
  return (2 * intersection) / (ba.size + bb.size);
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const {
      transactions,
      account,
      date_from,
      date_to,
      date_tolerance = 3,
      manual_matches = [],
      excluded_indices = [],
      suggest_count = 3,
      live = true,
    } = body as {
      transactions: BankTransaction[];
      account?: string;
      date_from?: string;
      date_to?: string;
      date_tolerance?: number;
      manual_matches?: { txn_index: number; ns_id: number }[];
      excluded_indices?: number[];
      suggest_count?: number;
      /** If true (default), pull NS bank/CC txns live from the saved search rather than the local mirror. */
      live?: boolean;
    };

    if (!transactions || !Array.isArray(transactions) || transactions.length === 0) {
      return NextResponse.json({ error: 'No transactions provided' }, { status: 400 });
    }

    // Query NetSuite bank/CC transactions from synced table
    const conditions: string[] = [];
    const params: (string | number)[] = [];
    let paramIdx = 1;

    if (account) {
      conditions.push(`account ILIKE $${paramIdx}`);
      params.push(`%${account}%`);
      paramIdx++;
    }

    const tol = Math.min(date_tolerance, 10);
    if (date_from) {
      conditions.push(`trandate::date >= ($${paramIdx}::date - INTERVAL '${tol} days')`);
      params.push(date_from);
      paramIdx++;
    }
    if (date_to) {
      conditions.push(`trandate::date <= ($${paramIdx}::date + INTERVAL '${tol} days')`);
      params.push(date_to);
      paramIdx++;
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    // Try live NS query first (no sync needed, always fresh), fall back
    // to bank_cc_transactions mirror, then general_ledger.
    let nsEntries: NSTransaction[] = [];
    let sourceTable = live ? 'netsuite_live' : 'bank_cc_transactions';

    // Try live NS first; if it errors (RESTlet not deployed yet, NS
    // governance, whatever), fall back to the bank_cc_transactions
    // mirror instead of bailing out with a 500. The mirror is populated
    // by the sync and is usually current enough to match against.
    let liveSucceeded = false;
    if (live) {
      const tolDays = Math.min(date_tolerance, 10);
      const widen = (iso: string | undefined, daysDelta: number): string | undefined => {
        if (!iso) return iso;
        const d = new Date(iso);
        if (isNaN(d.getTime())) return iso;
        d.setDate(d.getDate() + daysDelta);
        return d.toISOString().slice(0, 10);
      };
      try {
        const liveRes = await getBankCcLive({
          date_from: widen(date_from, -tolDays),
          date_to: widen(date_to, tolDays),
        });
        if (liveRes.success) {
          const accountFilter = account ? account.toLowerCase() : '';
          nsEntries = liveRes.transactions
            .filter(t => !accountFilter || (t.account || '').toLowerCase().includes(accountFilter))
            .map((t, i) => ({
              id: i + 1,
              netsuite_internal_id: t.netsuite_internal_id,
              trandate: t.trandate,
              account: t.account,
              account_internal_id: t.account_internal_id,
              account_type: t.account_type,
              transaction_type: t.transaction_type,
              amount: t.amount,
              document_number: t.document_number,
              cleared: t.cleared,
              created_by: t.created_by,
            }));
          liveSucceeded = true;
          sourceTable = 'netsuite_live';
        } else {
          console.error('[match] live fetch failed, falling back to mirror:', liveRes.error);
        }
      } catch (e) {
        console.error('[match] live fetch threw, falling back to mirror:', e);
      }
    }

    if (!liveSucceeded) {
      sourceTable = 'bank_cc_transactions';
    try {
      const { rows } = await pool.query(
        `SELECT id, netsuite_internal_id, trandate::date::text as trandate, account,
                COALESCE(account_internal_id, '') as account_internal_id,
                COALESCE(account_type, '') as account_type,
                COALESCE(transaction_type, '') as transaction_type,
                amount::float, COALESCE(document_number, '') as document_number,
                COALESCE(cleared, 'No') as cleared,
                COALESCE(created_by, '') as created_by
         FROM bank_cc_transactions
         ${whereClause}
         ORDER BY trandate`,
        params
      );
      nsEntries = rows;
    } catch {
      // Table doesn't exist yet — fall back to general_ledger
      sourceTable = 'general_ledger';
      const glConditions = [...conditions];
      if (!conditions.some(c => c.includes('account_type'))) {
        // Only query Bank/CC accounts from GL
        glConditions.push(`account_type IN ('Bank', 'Credit Card')`);
      }
      const glWhere = glConditions.length > 0 ? `WHERE ${glConditions.join(' AND ')}` : '';

      const { rows } = await pool.query(
        `SELECT id, COALESCE(netsuite_internal_id, '') as netsuite_internal_id,
                trandate::text as trandate, account,
                '' as account_internal_id,
                COALESCE(account_type, '') as account_type,
                COALESCE(transaction_type, '') as transaction_type,
                amount::float, COALESCE(document_number, '') as document_number,
                'No' as cleared,
                COALESCE(user_field, '') as created_by
         FROM general_ledger
         ${glWhere}
         ORDER BY trandate`,
        params
      );
      nsEntries = rows;
    }
    } // end fallback branch

    // Build manual match + excluded lookups
    const manualMatchMap = new Map<number, number>();
    for (const mm of manual_matches) {
      manualMatchMap.set(mm.txn_index, mm.ns_id);
    }
    const excludedSet = new Set(excluded_indices);
    const usedNSIds = new Set<number>();

    // ── Active group matches (our durable N-to-M store) ──
    // Load the set of NS internal IDs currently group-matched on this
    // account, plus the bank fitids / row_hashes that are in any group.
    // NS rows in that set get filtered out of the orphan list (they
    // aren't really outstanding). Bank rows in that set get their
    // status overridden to 'matched' so the UI doesn't show them red.
    const groupLockedNsIds = new Set<string>();
    const groupLockedBankFitids = new Set<string>();
    const groupLockedBankRowHashes = new Set<string>();
    if (account) {
      try {
        await pool.query(`
          CREATE TABLE IF NOT EXISTS reconciliation_group_matches (
            id SERIAL PRIMARY KEY,
            group_label TEXT NOT NULL,
            bank_account TEXT NOT NULL,
            bank_fitids TEXT[] NOT NULL DEFAULT '{}',
            bank_row_hashes TEXT[] NOT NULL DEFAULT '{}',
            ns_internal_ids TEXT[] NOT NULL,
            total_amount NUMERIC(14,2),
            active BOOLEAN NOT NULL DEFAULT TRUE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            ns_marked_ok BOOLEAN NOT NULL DEFAULT FALSE,
            ns_errors TEXT
          )`);
        const { rows: gm } = await pool.query<{
          bank_fitids: string[];
          bank_row_hashes: string[];
          ns_internal_ids: string[];
        }>(
          `SELECT bank_fitids, bank_row_hashes, ns_internal_ids
           FROM reconciliation_group_matches
           WHERE bank_account = $1 AND active = TRUE`,
          [account]
        );
        for (const r of gm) {
          for (const f of r.bank_fitids || []) groupLockedBankFitids.add(f);
          for (const h of r.bank_row_hashes || []) groupLockedBankRowHashes.add(h);
          for (const nid of r.ns_internal_ids || []) groupLockedNsIds.add(nid);
        }
      } catch (e) {
        console.error('[match] group-match lookup failed (non-fatal):', e);
      }
    }

    // First pass: manual matches and exclusions
    const results: MatchResult[] = new Array(transactions.length);

    for (const [txnIdx, txn] of transactions.entries()) {
      if (excludedSet.has(txnIdx)) {
        results[txnIdx] = { transaction: txn, txn_index: txnIdx, status: 'excluded', ns_match: null, match_type: 'excluded' };
        continue;
      }
      if (manualMatchMap.has(txnIdx)) {
        const nsId = manualMatchMap.get(txnIdx)!;
        const ns = nsEntries.find(n => n.id === nsId);
        if (ns) {
          usedNSIds.add(ns.id);
          results[txnIdx] = { transaction: txn, txn_index: txnIdx, status: 'manual', ns_match: ns, match_type: 'manual', match_confidence: 100 };
          continue;
        }
      }
      // Group-match check — if this bank row is in an active group
      // match, lock it in as 'matched_group' so the auto-matcher skips
      // it and the UI shows it as matched (not orphaned). Uses the
      // durable reconciliation_group_matches table, independent of NS
      // custbody_matched state.
      const txnAsRec = txn as BankTransaction & { fitid?: string };
      const fitid = txnAsRec.fitid;
      const rowHashOfTxn = rowHash(txn.date, txn.amount, txn.description, txn.reference || '');
      const inGroupByFitid = fitid && groupLockedBankFitids.has(fitid);
      const inGroupByHash = !fitid && groupLockedBankRowHashes.has(rowHashOfTxn);
      if (inGroupByFitid || inGroupByHash) {
        results[txnIdx] = {
          transaction: txn,
          txn_index: txnIdx,
          status: 'matched_group',
          ns_match: null,
          match_type: 'group',
          match_confidence: 100,
          group_ns_internal_ids: Array.from(groupLockedNsIds),
        };
        continue;
      }

      results[txnIdx] = { transaction: txn, txn_index: txnIdx, status: 'unmatched', ns_match: null };
    }

    // Second pass: auto-match
    for (let txnIdx = 0; txnIdx < transactions.length; txnIdx++) {
      if (results[txnIdx].status !== 'unmatched') continue;

      const txn = transactions[txnIdx];
      const txnDate = new Date(txn.date);
      if (isNaN(txnDate.getTime())) continue;

      let bestMatch: NSTransaction | null = null;
      let bestScore = 0;
      let bestType = '';

      for (const ns of nsEntries) {
        if (usedNSIds.has(ns.id)) continue;

        const nsDate = new Date(ns.trandate);
        const daysDiff = Math.abs((txnDate.getTime() - nsDate.getTime()) / (1000 * 60 * 60 * 24));
        if (daysDiff > date_tolerance) continue;

        const nsAmount = Number(ns.amount);
        const txnAmount = Number(txn.amount);
        let score = 0;
        let type = '';

        // Exact amount match
        if (Math.abs(txnAmount - nsAmount) < 0.01) {
          score = 60;
          type = 'exact_amount';

          if (daysDiff < 1) { score += 15; type = 'exact_amount_same_day'; }
          else score += Math.max(0, 10 - daysDiff * 2);

          // Document number / reference match
          if (txn.reference && ns.document_number) {
            const refNorm = normalize(txn.reference);
            const docNorm = normalize(ns.document_number);
            if (refNorm && docNorm && refNorm === docNorm) {
              score += 25; type = 'exact_amount_and_reference';
            } else if (refNorm && docNorm && (refNorm.includes(docNorm) || docNorm.includes(refNorm))) {
              score += 15; type = 'exact_amount_partial_ref';
            }
          }

          // Check number matching
          if (txn.reference && ns.document_number) {
            const checkMatch = txn.reference.replace(/\D/g, '');
            const docMatch = ns.document_number.replace(/\D/g, '');
            if (checkMatch && docMatch && checkMatch === docMatch) {
              score += 20; type = 'check_number_match';
            }
          }

          // Description similarity
          const descSim = similarity(txn.description, ns.created_by || ns.transaction_type || '');
          if (descSim > 0.3) score += descSim * 10;
        }
        // Inverse amount
        else if (Math.abs(txnAmount + nsAmount) < 0.01) {
          score = 50;
          type = 'inverse_amount';
          if (daysDiff < 1) score += 15;
          else score += Math.max(0, 10 - daysDiff * 2);
        }
        // Close amount (within 1%)
        else if (Math.abs(txnAmount) > 0 && Math.abs((txnAmount - nsAmount) / txnAmount) < 0.01) {
          score = 30;
          type = 'close_amount';
          if (daysDiff < 1) score += 10;
        }

        if (score > bestScore) {
          bestScore = score;
          bestMatch = ns;
          bestType = type;
        }
      }

      if (bestMatch && bestScore >= 50) {
        usedNSIds.add(bestMatch.id);
        results[txnIdx] = {
          transaction: txn, txn_index: txnIdx,
          status: 'matched', ns_match: bestMatch,
          match_type: bestType, match_confidence: Math.min(bestScore, 100),
        };
      }
    }

    // Third pass: suggestions for unmatched
    for (let txnIdx = 0; txnIdx < transactions.length; txnIdx++) {
      if (results[txnIdx].status !== 'unmatched') continue;

      const txn = transactions[txnIdx];
      const txnDate = new Date(txn.date);
      if (isNaN(txnDate.getTime())) continue;

      const candidates: { ns: NSTransaction; score: number }[] = [];

      for (const ns of nsEntries) {
        if (usedNSIds.has(ns.id)) continue;

        const nsDate = new Date(ns.trandate);
        const daysDiff = Math.abs((txnDate.getTime() - nsDate.getTime()) / (1000 * 60 * 60 * 24));
        if (daysDiff > 10) continue;

        let score = 0;
        const nsAmount = Number(ns.amount);
        const txnAmount = Number(txn.amount);

        if (Math.abs(txnAmount - nsAmount) < 0.01 || Math.abs(txnAmount + nsAmount) < 0.01) {
          score += 50;
        } else if (Math.abs(txnAmount) > 0) {
          const pctDiff = Math.abs((txnAmount - nsAmount) / txnAmount);
          if (pctDiff < 0.05) score += 30;
          else if (pctDiff < 0.1) score += 15;
        }

        score += Math.max(0, 15 - daysDiff * 2);

        if (score > 10) candidates.push({ ns, score });
      }

      candidates.sort((a, b) => b.score - a.score);
      results[txnIdx].suggested_matches = candidates.slice(0, suggest_count).map(c => c.ns);
    }

    // Rule-engine suggestions: load once, score every unmatched bank row
    // and attach the first rule that fires so the UI can one-click
    // "apply". Best-effort — a rule-engine hiccup never fails a match.
    try {
      const rules = await loadActiveRules(account || '');
      if (rules.length) {
        const hits: number[] = [];
        for (const r of results) {
          if (r.status !== 'unmatched') continue;
          const hit = rules.find(rule => ruleMatches(rule, r.transaction));
          if (hit) {
            r.rule_suggestion = {
              rule_id: hit.id,
              name: hit.name,
              action_kind: hit.action_kind,
              default_vendor_id: hit.default_vendor_id,
              default_vendor_name: hit.default_vendor_name,
              default_account_id: hit.default_account_id,
              default_account_name: hit.default_account_name,
              default_memo: hit.default_memo,
            };
            hits.push(hit.id);
          }
        }
        if (hits.length) void recordRuleHits(hits);
      }
    } catch (err) {
      console.error('[match] rule scoring failed (non-fatal):', err);
    }

    const matched = results.filter(r => r.status === 'matched' || r.status === 'manual' || r.status === 'matched_group').length;
    const unmatched = results.filter(r => r.status === 'unmatched').length;
    const excluded = results.filter(r => r.status === 'excluded').length;

    const bankTotal = transactions
      .filter((_, i) => !excludedSet.has(i))
      .reduce((sum, t) => sum + t.amount, 0);

    // Direct-matched NS amounts (1-to-1 auto/manual matches).
    const directMatchedNSTotal = results
      .filter(r => r.ns_match)
      .reduce((sum, r) => sum + (r.ns_match?.amount || 0), 0);

    // Group-matched NS amounts. When a bank row is group-locked via
    // reconciliation_group_matches, its paired NS rows don't get a
    // direct r.ns_match pointer (the link is N-to-M), so they're not
    // picked up by the direct sum above. Add them here so
    // matched_ns_total reflects every NS row that's considered
    // reconciled — otherwise tie-out reports a phantom variance
    // equal to the total of all group-matched NS activity.
    const groupMatchedNSTotal = nsEntries
      .filter(ns => groupLockedNsIds.has(ns.netsuite_internal_id || String(ns.id)))
      .reduce((sum, ns) => sum + Number(ns.amount || 0), 0);

    const matchedNSTotal = directMatchedNSTotal + groupMatchedNSTotal;

    // Count cleared vs uncleared in matched items
    const clearedCount = results.filter(r => r.ns_match && r.ns_match.cleared === 'Yes').length;
    const unclearedCount = results.filter(r => r.ns_match && r.ns_match.cleared !== 'Yes').length;

    // Outstanding NS items (not matched, not group-locked, not
    // explicitly skipped by the user for this account). The skip
    // list is the user's "don't show me this as an orphan again"
    // declaration — durable across sessions, audit-trailed.
    const skippedNsIds = account ? await loadSkippedNsIds(account) : new Set<string>();
    const matchedNSIdsList = Array.from(usedNSIds);
    const outstandingNS = nsEntries.filter(ns => {
      const nsId = ns.netsuite_internal_id || String(ns.id);
      return !usedNSIds.has(ns.id) &&
        !groupLockedNsIds.has(nsId) &&
        !skippedNsIds.has(nsId);
    });
    const outstandingChecks = outstandingNS.filter(ns => ns.amount < 0);
    const outstandingDeposits = outstandingNS.filter(ns => ns.amount > 0);

    return NextResponse.json({
      success: true,
      source_table: sourceTable,
      summary: {
        total: results.length,
        matched,
        unmatched,
        excluded,
        ns_entries_searched: nsEntries.length,
        bank_total: Math.round(bankTotal * 100) / 100,
        matched_ns_total: Math.round(matchedNSTotal * 100) / 100,
        difference: Math.round((bankTotal - matchedNSTotal) * 100) / 100,
        cleared_in_netsuite: clearedCount,
        not_cleared: unclearedCount,
      },
      outstanding: {
        checks_count: outstandingChecks.length,
        checks_total: Math.round(outstandingChecks.reduce((s, n) => s + n.amount, 0) * 100) / 100,
        deposits_count: outstandingDeposits.length,
        deposits_total: Math.round(outstandingDeposits.reduce((s, n) => s + n.amount, 0) * 100) / 100,
        // Full rows so the UI can render them alongside unmatched bank
        // rows, and the AI Match endpoint can pair them without a second
        // roundtrip.
        rows: outstandingNS,
      },
      results,
    });

  } catch (err: unknown) {
    console.error('Match error:', err);
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// GET: List bank/CC accounts available for reconciliation
export async function GET() {
  try {
    let rows;
    try {
      // Group by account name only. account_internal_id varies across
      // historical syncs (older rows can be NULL/empty while newer rows
      // populate it), which used to split the same account into two
      // dropdown entries. MAX() picks the non-null id when one exists.
      // "Cleared" means any of: cleared='Yes', custbody_matched=T,
      // custbody_reconciled_c=T — matching the Daily Check logic.
      const result = await pool.query(`
        SELECT
          account,
          MAX(NULLIF(account_internal_id, '')) as account_internal_id,
          MAX(account_type) as account_type,
          COUNT(*) as transaction_count,
          SUM(CASE
            WHEN cleared = 'Yes'
              OR matched IN ('T', 'true')
              OR reconciled IN ('T', 'true')
            THEN 1 ELSE 0 END) as cleared_count,
          SUM(CASE
            WHEN NOT (cleared = 'Yes'
                      OR matched IN ('T', 'true')
                      OR reconciled IN ('T', 'true'))
            THEN 1 ELSE 0 END) as uncleared_count,
          MIN(trandate::date::text) as earliest,
          MAX(trandate::date::text) as latest,
          SUM(COALESCE(amount::numeric::float, 0)) as balance
        FROM bank_cc_transactions
        GROUP BY account
        ORDER BY account
      `);
      rows = result.rows;
    } catch {
      // Fall back to general_ledger
      const result = await pool.query(`
        SELECT
          account,
          '' as account_internal_id,
          MAX(account_type) as account_type,
          COUNT(*) as transaction_count,
          0 as cleared_count,
          COUNT(*) as uncleared_count,
          MIN(trandate::text) as earliest,
          MAX(trandate::text) as latest,
          SUM(amount::float) as balance
        FROM general_ledger
        WHERE account_type IN ('Bank', 'Credit Card')
        GROUP BY account
        ORDER BY account
      `);
      rows = result.rows;
    }

    return NextResponse.json({ success: true, accounts: rows });
  } catch (err: unknown) {
    console.error('Account list error:', err);
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
