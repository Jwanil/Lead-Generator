import { NextResponse, type NextRequest } from 'next/server';
import { getToken } from 'next-auth/jwt';

// Read-only route protection for the proxy. Deliberately NOT the Auth.js `auth` wrapper: that
// wrapper copies the Set-Cookie of its session refresh onto every matched response, so any
// request still in flight when the user signs out re-issues authjs.session-token and
// resurrects the session. This only verifies the cookie and never writes one.
// Edge-safe: next-auth/jwt is jose-only, no DB or bcrypt.
const SESSION_COOKIES = ['__Secure-authjs.session-token', 'authjs.session-token'] as const;

export async function hasValidSession(req: NextRequest, secret: string | undefined) {
  if (!secret) return false;
  // The cookie name doubles as the JWT salt, so a token only verifies under the name it was
  // issued with. Try both prefixes; Auth.js picks one by protocol.
  for (const cookieName of SESSION_COOKIES) {
    if (!req.cookies.has(cookieName)) continue;
    try {
      const token = await getToken({ req, secret, cookieName, salt: cookieName });
      if (token) return true;
    } catch {
      // malformed or tampered token: treat as signed out
    }
  }
  return false;
}

export async function guard(
  req: NextRequest,
  secret: string | undefined = process.env.AUTH_SECRET,
) {
  if (await hasValidSession(req, secret)) return NextResponse.next();
  const signIn = req.nextUrl.clone();
  signIn.pathname = '/sign-in';
  signIn.search = '';
  signIn.searchParams.set('callbackUrl', `${req.nextUrl.pathname}${req.nextUrl.search}`);
  return NextResponse.redirect(signIn);
}
