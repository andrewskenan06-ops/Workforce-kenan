// Generic "sync my data to my own system" endpoint. Replaces the old
// NetSuite-only sync actions with a dataset + connector dispatch — the
// tenant picks which system (NetSuite, a webhook, etc.) on /admin/integrations
// and this route pushes to whichever one is configured.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { getSyncConnector, type SyncDataset } from '@/lib/integrations/sync-connectors';
import { findApprovedUnsyncedInRange, syncEntriesToNetSuite } from '@/lib/workforce/netsuite-sync';
import { loadEmployeeRecords, persistEmployeeSyncResults } from '@/lib/workforce/sync/employees';
import { loadPtoRecords } from '@/lib/workforce/sync/pto';

function adminGuard(role: string | undefined) {
  return role === 'owner' || role === 'admin';
}

function isYmd(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s);
}

/** Which connector (if any) is configured — drives the "Sync to {label}" button label in the UI. */
export async function GET() {
  const session = await getSession();
  if (!session || !adminGuard(session.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const ctx = await requireTenantContext();
  const connector = await getSyncConnector(ctx.tenant.id);
  return NextResponse.json({ connector: connector ? { key: connector.key, label: connector.label } : null });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || !adminGuard(session.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const ctx = await requireTenantContext();
  const body = await req.json().catch(() => ({}));
  const dataset = body.dataset as SyncDataset | undefined;

  if (dataset !== 'timesheets' && dataset !== 'employees' && dataset !== 'pto') {
    return NextResponse.json({ error: 'dataset must be one of: timesheets, employees, pto' }, { status: 400 });
  }

  const connector = await getSyncConnector(ctx.tenant.id);
  if (!connector) {
    return NextResponse.json({ error: 'No sync connector configured. Add one at /admin/integrations.' }, { status: 400 });
  }

  if (dataset === 'timesheets') {
    // NetSuite's timesheet push has its own bespoke leg-planning/idempotency
    // logic (regular/OT legs, payroll items) — keep using it directly when
    // NetSuite is the configured connector; other connectors get plain records.
    let entryIds: number[] | null = null;
    if (Array.isArray(body.entry_ids)) {
      entryIds = body.entry_ids.filter((n: unknown): n is number => Number.isFinite(n));
    } else if (typeof body.start === 'string' && typeof body.end === 'string' && isYmd(body.start) && isYmd(body.end)) {
      entryIds = await findApprovedUnsyncedInRange(ctx.tenant.id, body.start, body.end);
    }
    if (!entryIds) {
      return NextResponse.json({ error: 'entry_ids[] or start/end (YYYY-MM-DD) required' }, { status: 400 });
    }
    if (entryIds.length === 0) {
      return NextResponse.json({ connector: connector.key, ok_count: 0, fail_count: 0, skipped_count: 0 });
    }
    if (connector.key === 'netsuite') {
      const result = await syncEntriesToNetSuite(ctx.tenant.id, entryIds);
      return NextResponse.json({ connector: connector.key, ...result });
    }
    const records = entryIds.map((id) => ({ externalId: String(id), data: { entry_id: id } }));
    const results = await connector.deliver(ctx.tenant.id, 'timesheets', records);
    const ok_count = results.filter((r) => r.ok).length;
    return NextResponse.json({ connector: connector.key, outcomes: results, ok_count, fail_count: results.length - ok_count, skipped_count: 0 });
  }

  if (dataset === 'employees') {
    const employeeIds = Array.isArray(body.employee_ids) ? body.employee_ids.filter((n: unknown): n is number => Number.isFinite(n)) : undefined;
    const records = await loadEmployeeRecords(ctx.tenant.id, employeeIds);
    const results = await connector.deliver(ctx.tenant.id, 'employees', records);
    await persistEmployeeSyncResults(ctx.tenant.id, results);
    const ok_count = results.filter((r) => r.ok).length;
    return NextResponse.json({ connector: connector.key, outcomes: results, ok_count, fail_count: results.length - ok_count });
  }

  // pto
  const employeeIds = Array.isArray(body.employee_ids) ? body.employee_ids.filter((n: unknown): n is number => Number.isFinite(n)) : undefined;
  const records = await loadPtoRecords(ctx.tenant.id, employeeIds);
  const results = await connector.deliver(ctx.tenant.id, 'pto', records);
  const ok_count = results.filter((r) => r.ok).length;
  return NextResponse.json({ connector: connector.key, outcomes: results, ok_count, fail_count: results.length - ok_count });
}
