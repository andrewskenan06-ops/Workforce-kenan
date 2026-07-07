// Benefits administration — plan catalog, dependents, enrollments.
// Schema in migration 041. Phased ship: this lib has the queries; admin
// plan-catalog UI ships first, then employee enrollment wizard, then
// payroll deduction integration.

import { sql } from '@/lib/db';

// ── Types ──────────────────────────────────────────────────────────

export type BenefitType =
  | 'health' | 'dental' | 'vision'
  | '401k' | 'roth_401k'
  | 'life' | 'std' | 'ltd'
  | 'hsa' | 'fsa'
  | 'other';

export type CoverageLevel = 'employee' | 'employee_spouse' | 'employee_children' | 'family';
export type DependentRelationship = 'spouse' | 'domestic_partner' | 'child' | 'stepchild' | 'foster_child' | 'other';
export type EnrollmentStatus = 'pending' | 'active' | 'terminated' | 'denied' | 'waived';
export type PayPeriod = 'monthly' | 'semimonthly' | 'biweekly' | 'weekly';

export interface BenefitPlan {
  id: number;
  tenant_id: string;
  benefit_type: BenefitType;
  name: string;
  carrier: string | null;
  plan_code: string | null;
  description: string | null;
  network_type: string | null;
  deductible_individual: number | null;
  deductible_family: number | null;
  oop_max_individual: number | null;
  oop_max_family: number | null;
  copay_pcp: number | null;
  copay_specialist: number | null;
  summary_url: string | null;
  policy_url: string | null;
  waiting_period_days: number;
  eligible_for_status: string[];
  min_hours_per_week: number | null;
  is_active: boolean;
  effective_date: string | null;
  end_date: string | null;
  tiers?: BenefitPlanTier[];
}

export interface BenefitPlanTier {
  id: number;
  plan_id: number;
  coverage_level: CoverageLevel;
  total_premium: number;
  company_contribution: number;
  employee_contribution: number;
  company_contribution_pct: number | null;
  pay_period: PayPeriod;
}

export interface Dependent {
  id: number;
  employee_id: number;
  relationship: DependentRelationship;
  first_name: string;
  last_name: string;
  middle_name: string | null;
  date_of_birth: string;
  gender: string | null;
  ssn_last4: string | null;
  is_disabled: boolean;
  is_full_time_student: boolean;
  effective_date: string;
  end_date: string | null;
  notes: string | null;
}

export interface Enrollment {
  id: number;
  employee_id: number;
  plan_id: number;
  tier_id: number;
  status: EnrollmentStatus;
  effective_date: string;
  end_date: string | null;
  company_contribution: number;
  employee_contribution: number;
  pay_period: PayPeriod;
  submitted_at: string | null;
  reviewed_at: string | null;
  signed_at: string | null;
  // Joined
  plan_name?: string;
  carrier?: string;
  benefit_type?: BenefitType;
  coverage_level?: CoverageLevel;
  dependent_ids?: number[];
}

// ── Plans ──────────────────────────────────────────────────────────

export async function listPlans(tenantId: string, opts: { activeOnly?: boolean } = {}): Promise<BenefitPlan[]> {
  const plans = (opts.activeOnly
    ? await sql`SELECT * FROM workforce_benefit_plans WHERE tenant_id = ${tenantId} AND is_active = true ORDER BY benefit_type, name`
    : await sql`SELECT * FROM workforce_benefit_plans WHERE tenant_id = ${tenantId} ORDER BY benefit_type, name`
  ) as unknown as BenefitPlan[];

  if (plans.length === 0) return [];

  const ids = plans.map((p) => p.id);
  const tiers = (await sql`
    SELECT * FROM workforce_benefit_plan_tiers
    WHERE tenant_id = ${tenantId} AND plan_id = ANY(${ids})
    ORDER BY plan_id, coverage_level
  `) as unknown as BenefitPlanTier[];

  for (const p of plans) {
    p.tiers = tiers.filter((t) => t.plan_id === p.id);
  }
  return plans;
}

export interface CreatePlanInput {
  benefit_type: BenefitType;
  name: string;
  carrier?: string;
  plan_code?: string;
  description?: string;
  network_type?: string;
  deductible_individual?: number;
  deductible_family?: number;
  oop_max_individual?: number;
  oop_max_family?: number;
  copay_pcp?: number;
  copay_specialist?: number;
  summary_url?: string;
  policy_url?: string;
  waiting_period_days?: number;
  min_hours_per_week?: number;
  effective_date?: string;
  tiers: Array<{
    coverage_level: CoverageLevel;
    total_premium: number;
    company_contribution_pct: number; // 0-100
    pay_period?: PayPeriod;
  }>;
}

export async function createPlan(tenantId: string, input: CreatePlanInput): Promise<BenefitPlan> {
  const planRows = (await sql`
    INSERT INTO workforce_benefit_plans (
      tenant_id, benefit_type, name, carrier, plan_code, description,
      network_type, deductible_individual, deductible_family,
      oop_max_individual, oop_max_family, copay_pcp, copay_specialist,
      summary_url, policy_url,
      waiting_period_days, min_hours_per_week, effective_date,
      is_active
    ) VALUES (
      ${tenantId}, ${input.benefit_type}, ${input.name}, ${input.carrier ?? null},
      ${input.plan_code ?? null}, ${input.description ?? null},
      ${input.network_type ?? null}, ${input.deductible_individual ?? null},
      ${input.deductible_family ?? null}, ${input.oop_max_individual ?? null},
      ${input.oop_max_family ?? null}, ${input.copay_pcp ?? null}, ${input.copay_specialist ?? null},
      ${input.summary_url ?? null}, ${input.policy_url ?? null},
      ${input.waiting_period_days ?? 0}, ${input.min_hours_per_week ?? null},
      ${input.effective_date ?? null},
      true
    ) RETURNING *
  `) as unknown as BenefitPlan[];
  const plan = planRows[0];

  for (const t of input.tiers) {
    const company = Math.round(t.total_premium * (t.company_contribution_pct / 100) * 100) / 100;
    const employee = Math.round((t.total_premium - company) * 100) / 100;
    await sql`
      INSERT INTO workforce_benefit_plan_tiers (
        tenant_id, plan_id, coverage_level,
        total_premium, company_contribution, employee_contribution,
        company_contribution_pct, pay_period
      ) VALUES (
        ${tenantId}, ${plan.id}, ${t.coverage_level},
        ${t.total_premium}, ${company}, ${employee},
        ${t.company_contribution_pct}, ${t.pay_period ?? 'biweekly'}
      )
    `;
  }

  return (await listPlans(tenantId)).find((p) => p.id === plan.id)!;
}

export async function updatePlan(tenantId: string, planId: number, input: Partial<CreatePlanInput>): Promise<BenefitPlan | null> {
  await sql`
    UPDATE workforce_benefit_plans SET
      name                  = COALESCE(${input.name ?? null}, name),
      carrier               = COALESCE(${input.carrier ?? null}, carrier),
      plan_code             = COALESCE(${input.plan_code ?? null}, plan_code),
      description           = COALESCE(${input.description ?? null}, description),
      network_type          = COALESCE(${input.network_type ?? null}, network_type),
      deductible_individual = COALESCE(${input.deductible_individual ?? null}, deductible_individual),
      deductible_family     = COALESCE(${input.deductible_family ?? null}, deductible_family),
      oop_max_individual    = COALESCE(${input.oop_max_individual ?? null}, oop_max_individual),
      oop_max_family        = COALESCE(${input.oop_max_family ?? null}, oop_max_family),
      copay_pcp             = COALESCE(${input.copay_pcp ?? null}, copay_pcp),
      copay_specialist      = COALESCE(${input.copay_specialist ?? null}, copay_specialist),
      summary_url           = COALESCE(${input.summary_url ?? null}, summary_url),
      policy_url            = COALESCE(${input.policy_url ?? null}, policy_url),
      waiting_period_days   = COALESCE(${input.waiting_period_days ?? null}, waiting_period_days),
      min_hours_per_week    = COALESCE(${input.min_hours_per_week ?? null}, min_hours_per_week),
      effective_date        = COALESCE(${input.effective_date ?? null}, effective_date),
      updated_at            = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${planId}
  `;

  if (input.tiers) {
    // Replace all tiers — simplest, avoids stale tier rows.
    await sql`DELETE FROM workforce_benefit_plan_tiers WHERE tenant_id = ${tenantId} AND plan_id = ${planId}`;
    for (const t of input.tiers) {
      const company = Math.round(t.total_premium * (t.company_contribution_pct / 100) * 100) / 100;
      const employee = Math.round((t.total_premium - company) * 100) / 100;
      await sql`
        INSERT INTO workforce_benefit_plan_tiers (
          tenant_id, plan_id, coverage_level,
          total_premium, company_contribution, employee_contribution,
          company_contribution_pct, pay_period
        ) VALUES (
          ${tenantId}, ${planId}, ${t.coverage_level},
          ${t.total_premium}, ${company}, ${employee},
          ${t.company_contribution_pct}, ${t.pay_period ?? 'biweekly'}
        )
      `;
    }
  }

  return (await listPlans(tenantId)).find((p) => p.id === planId) ?? null;
}

export async function setPlanActive(tenantId: string, planId: number, active: boolean): Promise<void> {
  await sql`
    UPDATE workforce_benefit_plans
    SET is_active = ${active}, updated_at = NOW(), end_date = CASE WHEN ${!active} THEN CURRENT_DATE ELSE NULL END
    WHERE tenant_id = ${tenantId} AND id = ${planId}
  `;
}

// ── Dependents ─────────────────────────────────────────────────────

export async function listDependents(tenantId: string, employeeId: number): Promise<Dependent[]> {
  return (await sql`
    SELECT id, employee_id, relationship, first_name, last_name, middle_name,
           date_of_birth, gender, ssn_last4, is_disabled, is_full_time_student,
           effective_date, end_date, notes
    FROM workforce_dependents
    WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId}
      AND (end_date IS NULL OR end_date >= CURRENT_DATE)
    ORDER BY relationship, date_of_birth
  `) as unknown as Dependent[];
}

export interface CreateDependentInput {
  relationship: DependentRelationship;
  first_name: string;
  last_name: string;
  middle_name?: string;
  date_of_birth: string;
  gender?: string;
  ssn_last4?: string;
  is_disabled?: boolean;
  is_full_time_student?: boolean;
  effective_date?: string;
  notes?: string;
}

export async function createDependent(tenantId: string, employeeId: number, input: CreateDependentInput): Promise<Dependent> {
  const rows = (await sql`
    INSERT INTO workforce_dependents (
      tenant_id, employee_id, relationship,
      first_name, last_name, middle_name,
      date_of_birth, gender, ssn_last4,
      is_disabled, is_full_time_student,
      effective_date, notes
    ) VALUES (
      ${tenantId}, ${employeeId}, ${input.relationship},
      ${input.first_name}, ${input.last_name}, ${input.middle_name ?? null},
      ${input.date_of_birth}, ${input.gender ?? null}, ${input.ssn_last4 ?? null},
      ${input.is_disabled ?? false}, ${input.is_full_time_student ?? false},
      ${input.effective_date ?? new Date().toISOString().slice(0, 10)},
      ${input.notes ?? null}
    ) RETURNING *
  `) as unknown as Dependent[];
  return rows[0];
}

export async function updateDependent(tenantId: string, dependentId: number, employeeId: number, input: Partial<CreateDependentInput>): Promise<Dependent | null> {
  const rows = (await sql`
    UPDATE workforce_dependents SET
      relationship          = COALESCE(${input.relationship ?? null}, relationship),
      first_name            = COALESCE(${input.first_name ?? null}, first_name),
      last_name             = COALESCE(${input.last_name ?? null}, last_name),
      middle_name           = CASE WHEN ${input.middle_name !== undefined} THEN ${input.middle_name ?? null} ELSE middle_name END,
      date_of_birth         = COALESCE(${input.date_of_birth ?? null}, date_of_birth),
      gender                = CASE WHEN ${input.gender !== undefined} THEN ${input.gender ?? null} ELSE gender END,
      ssn_last4             = CASE WHEN ${input.ssn_last4 !== undefined} THEN ${input.ssn_last4 ?? null} ELSE ssn_last4 END,
      is_disabled           = COALESCE(${input.is_disabled ?? null}, is_disabled),
      is_full_time_student  = COALESCE(${input.is_full_time_student ?? null}, is_full_time_student),
      notes                 = CASE WHEN ${input.notes !== undefined} THEN ${input.notes ?? null} ELSE notes END,
      updated_at            = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${dependentId} AND employee_id = ${employeeId}
    RETURNING *
  `) as unknown as Dependent[];
  return rows[0] ?? null;
}

export async function removeDependent(tenantId: string, dependentId: number, employeeId: number): Promise<void> {
  // Soft-delete via end_date so existing enrollment links are preserved.
  await sql`
    UPDATE workforce_dependents
    SET end_date = CURRENT_DATE, updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${dependentId} AND employee_id = ${employeeId}
  `;
}

// ── Enrollments ───────────────────────────────────────────────────

export async function getActiveEnrollments(tenantId: string, employeeId: number): Promise<Enrollment[]> {
  const rows = (await sql`
    SELECT e.*, p.name AS plan_name, p.carrier, p.benefit_type, t.coverage_level
    FROM workforce_benefit_enrollments e
    JOIN workforce_benefit_plans p ON p.id = e.plan_id
    JOIN workforce_benefit_plan_tiers t ON t.id = e.tier_id
    WHERE e.tenant_id = ${tenantId}
      AND e.employee_id = ${employeeId}
      AND e.status IN ('active', 'pending')
    ORDER BY p.benefit_type, p.name
  `) as unknown as Enrollment[];

  // Hydrate covered dependents per enrollment.
  if (rows.length === 0) return rows;
  const ids = rows.map((e) => e.id);
  const links = (await sql`
    SELECT enrollment_id, dependent_id
    FROM workforce_enrollment_dependents
    WHERE tenant_id = ${tenantId} AND enrollment_id = ANY(${ids})
  `) as unknown as Array<{ enrollment_id: number; dependent_id: number }>;
  for (const e of rows) {
    e.dependent_ids = links.filter((l) => l.enrollment_id === e.id).map((l) => l.dependent_id);
  }
  return rows;
}

export interface SubmitEnrollmentInput {
  plan_id: number;
  tier_id: number;
  enrollment_period_id?: number;
  effective_date?: string;
  dependent_ids?: number[];
  signature_text: string;
}

/**
 * Submit a new enrollment. Validations:
 *   - Plan + tier belong to the same tenant + plan
 *   - Dependent IDs all belong to the same employee
 *   - No active enrollment already exists for the same benefit_type
 *     (employee must terminate first)
 *   - Tier coverage_level matches the # of dependents (e.g. 'family' needs ≥2)
 */
export async function submitEnrollment(
  tenantId: string,
  employeeId: number,
  input: SubmitEnrollmentInput
): Promise<Enrollment> {
  // 1. Resolve plan + tier (in one query)
  const planTier = (await sql`
    SELECT
      p.id AS plan_id, p.benefit_type, p.name AS plan_name, p.is_active AS plan_active,
      t.id AS tier_id, t.coverage_level, t.total_premium,
      t.company_contribution, t.employee_contribution, t.pay_period
    FROM workforce_benefit_plans p
    JOIN workforce_benefit_plan_tiers t ON t.plan_id = p.id AND t.tenant_id = p.tenant_id
    WHERE p.tenant_id = ${tenantId} AND p.id = ${input.plan_id} AND t.id = ${input.tier_id}
  `) as unknown as Array<{
    plan_id: number; benefit_type: BenefitType; plan_name: string; plan_active: boolean;
    tier_id: number; coverage_level: CoverageLevel;
    total_premium: number; company_contribution: number; employee_contribution: number; pay_period: PayPeriod;
  }>;
  if (!planTier[0]) throw new Error('Plan or tier not found for this tenant');
  const pt = planTier[0];
  if (!pt.plan_active) throw new Error(`Plan "${pt.plan_name}" is no longer active`);

  // 2. Check no active enrollment already exists for this benefit_type
  const existing = (await sql`
    SELECT e.id, p.benefit_type
    FROM workforce_benefit_enrollments e
    JOIN workforce_benefit_plans p ON p.id = e.plan_id
    WHERE e.tenant_id = ${tenantId} AND e.employee_id = ${employeeId}
      AND e.status IN ('active', 'pending')
      AND p.benefit_type = ${pt.benefit_type}
    LIMIT 1
  `) as unknown as Array<{ id: number; benefit_type: string }>;
  if (existing[0]) {
    throw new Error(`You already have an active or pending ${pt.benefit_type} enrollment. Contact HR to change it.`);
  }

  // 3. Validate dependents belong to this employee
  const depIds = input.dependent_ids ?? [];
  if (depIds.length > 0) {
    const owned = (await sql`
      SELECT id FROM workforce_dependents
      WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId}
        AND id = ANY(${depIds})
        AND (end_date IS NULL OR end_date >= CURRENT_DATE)
    `) as unknown as Array<{ id: number }>;
    if (owned.length !== depIds.length) {
      throw new Error('One or more dependents are invalid or no longer active.');
    }
  }

  // 4. Tier ↔ dependent count sanity check
  const minDeps = minDependentsFor(pt.coverage_level);
  if (depIds.length < minDeps) {
    throw new Error(`Tier "${pt.coverage_level}" requires at least ${minDeps} dependent(s).`);
  }

  // 5. Snapshot the contributions onto the enrollment so future rate changes
  //    don't retroactively rewrite history.
  const effective = input.effective_date ?? new Date().toISOString().slice(0, 10);
  const enrolled = (await sql`
    INSERT INTO workforce_benefit_enrollments (
      tenant_id, employee_id, plan_id, tier_id, enrollment_period_id,
      status, effective_date,
      company_contribution, employee_contribution, pay_period,
      submitted_at, signed_at, signature_text
    ) VALUES (
      ${tenantId}, ${employeeId}, ${pt.plan_id}, ${pt.tier_id},
      ${input.enrollment_period_id ?? null},
      'pending', ${effective},
      ${pt.company_contribution}, ${pt.employee_contribution}, ${pt.pay_period},
      NOW(), NOW(), ${input.signature_text}
    ) RETURNING *
  `) as unknown as Enrollment[];
  const enrollment = enrolled[0];

  // 6. Link the dependents
  for (const depId of depIds) {
    await sql`
      INSERT INTO workforce_enrollment_dependents (enrollment_id, dependent_id, tenant_id)
      VALUES (${enrollment.id}, ${depId}, ${tenantId})
      ON CONFLICT DO NOTHING
    `;
  }

  return {
    ...enrollment,
    plan_name: pt.plan_name,
    benefit_type: pt.benefit_type,
    coverage_level: pt.coverage_level,
    dependent_ids: depIds,
  };
}

export async function approveEnrollment(
  tenantId: string,
  enrollmentId: number,
  reviewerId: number,
  notes?: string
): Promise<Enrollment | null> {
  const rows = (await sql`
    UPDATE workforce_benefit_enrollments SET
      status = 'active',
      reviewed_by = ${reviewerId},
      reviewed_at = NOW(),
      review_notes = ${notes ?? null},
      updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${enrollmentId} AND status = 'pending'
    RETURNING *
  `) as unknown as Enrollment[];
  return rows[0] ?? null;
}

export async function denyEnrollment(
  tenantId: string,
  enrollmentId: number,
  reviewerId: number,
  reason: string
): Promise<Enrollment | null> {
  const rows = (await sql`
    UPDATE workforce_benefit_enrollments SET
      status = 'denied',
      reviewed_by = ${reviewerId},
      reviewed_at = NOW(),
      review_notes = ${reason},
      updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${enrollmentId} AND status = 'pending'
    RETURNING *
  `) as unknown as Enrollment[];
  return rows[0] ?? null;
}

export async function terminateEnrollment(
  tenantId: string,
  enrollmentId: number,
  endDate?: string
): Promise<Enrollment | null> {
  const rows = (await sql`
    UPDATE workforce_benefit_enrollments SET
      status = 'terminated',
      end_date = ${endDate ?? new Date().toISOString().slice(0, 10)},
      updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${enrollmentId} AND status IN ('active', 'pending')
    RETURNING *
  `) as unknown as Enrollment[];
  return rows[0] ?? null;
}

export async function listPendingEnrollments(tenantId: string): Promise<Array<Enrollment & { employee_first_name: string; employee_last_name: string }>> {
  return (await sql`
    SELECT
      e.*,
      p.name AS plan_name, p.carrier, p.benefit_type,
      t.coverage_level,
      emp.first_name AS employee_first_name, emp.last_name AS employee_last_name
    FROM workforce_benefit_enrollments e
    JOIN workforce_benefit_plans p ON p.id = e.plan_id
    JOIN workforce_benefit_plan_tiers t ON t.id = e.tier_id
    JOIN workforce_employees emp ON emp.id = e.employee_id
    WHERE e.tenant_id = ${tenantId} AND e.status = 'pending'
    ORDER BY e.submitted_at ASC
  `) as unknown as Array<Enrollment & { employee_first_name: string; employee_last_name: string }>;
}

/**
 * Per-pay-period employee deductions for active enrollments. Used by the
 * payroll-run path (pass 3) to drive automatic deductions.
 */
export async function getActiveEnrollmentDeductions(
  tenantId: string,
  employeeId: number,
  asOf: string = new Date().toISOString().slice(0, 10)
): Promise<Array<{ benefit_type: BenefitType; plan_name: string; employee_contribution: number; pay_period: PayPeriod }>> {
  return (await sql`
    SELECT p.benefit_type, p.name AS plan_name, e.employee_contribution, e.pay_period
    FROM workforce_benefit_enrollments e
    JOIN workforce_benefit_plans p ON p.id = e.plan_id
    WHERE e.tenant_id = ${tenantId}
      AND e.employee_id = ${employeeId}
      AND e.status = 'active'
      AND e.effective_date <= ${asOf}::date
      AND (e.end_date IS NULL OR e.end_date >= ${asOf}::date)
    ORDER BY p.benefit_type
  `) as unknown as Array<{ benefit_type: BenefitType; plan_name: string; employee_contribution: number; pay_period: PayPeriod }>;
}

function minDependentsFor(coverage: CoverageLevel): number {
  switch (coverage) {
    case 'employee': return 0;
    case 'employee_spouse': return 1;
    case 'employee_children': return 1;
    case 'family': return 2;
  }
}
