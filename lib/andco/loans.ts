// Andco loan CRUD + schedule materialization + state refresh.

import { sql } from '@/lib/db';
import { generateSchedule, type PaymentFrequency, type AmortizationType, type ScheduleInstallment } from './amortization';

export type LoanStatus = 'draft' | 'active' | 'delinquent' | 'paid' | 'defaulted' | 'written_off' | 'restructured';
export type LoanType = 'term' | 'interest_only' | 'balloon' | 'line_of_credit' | 'demand';
export type RateType = 'fixed' | 'variable';
export type DayCount = '30/360' | 'actual/365' | 'actual/360';

export interface Loan {
  id: number;
  tenant_id: string;
  loan_number: string;
  borrower_id: number;
  principal_amount: string;
  interest_rate_annual: string;
  rate_type: RateType;
  loan_type: LoanType;
  amortization_type: AmortizationType;
  term_months: number;
  payment_frequency: PaymentFrequency;
  balloon_after_months: number | null;
  origination_date: string;
  first_payment_date: string;
  maturity_date: string;
  compounding: string;
  day_count: DayCount;
  current_principal: string;
  accrued_interest: string;
  total_paid_principal: string;
  total_paid_interest: string;
  last_accrual_date: string | null;
  purpose: string | null;
  status: LoanStatus;
  funded_from_account: string | null;
  funding_reference: string | null;
  afr_rate_at_origination: string | null;
  is_below_afr: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
  borrower_name?: string;
}

export interface CreateLoanInput {
  borrower_id: number;
  principal_amount: number;
  interest_rate_annual: number;     // as decimal, 0.06 = 6%
  rate_type?: RateType;
  loan_type?: LoanType;
  amortization_type?: AmortizationType;
  term_months: number;
  payment_frequency?: PaymentFrequency;
  balloon_after_months?: number;
  origination_date: string;         // YYYY-MM-DD
  first_payment_date?: string;      // defaults to origination + 1 period
  maturity_date?: string;           // derived from term if omitted
  compounding?: string;
  day_count?: DayCount;
  purpose?: string;
  funded_from_account?: string;
  funding_reference?: string;
  afr_rate_at_origination?: number;
  notes?: string;
}

async function nextLoanNumber(tenantId: string): Promise<string> {
  const rows = (await sql`
    SELECT COUNT(*)::int AS n FROM andco_loans WHERE tenant_id = ${tenantId}
  `) as Array<{ n: number }>;
  const next = (rows[0]?.n ?? 0) + 1;
  const year = new Date().getUTCFullYear();
  return `L-${year}-${String(next).padStart(4, '0')}`;
}

function addMonthsISO(iso: string, months: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + months, d));
  return dt.toISOString().slice(0, 10);
}

function monthsPerPeriod(pf: PaymentFrequency): number {
  return { monthly: 1, quarterly: 3, semiannual: 6, annual: 12, at_maturity: 0 }[pf];
}

export async function createLoan(tenantId: string, input: CreateLoanInput): Promise<Loan> {
  const loanNumber = await nextLoanNumber(tenantId);
  const paymentFrequency: PaymentFrequency = input.payment_frequency ?? 'monthly';
  const amortizationType: AmortizationType = input.amortization_type ?? 'amortizing';
  const loanType: LoanType = input.loan_type ?? 'term';

  // Derive first_payment_date and maturity_date if not provided
  const periodMonths = monthsPerPeriod(paymentFrequency);
  const firstPaymentDate = input.first_payment_date
    ?? (paymentFrequency === 'at_maturity'
      ? addMonthsISO(input.origination_date, input.term_months)
      : addMonthsISO(input.origination_date, periodMonths));
  const maturityDate = input.maturity_date ?? addMonthsISO(input.origination_date, input.term_months);

  const rows = (await sql`
    INSERT INTO andco_loans (
      tenant_id, loan_number, borrower_id,
      principal_amount, interest_rate_annual, rate_type,
      loan_type, amortization_type, term_months, payment_frequency, balloon_after_months,
      origination_date, first_payment_date, maturity_date,
      compounding, day_count,
      current_principal,
      purpose, status,
      funded_from_account, funding_reference,
      afr_rate_at_origination, is_below_afr,
      notes
    ) VALUES (
      ${tenantId}, ${loanNumber}, ${input.borrower_id},
      ${input.principal_amount}, ${input.interest_rate_annual}, ${input.rate_type ?? 'fixed'},
      ${loanType}, ${amortizationType}, ${input.term_months}, ${paymentFrequency}, ${input.balloon_after_months ?? null},
      ${input.origination_date}, ${firstPaymentDate}, ${maturityDate},
      ${input.compounding ?? 'monthly'}, ${input.day_count ?? '30/360'},
      ${input.principal_amount},
      ${input.purpose ?? null}, ${'active'},
      ${input.funded_from_account ?? null}, ${input.funding_reference ?? null},
      ${input.afr_rate_at_origination ?? null},
      ${Boolean(input.afr_rate_at_origination && input.interest_rate_annual < input.afr_rate_at_origination)},
      ${input.notes ?? null}
    )
    RETURNING *
  `) as Loan[];
  const loan = rows[0];

  // Generate & persist schedule
  const schedule = generateSchedule({
    principal: input.principal_amount,
    annualRate: input.interest_rate_annual,
    termMonths: input.term_months,
    paymentFrequency,
    amortizationType,
    firstPaymentDate,
    balloonAfterMonths: input.balloon_after_months,
  });

  for (const inst of schedule) {
    await sql`
      INSERT INTO andco_loan_schedules (
        tenant_id, loan_id, installment_number, due_date,
        scheduled_principal, scheduled_interest, scheduled_total, balance_after
      ) VALUES (
        ${tenantId}, ${loan.id}, ${inst.installmentNumber}, ${inst.dueDate},
        ${inst.scheduledPrincipal}, ${inst.scheduledInterest}, ${inst.scheduledTotal}, ${inst.balanceAfter}
      )
    `;
  }

  return loan;
}

export async function listLoans(tenantId: string, opts: { status?: LoanStatus; borrower_id?: number } = {}): Promise<Loan[]> {
  const rows = (await sql`
    SELECT l.*, b.name AS borrower_name
    FROM andco_loans l
    JOIN andco_borrowers b ON b.id = l.borrower_id AND b.tenant_id = l.tenant_id
    WHERE l.tenant_id = ${tenantId}
      AND (${opts.status ?? null}::varchar IS NULL OR l.status = ${opts.status ?? null})
      AND (${opts.borrower_id ?? null}::int IS NULL OR l.borrower_id = ${opts.borrower_id ?? null})
    ORDER BY l.origination_date DESC, l.id DESC
  `) as Loan[];
  return rows;
}

export async function getLoan(tenantId: string, id: number): Promise<Loan | null> {
  const rows = (await sql`
    SELECT l.*, b.name AS borrower_name
    FROM andco_loans l
    JOIN andco_borrowers b ON b.id = l.borrower_id AND b.tenant_id = l.tenant_id
    WHERE l.tenant_id = ${tenantId} AND l.id = ${id}
    LIMIT 1
  `) as Loan[];
  return rows[0] ?? null;
}

export async function getSchedule(tenantId: string, loanId: number): Promise<ScheduleRow[]> {
  return (await sql`
    SELECT * FROM andco_loan_schedules
    WHERE tenant_id = ${tenantId} AND loan_id = ${loanId}
    ORDER BY installment_number ASC
  `) as ScheduleRow[];
}

export interface ScheduleRow {
  id: number;
  tenant_id: string;
  loan_id: number;
  installment_number: number;
  due_date: string;
  scheduled_principal: string;
  scheduled_interest: string;
  scheduled_total: string;
  balance_after: string;
  status: string;
  paid_at: string | null;
  paid_principal: string;
  paid_interest: string;
  notes: string | null;
  created_at: string;
}

/** Recompute a loan's current state from payments. Call after any payment change. */
export async function refreshLoanState(tenantId: string, loanId: number): Promise<void> {
  const rows = (await sql`
    SELECT
      COALESCE(SUM(principal_applied), 0)::numeric(14,2) AS paid_principal,
      COALESCE(SUM(interest_applied), 0)::numeric(14,2) AS paid_interest
    FROM andco_loan_payments
    WHERE tenant_id = ${tenantId} AND loan_id = ${loanId} AND reversed_at IS NULL
  `) as Array<{ paid_principal: string; paid_interest: string }>;

  const loan = await getLoan(tenantId, loanId);
  if (!loan) return;

  const principal = Number(loan.principal_amount);
  const paidPrincipal = Number(rows[0]?.paid_principal ?? 0);
  const paidInterest = Number(rows[0]?.paid_interest ?? 0);
  const currentPrincipal = Math.max(0, Math.round((principal - paidPrincipal) * 100) / 100);

  const status: LoanStatus = currentPrincipal === 0 ? 'paid' : loan.status === 'paid' ? 'active' : loan.status;

  await sql`
    UPDATE andco_loans SET
      current_principal = ${currentPrincipal},
      total_paid_principal = ${paidPrincipal},
      total_paid_interest = ${paidInterest},
      status = ${status},
      updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${loanId}
  `;
}

export interface PortfolioSummary {
  active_loan_count: number;
  total_principal_outstanding: number;
  total_principal_originated: number;
  total_interest_accrued_ytd: number;
  total_interest_collected_ytd: number;
  next_payment_due: string | null;
  next_payment_amount: number | null;
}

export async function portfolioSummary(tenantId: string): Promise<PortfolioSummary> {
  const totals = (await sql`
    SELECT
      COUNT(*) FILTER (WHERE status IN ('active','delinquent'))::int AS active_loan_count,
      COALESCE(SUM(current_principal) FILTER (WHERE status IN ('active','delinquent')), 0)::numeric(14,2) AS principal_outstanding,
      COALESCE(SUM(principal_amount), 0)::numeric(14,2) AS principal_originated,
      COALESCE(SUM(total_paid_interest), 0)::numeric(14,2) AS interest_collected
    FROM andco_loans
    WHERE tenant_id = ${tenantId}
  `) as Array<{ active_loan_count: number; principal_outstanding: string; principal_originated: string; interest_collected: string }>;

  const nextDue = (await sql`
    SELECT s.due_date, s.scheduled_total
    FROM andco_loan_schedules s
    JOIN andco_loans l ON l.id = s.loan_id AND l.tenant_id = s.tenant_id
    WHERE s.tenant_id = ${tenantId} AND s.status IN ('pending','partial','late') AND l.status IN ('active','delinquent')
    ORDER BY s.due_date ASC
    LIMIT 1
  `) as Array<{ due_date: string; scheduled_total: string }>;

  return {
    active_loan_count: totals[0]?.active_loan_count ?? 0,
    total_principal_outstanding: Number(totals[0]?.principal_outstanding ?? 0),
    total_principal_originated: Number(totals[0]?.principal_originated ?? 0),
    total_interest_accrued_ytd: 0, // future: walk accruals table
    total_interest_collected_ytd: Number(totals[0]?.interest_collected ?? 0),
    next_payment_due: nextDue[0]?.due_date ?? null,
    next_payment_amount: nextDue[0] ? Number(nextDue[0].scheduled_total) : null,
  };
}
