// Edge-compatible session parsing for middleware
// Does NOT use Node.js crypto — uses Web Crypto API instead

export type Role = 'owner' | 'admin' | 'billing' | 'operations' | 'employee';
export type Module = 'command' | 'cfo' | 'coo' | 'cmo' | 'ai' | 'admin' | 'andco' | 'salestax';

export const roleModules: Record<Role, Module[]> = {
  owner:      ['command', 'cfo', 'coo', 'cmo', 'ai', 'admin', 'salestax'],
  admin:      ['command', 'admin', 'salestax'],
  billing:    ['command'],
  operations: ['command'],
  employee:   [],  // Employee portal has its own layout, no sidebar modules
};

export const roleRoutes: Record<Role, string[]> = {
  owner: ['/command-center', '/cfo', '/coo', '/cmo', '/ai', '/admin', '/andco', '/api'],
  admin: [
    '/command-center', '/admin', '/andco',
    '/api/metrics/command-center', '/api/po-verification', '/api/reconciliation',
    '/api/subcontractor', '/api/admin', '/api/auth', '/api/agent/email',
    '/api/agent/dispatch', '/api/sync', '/api/logistics', '/api/customer',
    '/api/ap-management', '/api/ach', '/api/agent/email-bills', '/api/agent/autopilot',
    '/api/email', '/api/andco',
  ],
  billing: [
    '/command-center',
    '/api/auth', '/api/po-verification', '/api/reconciliation', '/api/ap-management',
    '/api/ach', '/api/agent/email', '/api/agent/email-bills', '/api/agent/autopilot',
    '/api/sync', '/api/metrics/command-center', '/api/subcontractor',
    '/api/email', '/api/sync/email', '/api/netsuite',
  ],
  operations: [
    '/command-center',
    '/api/auth', '/api/agent/email', '/api/agent/dispatch', '/api/logistics',
    '/api/customer', '/api/sync', '/api/metrics/command-center',
    '/api/email', '/api/sync/email',
  ],
  employee: [
    '/employee',
    '/api/auth',
    // Employee portal uses many /api/workforce/* endpoints (schedules,
    // briefings, time-off, payroll, branding, daily-approvals, etc.).
    // Each handler enforces its own employee-vs-admin scope, so it's safe
    // to allow the whole prefix at the middleware level. Without this,
    // middleware redirects API calls to /employee, the browser follows
    // the redirect, fetch gets HTML back, and JSON.parse fails on mobile.
    '/api/workforce',
  ],
};

// Which command-center sub-pages each role can access (null = all)
export const roleCommandPages: Record<Role, string[] | null> = {
  owner: null,
  admin: null,
  employee: [],
  billing: [
    '/command-center',
    '/command-center/po-verification', '/command-center/reconciliation',
    '/command-center/landed-cost', '/command-center/bank-reconciliation',
    '/command-center/pos-to-bill', '/command-center/open-bills', '/command-center/create-bill', '/command-center/ap-status',
    '/command-center/ach-export', '/command-center/subcontractor',
    '/command-center/email', '/command-center/email-todo', '/command-center/ap',
    '/command-center/data-dictionary',
  ],
  operations: [
    '/command-center',
    '/command-center/cases', '/command-center/email', '/command-center/email-todo',
    '/command-center/data-dictionary',
  ],
};

export const roleHome: Record<Role, string> = {
  owner: '/cfo',
  admin: '/command-center',
  billing: '/command-center',
  operations: '/command-center',
  employee: '/employee',
};

export const COOKIE_NAME = 'cao_session';
export const EMPLOYEE_COOKIE_NAME = 'cao_employee_session';

const SECRET = process.env.SESSION_SECRET || 'cao-default-secret-change-me';

function hexFromBuffer(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function signPayload(payload: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return `${payload}.${hexFromBuffer(sig)}`;
}

export interface Session {
  username: string;
  role: Role;
  displayName: string;
  /** Active tenant ID. Optional — when absent, tenant context resolves to the user's default membership. */
  tenantId?: string;
  /** Linked workforce_employees.id — only set in employee sessions (PIN login). */
  employeeId?: number;
}

export async function parseSessionToken(token: string): Promise<Session | null> {
  const lastDot = token.lastIndexOf('.');
  if (lastDot === -1) return null;
  const payload = token.substring(0, lastDot);
  const expected = await signPayload(payload);
  if (token !== expected) return null;
  try {
    return JSON.parse(atob(payload));
  } catch {
    return null;
  }
}
