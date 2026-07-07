// Helpers for ERP API routes.
//
// Every ERP route follows the same shape:
//   1. Resolve tenant context (or 401)
//   2. Verify the route's module is enabled for the tenant (or 403)
//   3. Build a tenant-scoped sql tag
//   4. Run the handler
//   5. Convert errors to JSON responses with the right status
//
// `withTenant` wraps that boilerplate so route files just describe the work.
//
//   export const POST = withTenant('ap', async (req, { ctx, tsql }) => {
//     const body = await req.json();
//     ...
//     return NextResponse.json({ id }, { status: 201 });
//   });

import { NextRequest, NextResponse } from 'next/server';
import {
  requireTenantContext,
  requireModule,
  type TenantContext,
  type TenantModule,
} from '@/lib/tenant';
import { tquery, TenantScopeError } from '@/lib/db/tenant-query';

export interface ErpHandlerContext {
  ctx: TenantContext;
  tsql: ReturnType<typeof tquery>;
}

type ErpHandler = (req: NextRequest, erp: ErpHandlerContext) => Promise<Response>;

/**
 * Wraps an ERP route handler with tenant + module gating and consistent
 * error handling. Pass `null` for `module` to skip the module check (use
 * for masters that should be available to any tenant with the platform).
 */
export function withTenant(module: TenantModule | null, handler: ErpHandler) {
  return async (req: NextRequest): Promise<Response> => {
    let ctx: TenantContext;
    try {
      ctx = await requireTenantContext();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unauthorized';
      return NextResponse.json({ error: msg }, { status: 401 });
    }

    if (module) {
      try {
        requireModule(ctx, module);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Module not enabled';
        return NextResponse.json({ error: msg }, { status: 403 });
      }
    }

    const tsql = tquery(ctx);

    try {
      return await handler(req, { ctx, tsql });
    } catch (err) {
      if (err instanceof TenantScopeError) {
        // Always log + 500 — this is a programming error, not a user error.
        console.error('[ERP] TenantScopeError:', err.message);
        return NextResponse.json(
          { error: 'Internal: query missing tenant_id filter' },
          { status: 500 }
        );
      }
      const msg = err instanceof Error ? err.message : 'Unknown error';
      console.error('[ERP] route error:', msg);
      // Validation errors come up as plain Errors with `Validation:` prefix
      // (convention used in route handlers below) so we can return 400.
      if (msg.startsWith('Validation:')) {
        return NextResponse.json({ error: msg.replace(/^Validation:\s*/, '') }, { status: 400 });
      }
      if (/duplicate|unique/i.test(msg)) {
        return NextResponse.json({ error: 'Already exists' }, { status: 409 });
      }
      return NextResponse.json({ error: msg }, { status: 500 });
    }
  };
}

/** Throw a `Validation:` error that withTenant will convert to a 400. */
export function validate(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Validation: ${message}`);
}
