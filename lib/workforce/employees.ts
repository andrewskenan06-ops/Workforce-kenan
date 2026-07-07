import { sql } from '@/lib/db';

// Self-heal for migration 057 (default_start_time/default_end_time columns).
// Cached so we only run the ALTER once per warm Lambda. Idempotent — safe
// if the columns already exist or the proper migration has run.
let _ensureDefaultShiftCols: Promise<void> | null = null;
function ensureDefaultShiftCols(): Promise<void> {
  if (!_ensureDefaultShiftCols) {
    _ensureDefaultShiftCols = (async () => {
      try {
        await sql`ALTER TABLE workforce_employees ADD COLUMN IF NOT EXISTS default_start_time TIME`;
        await sql`ALTER TABLE workforce_employees ADD COLUMN IF NOT EXISTS default_end_time TIME`;
        // Backfill termination_date for already-inactive employees that
        // pre-date the auto-stamp logic. Uses updated_at as the best
        // available proxy for "when they went inactive".
        await sql`
          UPDATE workforce_employees
          SET termination_date = COALESCE(updated_at::date, CURRENT_DATE)
          WHERE employment_status = 'terminated'
            AND termination_date IS NULL
        `;
      } catch {
        // Swallow — worst case the caller's INSERT/UPDATE will surface a
        // clearer error. Don't poison the cache so we retry next call.
        _ensureDefaultShiftCols = null;
      }
    })();
  }
  return _ensureDefaultShiftCols;
}

// ── Types ───────────────────────────────────────────────────────────

export interface WorkforceEmployee {
  id: number;
  tenant_id: string;
  employee_number: string;
  user_id: number | null;
  first_name: string;
  last_name: string;
  preferred_name: string | null;
  email: string | null;
  phone: string | null;
  department_id: number | null;
  position_id: number | null;
  manager_id: number | null;
  department_name?: string | null;
  hire_date: string;
  termination_date: string | null;
  employment_type: string;
  employment_status: string;
  pay_type: string;
  pay_rate: number | null;
  primary_location_id: number | null;
  geo_fence_enabled: boolean;
  geo_fence_radius_m: number;
  allow_mobile_clock: boolean;
  default_start_time: string | null;
  default_end_time: string | null;
  photo_url: string | null;
  custom_fields: Record<string, unknown>;
  netsuite_id: string | null;
  payroll_item_regular_id: number | null;
  payroll_item_overtime_id: number | null;
  allow_multiple_positions: boolean;
  created_at: string;
  updated_at: string;
}

export interface EmployeeExtraPosition {
  id: number;
  employee_id: number;
  role_label: string | null;
  payroll_item_regular_id: number;
  payroll_item_overtime_id: number | null;
}

export interface CreateEmployeeInput {
  employee_number: string;
  first_name: string;
  last_name: string;
  preferred_name?: string;
  email?: string;
  personal_email?: string;
  phone?: string;
  alt_phone?: string;
  date_of_birth?: string;
  department_id?: number;
  position_id?: number;
  manager_id?: number;
  hire_date: string;
  employment_type?: string;
  pay_type?: string;
  pay_rate?: number;
  pay_frequency?: string;
  primary_location_id?: number;
  geo_fence_enabled?: boolean;
  geo_fence_radius_m?: number;
  allow_mobile_clock?: boolean;
  default_start_time?: string | null;
  default_end_time?: string | null;
  emergency_contact_name?: string;
  emergency_contact_phone?: string;
  emergency_contact_relation?: string;
  address_line1?: string;
  address_line2?: string;
  city?: string;
  state?: string;
  postal_code?: string;
  photo_url?: string;
  notes?: string;
  custom_fields?: Record<string, unknown>;
  netsuite_id?: string | null;
  payroll_item_regular_id?: number | null;
  payroll_item_overtime_id?: number | null;
  allow_multiple_positions?: boolean;
}

// ── Queries ─────────────────────────────────────────────────────────

export async function listEmployees(
  tenantId: string,
  opts: { status?: string; departmentId?: number; limit?: number; offset?: number } = {}
): Promise<WorkforceEmployee[]> {
  const { status = 'active', departmentId, limit = 100, offset = 0 } = opts;

  if (departmentId) {
    return (await sql`
      SELECT e.*, d.name AS department_name
      FROM workforce_employees e
      LEFT JOIN workforce_departments d
        ON d.id = e.department_id AND d.tenant_id = e.tenant_id
      WHERE e.tenant_id = ${tenantId}
        AND e.employment_status = ${status}
        AND e.department_id = ${departmentId}
      ORDER BY e.last_name, e.first_name
      LIMIT ${limit} OFFSET ${offset}
    `) as unknown as WorkforceEmployee[];
  }

  return (await sql`
    SELECT e.*, d.name AS department_name
    FROM workforce_employees e
    LEFT JOIN workforce_departments d
      ON d.id = e.department_id AND d.tenant_id = e.tenant_id
    WHERE e.tenant_id = ${tenantId}
      AND e.employment_status = ${status}
    ORDER BY e.last_name, e.first_name
    LIMIT ${limit} OFFSET ${offset}
  `) as unknown as WorkforceEmployee[];
}

export async function getEmployee(tenantId: string, employeeId: number): Promise<WorkforceEmployee | null> {
  const rows = (await sql`
    SELECT * FROM workforce_employees
    WHERE tenant_id = ${tenantId} AND id = ${employeeId}
    LIMIT 1
  `) as unknown as WorkforceEmployee[];
  return rows[0] ?? null;
}

export async function getEmployeeByUserId(tenantId: string, userId: number): Promise<WorkforceEmployee | null> {
  const rows = (await sql`
    SELECT * FROM workforce_employees
    WHERE tenant_id = ${tenantId} AND user_id = ${userId}
    LIMIT 1
  `) as unknown as WorkforceEmployee[];
  return rows[0] ?? null;
}

export async function createEmployee(tenantId: string, input: CreateEmployeeInput): Promise<WorkforceEmployee> {
  await ensureDefaultShiftCols();
  const rows = (await sql`
    INSERT INTO workforce_employees (
      tenant_id, employee_number, first_name, last_name, preferred_name,
      email, personal_email, phone, alt_phone, date_of_birth,
      department_id, position_id, manager_id, hire_date,
      employment_type, pay_type, pay_rate, pay_frequency,
      primary_location_id, geo_fence_enabled, geo_fence_radius_m, allow_mobile_clock,
      default_start_time, default_end_time,
      emergency_contact_name, emergency_contact_phone, emergency_contact_relation,
      address_line1, address_line2, city, state, postal_code,
      photo_url, notes, custom_fields, netsuite_id,
      payroll_item_regular_id, payroll_item_overtime_id
    ) VALUES (
      ${tenantId}, ${input.employee_number}, ${input.first_name}, ${input.last_name}, ${input.preferred_name ?? null},
      ${input.email ?? null}, ${input.personal_email ?? null}, ${input.phone ?? null}, ${input.alt_phone ?? null}, ${input.date_of_birth ?? null},
      ${input.department_id ?? null}, ${input.position_id ?? null}, ${input.manager_id ?? null}, ${input.hire_date},
      ${input.employment_type ?? 'full_time'}, ${input.pay_type ?? 'hourly'}, ${input.pay_rate ?? null}, ${input.pay_frequency ?? 'biweekly'},
      ${input.primary_location_id ?? null}, ${input.geo_fence_enabled ?? false}, ${input.geo_fence_radius_m ?? 200}, ${input.allow_mobile_clock ?? true},
      ${input.default_start_time ?? null}, ${input.default_end_time ?? null},
      ${input.emergency_contact_name ?? null}, ${input.emergency_contact_phone ?? null}, ${input.emergency_contact_relation ?? null},
      ${input.address_line1 ?? null}, ${input.address_line2 ?? null}, ${input.city ?? null}, ${input.state ?? null}, ${input.postal_code ?? null},
      ${input.photo_url ?? null}, ${input.notes ?? null}, ${JSON.stringify(input.custom_fields ?? {})}, ${input.netsuite_id ?? null},
      ${input.payroll_item_regular_id ?? null}, ${input.payroll_item_overtime_id ?? null}
    ) RETURNING *
  `) as unknown as WorkforceEmployee[];
  return rows[0];
}

export async function updateEmployee(
  tenantId: string,
  employeeId: number,
  updates: Partial<CreateEmployeeInput> & { employment_status?: string; user_id?: number }
): Promise<WorkforceEmployee | null> {
  // Build SET clause dynamically for provided fields only
  await ensureDefaultShiftCols();
  const current = await getEmployee(tenantId, employeeId);
  if (!current) return null;

  // Auto-stamp termination_date the first time an employee flips to
  // 'terminated'. Clearing back to active wipes the stamp.
  const nextStatus = updates.employment_status ?? current.employment_status;
  let nextTerminationDate: string | null = current.termination_date;
  if (nextStatus === 'terminated' && !current.termination_date) {
    nextTerminationDate = new Date().toISOString().slice(0, 10);
  } else if (nextStatus !== 'terminated') {
    nextTerminationDate = null;
  }

  const rows = (await sql`
    UPDATE workforce_employees SET
      employee_number = ${updates.employee_number ?? current.employee_number},
      hire_date = ${updates.hire_date ?? current.hire_date},
      termination_date = ${nextTerminationDate},
      first_name = ${updates.first_name ?? current.first_name},
      last_name = ${updates.last_name ?? current.last_name},
      preferred_name = ${updates.preferred_name !== undefined ? updates.preferred_name : current.preferred_name},
      email = ${updates.email !== undefined ? updates.email : current.email},
      phone = ${updates.phone !== undefined ? updates.phone : current.phone},
      department_id = ${updates.department_id !== undefined ? updates.department_id : current.department_id},
      position_id = ${updates.position_id !== undefined ? updates.position_id : current.position_id},
      manager_id = ${updates.manager_id !== undefined ? updates.manager_id : current.manager_id},
      employment_type = ${updates.employment_type ?? current.employment_type},
      employment_status = ${updates.employment_status ?? current.employment_status},
      pay_type = ${updates.pay_type ?? current.pay_type},
      pay_rate = ${updates.pay_rate !== undefined ? updates.pay_rate : current.pay_rate},
      primary_location_id = ${updates.primary_location_id !== undefined ? updates.primary_location_id : current.primary_location_id},
      geo_fence_enabled = ${updates.geo_fence_enabled ?? current.geo_fence_enabled},
      allow_mobile_clock = ${updates.allow_mobile_clock ?? current.allow_mobile_clock},
      default_start_time = ${updates.default_start_time !== undefined ? updates.default_start_time : current.default_start_time},
      default_end_time = ${updates.default_end_time !== undefined ? updates.default_end_time : current.default_end_time},
      photo_url = ${updates.photo_url !== undefined ? updates.photo_url : current.photo_url},
      notes = ${updates.notes !== undefined ? updates.notes : (current as any).notes},
      user_id = ${updates.user_id !== undefined ? updates.user_id : current.user_id},
      custom_fields = ${JSON.stringify(updates.custom_fields ?? current.custom_fields)},
      netsuite_id = ${updates.netsuite_id !== undefined ? updates.netsuite_id : current.netsuite_id},
      payroll_item_regular_id = ${updates.payroll_item_regular_id !== undefined ? updates.payroll_item_regular_id : current.payroll_item_regular_id},
      payroll_item_overtime_id = ${updates.payroll_item_overtime_id !== undefined ? updates.payroll_item_overtime_id : current.payroll_item_overtime_id},
      allow_multiple_positions = ${updates.allow_multiple_positions !== undefined ? updates.allow_multiple_positions : current.allow_multiple_positions},
      updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${employeeId}
    RETURNING *
  `) as unknown as WorkforceEmployee[];
  return rows[0] ?? null;
}

export async function linkEmployeeToUser(tenantId: string, employeeId: number, userId: number): Promise<void> {
  await sql`
    UPDATE workforce_employees SET user_id = ${userId}, updated_at = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${employeeId}
  `;
}

// ── Extra positions (multi-role) ────────────────────────────────────

export interface PositionChoice {
  payroll_item_regular_id: number;
  payroll_item_overtime_id: number | null;
  name: string;
  is_primary: boolean;
}

// Resolve every position an employee can clock in under: their primary
// (workforce_employees.payroll_item_regular_id, named via netsuite_payroll_items)
// plus any extras from workforce_employee_positions. Returns [] when the
// employee has no primary AND no extras OR allow_multiple_positions = false.
export async function listClockInPositions(
  tenantId: string,
  employeeId: number,
): Promise<PositionChoice[]> {
  const empRows = (await sql`
    SELECT e.allow_multiple_positions,
           e.payroll_item_regular_id  AS primary_reg,
           e.payroll_item_overtime_id AS primary_ot,
           p.name                     AS primary_name
    FROM workforce_employees e
    LEFT JOIN netsuite_payroll_items p
      ON p.internal_id = e.payroll_item_regular_id
    WHERE e.tenant_id = ${tenantId} AND e.id = ${employeeId}
    LIMIT 1
  `) as Array<{
    allow_multiple_positions: boolean;
    primary_reg: number | null;
    primary_ot: number | null;
    primary_name: string | null;
  }>;
  const emp = empRows[0];
  if (!emp || !emp.allow_multiple_positions) return [];

  const extras = (await sql`
    SELECT ep.payroll_item_regular_id, ep.payroll_item_overtime_id, ep.role_label, p.name AS item_name
    FROM workforce_employee_positions ep
    JOIN netsuite_payroll_items p ON p.internal_id = ep.payroll_item_regular_id
    WHERE ep.tenant_id = ${tenantId} AND ep.employee_id = ${employeeId}
    ORDER BY ep.id
  `) as Array<{
    payroll_item_regular_id: number;
    payroll_item_overtime_id: number | null;
    role_label: string | null;
    item_name: string;
  }>;

  const out: PositionChoice[] = [];
  if (emp.primary_reg != null) {
    out.push({
      payroll_item_regular_id: emp.primary_reg,
      payroll_item_overtime_id: emp.primary_ot,
      name: emp.primary_name ?? `Item #${emp.primary_reg}`,
      is_primary: true,
    });
  }
  for (const e of extras) {
    if (e.payroll_item_regular_id === emp.primary_reg) continue; // de-dupe primary
    out.push({
      payroll_item_regular_id: e.payroll_item_regular_id,
      payroll_item_overtime_id: e.payroll_item_overtime_id,
      name: (e.role_label && e.role_label.trim()) || e.item_name,
      is_primary: false,
    });
  }
  return out;
}

// Last position the employee used on a clock_in event, for pre-selecting
// the picker. Returns null if they've never picked one.
export async function lastUsedPositionId(
  tenantId: string,
  employeeId: number,
): Promise<number | null> {
  const rows = (await sql`
    SELECT payroll_item_regular_id
    FROM workforce_clock_events
    WHERE tenant_id = ${tenantId}
      AND employee_id = ${employeeId}
      AND event_type = 'clock_in'
      AND payroll_item_regular_id IS NOT NULL
    ORDER BY event_time DESC
    LIMIT 1
  `) as Array<{ payroll_item_regular_id: number | null }>;
  return rows[0]?.payroll_item_regular_id ?? null;
}


export async function listExtraPositions(
  tenantId: string,
  employeeId: number,
): Promise<EmployeeExtraPosition[]> {
  return (await sql`
    SELECT id, employee_id, role_label, payroll_item_regular_id, payroll_item_overtime_id
    FROM workforce_employee_positions
    WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId}
    ORDER BY id
  `) as unknown as EmployeeExtraPosition[];
}

// Replace the full extras list for an employee in a single call. The form
// sends "this is the set you want"; we wipe and re-insert. Each entry must
// have a regular payroll item; overtime is optional.
export async function replaceExtraPositions(
  tenantId: string,
  employeeId: number,
  entries: Array<{ role_label: string | null; payroll_item_regular_id: number; payroll_item_overtime_id: number | null }>,
): Promise<void> {
  // De-duplicate by regular id — the UNIQUE constraint would reject duplicates anyway.
  const seen = new Set<number>();
  const clean = entries.filter((e) => {
    if (!Number.isFinite(e.payroll_item_regular_id)) return false;
    if (seen.has(e.payroll_item_regular_id)) return false;
    seen.add(e.payroll_item_regular_id);
    return true;
  });
  await sql`
    DELETE FROM workforce_employee_positions
    WHERE tenant_id = ${tenantId} AND employee_id = ${employeeId}
  `;
  for (const e of clean) {
    await sql`
      INSERT INTO workforce_employee_positions (
        tenant_id, employee_id, role_label, payroll_item_regular_id, payroll_item_overtime_id
      ) VALUES (
        ${tenantId}, ${employeeId}, ${e.role_label}, ${e.payroll_item_regular_id}, ${e.payroll_item_overtime_id}
      )
    `;
  }
}

export async function countEmployees(tenantId: string, status = 'active'): Promise<number> {
  const rows = (await sql`
    SELECT COUNT(*)::int AS n FROM workforce_employees
    WHERE tenant_id = ${tenantId} AND employment_status = ${status}
  `) as Array<{ n: number }>;
  return rows[0].n;
}
