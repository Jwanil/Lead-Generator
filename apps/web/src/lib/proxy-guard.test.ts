import { NextRequest } from 'next/server';
import { encode } from 'next-auth/jwt';
import { describe, expect, it } from 'vitest';
import { guard } from './proxy-guard';

const SECRET = 'unit-test-secret-0123456789abcdef0123456789';
const NAME = 'authjs.session-token';
const SECURE = '__Secure-authjs.session-token';

const req = (path: string, cookie?: string) =>
  new NextRequest(`http://127.0.0.1:3000${path}`, cookie ? { headers: { cookie } } : undefined);
const token = (salt: string, secret = SECRET, maxAge = 3600) =>
  encode({ token: { sub: 'u1', role: 'admin' }, secret, salt, maxAge });

describe('proxy guard', () => {
  it('passes a valid session and sets no cookies', async () => {
    const res = await guard(req('/system', `${NAME}=${await token(NAME)}`), SECRET);
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.get('x-middleware-next')).toBe('1');
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it('passes a valid __Secure- session', async () => {
    const res = await guard(req('/', `${SECURE}=${await token(SECURE)}`), SECRET);
    expect(res.headers.get('x-middleware-next')).toBe('1');
  });

  it.each([
    ['missing cookie', async () => undefined],
    ['garbage token', async () => `${NAME}=not-a-jwt`],
    [
      'wrong secret',
      async () => `${NAME}=${await token(NAME, 'another-secret-0123456789abcdef012345')}`,
    ],
    ['wrong salt', async () => `${NAME}=${await token('other-salt')}`],
    ['expired token', async () => `${NAME}=${await token(NAME, SECRET, -3600)}`],
  ])('redirects %s to /sign-in', async (_n, cookie) => {
    const res = await guard(req('/leads?x=1', await cookie()), SECRET);
    const loc = new URL(res.headers.get('location') ?? '');
    expect(res.status).toBe(307);
    expect(loc.pathname).toBe('/sign-in');
    expect(loc.searchParams.get('callbackUrl')).toBe('/leads?x=1');
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it('redirects when no secret is configured', async () => {
    const res = await guard(req('/', `${NAME}=${await token(NAME)}`), undefined);
    expect(res.status).toBe(307);
  });
});
