// Common contract every "sync my data to my own system" connector implements.
// A connector is resolved per-tenant from whichever integration they've
// configured on /admin/integrations (NetSuite, a generic webhook, etc.) —
// the workforce app never hardcodes a single downstream provider.

export type SyncDataset = 'timesheets' | 'employees' | 'pto';

export interface SyncRecord {
  /** Stable id workforce-side (e.g. timesheet entry id, employee id) — used for idempotency/dedup on the receiving end. */
  externalId: string;
  data: Record<string, unknown>;
}

export interface SyncResult {
  externalId: string;
  ok: boolean;
  providerId?: string;
  error?: string;
}

export interface SyncConnector {
  /** integration_key this connector implements, e.g. 'netsuite' | 'outbound_webhook' */
  key: string;
  label: string;
  deliver(tenantId: string, dataset: SyncDataset, records: SyncRecord[]): Promise<SyncResult[]>;
}
