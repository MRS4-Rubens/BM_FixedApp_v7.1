import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth/server';
import { SERVER_ACTION_MAX_BODY_BYTES } from '@/config/server-action-limits.mjs';
import { isServerActionRequest } from '@/lib/auth/proxy-policy';

// REMINDER FOR FUTURE PHASES: this matcher is an explicit allowlist, not an auto-protect-everything rule. Any brand-new top-level page added under app/(app)/ or app/(admin)/ in a later phase must have its path prefix added to this array, or it will NOT be protected. This is a deliberate, documented trade-off — Neon Auth's middleware helper does not support a 'protect everything except public pages' mode. Note: tests/unit/proxy-policy.test.ts now fails CI if a top-level folder under app/(app) or app/(admin) is missing from the matcher, or if the matcher lists a prefix with no folder.
const protectRoute = auth.middleware({ loginUrl: '/login' });
const SESSION_DATA_COOKIE_PREFIX = '__Secure-neon-auth.local.session_data=';

function forwardRefreshedSessionCookie(response: NextResponse): NextResponse {
  const headers = response.headers;
  if (response.status !== 200 || headers.get('x-middleware-next') !== '1' || headers.has('location')) {
    return response;
  }

  // Neon appends Set-Cookie directly, after NextResponse has initialized its response.cookies view.
  const refreshed = headers.getSetCookie()
    .map((header) => header.split(';', 1)[0].trim())
    .findLast((cookie) => cookie.startsWith(SESSION_DATA_COOKIE_PREFIX));
  const forwardedCookie = headers.get('x-middleware-request-cookie');
  if (!refreshed || refreshed === SESSION_DATA_COOKIE_PREFIX || forwardedCookie === null) {
    return response;
  }

  // Update the existing request override and keep the SDK's other overrides and response cookies intact.
  const cookies = forwardedCookie.split(';')
    .map((cookie) => cookie.trim())
    .filter((cookie) => cookie && !cookie.startsWith(SESSION_DATA_COOKIE_PREFIX));
  headers.set('x-middleware-request-cookie', [...cookies, refreshed].join('; '));
  return response;
}

export default async function proxy(request: NextRequest) {
  // AUTH-005: only genuine Server Action POSTs skip the auth middleware (running it on them rewrites the
  // session cookie mid-response and corrupts the action response). The action itself still enforces the
  // session via createAuthenticatedAction. A spoofed `next-action` header on a page GET (or any other
  // method/content type) no longer bypasses the login redirect.
  if (isServerActionRequest(request)) {
    // Use the declared length for an early response. Next.js still enforces the streamed byte limit.
    const contentLength = request.headers.get('content-length');
    if (contentLength !== null && /^[0-9]+$/.test(contentLength) &&
        Number(contentLength) > SERVER_ACTION_MAX_BODY_BYTES) {
      return new NextResponse('Request body too large', { status: 413 });
    }
    return NextResponse.next();
  }
  const response = await protectRoute(request);
  return forwardRefreshedSessionCookie(response);
}

export const config = {
  matcher: [
    '/dashboard/:path*',
    '/invoices/:path*',
    '/credit-notes/:path*',
    '/customers/:path*',
    '/products/:path*',
    '/reports/:path*',
    '/settings/:path*',
    '/checkout/:path*',
    '/dev-boundary-test/:path*',
    '/admin/:path*',
  ],
};
