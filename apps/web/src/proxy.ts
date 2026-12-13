import type { NextRequest } from 'next/server';
import { guard } from './lib/proxy-guard';

// Next.js 16 renamed middleware.ts to proxy.ts. Redirects unauthenticated
// requests to /sign-in. The matcher exempts only (with path boundaries, so /sign-inXYZ or
// /api/auth-foo stay protected): /sign-in[/...], /api/auth[/...], exactly /api/health,
// /_next/static[/...], /_next/image[/...] and exactly /favicon.ico. It must stay a literal
// (Next analyses it statically); proxy.test.ts exercises it.
//
// The check is read-only (see lib/proxy-guard.ts): the Auth.js `auth` wrapper re-issues the
// session cookie on every response, which lets in-flight requests undo a sign-out.
export function proxy(req: NextRequest) {
  return guard(req);
}
export default proxy;

export const config = {
  matcher: [
    '/((?!sign-in(?:/|$)|api/auth(?:/|$)|api/health$|_next/static(?:/|$)|_next/image(?:/|$)|favicon\\.ico$).*)',
  ],
};
