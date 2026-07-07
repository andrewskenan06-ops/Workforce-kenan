// /api/reconciliation/ai-suggest — AI-powered pre-fill for the Create
// NS Record modal. Given one unmatched bank row, Claude looks at the
// description/amount/type, searches NS vendors and the chart of
// accounts for candidates, and returns a structured suggestion the
// front-end can drop into the modal with one click.
//
// Why Claude over rules: bank descriptions are free-form, vendor-coded
// differently per processor, and often abbreviated. "TOYOTA LEASECHG"
// and "InstPmt Helcim USA Inc. 12759938" need pattern intuition, not
// regex.
import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { searchVendors, searchChartOfAccounts, getOpenBills } from '@/lib/po-verification/netsuite-client';

interface BankRow {
  date: string;
  amount: number;
  description: string;
  reference?: string;
  trn_type?: string;
  fitid?: string;
}

interface Suggestion {
  kind: 'check' | 'bill_payment' | 'deposit';
  confidence: 'high' | 'medium' | 'low';
  reasoning: string;
  vendor?: { id: string; name: string; company_name?: string };
  account?: { id: string; name: string; number: string; type: string };
  memo?: string;
  applied_bills?: { bill_id: string; bill_number: string; amount_applied: number }[];
  /** Unresolved payee name when we couldn't match to a NS vendor. */
  payee_name_hint?: string;
}

const KEYWORD_STOPWORDS = new Set([
  'inc', 'llc', 'co', 'corp', 'company', 'the', 'pmt', 'payment', 'pymt', 'pull',
  'deposit', 'dep', 'debit', 'credit', 'check', 'chk', 'ach', 'wire', 'xfer',
  'transfer', 'fee', 'webpayment', 'usa', 'instpmt', 'sett', 'a455',
]);

/**
 * Extract a couple of vendor-name candidates from the bank description.
 * Banks put vendor names at the start, often followed by a long
 * reference/suffix — "ROGERS GROUP INC CHE PMT 1256026 — ROGERS GROUP
 * INC CHE PMT 1256026122" → ["rogers", "group"].
 */
function extractVendorKeywords(description: string): string[] {
  const words = description
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 3 && !KEYWORD_STOPWORDS.has(w) && !/^\d+$/.test(w));
  // Take the first 2-3 meaningful words — those are almost always the
  // vendor name.
  return words.slice(0, 3);
}

async function searchCandidateVendors(description: string): Promise<{ id: string; name: string; company_name: string }[]> {
  const keywords = extractVendorKeywords(description);
  const results = new Map<string, { id: string; name: string; company_name: string }>();
  for (const kw of keywords) {
    try {
      const res = await searchVendors({ search_text: kw });
      for (const v of res.vendors || []) {
        results.set(v.id, { id: v.id, name: v.name, company_name: v.company_name || '' });
        if (results.size >= 25) break;
      }
    } catch {
      // ignore, keep trying other keywords
    }
    if (results.size >= 25) break;
  }
  return Array.from(results.values());
}

async function candidateAccounts(kind: 'check' | 'deposit'): Promise<{ id: string; name: string; number: string; type: string }[]> {
  try {
    // For Check we want expense accounts; for Deposit income/other-income.
    const accountType = kind === 'check' ? 'expense' : 'income';
    const res = await searchChartOfAccounts({ account_type: accountType });
    return (res.accounts || []).slice(0, 60).map(a => ({
      id: a.id,
      name: a.name,
      number: a.number,
      type: a.type,
    }));
  } catch {
    return [];
  }
}

export async function POST(request: NextRequest) {
  const startTime = Date.now();

  try {
    const body = await request.json();
    const bankRow: BankRow = body.bank_row;
    if (!bankRow || typeof bankRow.amount !== 'number' || !bankRow.description) {
      return NextResponse.json({ success: false, error: 'bank_row { amount, description } required' }, { status: 400 });
    }

    // Run vendor + COA lookups in parallel. Pull both expense and
    // income accounts so Claude can choose regardless of direction.
    const [vendors, expenseAccts, incomeAccts] = await Promise.all([
      searchCandidateVendors(bankRow.description),
      candidateAccounts('check'),
      candidateAccounts('deposit'),
    ]);
    const allAccounts = [...expenseAccts, ...incomeAccts];

    // Compact context for Claude. Keep it tight — only fields it needs
    // to identify, and we've already pre-filtered vendors by keyword.
    const vendorCtx = vendors.map(v => ({
      id: v.id,
      name: v.name,
      company: v.company_name,
    }));
    const accountCtx = allAccounts.map(a => ({
      id: a.id,
      number: a.number,
      name: a.name,
      type: a.type,
    }));

    const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    const message = await anthropic.messages.create({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 1024,
      system: `You're an accounting assistant helping reconcile a bank statement against NetSuite. Given one bank row, pick the right NetSuite record type and pre-fill the fields a bookkeeper would otherwise type by hand.

Rules:
- Negative amount → the bank is paying someone. Pick "check" or "bill_payment".
  - "bill_payment" when the payee is a vendor we know (match to a NS vendor below) AND the description reads like a scheduled vendor payment (WEBPAYMENT, PMT, ACH to a vendor).
  - "check" when it's a fee, a one-off debit, an unknown payee, or a paper check (tranType=CHECK).
- Positive amount → money coming in. Pick "deposit".
- Prefer matching to a known NS vendor when the description contains a vendor-like string (e.g. "Rogers Group Inc" → look for "Rogers Group" in the vendor list).
- For "check" and "deposit", pick the most likely GL account from the chart of accounts (use the number + name to judge).
- If you're not confident about vendor OR account, still return a suggestion but set confidence to "medium" or "low" and explain why in reasoning.

Return STRICT JSON in this shape — no prose, no markdown:
{
  "kind": "check" | "bill_payment" | "deposit",
  "confidence": "high" | "medium" | "low",
  "reasoning": "1-2 sentences explaining the pick",
  "vendor_id": "<NS id>" | null,
  "account_id": "<NS id>" | null,
  "memo": "short memo suitable for the NS record",
  "payee_name_hint": "<free-form name if no vendor match>"
}`,
      messages: [{
        role: 'user',
        content: `Bank row:
${JSON.stringify(bankRow, null, 2)}

Candidate NetSuite vendors (pre-filtered by keyword from the description):
${JSON.stringify(vendorCtx, null, 2)}

Candidate NetSuite accounts (expense + income):
${JSON.stringify(accountCtx, null, 2)}

Return the JSON object as instructed in the system prompt. If no vendor matches, set vendor_id to null. If no account matches, set account_id to null.`,
      }],
    });

    const responseText = message.content[0].type === 'text' ? message.content[0].text : '';
    const jsonMatch = responseText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return NextResponse.json({ success: false, error: 'Claude returned unparseable response', raw: responseText.slice(0, 200) }, { status: 500 });
    }
    const ai = JSON.parse(jsonMatch[0]) as {
      kind: 'check' | 'bill_payment' | 'deposit';
      confidence: 'high' | 'medium' | 'low';
      reasoning: string;
      vendor_id: string | null;
      account_id: string | null;
      memo: string;
      payee_name_hint?: string;
    };

    // Resolve the IDs back to rich objects so the front-end has the
    // labels without a second roundtrip.
    const suggestion: Suggestion = {
      kind: ai.kind,
      confidence: ai.confidence || 'medium',
      reasoning: ai.reasoning || '',
      memo: ai.memo || '',
      payee_name_hint: ai.payee_name_hint,
    };

    if (ai.vendor_id) {
      const v = vendors.find(x => x.id === ai.vendor_id);
      if (v) suggestion.vendor = { id: v.id, name: v.name, company_name: v.company_name };
    }
    if (ai.account_id) {
      const a = allAccounts.find(x => x.id === ai.account_id);
      if (a) suggestion.account = { id: a.id, name: a.name, number: a.number, type: a.type };
    }

    // If bill_payment with a resolved vendor, fetch their open bills so
    // the modal can auto-apply without another roundtrip.
    if (suggestion.kind === 'bill_payment' && suggestion.vendor) {
      try {
        const openBillsRes = await getOpenBills({ vendor_id: suggestion.vendor.id });
        const bills = openBillsRes.bills || [];
        // Auto-apply oldest first up to the bank amount (absolute value).
        const target = Math.abs(bankRow.amount);
        let remaining = target;
        const applied: { bill_id: string; bill_number: string; amount_applied: number }[] = [];
        for (const b of [...bills].sort((a, b2) => (a.trandate || '').localeCompare(b2.trandate || ''))) {
          if (remaining <= 0.01) break;
          const apply = Math.min(b.balance, remaining);
          if (apply > 0.01) {
            applied.push({ bill_id: b.bill_id, bill_number: b.bill_number, amount_applied: Math.round(apply * 100) / 100 });
            remaining = Math.round((remaining - apply) * 100) / 100;
          }
        }
        if (applied.length > 0) suggestion.applied_bills = applied;
      } catch (e) {
        console.error('[ai-suggest] open bills fetch failed:', e);
      }
    }

    return NextResponse.json({
      success: true,
      suggestion,
      context: {
        vendors_searched: vendors.length,
        accounts_searched: allAccounts.length,
      },
      executionTimeMs: Date.now() - startTime,
    });
  } catch (err: any) {
    console.error('[ai-suggest error]', err);
    return NextResponse.json({
      success: false,
      error: err.message,
      executionTimeMs: Date.now() - startTime,
    }, { status: 500 });
  }
}
