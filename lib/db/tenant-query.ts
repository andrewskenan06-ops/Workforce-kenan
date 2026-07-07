// Tenant-scoped query wrapper.
//
// Background: lib/db/index.ts exports a raw `sql` template tag from Neon.
// It does NOT auto-inject tenant_id — that's the caller's job. Forgetting a
// `WHERE tenant_id = ...` filter on a multi-tenant table would silently leak
// data across tenants. This wrapper makes the omission loud at runtime.
//
// Usage (in any API route or server action):
//
//   import { tquery } from '@/lib/db/tenant-query';
//   import { requireTenantContext } from '@/lib/tenant';
//
//   const ctx = await requireTenantContext();
//   const tsql = tquery(ctx);
//
//   const rows = await tsql<PORow>`
//     SELECT * FROM purchase_orders
//     WHERE tenant_id = ${ctx.tenant.id} AND id = ${id}
//   `;
//
// What it does:
//   - Concatenates the template strings (NOT the values) and verifies that
//     the resulting SQL text contains the literal `tenant_id`. If not, throws.
//   - Forwards the original tagged template to neon's sql so parameterization
//     and types are unchanged.
//
// What it does NOT do:
//   - It does not validate that the bound value actually equals ctx.tenant.id.
//     A misuse like `WHERE tenant_id = ${otherCtx.tenant.id}` will pass.
//     We rely on code review for that — the helper just catches the common
//     "I forgot the WHERE clause" mistake.
//   - It does not scope writes (INSERT/UPDATE/DELETE) automatically. INSERTs
//     must include `tenant_id` in the column list; UPDATEs/DELETEs must
//     include `tenant_id =` in the WHERE clause. Both will be detected by the
//     same regex.
//   - It does not handle queries that join only tenant-agnostic tables
//     (e.g., gl_accounts JOIN gl_accounts) — those are rare; opt out with
//     the raw `sql` tag and a `// SAFETY:` comment.

import { sql } from '@/lib/db';
import type { TenantContext } from '@/lib/tenant';

// Tables that are NOT tenant-scoped — calls touching only these may use
// `sql` directly. The list is small on purpose; if it grows, the design is
// wrong.
const TENANT_AGNOSTIC_TABLES = new Set([
  'tenants',
  'tenant_users',
  'tenant_modules',
  'users',
  '_migrations',
]);

export class TenantScopeError extends Error {
  constructor(public readonly query: string) {
    super(
      `tquery: query is missing a tenant_id filter. ` +
        `Multi-tenant tables MUST be filtered by tenant_id. ` +
        `If you really need to query across tenants (super-admin only), use the raw \`sql\` tag with a // SAFETY: comment. ` +
        `Query: ${query.slice(0, 400)}${query.length > 400 ? '…' : ''}`
    );
  }
}

/**
 * Build a tenant-scoped sql tag bound to the given context. The returned
 * function behaves like neon's `sql` tag but throws TenantScopeError if the
 * query text does not reference tenant_id.
 */
export function tquery(_ctx: TenantContext) {
  return function tsql<T = Record<string, unknown>>(
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<T[]> {
    // Concatenate template chunks (without values) to get the literal SQL.
    // Values are still bound through neon's parameterization below.
    const queryText = strings.join('?');

    if (!queryReferencesTenantId(queryText)) {
      throw new TenantScopeError(queryText);
    }

    // Forward to neon's sql tag unchanged so parameter binding works.
    // The cast is necessary because neon's tag returns `unknown` typing.
    return (sql as unknown as (
      s: TemplateStringsArray,
      ...v: unknown[]
    ) => Promise<T[]>)(strings, ...values);
  };
}

/**
 * Returns true if the query references tenant_id, OR if every table it
 * mentions is in the TENANT_AGNOSTIC_TABLES allowlist (in which case scoping
 * is unnecessary).
 */
export function queryReferencesTenantId(queryText: string): boolean {
  // Strip line comments and string literals so we don't false-match on those.
  const stripped = queryText
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'[^']*'/g, "''");

  if (/\btenant_id\b/i.test(stripped)) return true;

  // No tenant_id reference — only OK if every referenced table is agnostic.
  const tableNames = extractTableNames(stripped);
  if (tableNames.length === 0) return false;
  return tableNames.every((t) => TENANT_AGNOSTIC_TABLES.has(t));
}

/**
 * Best-effort extraction of table names from a SQL string. Looks for FROM,
 * JOIN, INTO, UPDATE clauses. Good enough to gate the helper; not a parser.
 */
function extractTableNames(sqlText: string): string[] {
  const re = /\b(?:FROM|JOIN|INTO|UPDATE)\s+([a-zA-Z_][a-zA-Z0-9_]*)/gi;
  const names: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(sqlText)) !== null) {
    names.push(m[1].toLowerCase());
  }
  return names;
}
