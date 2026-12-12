import NextAuth from 'next-auth';
import { authConfig } from './auth.config';

// Next.js 16 renamed middleware.ts to proxy.ts. Redirects unauthenticated
// requests to /sign-in. The matcher exempts only (with path boundaries, so /sign-inXYZ or
// /api/auth-foo stay protected): /sign-in[/...], /api/auth[/...], exactly /api/health,
// /_next/static[/...], /_next/image[/...] and exactly /favicon.ico. It must stay a literal
// (Next analyses it statically); proxy.test.ts exercises it.
export const { auth: proxy } = NextAuth(authConfig);
export default proxy;

export const config = {
  matcher: [
    '/((?!sign-in(?:/|$)|api/auth(?:/|$)|api/health$|_next/static(?:/|$)|_next/image(?:/|$)|favicon\\.ico$).*)',
  ],
};
