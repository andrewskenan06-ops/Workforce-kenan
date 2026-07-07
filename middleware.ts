import { NextRequest, NextResponse } from 'next/server';
import { parseSessionToken, roleRoutes, roleHome, roleCommandPages, COOKIE_NAME, EMPLOYEE_COOKIE_NAME, type Role } from '@/lib/auth-edge';

// Routes that don't require authentication
const publicPaths = ['/login', '/admin-portal/login', '/portals', '/api/auth/login', '/api/auth/logout', '/api/auth/employee-pin-login', '/api/auth/employee-logout', '/api/auth/employee-session', '/employee/login', '/employee-coming-soon', '/api/sync', '/api/cron', '/clock-terminal', '/api/workforce/terminal', '/api/workforce/briefings/', '/api/devices', '/pair', '/api/tts/polly'];

// Hostname locked to the employee portal only. Anything outside the
// employee surface is 404'd before auth runs, so the admin UI can't
// even be probed from this domain.
const EMPLOYEE_HOST = 'my.cumminls.com';

// Allowed path prefixes when serving on EMPLOYEE_HOST. Kept tight on
// purpose — admin login, /command-center, /api/sync, /api/cron, etc.
// are all blocked. Update intentionally if a new employee-only route
// is added.
const EMPLOYEE_HOST_ALLOWED_PREFIXES = [
  '/employee',
  '/employee-coming-soon',
  '/pair',
  '/clock-terminal',
  '/api/workforce',
  '/api/auth/employee-pin-login',
  '/api/auth/employee-logout',
  '/api/auth/employee-session',
  '/api/devices',
  '/api/tts/polly',
  '/manifest.webmanifest',
  '/icon',
  '/apple-icon',
  // Admin Portal: a standalone workforce-admin dashboard. Allowed on the
  // employee host so admins can use the same domain as employees do.
  // Staff session (username+password) still required by the auth middleware
  // below; cookies set under cumminls.com would carry over, but a cookie
  // pinned to the CAO host won't, in which case the admin lands on /login.
  '/admin-portal',
  '/login',
  '/portals',
  '/api/auth/login',
  '/api/auth/logout',
];

function getHostname(request: NextRequest): string {
  const raw = request.headers.get('host') || '';
  return raw.split(':')[0].toLowerCase();
}

function isEmployeeHost(request: NextRequest): boolean {
  return getHostname(request) === EMPLOYEE_HOST;
}

// Employee-facing path prefixes that must always live on EMPLOYEE_HOST.
// If a request for one of these arrives on any other hostname, we 301
// to my.cumminls.com so the employee dashboard + login flow only ever
// run under one origin (single cookie scope, single PWA install).
const EMPLOYEE_PATH_PREFIXES = [
  '/employee',
  '/employee-coming-soon',
  '/clock-terminal',
  '/pair',
  '/api/workforce',
  '/api/devices',
  '/api/auth/employee-pin-login',
  '/api/auth/employee-logout',
  '/api/auth/employee-session',
];

function isEmployeePath(pathname: string): boolean {
  return EMPLOYEE_PATH_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(p + '/')
  );
}

export async function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const onEmployeeHost = isEmployeeHost(request);
  const host = getHostname(request);

  // Inverse of the host gate: employee routes hit on any other hostname
  // (e.g. the CAO admin domain) get redirected to my.cumminls.com. Skip
  // localhost / preview hosts so dev still works.
  const isLocalHost =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.endsWith('.localhost') ||
    host.endsWith('.vercel.app');
  if (!onEmployeeHost && !isLocalHost && isEmployeePath(pathname)) {
    const target = new URL(`https://${EMPLOYEE_HOST}${pathname}${search}`);
    return NextResponse.redirect(target, 308);
  }

  // Hostname gate: my.cumminls.com may only serve employee routes.
  // Static assets pass through; the root redirects to /employee; anything
  // else is rejected with 404 so admin surfaces are not enumerable.
  if (onEmployeeHost) {
    const isAsset =
      pathname.startsWith('/_next') ||
      pathname.startsWith('/favicon') ||
      pathname.startsWith('/images/') ||
      pathname.startsWith('/brand-kit/') ||
      pathname === '/logo.png' ||
      pathname === '/robots.txt' ||
      pathname === '/sitemap.xml';

    if (pathname === '/') {
      return NextResponse.redirect(new URL('/employee', request.url));
    }

    const allowed =
      isAsset ||
      EMPLOYEE_HOST_ALLOWED_PREFIXES.some(
        (p) => pathname === p || pathname.startsWith(p + '/')
      );

    if (!allowed) {
      return new NextResponse('Not Found', { status: 404 });
    }
  }

  // Allow public paths and static assets
  if (
    publicPaths.some((p) => pathname.startsWith(p)) ||
    pathname.startsWith('/_next') ||
    pathname.startsWith('/favicon') ||
    pathname.startsWith('/images/') ||
    pathname.startsWith('/brand-kit/') ||
    pathname === '/logo.png' ||
    pathname === '/manifest.webmanifest'
  ) {
    return NextResponse.next();
  }

  // Two parallel sessions: employee (PIN) for /employee/* + the personal
  // employee API, and staff (username+password) for everything else. They
  // live in separate cookies so a manager can be signed into both at once.
  const isEmployeeRoute =
    pathname.startsWith('/employee') ||
    pathname.startsWith('/api/workforce/me');
  // Some workforce APIs serve both portals (time-off, clock, schedules,
  // briefings, etc.) — accept either cookie there and let the handler pick.
  const isSharedWorkforceRoute = pathname.startsWith('/api/workforce/');

  const empToken = request.cookies.get(EMPLOYEE_COOKIE_NAME)?.value;
  const staffToken = request.cookies.get(COOKIE_NAME)?.value;
  const empSession = empToken ? await parseSessionToken(empToken) : null;
  const staffSession = staffToken ? await parseSessionToken(staffToken) : null;

  let session = isEmployeeRoute ? empSession : staffSession;

  // For shared workforce APIs, fall through to whichever cookie is present
  // (employee preferred, then staff) so the handler always sees a session.
  if (!session && isSharedWorkforceRoute) {
    session = empSession ?? staffSession;
  }

  // Defensive: ignore role/cookie mismatches. A staff cookie carrying an
  // employee-role session is stale (from before the cookie split) and should
  // not grant access to staff-only routes. Shared workforce routes skip this
  // check since they're allowed to be hit by either kind of session.
  if (session && !isSharedWorkforceRoute) {
    const wrongRole = isEmployeeRoute
      ? session.role !== 'employee'
      : session.role === 'employee';
    if (wrongRole) session = null;
  }

  // Not authenticated → redirect to the matching login screen. /admin-portal
  // pages get their own branded login; everything else uses the generic one.
  if (!session) {
    let loginPath: string;
    if (isEmployeeRoute) {
      loginPath = '/employee/login';
    } else if (pathname.startsWith('/admin-portal')) {
      loginPath = `/admin-portal/login?next=${encodeURIComponent(pathname)}`;
    } else {
      loginPath = '/login';
    }
    return NextResponse.redirect(new URL(loginPath, request.url));
  }

  // Root path → redirect to role-appropriate home
  if (pathname === '/') {
    return NextResponse.redirect(new URL(roleHome[session.role as Role] || '/command-center', request.url));
  }

  // Owner has access to everything
  if (session.role === 'owner') {
    return NextResponse.next();
  }

  const role = session.role as Role;

  // Shared workforce APIs (/api/workforce/*) gate access at the handler
  // level — each route inspects employee vs. staff sessions and decides
  // what's allowed. The middleware allowlist below would otherwise
  // redirect an employee session to /employee whenever the staff cookie
  // isn't present (e.g. mobile Safari clearing ITP cookies), turning
  // every API call into an HTML page that JSON.parse can't read.
  if (isSharedWorkforceRoute) {
    return NextResponse.next();
  }

  // Check top-level route access
  const allowedRoutes = roleRoutes[role] || [];
  const isAllowed = allowedRoutes.some((route) => pathname.startsWith(route));

  if (!isAllowed) {
    return NextResponse.redirect(new URL(roleHome[role] || '/command-center', request.url));
  }

  // For command-center sub-pages, enforce per-role page restrictions
  if (pathname.startsWith('/command-center/')) {
    const allowedPages = roleCommandPages[role];
    if (allowedPages !== null) {
      const pageAllowed = allowedPages.some((p) => pathname === p || pathname.startsWith(p + '/'));
      if (!pageAllowed) {
        return NextResponse.redirect(new URL(roleHome[role] || '/command-center', request.url));
      }
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    // Match all paths except static files
    '/((?!_next/static|_next/image|favicon.ico).*)',
  ],
};
