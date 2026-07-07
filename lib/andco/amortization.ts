// Amortization schedule generator for Andco loans.
//
// Supports:
//   • amortizing       — equal periodic payments covering principal + interest
//   • interest_only    — interest each period, principal at maturity
//   • balloon          — amortized as if term_months_full, but schedule truncates
//                        at balloon_after_months with a balloon principal payment
//
// Payment frequencies: monthly, quarterly, semiannual, annual, at_maturity.
// Day counts: 30/360 (default) or actual/365. For scheduling we use the
// nominal period rate; daily accrual is a separate concern.

export type PaymentFrequency = 'monthly' | 'quarterly' | 'semiannual' | 'annual' | 'at_maturity';
export type AmortizationType = 'amortizing' | 'interest_only' | 'balloon';

export interface ScheduleInput {
  principal: number;                // e.g. 100000
  annualRate: number;               // e.g. 0.06 = 6%
  termMonths: number;               // total term
  paymentFrequency: PaymentFrequency;
  amortizationType: AmortizationType;
  firstPaymentDate: string;         // YYYY-MM-DD
  balloonAfterMonths?: number;      // required when amortizationType = 'balloon'
}

export interface ScheduleInstallment {
  installmentNumber: number;
  dueDate: string;                  // YYYY-MM-DD
  scheduledPrincipal: number;
  scheduledInterest: number;
  scheduledTotal: number;
  balanceAfter: number;
}

const MONTHS_PER_PERIOD: Record<PaymentFrequency, number> = {
  monthly: 1,
  quarterly: 3,
  semiannual: 6,
  annual: 12,
  at_maturity: 0, // single payment at maturity
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function addMonths(isoDate: string, months: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, d));
  const yy = target.getUTCFullYear();
  const mm = String(target.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(target.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/** Generate an amortization schedule for a loan. */
export function generateSchedule(input: ScheduleInput): ScheduleInstallment[] {
  const {
    principal,
    annualRate,
    termMonths,
    paymentFrequency,
    amortizationType,
    firstPaymentDate,
    balloonAfterMonths,
  } = input;

  if (principal <= 0) throw new Error('principal must be > 0');
  if (annualRate < 0) throw new Error('annualRate must be >= 0');
  if (termMonths <= 0) throw new Error('termMonths must be > 0');

  // Single payment at maturity
  if (paymentFrequency === 'at_maturity') {
    // All interest accrues to maturity at simple annual rate on full principal
    const years = termMonths / 12;
    const interest = round2(principal * annualRate * years);
    return [
      {
        installmentNumber: 1,
        dueDate: addMonths(firstPaymentDate, termMonths - periodMonthsOffsetForFirst(paymentFrequency)),
        scheduledPrincipal: round2(principal),
        scheduledInterest: interest,
        scheduledTotal: round2(principal + interest),
        balanceAfter: 0,
      },
    ];
  }

  const monthsPerPeriod = MONTHS_PER_PERIOD[paymentFrequency];
  const periodsPerYear = 12 / monthsPerPeriod;
  const periodRate = annualRate / periodsPerYear;
  const numPeriods = Math.ceil(termMonths / monthsPerPeriod);

  const installments: ScheduleInstallment[] = [];
  let balance = principal;

  if (amortizationType === 'interest_only') {
    // Interest each period; full principal at last period
    for (let i = 1; i <= numPeriods; i++) {
      const isLast = i === numPeriods;
      const interest = round2(balance * periodRate);
      const principalDue = isLast ? round2(balance) : 0;
      installments.push({
        installmentNumber: i,
        dueDate: addMonths(firstPaymentDate, (i - 1) * monthsPerPeriod),
        scheduledPrincipal: principalDue,
        scheduledInterest: interest,
        scheduledTotal: round2(principalDue + interest),
        balanceAfter: isLast ? 0 : round2(balance),
      });
      if (isLast) balance = 0;
    }
    return installments;
  }

  if (amortizationType === 'balloon') {
    if (!balloonAfterMonths || balloonAfterMonths <= 0 || balloonAfterMonths > termMonths) {
      throw new Error('balloonAfterMonths must be > 0 and <= termMonths for balloon loans');
    }
    // Amortize as if the full termMonths, but stop early at balloonAfterMonths
    const fullPeriods = Math.ceil(termMonths / monthsPerPeriod);
    const periodPayment = levelPayment(principal, periodRate, fullPeriods);
    const balloonPeriods = Math.ceil(balloonAfterMonths / monthsPerPeriod);
    for (let i = 1; i <= balloonPeriods; i++) {
      const interest = round2(balance * periodRate);
      let principalDue = round2(periodPayment - interest);
      const isLast = i === balloonPeriods;
      if (isLast) {
        principalDue = round2(balance); // balloon
        balance = 0;
      } else {
        balance = round2(balance - principalDue);
      }
      installments.push({
        installmentNumber: i,
        dueDate: addMonths(firstPaymentDate, (i - 1) * monthsPerPeriod),
        scheduledPrincipal: principalDue,
        scheduledInterest: interest,
        scheduledTotal: round2(principalDue + interest),
        balanceAfter: balance,
      });
    }
    return installments;
  }

  // amortizing (standard)
  const periodPayment = levelPayment(principal, periodRate, numPeriods);
  for (let i = 1; i <= numPeriods; i++) {
    const isLast = i === numPeriods;
    const interest = round2(balance * periodRate);
    let principalDue = round2(periodPayment - interest);
    if (isLast) principalDue = round2(balance); // clean up rounding on final payment
    balance = round2(Math.max(0, balance - principalDue));
    installments.push({
      installmentNumber: i,
      dueDate: addMonths(firstPaymentDate, (i - 1) * monthsPerPeriod),
      scheduledPrincipal: principalDue,
      scheduledInterest: interest,
      scheduledTotal: round2(principalDue + interest),
      balanceAfter: balance,
    });
  }
  return installments;
}

function levelPayment(principal: number, periodRate: number, numPeriods: number): number {
  if (periodRate === 0) return principal / numPeriods;
  const r = periodRate;
  const n = numPeriods;
  return (principal * r) / (1 - Math.pow(1 + r, -n));
}

function periodMonthsOffsetForFirst(_pf: PaymentFrequency): number {
  return 0;
}

/**
 * Calculate simple interest accrued between two dates on a principal balance.
 * Uses the 30/360 day count by default.
 */
export function accruedInterest(
  principal: number,
  annualRate: number,
  fromDate: string,
  toDate: string,
  dayCount: '30/360' | 'actual/365' | 'actual/360' = '30/360',
): number {
  const days = daysBetween(fromDate, toDate, dayCount);
  const basis = dayCount === 'actual/365' ? 365 : 360;
  return round2((principal * annualRate * days) / basis);
}

function daysBetween(from: string, to: string, dayCount: string): number {
  if (dayCount === '30/360') {
    const [y1, m1, d1] = from.split('-').map(Number);
    const [y2, m2, d2] = to.split('-').map(Number);
    const d1Adj = Math.min(d1, 30);
    const d2Adj = d1Adj === 30 ? Math.min(d2, 30) : d2;
    return (y2 - y1) * 360 + (m2 - m1) * 30 + (d2Adj - d1Adj);
  }
  // actual
  const ms = new Date(to).getTime() - new Date(from).getTime();
  return Math.round(ms / (1000 * 60 * 60 * 24));
}
