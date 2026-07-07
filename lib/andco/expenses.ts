// Andco operating expenses.

import { sql } from '@/lib/db';

export interface Expense {
  id: number;
  tenant_id: string;
  expense_date: string;
  category: string | null;
  vendor: string | null;
  amount: string;
  payment_method: string | null;
  reference: string | null;
  account: string | null;
  description: string | null;
  memo: string | null;
  receipt_url: string | null;
  is_reimbursable: boolean;
  reimbursed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateExpenseInput {
  expense_date: string;
  category?: string;
  vendor?: string;
  amount: number;
  payment_method?: string;
  reference?: string;
  account?: string;
  description?: string;
  memo?: string;
  receipt_url?: string;
  is_reimbursable?: boolean;
}

export async function listExpenses(tenantId: string, opts: { from?: string; to?: string; category?: string } = {}): Promise<Expense[]> {
  return (await sql`
    SELECT * FROM andco_expenses
    WHERE tenant_id = ${tenantId}
      AND (${opts.from ?? null}::date IS NULL OR expense_date >= ${opts.from ?? null}::date)
      AND (${opts.to ?? null}::date IS NULL OR expense_date <= ${opts.to ?? null}::date)
      AND (${opts.category ?? null}::varchar IS NULL OR category = ${opts.category ?? null})
    ORDER BY expense_date DESC, id DESC
  `) as Expense[];
}

export async function createExpense(tenantId: string, input: CreateExpenseInput): Promise<Expense> {
  const rows = (await sql`
    INSERT INTO andco_expenses (
      tenant_id, expense_date, category, vendor, amount,
      payment_method, reference, account, description, memo,
      receipt_url, is_reimbursable
    ) VALUES (
      ${tenantId}, ${input.expense_date}, ${input.category ?? null}, ${input.vendor ?? null}, ${input.amount},
      ${input.payment_method ?? null}, ${input.reference ?? null}, ${input.account ?? null},
      ${input.description ?? null}, ${input.memo ?? null},
      ${input.receipt_url ?? null}, ${input.is_reimbursable ?? false}
    )
    RETURNING *
  `) as Expense[];
  return rows[0];
}

export interface ExpenseSummary {
  total_ytd: number;
  by_category: Array<{ category: string; total: number }>;
}

export async function expenseSummary(tenantId: string): Promise<ExpenseSummary> {
  const year = new Date().getUTCFullYear();
  const startOfYear = `${year}-01-01`;
  const totals = (await sql`
    SELECT COALESCE(SUM(amount), 0)::numeric(14,2) AS total_ytd
    FROM andco_expenses
    WHERE tenant_id = ${tenantId} AND expense_date >= ${startOfYear}::date
  `) as Array<{ total_ytd: string }>;
  const byCat = (await sql`
    SELECT COALESCE(category, 'uncategorized') AS category, SUM(amount)::numeric(14,2) AS total
    FROM andco_expenses
    WHERE tenant_id = ${tenantId} AND expense_date >= ${startOfYear}::date
    GROUP BY category
    ORDER BY total DESC
  `) as Array<{ category: string; total: string }>;
  return {
    total_ytd: Number(totals[0]?.total_ytd ?? 0),
    by_category: byCat.map(r => ({ category: r.category, total: Number(r.total) })),
  };
}
