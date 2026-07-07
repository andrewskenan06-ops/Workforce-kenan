// Record payments against loans and apply them to the schedule.

import { sql } from '@/lib/db';
import { refreshLoanState, type ScheduleRow } from './loans';

export interface Payment {
  id: number;
  tenant_id: string;
  loan_id: number;
  payment_date: string;
  amount: string;
  principal_applied: string;
  interest_applied: string;
  fees_applied: string;
  schedule_id: number | null;
  payment_method: string | null;
  reference: string | null;
  deposited_to_account: string | null;
  balance_after: string | null;
  notes: string | null;
  reversed_at: string | null;
  reversed_reason: string | null;
  created_at: string;
}

export interface RecordPaymentInput {
  loan_id: number;
  payment_date: string;
  amount: number;
  principal_applied?: number;
  interest_applied?: number;
  fees_applied?: number;
  payment_method?: string;
  reference?: string;
  deposited_to_account?: string;
  notes?: string;
  schedule_id?: number;
}

export async function listPayments(tenantId: string, loanId: number): Promise<Payment[]> {
  return (await sql`
    SELECT * FROM andco_loan_payments
    WHERE tenant_id = ${tenantId} AND loan_id = ${loanId}
    ORDER BY payment_date DESC, id DESC
  `) as Payment[];
}

/**
 * Apply a payment. If principal_applied + interest_applied are not provided,
 * auto-apply against the earliest unpaid schedule row (interest first, then principal).
 */
export async function recordPayment(tenantId: string, input: RecordPaymentInput): Promise<Payment> {
  let principalApplied = input.principal_applied ?? 0;
  let interestApplied = input.interest_applied ?? 0;
  const feesApplied = input.fees_applied ?? 0;
  let scheduleId: number | null = input.schedule_id ?? null;

  // Auto-apply mode — allocate payment against earliest unpaid schedule row
  if (input.principal_applied === undefined && input.interest_applied === undefined) {
    const nextSched = (await sql`
      SELECT * FROM andco_loan_schedules
      WHERE tenant_id = ${tenantId} AND loan_id = ${input.loan_id}
        AND status IN ('pending','partial','late')
      ORDER BY installment_number ASC
      LIMIT 1
    `) as ScheduleRow[];

    if (nextSched.length) {
      const s = nextSched[0];
      scheduleId = s.id;
      const intDue = Number(s.scheduled_interest) - Number(s.paid_interest);
      const prinDue = Number(s.scheduled_principal) - Number(s.paid_principal);

      const remaining = input.amount - feesApplied;
      interestApplied = Math.min(intDue, Math.max(0, remaining));
      principalApplied = Math.min(prinDue, Math.max(0, remaining - interestApplied));
      // Any excess rolls to principal
      const excess = remaining - interestApplied - principalApplied;
      if (excess > 0) principalApplied = Math.round((principalApplied + excess) * 100) / 100;
    } else {
      // No schedule row — apply entirely to principal
      principalApplied = input.amount - feesApplied;
    }
  }

  const rows = (await sql`
    INSERT INTO andco_loan_payments (
      tenant_id, loan_id, payment_date, amount,
      principal_applied, interest_applied, fees_applied,
      schedule_id, payment_method, reference, deposited_to_account, notes
    ) VALUES (
      ${tenantId}, ${input.loan_id}, ${input.payment_date}, ${input.amount},
      ${principalApplied}, ${interestApplied}, ${feesApplied},
      ${scheduleId}, ${input.payment_method ?? null}, ${input.reference ?? null},
      ${input.deposited_to_account ?? null}, ${input.notes ?? null}
    )
    RETURNING *
  `) as Payment[];
  const payment = rows[0];

  // Update the schedule row if one is attached
  if (scheduleId) {
    const sched = (await sql`
      SELECT * FROM andco_loan_schedules WHERE id = ${scheduleId} AND tenant_id = ${tenantId}
    `) as ScheduleRow[];
    if (sched.length) {
      const s = sched[0];
      const newPaidP = Number(s.paid_principal) + principalApplied;
      const newPaidI = Number(s.paid_interest) + interestApplied;
      const fullyPaid = newPaidP >= Number(s.scheduled_principal) - 0.01 && newPaidI >= Number(s.scheduled_interest) - 0.01;
      const status = fullyPaid ? 'paid' : 'partial';
      await sql`
        UPDATE andco_loan_schedules SET
          paid_principal = ${newPaidP},
          paid_interest = ${newPaidI},
          paid_at = ${fullyPaid ? new Date().toISOString() : null},
          status = ${status}
        WHERE id = ${scheduleId} AND tenant_id = ${tenantId}
      `;
    }
  }

  await refreshLoanState(tenantId, input.loan_id);
  return payment;
}

export async function reversePayment(tenantId: string, paymentId: number, reason: string): Promise<void> {
  const p = (await sql`
    SELECT * FROM andco_loan_payments WHERE id = ${paymentId} AND tenant_id = ${tenantId}
  `) as Payment[];
  if (!p.length || p[0].reversed_at) return;
  const pay = p[0];

  await sql`
    UPDATE andco_loan_payments SET
      reversed_at = NOW(), reversed_reason = ${reason}
    WHERE id = ${paymentId} AND tenant_id = ${tenantId}
  `;

  if (pay.schedule_id) {
    await sql`
      UPDATE andco_loan_schedules SET
        paid_principal = GREATEST(0, paid_principal - ${pay.principal_applied}),
        paid_interest = GREATEST(0, paid_interest - ${pay.interest_applied}),
        status = CASE WHEN paid_principal - ${pay.principal_applied} <= 0 AND paid_interest - ${pay.interest_applied} <= 0 THEN 'pending' ELSE status END,
        paid_at = NULL
      WHERE id = ${pay.schedule_id} AND tenant_id = ${tenantId}
    `;
  }

  await refreshLoanState(tenantId, pay.loan_id);
}
