// Andco document metadata (loan agreements, promissory notes, etc.).
// Actual file storage: file_url points to Vercel Blob / external storage.

import { sql } from '@/lib/db';

export interface DocumentRecord {
  id: number;
  tenant_id: string;
  loan_id: number | null;
  borrower_id: number | null;
  capital_event_id: number | null;
  expense_id: number | null;
  document_type: string;
  title: string;
  description: string | null;
  file_url: string;
  filename: string | null;
  mime_type: string | null;
  size_bytes: number | null;
  document_date: string | null;
  uploaded_by: number | null;
  tags: string[];
  created_at: string;
  updated_at: string;
}

export interface CreateDocumentInput {
  loan_id?: number;
  borrower_id?: number;
  capital_event_id?: number;
  expense_id?: number;
  document_type: string;
  title: string;
  description?: string;
  file_url: string;
  filename?: string;
  mime_type?: string;
  size_bytes?: number;
  document_date?: string;
  uploaded_by?: number;
  tags?: string[];
}

export async function listDocuments(tenantId: string, opts: {
  loan_id?: number;
  borrower_id?: number;
  capital_event_id?: number;
  expense_id?: number;
  document_type?: string;
} = {}): Promise<DocumentRecord[]> {
  return (await sql`
    SELECT * FROM andco_documents
    WHERE tenant_id = ${tenantId}
      AND (${opts.loan_id ?? null}::int IS NULL OR loan_id = ${opts.loan_id ?? null})
      AND (${opts.borrower_id ?? null}::int IS NULL OR borrower_id = ${opts.borrower_id ?? null})
      AND (${opts.capital_event_id ?? null}::int IS NULL OR capital_event_id = ${opts.capital_event_id ?? null})
      AND (${opts.expense_id ?? null}::int IS NULL OR expense_id = ${opts.expense_id ?? null})
      AND (${opts.document_type ?? null}::varchar IS NULL OR document_type = ${opts.document_type ?? null})
    ORDER BY document_date DESC NULLS LAST, created_at DESC
  `) as DocumentRecord[];
}

export async function createDocument(tenantId: string, input: CreateDocumentInput): Promise<DocumentRecord> {
  const rows = (await sql`
    INSERT INTO andco_documents (
      tenant_id, loan_id, borrower_id, capital_event_id, expense_id,
      document_type, title, description,
      file_url, filename, mime_type, size_bytes,
      document_date, uploaded_by, tags
    ) VALUES (
      ${tenantId}, ${input.loan_id ?? null}, ${input.borrower_id ?? null},
      ${input.capital_event_id ?? null}, ${input.expense_id ?? null},
      ${input.document_type}, ${input.title}, ${input.description ?? null},
      ${input.file_url}, ${input.filename ?? null}, ${input.mime_type ?? null}, ${input.size_bytes ?? null},
      ${input.document_date ?? null}, ${input.uploaded_by ?? null},
      ${JSON.stringify(input.tags ?? [])}::jsonb
    )
    RETURNING *
  `) as DocumentRecord[];
  return rows[0];
}

export async function deleteDocument(tenantId: string, id: number): Promise<boolean> {
  const rows = (await sql`
    DELETE FROM andco_documents WHERE tenant_id = ${tenantId} AND id = ${id}
    RETURNING id
  `) as Array<{ id: number }>;
  return rows.length > 0;
}
