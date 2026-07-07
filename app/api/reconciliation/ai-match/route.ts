// /api/reconciliation/ai-match — Claude-powered match fallback.
//
// The rule-based matcher in /api/reconciliation/match keys on amount
// equality + date proximity. That misses pairs where:
//   - NS recorded a Bill Payment for $13,744.69 but the description
//     reads "Amex April Payment" while the bank reads "AMERICAN EXPRESS
//     LOAN PMT 129007" — amount + date line up but the matcher never
//     sees it because multiple candidates share the same round amount
//     and one gets consumed first.
//   - Amount is slightly off (bank fee, FX, ACH trace) but the memo
//     semantically lines up.
//   - One bank debit covers multiple NS bill applications.
//
// This endpoint takes the unmatched bank rows + orphan NS rows that the
// main matcher returned and asks Claude to pair them up. We return
// conservative pairings only (high-confidence), which the UI then
// auto-applies as manual_matches for the next match run.
import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';

interface BankRow {
  txn_index: number;
  date: string;
  amount: number;
  description: string;
  reference?: string;
  trn_type?: string;
}

interface NsRow {
  id: number;
  trandate: string;
  amount: number;
  document_number: string;
  transaction_type: string;
  account: string;
}

interface Pairing {
  txn_index: number;
  ns_id: number;
  confidence: 'high' | 'medium' | 'low';
  reasoning: string;
}

export async function POST(request: NextRequest) {
  const startTime = Date.now();

  try {
    const body = await request.json();
    const bankRows: BankRow[] = body.bank_rows || [];
    const nsRows: NsRow[] = body.ns_rows || [];

    if (bankRows.length === 0 || nsRows.length === 0) {
      return NextResponse.json({
        success: true,
        pairings: [],
        reason: 'Nothing to pair — bank_rows or ns_rows was empty',
      });
    }

    // Hard cap to keep Claude's context sane. If the user has hundreds of
    // unmatched rows, the rule-based matcher is probably still doing most
    // of the work; Claude's job is the long tail.
    const bankCtx = bankRows.slice(0, 80);
    const nsCtx = nsRows.slice(0, 150);

    const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    const message = await anthropic.messages.create({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 4096,
      system: `You're reconciling a bank statement against NetSuite. The rule-based matcher already paired the easy rows (exact amount + close date). The leftovers below are rows the rule-based matcher missed but a human bookkeeper could still pair by looking at description + amount + date together.

Your job: pair each leftover BANK row with the right NETSUITE row when it's unambiguous.

Guidance for pairing:
- Amount should match exactly or nearly (within $1 for small fees, within 1% for FX). Don't pair rows whose amounts diverge by more than 5%.
- Signs can be opposite (bank debit vs NS credit to bank register) — match on absolute value.
- Date should be within ~10 days. Payments often post to NS a few days after the bank sees them.
- Use the DESCRIPTION + NS TRANSACTION_TYPE + DOCUMENT_NUMBER together. E.g. bank "AMEX EPAYMENT ACH PMT W5314 -$2500" pairs with NS "Bill Payment, tranid 5314, amount -2500 to American Express".
- CUMMIN / Cummin Landscape: this is a transfer between the company's own accounts — if you see a matching +/- pair, that's the pairing.

Rules:
- Only emit a pairing when you're confident a human bookkeeper would agree. Skip anything ambiguous — the UI lets the user manually pair.
- Each NS row can only be used once. Each bank row can only be used once.
- confidence "high" = amount matches exactly and description clearly aligns; "medium" = amount matches but description is weakly aligned; "low" = skip (don't emit).
- Reasoning should be ≤ 15 words.

Return STRICT JSON — no markdown, no prose:
{
  "pairings": [
    { "txn_index": 0, "ns_id": 123, "confidence": "high", "reasoning": "..." }
  ]
}`,
      messages: [{
        role: 'user',
        content: `Unmatched bank rows (txn_index is stable — use it to reference them in output):
${JSON.stringify(bankCtx, null, 2)}

Orphan NetSuite rows (id is stable — use it to reference them in output):
${JSON.stringify(nsCtx, null, 2)}

Return pairings as per the system instructions. Emit only high+medium confidence pairs.`,
      }],
    });

    const responseText = message.content[0].type === 'text' ? message.content[0].text : '';
    const jsonMatch = responseText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return NextResponse.json({
        success: false,
        error: 'Claude returned unparseable response',
        raw: responseText.slice(0, 300),
      }, { status: 500 });
    }
    const parsed = JSON.parse(jsonMatch[0]) as { pairings?: Pairing[] };
    const pairings: Pairing[] = Array.isArray(parsed.pairings) ? parsed.pairings : [];

    // Enforce one-to-one: drop any duplicate txn_index or ns_id Claude
    // might return if the guidance wasn't respected.
    const usedTxn = new Set<number>();
    const usedNs = new Set<number>();
    const clean: Pairing[] = [];
    for (const p of pairings) {
      if (typeof p.txn_index !== 'number' || typeof p.ns_id !== 'number') continue;
      if (usedTxn.has(p.txn_index) || usedNs.has(p.ns_id)) continue;
      if (p.confidence === 'low') continue;
      usedTxn.add(p.txn_index);
      usedNs.add(p.ns_id);
      clean.push(p);
    }

    return NextResponse.json({
      success: true,
      pairings: clean,
      considered: { bank: bankCtx.length, ns: nsCtx.length },
      executionTimeMs: Date.now() - startTime,
    });
  } catch (err: any) {
    console.error('[ai-match error]', err);
    return NextResponse.json({
      success: false,
      error: err.message,
      executionTimeMs: Date.now() - startTime,
    }, { status: 500 });
  }
}
