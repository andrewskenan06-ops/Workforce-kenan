import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';
import Anthropic from '@anthropic-ai/sdk';
import crypto from 'crypto';
import { parseOfx, isOfxFile, suggestRecordKind } from '@/lib/reconciliation/ofx-parser';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const SETUP_SQL = `
CREATE TABLE IF NOT EXISTS document_templates (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  source TEXT NOT NULL,
  doc_type TEXT DEFAULT 'statement',
  column_mapping JSONB NOT NULL,
  date_format TEXT,
  amount_format TEXT,
  header_row INT DEFAULT 0,
  sample_headers TEXT[],
  created_at TIMESTAMPTZ DEFAULT NOW(),
  last_used TIMESTAMPTZ DEFAULT NOW()
);

-- Persistent ledger of uploaded bank transactions. Lets us:
--   * Dedup across re-uploads (FITID from OFX, row_hash for CSV)
--   * Carry forward match decisions and "reviewed" state so the user
--     sees fresh uploads as "New" and prior rows as "Matched / Reviewed"
--   * Record what NS record was created via our write-back buttons
CREATE TABLE IF NOT EXISTS bank_statement_transactions (
  id                    SERIAL PRIMARY KEY,
  bank_account          TEXT NOT NULL,
  fitid                 TEXT,
  row_hash              TEXT,
  posted_date           DATE NOT NULL,
  amount                NUMERIC(14,2) NOT NULL,
  description           TEXT NOT NULL DEFAULT '',
  reference             TEXT,
  trn_type              TEXT,
  balance               NUMERIC(14,2),
  source_format         TEXT NOT NULL,
  source_filename       TEXT,
  status                TEXT NOT NULL DEFAULT 'new',
  matched_ns_id         TEXT,
  matched_ns_type       TEXT,
  matched_at            TIMESTAMPTZ,
  created_ns_type       TEXT,
  created_ns_id         TEXT,
  created_ns_tranid     TEXT,
  created_at            TIMESTAMPTZ,
  notes                 TEXT,
  first_seen_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- One row per FITID per bank account (OFX dedup). Null FITIDs use row_hash.
CREATE UNIQUE INDEX IF NOT EXISTS idx_bst_fitid
  ON bank_statement_transactions (bank_account, fitid)
  WHERE fitid IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_bst_hash
  ON bank_statement_transactions (bank_account, row_hash)
  WHERE fitid IS NULL AND row_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_bst_status
  ON bank_statement_transactions (bank_account, status, posted_date);
`;

/**
 * Stable hash for CSV rows that don't carry a FITID. Keyed on the tuple
 * that uniquely identifies a bank line within an account.
 */
function rowHash(date: string, amount: number, description: string, reference: string): string {
  const s = `${date}|${amount.toFixed(2)}|${(description || '').toLowerCase().trim()}|${(reference || '').toLowerCase().trim()}`;
  return crypto.createHash('sha256').update(s).digest('hex').slice(0, 32);
}

interface ColumnMapping {
  date?: string;
  /** Single signed-amount column (Wells Fargo-style). */
  amount?: string;
  /** Split debit column (withdrawals / payments). Negative side. */
  amount_debit?: string;
  /** Split credit column (deposits). Positive side. */
  amount_credit?: string;
  description?: string;
  reference?: string;
  type?: string;
  balance?: string;
}

interface ParsedTransaction {
  date: string;
  amount: number;
  description: string;
  reference: string;
  type: string;
  balance: number | null;
  /** OFX bank-assigned unique id (when available). */
  fitid?: string;
  /** Pre-suggested NS record kind (from TRNTYPE/amount — hint only). */
  suggested_kind?: 'check' | 'bill_payment' | 'deposit';
  /** Persisted status: new | matched | reviewed | created. */
  persisted_status?: string;
  /** If already matched to an NS record on a prior upload. */
  persisted_ns_id?: string | null;
  /** If we already created an NS record via the write-back buttons. */
  persisted_created_ns_type?: string | null;
  persisted_created_ns_id?: string | null;
  persisted_created_ns_tranid?: string | null;
}

function parseCSV(text: string): string[][] {
  const rows: string[][] = [];
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    if (!line.trim()) continue;
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"' && line[i + 1] === '"') {
          current += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          current += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === ',') {
          cells.push(current.trim());
          current = '';
        } else {
          current += ch;
        }
      }
    }
    cells.push(current.trim());
    rows.push(cells);
  }
  return rows;
}

function parseAmount(val: string): number {
  if (!val) return 0;
  const cleaned = val.replace(/[$,\s]/g, '').replace(/\((.+)\)/, '-$1');
  const num = parseFloat(cleaned);
  return isNaN(num) ? 0 : num;
}

function parseDate(val: string): string {
  if (!val) return '';
  // Try common date formats
  const d = new Date(val);
  if (!isNaN(d.getTime())) {
    return d.toISOString().split('T')[0];
  }
  return val;
}

function applyMapping(rows: string[][], headers: string[], mapping: ColumnMapping): ParsedTransaction[] {
  const transactions: ParsedTransaction[] = [];
  const headerLower = headers.map(h => h.toLowerCase().trim());

  const findCol = (mapped: string | undefined): number => {
    if (!mapped) return -1;
    const idx = headerLower.indexOf(mapped.toLowerCase().trim());
    if (idx >= 0) return idx;
    // Try exact match on original headers
    return headers.findIndex(h => h.trim() === mapped.trim());
  };

  const dateCol = findCol(mapping.date);
  const amountCol = findCol(mapping.amount);
  const debitCol = findCol(mapping.amount_debit);
  const creditCol = findCol(mapping.amount_credit);
  const descCol = findCol(mapping.description);
  const refCol = findCol(mapping.reference);
  const typeCol = findCol(mapping.type);
  const balCol = findCol(mapping.balance);

  for (const row of rows) {
    if (row.length < 2) continue;
    const dateVal = dateCol >= 0 ? row[dateCol] || '' : '';

    // Compute amount: either single column, or split debit/credit.
    // Debit column becomes negative, credit stays positive. If both are
    // populated on the same row (rare), credit wins and debit subtracts.
    let amount = 0;
    let amountVal = '';
    if (amountCol >= 0) {
      amountVal = row[amountCol] || '';
      amount = parseAmount(amountVal);
    } else if (debitCol >= 0 || creditCol >= 0) {
      const debit = debitCol >= 0 ? parseAmount(row[debitCol] || '') : 0;
      const credit = creditCol >= 0 ? parseAmount(row[creditCol] || '') : 0;
      amount = credit - Math.abs(debit);
      amountVal = debit || credit ? String(amount) : '';
    }

    if (!dateVal && !amountVal) continue;
    const parsed = parseDate(dateVal);
    if (!parsed && !amountVal) continue;

    transactions.push({
      date: parsed,
      amount,
      description: descCol >= 0 ? (row[descCol] || '') : '',
      reference: refCol >= 0 ? (row[refCol] || '') : '',
      type: typeCol >= 0 ? (row[typeCol] || '') : '',
      balance: balCol >= 0 ? parseAmount(row[balCol] || '') : null,
    });
  }
  return transactions;
}

/**
 * Returns true if the mapping produced a reasonable result — defined as
 * at least one non-zero amount. A template that maps amount to the wrong
 * column typically yields all-zero rows, and we should reject it and
 * re-prompt the user instead of silently using a broken mapping.
 */
function hasValidAmounts(txns: ParsedTransaction[]): boolean {
  if (txns.length === 0) return false;
  return txns.some(t => Math.abs(t.amount) > 0.001);
}

/**
 * Upsert a batch of bank transactions into the persistent ledger. Returns
 * each row decorated with its current persisted_* state so the UI can
 * show what's already matched vs new.
 */
async function persistAndEnrich(
  txns: ParsedTransaction[],
  bankAccount: string,
  sourceFormat: string,
  sourceFilename: string
): Promise<ParsedTransaction[]> {
  if (!bankAccount || txns.length === 0) return txns;

  // ON CONFLICT can only target one index, so branch by key type.
  // Look up existing row → UPDATE if found, INSERT if not. Single trip
  // per row in the common case.
  const enriched: ParsedTransaction[] = [];
  for (const t of txns) {
    const fitid = t.fitid || null;
    const hash = fitid ? null : rowHash(t.date, t.amount, t.description, t.reference);

    const { rows: existing } = await pool.query<{
      id: number;
      status: string;
      matched_ns_id: string | null;
      created_ns_type: string | null;
      created_ns_id: string | null;
      created_ns_tranid: string | null;
    }>(
      fitid
        ? `SELECT id, status, matched_ns_id, created_ns_type, created_ns_id, created_ns_tranid
           FROM bank_statement_transactions
           WHERE bank_account = $1 AND fitid = $2 LIMIT 1`
        : `SELECT id, status, matched_ns_id, created_ns_type, created_ns_id, created_ns_tranid
           FROM bank_statement_transactions
           WHERE bank_account = $1 AND row_hash = $2 AND fitid IS NULL LIMIT 1`,
      [bankAccount, fitid || hash]
    );
    let row = existing[0];

    if (row) {
      // Existing row — touch last_seen and refresh volatile fields.
      // Preserve status/matched_ns_id/created_ns_* so the user's prior
      // decisions carry forward across re-uploads.
      await pool.query(
        `UPDATE bank_statement_transactions
         SET last_seen_at = NOW(),
             description = $2,
             reference = $3,
             balance = $4,
             source_filename = $5
         WHERE id = $1`,
        [row.id, t.description, t.reference || null, t.balance, sourceFilename]
      );
    } else {
      const inserted = await pool.query<{
        id: number;
        status: string;
        matched_ns_id: string | null;
        created_ns_type: string | null;
        created_ns_id: string | null;
        created_ns_tranid: string | null;
      }>(
        `INSERT INTO bank_statement_transactions (
           bank_account, fitid, row_hash, posted_date, amount, description,
           reference, trn_type, balance, source_format, source_filename, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'new')
         RETURNING id, status, matched_ns_id, created_ns_type, created_ns_id, created_ns_tranid`,
        [
          bankAccount, fitid, hash, t.date || null, t.amount, t.description,
          t.reference || null, t.type || null, t.balance, sourceFormat, sourceFilename,
        ]
      );
      row = inserted.rows[0];
    }

    enriched.push({
      ...t,
      persisted_status: row?.status || 'new',
      persisted_ns_id: row?.matched_ns_id || null,
      persisted_created_ns_type: row?.created_ns_type || null,
      persisted_created_ns_id: row?.created_ns_id || null,
      persisted_created_ns_tranid: row?.created_ns_tranid || null,
    });
  }
  return enriched;
}

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const file = formData.get('file') as File | null;
    const templateName = formData.get('template_name') as string | null;
    const templateSource = formData.get('template_source') as string | null;
    const confirmMapping = formData.get('confirm_mapping') as string | null;
    const bankAccount = (formData.get('bank_account') as string | null) || '';

    if (!file) {
      return NextResponse.json({ error: 'No file uploaded' }, { status: 400 });
    }

    // Ensure table exists
    await pool.query(SETUP_SQL);

    // Decide decode strategy up front (File can only be read once in
    // some runtimes). PDFs need binary; everything else is text.
    const isPdf = file.name.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf';
    const rawText = isPdf ? '' : await file.text();

    // ── OFX / QFX / QBO handling — standardized format, no template needed ──
    if (!isPdf && isOfxFile(file.name, rawText)) {
      const parsed = parseOfx(rawText);
      const transactions: ParsedTransaction[] = parsed.transactions.map(t => ({
        date: t.date,
        amount: t.amount,
        description: t.description,
        reference: t.reference,
        type: t.trn_type,
        balance: t.balance,
        fitid: t.fitid,
        suggested_kind: suggestRecordKind(t.trn_type, t.amount),
      }));

      // Prefer the account passed from the UI, else fall back to the
      // account ID embedded in the OFX envelope.
      const accountKey = bankAccount || parsed.account_id || 'unknown';
      const enriched = await persistAndEnrich(transactions, accountKey, 'ofx', file.name);

      return NextResponse.json({
        success: true,
        template: {
          name: `${parsed.bank_id || 'OFX'} ${parsed.account_id ? '**' + parsed.account_id.slice(-4) : ''}`.trim(),
          source: 'ofx',
          mapping: {},
          isNew: false,
        },
        transactions: enriched,
        count: enriched.length,
        ofx: true,
        statement_info: {
          bank_id: parsed.bank_id,
          account_id: parsed.account_id,
          account_type: parsed.account_type,
          statement_start: parsed.statement_start,
          statement_end: parsed.statement_end,
          ending_balance: parsed.ending_balance,
        },
      });
    }

    // ── PDF handling: use Claude to extract transactions ──
    if (isPdf) {
      const buffer = await file.arrayBuffer();
      const pdfBase64 = Buffer.from(buffer).toString('base64');

      const anthropic_res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': process.env.ANTHROPIC_API_KEY!,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: 'claude-sonnet-4-20250514',
          max_tokens: 16000,
          messages: [{
            role: 'user',
            content: [
              {
                type: 'document',
                source: { type: 'base64', media_type: 'application/pdf', data: pdfBase64 },
              },
              {
                type: 'text',
                text: `Extract ALL transactions from this bank or credit card statement.

Return ONLY a JSON object:
{
  "bank_name": "...",
  "account_name": "...",
  "statement_date": "YYYY-MM-DD",
  "beginning_balance": 0.00,
  "ending_balance": 0.00,
  "transactions": [
    {
      "date": "YYYY-MM-DD",
      "description": "payee or description",
      "reference": "check number or reference if shown",
      "amount": 0.00,
      "type": "debit or credit",
      "balance": 0.00
    }
  ]
}

IMPORTANT:
- Extract EVERY transaction from ALL pages
- Debits/payments/withdrawals should be NEGATIVE amounts
- Credits/deposits should be POSITIVE amounts
- Include the running balance if shown
- Date format must be YYYY-MM-DD
- Return ONLY valid JSON, no markdown`,
              },
            ],
          }],
        }),
      });

      if (!anthropic_res.ok) {
        return NextResponse.json({ error: `Claude API error: ${anthropic_res.status}` }, { status: 500 });
      }

      const claudeData = await anthropic_res.json();
      const responseText = claudeData.content?.[0]?.text || '';
      const jsonMatch = responseText.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        return NextResponse.json({ error: 'Failed to extract transactions from PDF' }, { status: 500 });
      }

      let extracted;
      try {
        extracted = JSON.parse(jsonMatch[0]);
      } catch {
        // Claude response may be truncated — try to fix by closing arrays/objects
        let fixedJson = jsonMatch[0];
        // Remove trailing incomplete object
        const lastComplete = fixedJson.lastIndexOf('},');
        if (lastComplete > 0) {
          fixedJson = fixedJson.substring(0, lastComplete + 1) + ']}';
        }
        try {
          extracted = JSON.parse(fixedJson);
        } catch {
          return NextResponse.json({ error: 'PDF too large or complex — Claude response was truncated. Try a shorter statement or use CSV export.' }, { status: 400 });
        }
      }
      const transactions: ParsedTransaction[] = (extracted.transactions || []).map((t: any) => ({
        date: t.date || '',
        amount: parseFloat(t.amount) || 0,
        description: t.description || '',
        reference: t.reference || '',
        type: t.type || '',
        balance: t.balance != null ? parseFloat(t.balance) : null,
      }));

      return NextResponse.json({
        success: true,
        template: {
          name: extracted.bank_name || file.name.replace(/\.[^.]+$/, ''),
          source: extracted.bank_name || 'PDF',
          mapping: {},
          isNew: true,
        },
        transactions,
        count: transactions.length,
        pdf: true,
        statement_info: {
          bank_name: extracted.bank_name,
          account_name: extracted.account_name,
          statement_date: extracted.statement_date,
          beginning_balance: extracted.beginning_balance,
          ending_balance: extracted.ending_balance,
        },
      });
    }

    // ── CSV handling ──
    const text = rawText;
    const allRows = parseCSV(text);
    if (allRows.length < 2) {
      return NextResponse.json({ error: 'CSV has insufficient data' }, { status: 400 });
    }

    const headers = allRows[0];
    const dataRows = allRows.slice(1);

    // Check for existing template match
    const { rows: templates } = await pool.query(
      `SELECT id, name, source, column_mapping, date_format, amount_format, sample_headers
       FROM document_templates
       WHERE doc_type = 'statement'
       ORDER BY last_used DESC`
    );

    let matchedTemplate: typeof templates[0] | null = null;
    for (const tmpl of templates) {
      const sampleHeaders: string[] = tmpl.sample_headers || [];
      if (sampleHeaders.length === 0) continue;
      // Match if all sample headers are present in current headers
      const headersLower = headers.map(h => h.toLowerCase().trim());
      const sampleLower = sampleHeaders.map(h => h.toLowerCase().trim());
      const allMatch = sampleLower.every(sh => headersLower.includes(sh));
      if (allMatch && sampleLower.length > 0) {
        matchedTemplate = tmpl;
        break;
      }
    }

    // If user is confirming a new mapping
    if (confirmMapping) {
      const mapping: ColumnMapping = JSON.parse(confirmMapping);
      // Save as new template
      const name = templateName || file.name.replace(/\.[^.]+$/, '');
      const source = templateSource || 'uploaded';
      await pool.query(
        `INSERT INTO document_templates (name, source, doc_type, column_mapping, sample_headers)
         VALUES ($1, $2, 'statement', $3, $4)`,
        [name, source, JSON.stringify(mapping), headers]
      );
      const transactions = applyMapping(dataRows, headers, mapping);
      const accountKey = bankAccount || name;
      const enriched = await persistAndEnrich(transactions, accountKey, 'csv', file.name);
      return NextResponse.json({
        success: true,
        template: { name, source, mapping, isNew: true },
        transactions: enriched,
        count: enriched.length,
      });
    }

    if (matchedTemplate) {
      // Use existing template — but validate it. A template with a wrong
      // amount column produces all-zero rows. In that case, drop it and
      // fall through to re-analysis so the user can remap.
      const mapping = matchedTemplate.column_mapping as ColumnMapping;
      const transactions = applyMapping(dataRows, headers, mapping);

      if (hasValidAmounts(transactions)) {
        await pool.query(
          `UPDATE document_templates SET last_used = NOW() WHERE id = $1`,
          [matchedTemplate.id]
        );
        const accountKey = bankAccount || matchedTemplate.name;
        const enriched = await persistAndEnrich(transactions, accountKey, 'csv', file.name);
        return NextResponse.json({
          success: true,
          template: {
            id: matchedTemplate.id,
            name: matchedTemplate.name,
            source: matchedTemplate.source,
            mapping,
            isNew: false,
          },
          transactions: enriched,
          count: enriched.length,
        });
      }

      // Template is broken — delete it so it doesn't auto-match again,
      // and fall through to Claude re-analysis.
      await pool.query(`DELETE FROM document_templates WHERE id = $1`, [matchedTemplate.id]);
    }

    // No match — use Claude to analyze
    const sampleRows = dataRows.slice(0, 5);
    const csvSample = [headers.join(','), ...sampleRows.map(r => r.join(','))].join('\n');

    const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    const message = await anthropic.messages.create({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 1024,
      messages: [{
        role: 'user',
        content: `Analyze this CSV bank/credit card statement and map the columns to standardized fields.

CSV headers and first 5 rows:
${csvSample}

Map each column to one of these standardized fields (use the exact CSV column header name as the value):
- date: The transaction/post date column
- amount: ONE single signed-amount column (e.g. Wells Fargo "Amount") — negative for debits, positive for credits
- amount_debit: Only if the file has SEPARATE debit/withdrawal and credit/deposit columns — this is the debit side
- amount_credit: Only if the file has SEPARATE debit/withdrawal and credit/deposit columns — this is the credit side
- description: The description/memo/payee column
- reference: Reference/check number column (if any)
- type: Transaction type column (if any, e.g. debit/credit)
- balance: Running balance column (if any)

Rules:
- Use "amount" when there is ONE amount column (positive or negative).
- Use "amount_debit" + "amount_credit" (TOGETHER, never alone) when the file has two separate columns for withdrawals vs deposits.
- Never pick a column whose first five rows are all blank — pick the column that actually has the numbers.
- Return ONLY a JSON object, only include fields that have a matching column, use exact column header names from the CSV.

Examples:
  Wells Fargo: {"date": "Date", "amount": "Amount", "description": "Description"}
  SouthState: {"date": "Post Date", "amount_debit": "Withdrawals", "amount_credit": "Deposits", "description": "Description", "balance": "Balance"}`,
      }],
    });

    const responseText = message.content[0].type === 'text' ? message.content[0].text : '';
    // Extract JSON from response
    const jsonMatch = responseText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return NextResponse.json({ error: 'Failed to analyze CSV format' }, { status: 500 });
    }

    const suggestedMapping: ColumnMapping = JSON.parse(jsonMatch[0]);

    // Return suggested mapping for user confirmation
    return NextResponse.json({
      success: true,
      needsConfirmation: true,
      headers,
      suggestedMapping,
      sampleData: sampleRows.map(row => {
        const obj: Record<string, string> = {};
        headers.forEach((h, i) => { obj[h] = row[i] || ''; });
        return obj;
      }),
      rowCount: dataRows.length,
    });

  } catch (err: unknown) {
    console.error('Parse error:', err);
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// GET: List saved templates
export async function GET() {
  try {
    await pool.query(SETUP_SQL);
    const { rows } = await pool.query(
      `SELECT id, name, source, doc_type, column_mapping, date_format, sample_headers, created_at, last_used
       FROM document_templates
       ORDER BY last_used DESC`
    );
    return NextResponse.json({ templates: rows });
  } catch (err: unknown) {
    console.error('Template list error:', err);
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// DELETE: Remove a template so the next upload of this CSV gets the
// Claude re-analysis + mapping confirmation flow again. Used by the
// "Remap" button when a saved template turned out to map the wrong
// columns.
export async function DELETE(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    if (!id) {
      return NextResponse.json({ error: 'id required' }, { status: 400 });
    }
    await pool.query(SETUP_SQL);
    await pool.query(`DELETE FROM document_templates WHERE id = $1`, [id]);
    return NextResponse.json({ success: true, deleted_id: id });
  } catch (err: unknown) {
    console.error('Template delete error:', err);
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
