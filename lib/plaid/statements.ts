// Plaid Statements wrapper. Two operations:
//   listStatements(access_token)         → metadata for every available statement
//   downloadStatement(access_token, id)  → the PDF bytes for one statement
//
// Plaid keeps roughly 24 months of statements per item, depending on
// what the institution exposes. PDFs come back as raw binary; the
// caller decides whether to push them into Vercel Blob.
import 'server-only';
import { plaidClient } from './client';

export interface PlaidStatementMeta {
  statement_id: string;
  account_id: string;
  /** Bank-reported start of the statement period. */
  month: string; // "YYYY-MM-DD" — what Plaid returns
}

/** Mirrors the Plaid response shape. Returns one block per account on
 * the item, each with a statements[] array. */
export interface PlaidStatementsListResult {
  accounts: Array<{
    account_id: string;
    statements: PlaidStatementMeta[];
  }>;
}

export async function listStatements(accessToken: string): Promise<PlaidStatementsListResult> {
  const res = await plaidClient.statementsList({ access_token: accessToken });
  return {
    accounts: (res.data?.accounts || []).map((a: any) => ({
      account_id: String(a.account_id),
      statements: (a.statements || []).map((s: any) => ({
        statement_id: String(s.statement_id),
        account_id: String(a.account_id),
        month: String(s.month || s.start_date || ''),
      })),
    })),
  };
}

/** Returns the PDF as a Buffer. Caller should push to Blob storage. */
export async function downloadStatement(accessToken: string, statementId: string): Promise<Buffer> {
  const res = await plaidClient.statementsDownload({
    access_token: accessToken,
    statement_id: statementId,
  }, { responseType: 'arraybuffer' });
  return Buffer.from(res.data as ArrayBuffer);
}
