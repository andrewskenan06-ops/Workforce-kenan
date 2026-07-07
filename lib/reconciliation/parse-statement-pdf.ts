// Shared bank-statement PDF extraction. Both /upload-statement and
// /pull-plaid-statement call extractStatementFromPdf with the PDF
// bytes; this helper handles the Claude tool-use round-trip and
// returns a typed, validated result.
//
// Why tool-use instead of asking for JSON in text:
//   When the transaction list runs long (200+ items, common on a
//   busy operating-account statement), Claude in text mode would
//   occasionally produce malformed JSON — unescaped quotes inside a
//   description, a missing comma, or a markdown fence wrapper. Tool
//   use forces a valid JSON object matching our schema. Claude
//   cannot return malformed JSON through this path.
import 'server-only';
import { callAnthropic } from '@/lib/anthropic/client';

export interface ParsedStatementTxn {
  date: string;        // YYYY-MM-DD
  description: string;
  amount: number;      // signed: debits negative, credits positive
}

export interface ParsedStatement {
  period_start: string | null;
  period_end: string;
  ending_balance: number;
  beginning_balance: number | null;
  bank_name: string | null;
  account_number_last4: string | null;
  transactions: ParsedStatementTxn[];
}

const EXTRACTION_TOOL = {
  name: 'record_bank_statement',
  description: 'Record the extracted bank-statement data. Call this exactly once with every field populated as completely as the source statement allows.',
  input_schema: {
    type: 'object' as const,
    properties: {
      period_start: {
        type: ['string', 'null'],
        description: 'Statement period start date in YYYY-MM-DD. null if not shown.',
      },
      period_end: {
        type: 'string',
        description: 'Statement period end / closing date in YYYY-MM-DD. REQUIRED.',
      },
      beginning_balance: {
        type: ['number', 'null'],
        description: 'Opening balance for the period. null if not shown.',
      },
      ending_balance: {
        type: 'number',
        description: 'Closing balance for the period. Negative for credit-card balances owed. REQUIRED.',
      },
      bank_name: {
        type: ['string', 'null'],
        description: 'Institution name as it appears on the statement, e.g. "SouthState Bank".',
      },
      account_number_last4: {
        type: ['string', 'null'],
        description: 'Last 4 digits of the account number if shown.',
      },
      transactions: {
        type: 'array',
        description: 'Every posted transaction across all pages of the statement. Skip section headers, running balances, fee summaries — only actual posted activity.',
        items: {
          type: 'object',
          properties: {
            date: {
              type: 'string',
              description: 'Posted date in YYYY-MM-DD (when it hit the account).',
            },
            description: {
              type: 'string',
              description: 'Transaction memo / payee / description as printed.',
            },
            amount: {
              type: 'number',
              description: 'Signed amount: debits/withdrawals/payments NEGATIVE, credits/deposits POSITIVE.',
            },
          },
          required: ['date', 'description', 'amount'],
        },
      },
    },
    required: ['period_end', 'ending_balance', 'transactions'],
  },
};

const EXTRACTION_INSTRUCTIONS = `You are reading a bank or credit card statement PDF. Call the record_bank_statement tool exactly once with the data you extracted.

Rules:
- amount is signed: debits NEGATIVE, credits POSITIVE.
- date is the POSTED date (when it hit the account), not the transaction date if they differ.
- Use YYYY-MM-DD strictly. The statement year is in the period header.
- Include EVERY posted transaction across all pages. Skip section headers, running balances, fee summaries.
- Do not guess fields you cannot find — pass null for optional fields.`;

export async function extractStatementFromPdf(params: {
  pdfBase64: string;
  /** Pass through for ai_usage_log attribution. */
  tenantId?: string | null;
  /** Source tag, e.g. 'reconciliation.parse-statement.upload' or '.plaid'. */
  feature: string;
}): Promise<{
  result: ParsedStatement;
  cost_usd: number;
}> {
  const ai = await callAnthropic({
    feature: params.feature,
    model: 'claude-sonnet-4-5',
    // Output budget. A busy operating-account monthly statement can
    // have 200+ posted transactions, each ~80-100 output tokens once
    // tool-use JSON overhead is counted. 8000 truncated mid-array
    // (silently returning an empty/short transactions list). 24000
    // covers ~250-300 txns with headroom.
    max_tokens: 24000,
    tools: [EXTRACTION_TOOL],
    // Force the model to use the tool — no free-form text response.
    tool_choice: { type: 'tool', name: EXTRACTION_TOOL.name },
    tenantId: params.tenantId,
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'document',
            source: {
              type: 'base64',
              media_type: 'application/pdf',
              data: params.pdfBase64,
            },
          },
          { type: 'text', text: EXTRACTION_INSTRUCTIONS },
        ],
      },
    ],
  });

  // Find the tool_use block. With tool_choice forced, Claude always
  // returns one — but be defensive in case the API ever changes.
  const toolUse = (ai.content || []).find(
    (b: { type: string; input?: unknown }) => b.type === 'tool_use'
  ) as { type: 'tool_use'; name: string; input: Record<string, unknown> } | undefined;

  if (!toolUse) {
    throw new Error(
      `Claude did not call the extraction tool. Stop reason: ${ai.stop_reason}. First text: ${ai.text.slice(0, 200)}`
    );
  }

  const raw = toolUse.input;
  if (!raw.period_end || raw.ending_balance == null) {
    throw new Error('Extraction missing required fields period_end or ending_balance — PDF may be unreadable, password-protected, or not actually a statement.');
  }

  const result: ParsedStatement = {
    period_start: typeof raw.period_start === 'string' ? raw.period_start : null,
    period_end: String(raw.period_end),
    ending_balance: Number(raw.ending_balance),
    beginning_balance: typeof raw.beginning_balance === 'number' ? raw.beginning_balance : null,
    bank_name: typeof raw.bank_name === 'string' ? raw.bank_name : null,
    account_number_last4: typeof raw.account_number_last4 === 'string' ? raw.account_number_last4 : null,
    transactions: Array.isArray(raw.transactions)
      ? (raw.transactions as Array<Record<string, unknown>>)
          .map(t => ({
            date: String(t.date || ''),
            description: String(t.description || ''),
            amount: Number(t.amount || 0),
          }))
          .filter(t => t.date && Number.isFinite(t.amount))
      : [],
  };

  return { result, cost_usd: ai.cost_usd };
}
