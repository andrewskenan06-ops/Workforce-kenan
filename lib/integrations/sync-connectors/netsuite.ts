// NetSuite implementation of SyncConnector. Wraps the existing timesheet
// leg-planning/push logic in lib/workforce/netsuite-sync.ts unchanged —
// only the credential source changes: tenant-scoped creds from
// tenant_integrations, falling back to the shared env-var config so
// existing single-tenant deployments keep working.

import { getTenantSecret } from '@/lib/tenant-secrets';
import { netsuitePost, netsuitePostAs, type NetSuiteConnectionConfig } from '@/lib/po-verification/netsuite-client';
import { syncEntriesToNetSuite } from '@/lib/workforce/netsuite-sync';
import type { SyncConnector, SyncDataset, SyncRecord, SyncResult } from './types';

async function resolvePoster(tenantId: string): Promise<(body: Record<string, unknown>) => Promise<unknown>> {
  const creds = await getTenantSecret(tenantId, 'netsuite', { calledFrom: 'sync-connectors/netsuite' });
  if (!creds || !creds.restlet_url || !creds.consumer_key) return netsuitePost;

  const config: NetSuiteConnectionConfig = {
    restletUrl: String(creds.restlet_url),
    accountId: String(creds.account_id ?? ''),
    consumerKey: String(creds.consumer_key),
    consumerSecret: String(creds.consumer_secret),
    tokenId: String(creds.token_id),
    tokenSecret: String(creds.token_secret),
  };
  return (body) => netsuitePostAs(config, body);
}

export const netsuiteConnector: SyncConnector = {
  key: 'netsuite',
  label: 'NetSuite',
  async deliver(tenantId: string, dataset: SyncDataset, records: SyncRecord[]): Promise<SyncResult[]> {
    if (dataset !== 'timesheets') {
      return records.map((r) => ({ externalId: r.externalId, ok: false, error: `NetSuite sync for "${dataset}" isn't supported yet — only timesheets/payroll push to NetSuite today.` }));
    }
    const poster = await resolvePoster(tenantId);
    const entryIds = records.map((r) => Number(r.externalId));
    const { outcomes } = await syncEntriesToNetSuite(tenantId, entryIds, poster);
    return outcomes.map((o) => ({
      externalId: String(o.entry_id),
      ok: o.ok,
      providerId: o.ns_time_id,
      error: o.error,
    }));
  },
};
