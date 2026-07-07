// /api/reconciliation/analyze — AI-powered discrepancy detection for bank reconciliation
// Uses Claude to analyze unmatched transactions, find duplicates, flag suspicious patterns
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';
import Anthropic from '@anthropic-ai/sdk';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

interface BankTransaction {
  date: string;
  amount: number;
  description: string;
  reference: string;
}

interface GLEntry {
  id: number;
  trandate: string;
  amount: number;
  document_number: string;
  transaction_type: string;
  vendor_name: string;
  customer_name: string;
  account: string;
}

interface MatchResult {
  transaction: BankTransaction;
  txn_index: number;
  status: string;
  gl_match: GLEntry | null;
  match_type?: string;
  match_confidence?: number;
  suggested_matches?: GLEntry[];
}

export async function POST(request: NextRequest) {
  const startTime = Date.now();

  try {
    const body = await request.json();
    const { action } = body;

    switch (action) {
      // ---- ANALYZE: Full AI analysis of reconciliation results ----
      case 'analyze': {
        const { match_results, account, statement_date, statement_balance } = body as {
          match_results: MatchResult[];
          account: string;
          statement_date?: string;
          statement_balance?: number;
        };

        if (!match_results?.length) {
          return NextResponse.json({ error: 'match_results required' }, { status: 400 });
        }

        const unmatched = match_results.filter(r => r.status === 'unmatched');
        const matched = match_results.filter(r => r.status === 'matched' || r.status === 'manual');

        // Pull GL context: recent transactions around the statement period
        const dates = match_results.map(r => r.transaction.date).filter(Boolean).sort();
        const dateFrom = dates[0];
        const dateTo = dates[dates.length - 1];

        const { rows: glContext } = await pool.query(`
          SELECT id, trandate::text as trandate, amount::float, document_number,
                 transaction_type, COALESCE(vendor_name, '') as vendor_name,
                 COALESCE(customer_name, '') as customer_name, account
          FROM general_ledger
          WHERE account ILIKE $1 AND account_type = 'Bank'
            AND trandate BETWEEN ($2::date - INTERVAL '15 days') AND ($3::date + INTERVAL '15 days')
          ORDER BY trandate
        `, [`%${account}%`, dateFrom, dateTo]);

        // Find potential duplicates in GL
        const glByAmount = new Map<string, GLEntry[]>();
        for (const gl of glContext) {
          const key = `${gl.amount}`;
          if (!glByAmount.has(key)) glByAmount.set(key, []);
          glByAmount.get(key)!.push(gl);
        }
        const potentialDuplicates = Array.from(glByAmount.entries())
          .filter(([_, entries]) => entries.length > 1)
          .map(([amount, entries]) => ({
            amount: parseFloat(amount),
            entries: entries.map(e => ({
              id: e.id, date: e.trandate, doc: e.document_number,
              type: e.transaction_type, vendor: e.vendor_name || e.customer_name,
            })),
          }))
          .filter(d => Math.abs(d.amount) > 10) // ignore tiny amounts
          .slice(0, 20);

        // Find GL entries with no bank match (outstanding items)
        const matchedGLIds = new Set(matched.filter(r => r.gl_match).map(r => r.gl_match!.id));
        const outstandingGL = glContext.filter(gl => !matchedGLIds.has(gl.id));

        // Classify outstanding items
        const outstandingChecks = outstandingGL.filter(gl => gl.amount < 0);
        const outstandingDeposits = outstandingGL.filter(gl => gl.amount > 0);

        // Build analysis prompt for Claude
        const unmatchedSummary = unmatched.slice(0, 30).map(r => ({
          date: r.transaction.date,
          amount: r.transaction.amount,
          desc: r.transaction.description?.substring(0, 80),
          ref: r.transaction.reference,
          suggestions: r.suggested_matches?.slice(0, 2).map(s => ({
            date: s.trandate, amount: s.amount, doc: s.document_number,
            name: s.vendor_name || s.customer_name,
          })),
        }));

        const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
        const message = await anthropic.messages.create({
          model: 'claude-sonnet-4-20250514',
          max_tokens: 2000,
          messages: [{
            role: 'user',
            content: `You are a bank reconciliation expert for Cummin Landscape Supply. Analyze these reconciliation results and identify discrepancies, issues, and recommended actions.

**Account:** ${account}
**Statement Date:** ${statement_date || 'Not specified'}
**Statement Balance:** ${statement_balance != null ? `$${statement_balance.toLocaleString()}` : 'Not specified'}

**Summary:**
- Total bank transactions: ${match_results.length}
- Matched: ${matched.length}
- Unmatched: ${unmatched.length}
- Outstanding GL checks (in books, not on statement): ${outstandingChecks.length} totaling $${Math.abs(outstandingChecks.reduce((s, g) => s + g.amount, 0)).toFixed(2)}
- Outstanding GL deposits (in books, not on statement): ${outstandingDeposits.length} totaling $${outstandingDeposits.reduce((s, g) => s + g.amount, 0).toFixed(2)}
- Potential duplicate GL entries: ${potentialDuplicates.length} groups

**Unmatched Bank Transactions (${unmatched.length}):**
${JSON.stringify(unmatchedSummary, null, 1)}

**Potential GL Duplicates:**
${JSON.stringify(potentialDuplicates.slice(0, 10), null, 1)}

**Outstanding GL Items (not on bank statement, first 15):**
${JSON.stringify(outstandingGL.slice(0, 15).map(g => ({
  id: g.id, date: g.trandate, amount: g.amount,
  doc: g.document_number, type: g.transaction_type,
  name: g.vendor_name || g.customer_name,
})), null, 1)}

Return a JSON object with:
{
  "discrepancies": [
    {
      "type": "duplicate" | "missing_entry" | "amount_mismatch" | "timing_difference" | "bank_fee" | "unauthorized" | "stale_outstanding",
      "severity": "high" | "medium" | "low",
      "description": "Clear description of the issue",
      "affected_items": ["references to specific transactions"],
      "recommended_action": "What to do about it"
    }
  ],
  "summary": "2-3 sentence overall assessment",
  "reconciliation_adjustments": [
    {
      "description": "Adjustment needed",
      "amount": 0.00,
      "adjust_books": true,
      "adjust_bank": false
    }
  ],
  "outstanding_items_assessment": "Assessment of outstanding checks/deposits — are any stale or suspicious?"
}

Focus on practical issues: duplicate payments, missing deposits, bank charges not recorded, stale outstanding checks (>90 days), unauthorized transactions, and items that should match but don't (timing/amount differences). Return ONLY JSON.`,
          }],
        });

        const responseText = message.content[0].type === 'text' ? message.content[0].text : '';
        let analysis;
        try {
          const jsonMatch = responseText.match(/\{[\s\S]*\}/);
          analysis = jsonMatch ? JSON.parse(jsonMatch[0]) : { error: 'Failed to parse analysis' };
        } catch {
          analysis = { summary: responseText, discrepancies: [], reconciliation_adjustments: [] };
        }

        return NextResponse.json({
          success: true,
          action: 'analyze',
          analysis,
          stats: {
            total_transactions: match_results.length,
            matched: matched.length,
            unmatched: unmatched.length,
            outstanding_checks: outstandingChecks.length,
            outstanding_checks_total: Math.abs(outstandingChecks.reduce((s, g) => s + g.amount, 0)),
            outstanding_deposits: outstandingDeposits.length,
            outstanding_deposits_total: outstandingDeposits.reduce((s, g) => s + g.amount, 0),
            potential_duplicates: potentialDuplicates.length,
          },
          potential_duplicates: potentialDuplicates,
          outstanding: {
            checks: outstandingChecks.slice(0, 25).map(g => ({
              id: g.id, date: g.trandate, amount: g.amount,
              document_number: g.document_number, type: g.transaction_type,
              name: g.vendor_name || g.customer_name,
            })),
            deposits: outstandingDeposits.slice(0, 25).map(g => ({
              id: g.id, date: g.trandate, amount: g.amount,
              document_number: g.document_number, type: g.transaction_type,
              name: g.vendor_name || g.customer_name,
            })),
          },
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ---- SCAN: Quick scan for common issues without full match results ----
      case 'scan': {
        const { account, days = 30 } = body;
        if (!account) return NextResponse.json({ error: 'account required' }, { status: 400 });

        // Find duplicate amounts in the same week
        const { rows: duplicates } = await pool.query(`
          SELECT a.id as id1, b.id as id2,
                 a.trandate::text as date1, b.trandate::text as date2,
                 a.amount::float as amount,
                 a.document_number as doc1, b.document_number as doc2,
                 COALESCE(a.vendor_name, a.customer_name, '') as name1,
                 COALESCE(b.vendor_name, b.customer_name, '') as name2
          FROM general_ledger a
          JOIN general_ledger b ON a.amount = b.amount AND a.id < b.id
            AND ABS(a.trandate::date - b.trandate::date) <= 7
            AND COALESCE(a.vendor_name, '') = COALESCE(b.vendor_name, '')
          WHERE a.account ILIKE $1 AND a.account_type = 'Bank'
            AND b.account ILIKE $1 AND b.account_type = 'Bank'
            AND a.trandate >= CURRENT_DATE - INTERVAL '${Math.min(days, 365)} days'
            AND ABS(a.amount::float) > 10
          ORDER BY a.trandate DESC
          LIMIT 20
        `, [`%${account}%`]);

        // Stale outstanding items (old cleared items not in bank)
        const { rows: staleItems } = await pool.query(`
          SELECT id, trandate::text as trandate, amount::float, document_number,
                 transaction_type, COALESCE(vendor_name, customer_name, '') as entity_name
          FROM general_ledger gl
          WHERE gl.account ILIKE $1 AND gl.account_type = 'Bank'
            AND gl.trandate < CURRENT_DATE - INTERVAL '90 days'
            AND NOT EXISTS (
              SELECT 1 FROM bank_cleared_items bci WHERE bci.gl_id = gl.id
            )
          ORDER BY gl.trandate ASC
          LIMIT 25
        `, [`%${account}%`]);

        // Large unusual amounts (>2 std devs from mean)
        const { rows: statsRows } = await pool.query(`
          SELECT AVG(ABS(amount::float)) as avg_amount, STDDEV(ABS(amount::float)) as stddev_amount
          FROM general_ledger
          WHERE account ILIKE $1 AND account_type = 'Bank'
            AND trandate >= CURRENT_DATE - INTERVAL '${Math.min(days, 365)} days'
        `, [`%${account}%`]);

        const avgAmt = parseFloat(statsRows[0]?.avg_amount || '0');
        const stdDev = parseFloat(statsRows[0]?.stddev_amount || '0');
        const threshold = avgAmt + 2 * stdDev;

        const { rows: largeItems } = await pool.query(`
          SELECT id, trandate::text as trandate, amount::float, document_number,
                 transaction_type, COALESCE(vendor_name, customer_name, '') as entity_name
          FROM general_ledger
          WHERE account ILIKE $1 AND account_type = 'Bank'
            AND trandate >= CURRENT_DATE - INTERVAL '${Math.min(days, 365)} days'
            AND ABS(amount::float) > $2
          ORDER BY ABS(amount::float) DESC
          LIMIT 15
        `, [`%${account}%`, threshold]);

        return NextResponse.json({
          success: true,
          action: 'scan',
          account,
          potential_duplicates: duplicates,
          stale_outstanding: staleItems,
          unusual_amounts: {
            threshold: Math.round(threshold * 100) / 100,
            avg: Math.round(avgAmt * 100) / 100,
            items: largeItems,
          },
          duration: `${Date.now() - startTime}ms`,
        });
      }

      default:
        return NextResponse.json({
          error: `Unknown action: ${action}. Valid: analyze, scan`,
        }, { status: 400 });
    }
  } catch (error: any) {
    console.error('Reconciliation analyze error:', error);
    return NextResponse.json({
      error: error.message, duration: `${Date.now() - startTime}ms`,
    }, { status: 500 });
  }
}
