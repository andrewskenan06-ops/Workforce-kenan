// Push approved daily timesheet entries to NetSuite as Time Bills via the
// CAO RESTlet (create_time_entry / create_time_entries). Idempotent: the NS
// side upserts by external_id, so safe to retry and safe to re-push after
// admin edits.
//
// Each workforce timesheet row produces up to TWO NS Time Bills so NS payroll
// can compute overtime premium correctly:
//   - "workforce:<id>:r"  → regular_hours,  payroll item = employee.payroll_item_regular_id
//   - "workforce:<id>:ot" → overtime_hours, payroll item = employee.payroll_item_overtime_id
// The OT entry only ships when overtime_hours > 0.
//
// Eligibility:
//   - admin_approved_at set
//   - workforce_employees.netsuite_id set
//   - workforce_employees.primary_location_id → locations.netsuite_id set
//   - payroll_item_regular_id set (and payroll_item_overtime_id if OT > 0)

import { sql } from '@/lib/db';
import { netsuitePost } from '@/lib/po-verification/netsuite-client';

const BULK_CHUNK = 300;

/** Function that posts a RESTlet body and returns the parsed JSON response — defaults to the shared env-var-configured client, but callers (e.g. the tenant sync-connector layer) can pass a tenant-scoped poster instead. */
type Poster = (body: Record<string, unknown>) => Promise<unknown>;

interface EligibleRow {
  id: number;
  entry_date: string;
  regular_hours: number | string;
  overtime_hours: number | string;
  ns_employee_id: string | null;
  ns_location_id: string | null;
  payroll_item_regular_id: number | null;
  payroll_item_overtime_id: number | null;
}

interface NSCreateResult {
  success: boolean;
  operation?: 'created' | 'updated';
  ns_time_id?: string;
  external_id?: string;
  error?: string;
  index?: number;
}

interface NSBulkResponse {
  success: boolean;
  total: number;
  ok_count: number;
  fail_count: number;
  results: NSCreateResult[];
}

export interface SyncOutcome {
  entry_id: number;
  ok: boolean;
  ns_time_id?: string;
  ns_time_id_overtime?: string;
  error?: string;
}

type Leg = 'regular' | 'overtime';

interface PreparedLeg {
  entry_id: number;
  leg: Leg;
  payload: Record<string, unknown>;
}

function toIsoDate(v: unknown): string {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).slice(0, 10);
}

function toNumber(v: number | string | null): number {
  if (v === null) return 0;
  if (typeof v === 'number') return v;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 0;
}

async function loadEligible(tenantId: string, entryIds: number[]): Promise<EligibleRow[]> {
  if (entryIds.length === 0) return [];
  return (await sql`
    SELECT
      e.id,
      e.entry_date::text AS entry_date,
      e.regular_hours,
      e.overtime_hours,
      emp.netsuite_id AS ns_employee_id,
      loc.netsuite_id AS ns_location_id,
      COALESCE(e.payroll_item_id, emp.payroll_item_regular_id) AS payroll_item_regular_id,
      COALESCE(e.payroll_item_overtime_id, emp.payroll_item_overtime_id) AS payroll_item_overtime_id
    FROM workforce_timesheet_entries e
    JOIN workforce_employees emp
      ON emp.id = e.employee_id AND emp.tenant_id = e.tenant_id
    LEFT JOIN locations loc
      ON loc.id = emp.primary_location_id
    WHERE e.tenant_id = ${tenantId}
      AND e.id = ANY(${entryIds as unknown as number[]})
      AND e.admin_approved_at IS NOT NULL
  `) as unknown as EligibleRow[];
}

/** Build the legs that need to ship for one workforce row. Returns either the
 *  prepared legs (1 or 2) or a precondition error (missing NS mapping etc). */
function planLegs(row: EligibleRow): PreparedLeg[] | { error: string } {
  if (!row.ns_employee_id) return { error: 'Employee has no NetSuite id mapped' };
  if (!row.ns_location_id) return { error: 'Employee primary location has no NetSuite id mapped' };

  const reg = toNumber(row.regular_hours);
  const ot  = toNumber(row.overtime_hours);
  if (reg + ot <= 0) return { error: 'Total hours must be greater than zero' };

  const legs: PreparedLeg[] = [];
  const baseDate = toIsoDate(row.entry_date);
  const baseFields = {
    employee_id: row.ns_employee_id,
    trandate: baseDate,
    location_id: row.ns_location_id,
  };

  if (reg > 0) {
    if (!row.payroll_item_regular_id) return { error: 'Employee has no Regular NS payroll item set' };
    legs.push({
      entry_id: row.id,
      leg: 'regular',
      payload: {
        ...baseFields,
        external_id: `workforce:${row.id}:r`,
        hours: reg,
        payroll_item_id: row.payroll_item_regular_id,
        memo: 'Auto-synced from workforce app (regular)',
      },
    });
  }
  if (ot > 0) {
    if (!row.payroll_item_overtime_id) return { error: 'Employee has no Overtime NS payroll item set (entry has OT hours)' };
    legs.push({
      entry_id: row.id,
      leg: 'overtime',
      payload: {
        ...baseFields,
        external_id: `workforce:${row.id}:ot`,
        hours: ot,
        payroll_item_id: row.payroll_item_overtime_id,
        memo: 'Auto-synced from workforce app (overtime)',
      },
    });
  }
  return legs;
}

/** Merge per-leg results into a single SyncOutcome + persist. */
async function persistEntryOutcome(
  tenantId: string,
  entryId: number,
  results: Array<{ leg: Leg; result: NSCreateResult | { error: string } }>,
): Promise<SyncOutcome> {
  let regId: string | null = null;
  let otId: string | null = null;
  const errors: string[] = [];

  for (const { leg, result } of results) {
    if ('success' in result && result.success && result.ns_time_id) {
      if (leg === 'regular') regId = result.ns_time_id;
      else otId = result.ns_time_id;
    } else {
      const e = ('error' in result && result.error) || 'NetSuite returned no ns_time_id';
      errors.push(`${leg}: ${e}`);
    }
  }

  const allOk = errors.length === 0;
  if (allOk) {
    await sql`
      UPDATE workforce_timesheet_entries SET
        ns_time_id          = ${regId},
        ns_time_id_overtime = ${otId},
        ns_synced_at        = NOW(),
        ns_sync_error       = NULL,
        updated_at          = NOW()
      WHERE tenant_id = ${tenantId} AND id = ${entryId}
    `;
    return { entry_id: entryId, ok: true, ns_time_id: regId ?? undefined, ns_time_id_overtime: otId ?? undefined };
  }

  // Partial / total failure. Persist whichever ids did succeed but DON'T stamp
  // ns_synced_at — that way the row re-tries on the next bulk sweep.
  await sql`
    UPDATE workforce_timesheet_entries SET
      ns_time_id          = COALESCE(${regId}, ns_time_id),
      ns_time_id_overtime = COALESCE(${otId}, ns_time_id_overtime),
      ns_sync_error       = ${errors.join(' | ')},
      updated_at          = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${entryId}
  `;
  return { entry_id: entryId, ok: false, error: errors.join(' | ') };
}

/** Persist a precondition failure (no API call made). */
async function persistPreconditionError(
  tenantId: string,
  entryId: number,
  error: string,
): Promise<SyncOutcome> {
  await sql`
    UPDATE workforce_timesheet_entries SET
      ns_sync_error = ${error},
      updated_at    = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${entryId}
  `;
  return { entry_id: entryId, ok: false, error };
}

/** Push a single approved entry. */
export async function syncEntryToNetSuite(tenantId: string, entryId: number, poster: Poster = netsuitePost): Promise<SyncOutcome> {
  const rows = await loadEligible(tenantId, [entryId]);
  if (rows.length === 0) {
    return { entry_id: entryId, ok: false, error: 'Entry not found or not admin-approved' };
  }
  const plan = planLegs(rows[0]);
  if ('error' in plan) {
    return persistPreconditionError(tenantId, entryId, plan.error);
  }

  const results: Array<{ leg: Leg; result: NSCreateResult | { error: string } }> = [];
  for (const leg of plan) {
    try {
      const res = (await poster({ action: 'create_time_entry', ...leg.payload })) as NSCreateResult;
      results.push({ leg: leg.leg, result: res });
    } catch (err) {
      results.push({ leg: leg.leg, result: { error: err instanceof Error ? err.message : String(err) } });
    }
  }
  return persistEntryOutcome(tenantId, entryId, results);
}

/** Push many entries in chunks of 300 legs per call. */
export async function syncEntriesToNetSuite(
  tenantId: string,
  entryIds: number[],
  poster: Poster = netsuitePost,
): Promise<{ outcomes: SyncOutcome[]; ok_count: number; fail_count: number; skipped_count: number }> {
  const rows = await loadEligible(tenantId, entryIds);
  const rowsById = new Map(rows.map((r) => [r.id, r]));

  const skipped: number[] = [];
  for (const id of entryIds) {
    if (!rowsById.has(id)) skipped.push(id);
  }

  // Group: precondition errors short-circuit, valid rows get queued as legs.
  const precondition: Array<{ entry_id: number; error: string }> = [];
  const allLegs: PreparedLeg[] = [];
  const legsByEntry = new Map<number, Leg[]>();
  for (const row of rows) {
    const plan = planLegs(row);
    if ('error' in plan) {
      precondition.push({ entry_id: row.id, error: plan.error });
      continue;
    }
    legsByEntry.set(row.id, plan.map((l) => l.leg));
    for (const l of plan) allLegs.push(l);
  }

  const legResults = new Map<string, NSCreateResult | { error: string }>(); // key: "entryId:leg"

  // Chunk legs (NS RESTlet bulk cap is 300 entries per call).
  for (let i = 0; i < allLegs.length; i += BULK_CHUNK) {
    const chunk = allLegs.slice(i, i + BULK_CHUNK);
    try {
      const res = (await poster({
        action: 'create_time_entries',
        entries: chunk.map((c) => c.payload),
      })) as NSBulkResponse;
      const results = Array.isArray(res?.results) ? res.results : [];
      for (let j = 0; j < chunk.length; j += 1) {
        const r = results[j] ?? { success: false, error: 'No result returned for entry' };
        legResults.set(`${chunk[j].entry_id}:${chunk[j].leg}`, r);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      for (const c of chunk) {
        legResults.set(`${c.entry_id}:${c.leg}`, { error: msg });
      }
    }
  }

  const outcomes: SyncOutcome[] = [];
  for (const { entry_id, error } of precondition) {
    outcomes.push(await persistPreconditionError(tenantId, entry_id, error));
  }
  for (const [entryId, legs] of legsByEntry.entries()) {
    const perLeg = legs.map((leg) => ({
      leg,
      result: legResults.get(`${entryId}:${leg}`) ?? { error: 'No result returned for entry' },
    }));
    outcomes.push(await persistEntryOutcome(tenantId, entryId, perLeg));
  }

  const ok_count = outcomes.filter((o) => o.ok).length;
  const fail_count = outcomes.length - ok_count;
  return { outcomes, ok_count, fail_count, skipped_count: skipped.length };
}

/** Find all admin-approved, not-yet-synced entries in a date range. */
export async function findApprovedUnsyncedInRange(
  tenantId: string,
  startIso: string,
  endIso: string,
): Promise<number[]> {
  const rows = (await sql`
    SELECT id FROM workforce_timesheet_entries
    WHERE tenant_id = ${tenantId}
      AND entry_date BETWEEN ${startIso}::date AND ${endIso}::date
      AND admin_approved_at IS NOT NULL
      AND ns_synced_at IS NULL
  `) as unknown as Array<{ id: number }>;
  return rows.map((r) => r.id);
}
