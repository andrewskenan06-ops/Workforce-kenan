// Workforce configuration — CRUD for all setup entities.
// Departments, positions, shift templates, holidays, OT rules,
// break rules, accrual policies, earning types, deduction types.

import { sql } from '@/lib/db';

// ── Departments ─────────────────────────────────────────────────────

export interface Department {
  id: number;
  tenant_id: string;
  code: string;
  name: string;
  description: string | null;
  parent_id: number | null;
  manager_id: number | null;
  is_active: boolean;
  employee_count?: number;
}

export async function listDepartments(tenantId: string): Promise<Department[]> {
  return (await sql`
    SELECT d.*, (SELECT COUNT(*)::int FROM workforce_employees e WHERE e.department_id = d.id AND e.tenant_id = d.tenant_id AND e.employment_status = 'active') AS employee_count
    FROM workforce_departments d WHERE d.tenant_id = ${tenantId} ORDER BY d.name
  `) as unknown as Department[];
}

export async function createDepartment(tenantId: string, input: { code: string; name: string; description?: string; parent_id?: number }): Promise<Department> {
  const rows = (await sql`
    INSERT INTO workforce_departments (tenant_id, code, name, description, parent_id)
    VALUES (${tenantId}, ${input.code}, ${input.name}, ${input.description ?? null}, ${input.parent_id ?? null})
    RETURNING *
  `) as unknown as Department[];
  return rows[0];
}

export async function updateDepartment(tenantId: string, id: number, input: Partial<{ name: string; description: string; parent_id: number; manager_id: number; is_active: boolean }>): Promise<Department | null> {
  const current = (await sql`SELECT * FROM workforce_departments WHERE tenant_id = ${tenantId} AND id = ${id}`) as unknown as Department[];
  if (!current[0]) return null;
  const c = current[0];
  const rows = (await sql`
    UPDATE workforce_departments SET
      name = ${input.name ?? c.name}, description = ${input.description !== undefined ? input.description : c.description},
      parent_id = ${input.parent_id !== undefined ? input.parent_id : c.parent_id},
      manager_id = ${input.manager_id !== undefined ? input.manager_id : c.manager_id},
      is_active = ${input.is_active ?? c.is_active}, updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${id} RETURNING *
  `) as unknown as Department[];
  return rows[0] ?? null;
}

export async function deleteDepartment(tenantId: string, id: number): Promise<boolean> {
  const rows = (await sql`DELETE FROM workforce_departments WHERE tenant_id = ${tenantId} AND id = ${id} RETURNING id`) as any[];
  return rows.length > 0;
}

// ── Positions ───────────────────────────────────────────────────────

export interface Position {
  id: number;
  tenant_id: string;
  code: string;
  title: string;
  description: string | null;
  department_id: number | null;
  pay_type: string;
  default_pay_rate: number | null;
  is_active: boolean;
  department_name?: string;
}

export async function listPositions(tenantId: string): Promise<Position[]> {
  return (await sql`
    SELECT p.*, d.name AS department_name FROM workforce_positions p
    LEFT JOIN workforce_departments d ON d.id = p.department_id AND d.tenant_id = p.tenant_id
    WHERE p.tenant_id = ${tenantId} ORDER BY p.title
  `) as unknown as Position[];
}

export async function createPosition(tenantId: string, input: { code: string; title: string; description?: string; department_id?: number; pay_type?: string; default_pay_rate?: number }): Promise<Position> {
  const rows = (await sql`
    INSERT INTO workforce_positions (tenant_id, code, title, description, department_id, pay_type, default_pay_rate)
    VALUES (${tenantId}, ${input.code}, ${input.title}, ${input.description ?? null}, ${input.department_id ?? null}, ${input.pay_type ?? 'hourly'}, ${input.default_pay_rate ?? null})
    RETURNING *
  `) as unknown as Position[];
  return rows[0];
}

export async function updatePosition(tenantId: string, id: number, input: Partial<{ title: string; description: string; department_id: number; pay_type: string; default_pay_rate: number; is_active: boolean }>): Promise<Position | null> {
  const current = (await sql`SELECT * FROM workforce_positions WHERE tenant_id = ${tenantId} AND id = ${id}`) as unknown as Position[];
  if (!current[0]) return null;
  const c = current[0];
  const rows = (await sql`
    UPDATE workforce_positions SET
      title = ${input.title ?? c.title}, description = ${input.description !== undefined ? input.description : c.description},
      department_id = ${input.department_id !== undefined ? input.department_id : c.department_id},
      pay_type = ${input.pay_type ?? c.pay_type}, default_pay_rate = ${input.default_pay_rate !== undefined ? input.default_pay_rate : c.default_pay_rate},
      is_active = ${input.is_active ?? c.is_active}, updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${id} RETURNING *
  `) as unknown as Position[];
  return rows[0] ?? null;
}

// ── Shift Templates ─────────────────────────────────────────────────

export interface ShiftTemplate {
  id: number;
  tenant_id: string;
  name: string;
  code: string;
  start_time: string;
  end_time: string;
  break_minutes: number;
  shift_type: string;
  color: string | null;
  department_id: number | null;
  location_id: number | null;
  differential_rate: number | null;
  differential_type: string | null;
  is_active: boolean;
}

export async function listShiftTemplatesConfig(tenantId: string): Promise<ShiftTemplate[]> {
  return (await sql`
    SELECT * FROM workforce_shift_templates WHERE tenant_id = ${tenantId} ORDER BY start_time
  `) as unknown as ShiftTemplate[];
}

export async function createShiftTemplate(tenantId: string, input: {
  name: string; code: string; start_time: string; end_time: string; break_minutes?: number;
  shift_type?: string; color?: string; department_id?: number; location_id?: number;
  differential_rate?: number; differential_type?: string;
}): Promise<ShiftTemplate> {
  const rows = (await sql`
    INSERT INTO workforce_shift_templates (tenant_id, name, code, start_time, end_time, break_minutes, shift_type, color, department_id, location_id, differential_rate, differential_type)
    VALUES (${tenantId}, ${input.name}, ${input.code}, ${input.start_time}, ${input.end_time}, ${input.break_minutes ?? 30},
      ${input.shift_type ?? 'regular'}, ${input.color ?? '#3B82F6'}, ${input.department_id ?? null}, ${input.location_id ?? null},
      ${input.differential_rate ?? null}, ${input.differential_type ?? null})
    RETURNING *
  `) as unknown as ShiftTemplate[];
  return rows[0];
}

export async function updateShiftTemplate(tenantId: string, id: number, input: Partial<ShiftTemplate>): Promise<ShiftTemplate | null> {
  const current = (await sql`SELECT * FROM workforce_shift_templates WHERE tenant_id = ${tenantId} AND id = ${id}`) as unknown as ShiftTemplate[];
  if (!current[0]) return null;
  const c = current[0];
  const rows = (await sql`
    UPDATE workforce_shift_templates SET
      name = ${input.name ?? c.name}, start_time = ${input.start_time ?? c.start_time}, end_time = ${input.end_time ?? c.end_time},
      break_minutes = ${input.break_minutes ?? c.break_minutes}, shift_type = ${input.shift_type ?? c.shift_type},
      color = ${input.color ?? c.color}, department_id = ${input.department_id !== undefined ? input.department_id : c.department_id},
      is_active = ${input.is_active ?? c.is_active}
    WHERE tenant_id = ${tenantId} AND id = ${id} RETURNING *
  `) as unknown as ShiftTemplate[];
  return rows[0] ?? null;
}

// ── Holidays ────────────────────────────────────────────────────────

export interface Holiday {
  id: number;
  tenant_id: string;
  name: string;
  holiday_date: string;
  holiday_type: string;
  pay_multiplier: number;
  is_paid_day_off: boolean;
  applies_to_all: boolean;
  recurring_annually: boolean;
}

export async function listHolidays(tenantId: string, year?: number): Promise<Holiday[]> {
  if (year) {
    return (await sql`
      SELECT * FROM workforce_holidays WHERE tenant_id = ${tenantId} AND EXTRACT(YEAR FROM holiday_date) = ${year} ORDER BY holiday_date
    `) as unknown as Holiday[];
  }
  return (await sql`SELECT * FROM workforce_holidays WHERE tenant_id = ${tenantId} ORDER BY holiday_date DESC LIMIT 50`) as unknown as Holiday[];
}

export async function createHoliday(tenantId: string, input: {
  name: string; holiday_date: string; holiday_type?: string; pay_multiplier?: number;
  is_paid_day_off?: boolean; applies_to_all?: boolean; recurring_annually?: boolean;
}): Promise<Holiday> {
  const rows = (await sql`
    INSERT INTO workforce_holidays (tenant_id, name, holiday_date, holiday_type, pay_multiplier, is_paid_day_off, applies_to_all, recurring_annually)
    VALUES (${tenantId}, ${input.name}, ${input.holiday_date}, ${input.holiday_type ?? 'company'}, ${input.pay_multiplier ?? 1.5},
      ${input.is_paid_day_off ?? true}, ${input.applies_to_all ?? true}, ${input.recurring_annually ?? false})
    RETURNING *
  `) as unknown as Holiday[];
  return rows[0];
}

export async function deleteHoliday(tenantId: string, id: number): Promise<boolean> {
  const rows = (await sql`DELETE FROM workforce_holidays WHERE tenant_id = ${tenantId} AND id = ${id} RETURNING id`) as any[];
  return rows.length > 0;
}

// ── Overtime Rules ──────────────────────────────────────────────────

export interface OvertimeRule {
  id: number;
  tenant_id: string;
  name: string;
  state: string | null;
  weekly_ot_threshold: number;
  weekly_ot_multiplier: number;
  daily_ot_enabled: boolean;
  daily_ot_threshold: number | null;
  daily_ot_multiplier: number | null;
  daily_dt_enabled: boolean;
  daily_dt_threshold: number | null;
  seventh_day_enabled: boolean;
  holiday_multiplier: number | null;
  is_default: boolean;
}

export async function listOvertimeRules(tenantId: string): Promise<OvertimeRule[]> {
  return (await sql`SELECT * FROM workforce_overtime_rules WHERE tenant_id = ${tenantId} ORDER BY is_default DESC, name`) as unknown as OvertimeRule[];
}

export async function createOvertimeRule(tenantId: string, input: Partial<OvertimeRule> & { name: string }): Promise<OvertimeRule> {
  const rows = (await sql`
    INSERT INTO workforce_overtime_rules (tenant_id, name, state, weekly_ot_threshold, weekly_ot_multiplier,
      daily_ot_enabled, daily_ot_threshold, daily_ot_multiplier, daily_dt_enabled, daily_dt_threshold,
      seventh_day_enabled, holiday_multiplier, is_default)
    VALUES (${tenantId}, ${input.name}, ${input.state ?? null}, ${input.weekly_ot_threshold ?? 40}, ${input.weekly_ot_multiplier ?? 1.5},
      ${input.daily_ot_enabled ?? false}, ${input.daily_ot_threshold ?? 8}, ${input.daily_ot_multiplier ?? 1.5},
      ${input.daily_dt_enabled ?? false}, ${input.daily_dt_threshold ?? 12},
      ${input.seventh_day_enabled ?? false}, ${input.holiday_multiplier ?? 1.5}, ${input.is_default ?? false})
    RETURNING *
  `) as unknown as OvertimeRule[];
  return rows[0];
}

// ── Break Rules ─────────────────────────────────────────────────────

export interface BreakRule {
  id: number;
  tenant_id: string;
  name: string;
  state: string | null;
  location_id: number | null;
  meal_break_required: boolean;
  meal_break_after_hours: number;
  meal_break_duration_min: number;
  meal_break_paid: boolean;
  rest_break_required: boolean;
  rest_break_every_hours: number | null;
  rest_break_duration_min: number | null;
  rest_break_paid: boolean;
  auto_deduct_break: boolean;
  is_default: boolean;
}

export async function listBreakRules(tenantId: string): Promise<BreakRule[]> {
  return (await sql`SELECT * FROM workforce_break_rules WHERE tenant_id = ${tenantId} ORDER BY is_default DESC, name`) as unknown as BreakRule[];
}

export async function createBreakRule(tenantId: string, input: Partial<BreakRule> & { name: string }): Promise<BreakRule> {
  const rows = (await sql`
    INSERT INTO workforce_break_rules (tenant_id, name, state, meal_break_required, meal_break_after_hours,
      meal_break_duration_min, meal_break_paid, rest_break_required, rest_break_every_hours,
      rest_break_duration_min, rest_break_paid, auto_deduct_break, is_default)
    VALUES (${tenantId}, ${input.name}, ${input.state ?? null}, ${input.meal_break_required ?? true},
      ${input.meal_break_after_hours ?? 5}, ${input.meal_break_duration_min ?? 30}, ${input.meal_break_paid ?? false},
      ${input.rest_break_required ?? false}, ${input.rest_break_every_hours ?? 4},
      ${input.rest_break_duration_min ?? 10}, ${input.rest_break_paid ?? true},
      ${input.auto_deduct_break ?? false}, ${input.is_default ?? false})
    RETURNING *
  `) as unknown as BreakRule[];
  return rows[0];
}

// ── Accrual Policies ────────────────────────────────────────────────

export interface AccrualPolicy {
  id: number;
  tenant_id: string;
  name: string;
  accrual_type: string;
  accrual_frequency: string;
  accrual_rate: number;
  waiting_period_days: number;
  max_balance: number | null;
  max_carryover: number | null;
  payout_on_termination: boolean;
  applies_to_all: boolean;
  is_active: boolean;
}

export async function listAccrualPolicies(tenantId: string): Promise<AccrualPolicy[]> {
  return (await sql`SELECT * FROM workforce_accrual_policies WHERE tenant_id = ${tenantId} ORDER BY accrual_type, name`) as unknown as AccrualPolicy[];
}

export async function createAccrualPolicy(tenantId: string, input: Partial<AccrualPolicy> & { name: string; accrual_type: string; accrual_rate: number }): Promise<AccrualPolicy> {
  const rows = (await sql`
    INSERT INTO workforce_accrual_policies (tenant_id, name, accrual_type, accrual_frequency, accrual_rate,
      waiting_period_days, max_balance, max_carryover, payout_on_termination, applies_to_all)
    VALUES (${tenantId}, ${input.name}, ${input.accrual_type}, ${input.accrual_frequency ?? 'per_pay_period'},
      ${input.accrual_rate}, ${input.waiting_period_days ?? 0}, ${input.max_balance ?? null},
      ${input.max_carryover ?? null}, ${input.payout_on_termination ?? false}, ${input.applies_to_all ?? true})
    RETURNING *
  `) as unknown as AccrualPolicy[];
  return rows[0];
}

// ── Earning Types ───────────────────────────────────────────────────

export interface EarningType {
  id: number;
  tenant_id: string;
  code: string;
  name: string;
  category: string;
  multiplier: number;
  is_taxable: boolean;
  is_active: boolean;
}

export async function listEarningTypes(tenantId: string): Promise<EarningType[]> {
  return (await sql`SELECT * FROM workforce_earning_types WHERE tenant_id = ${tenantId} ORDER BY display_order`) as unknown as EarningType[];
}

export async function createEarningType(tenantId: string, input: { code: string; name: string; category?: string; multiplier?: number; is_taxable?: boolean }): Promise<EarningType> {
  const rows = (await sql`
    INSERT INTO workforce_earning_types (tenant_id, code, name, category, multiplier, is_taxable)
    VALUES (${tenantId}, ${input.code}, ${input.name}, ${input.category ?? 'regular'}, ${input.multiplier ?? 1.0}, ${input.is_taxable ?? true})
    RETURNING *
  `) as unknown as EarningType[];
  return rows[0];
}

// ── Deduction Types ─────────────────────────────────────────────────

export interface DeductionType {
  id: number;
  tenant_id: string;
  code: string;
  name: string;
  category: string;
  tax_treatment: string;
  calculation_type: string;
  default_amount: number | null;
  default_percent: number | null;
  annual_limit: number | null;
  employer_match: boolean;
  is_active: boolean;
}

export async function listDeductionTypes(tenantId: string): Promise<DeductionType[]> {
  return (await sql`SELECT * FROM workforce_deduction_types WHERE tenant_id = ${tenantId} ORDER BY display_order`) as unknown as DeductionType[];
}

export async function createDeductionType(tenantId: string, input: {
  code: string; name: string; category?: string; tax_treatment?: string; calculation_type?: string;
  default_amount?: number; default_percent?: number; annual_limit?: number; employer_match?: boolean;
}): Promise<DeductionType> {
  const rows = (await sql`
    INSERT INTO workforce_deduction_types (tenant_id, code, name, category, tax_treatment, calculation_type,
      default_amount, default_percent, annual_limit, employer_match)
    VALUES (${tenantId}, ${input.code}, ${input.name}, ${input.category ?? 'benefit'}, ${input.tax_treatment ?? 'pre_tax'},
      ${input.calculation_type ?? 'fixed'}, ${input.default_amount ?? null}, ${input.default_percent ?? null},
      ${input.annual_limit ?? null}, ${input.employer_match ?? false})
    RETURNING *
  `) as unknown as DeductionType[];
  return rows[0];
}
