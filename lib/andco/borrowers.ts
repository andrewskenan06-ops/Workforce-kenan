// Andco borrower CRUD.

import { sql } from '@/lib/db';

export type BorrowerType = 'company' | 'individual';

export interface Borrower {
  id: number;
  tenant_id: string;
  borrower_number: string;
  borrower_type: BorrowerType;
  name: string;
  legal_name: string | null;
  contact_name: string | null;
  email: string | null;
  phone: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  country: string | null;
  tax_id_last4: string | null;
  relationship: string | null;
  related_tenant_slug: string | null;
  is_active: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateBorrowerInput {
  borrower_type?: BorrowerType;
  name: string;
  legal_name?: string;
  contact_name?: string;
  email?: string;
  phone?: string;
  address_line1?: string;
  address_line2?: string;
  city?: string;
  state?: string;
  postal_code?: string;
  country?: string;
  tax_id_last4?: string;
  relationship?: string;
  related_tenant_slug?: string;
  notes?: string;
}

async function nextBorrowerNumber(tenantId: string): Promise<string> {
  const rows = (await sql`
    SELECT COUNT(*)::int AS n FROM andco_borrowers WHERE tenant_id = ${tenantId}
  `) as Array<{ n: number }>;
  const next = (rows[0]?.n ?? 0) + 1;
  return `B-${String(next).padStart(4, '0')}`;
}

export async function listBorrowers(tenantId: string, opts: { active?: boolean } = {}): Promise<Borrower[]> {
  const activeFilter = opts.active === undefined ? null : opts.active;
  if (activeFilter === null) {
    return (await sql`
      SELECT * FROM andco_borrowers
      WHERE tenant_id = ${tenantId}
      ORDER BY name ASC
    `) as Borrower[];
  }
  return (await sql`
    SELECT * FROM andco_borrowers
    WHERE tenant_id = ${tenantId} AND is_active = ${activeFilter}
    ORDER BY name ASC
  `) as Borrower[];
}

export async function getBorrower(tenantId: string, id: number): Promise<Borrower | null> {
  const rows = (await sql`
    SELECT * FROM andco_borrowers
    WHERE tenant_id = ${tenantId} AND id = ${id}
    LIMIT 1
  `) as Borrower[];
  return rows[0] ?? null;
}

export async function createBorrower(tenantId: string, input: CreateBorrowerInput): Promise<Borrower> {
  const number = await nextBorrowerNumber(tenantId);
  const rows = (await sql`
    INSERT INTO andco_borrowers (
      tenant_id, borrower_number, borrower_type, name, legal_name,
      contact_name, email, phone,
      address_line1, address_line2, city, state, postal_code, country,
      tax_id_last4, relationship, related_tenant_slug, notes
    ) VALUES (
      ${tenantId}, ${number}, ${input.borrower_type ?? 'company'}, ${input.name}, ${input.legal_name ?? null},
      ${input.contact_name ?? null}, ${input.email ?? null}, ${input.phone ?? null},
      ${input.address_line1 ?? null}, ${input.address_line2 ?? null}, ${input.city ?? null},
      ${input.state ?? null}, ${input.postal_code ?? null}, ${input.country ?? 'US'},
      ${input.tax_id_last4 ?? null}, ${input.relationship ?? null}, ${input.related_tenant_slug ?? null},
      ${input.notes ?? null}
    )
    RETURNING *
  `) as Borrower[];
  return rows[0];
}

export async function updateBorrower(tenantId: string, id: number, patch: Partial<CreateBorrowerInput> & { is_active?: boolean }): Promise<Borrower | null> {
  const rows = (await sql`
    UPDATE andco_borrowers SET
      borrower_type = COALESCE(${patch.borrower_type ?? null}, borrower_type),
      name = COALESCE(${patch.name ?? null}, name),
      legal_name = ${patch.legal_name ?? null},
      contact_name = ${patch.contact_name ?? null},
      email = ${patch.email ?? null},
      phone = ${patch.phone ?? null},
      address_line1 = ${patch.address_line1 ?? null},
      address_line2 = ${patch.address_line2 ?? null},
      city = ${patch.city ?? null},
      state = ${patch.state ?? null},
      postal_code = ${patch.postal_code ?? null},
      country = COALESCE(${patch.country ?? null}, country),
      tax_id_last4 = ${patch.tax_id_last4 ?? null},
      relationship = ${patch.relationship ?? null},
      related_tenant_slug = ${patch.related_tenant_slug ?? null},
      notes = ${patch.notes ?? null},
      is_active = COALESCE(${patch.is_active ?? null}, is_active),
      updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${id}
    RETURNING *
  `) as Borrower[];
  return rows[0] ?? null;
}
