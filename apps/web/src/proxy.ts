import NextAuth from 'next-auth';
import { authConfig } from './auth.config';

// Next.js 16 renamed middleware.ts to proxy.ts. Redirects unauthenticated
// requests to /sign-in; the matcher skips /sign-in, /api/auth/* and static assets.
export const { auth: proxy } = NextAuth(authConfig);
export default proxy;

export const config = {
  matcher: ['/((?!sign-in|api/auth|_next/static|_next/image|favicon.ico).*)'],
};
