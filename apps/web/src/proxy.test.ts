import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Next requires the matcher to be a static literal (it analyses proxy.ts at build time), so read
// the literal from the source text instead of importing `config`: that also fails if it stops
// being a literal. Next compiles the matcher with path-to-regexp, which anchors it at both ends.
const source = readFileSync(new URL('./proxy.ts', import.meta.url), 'utf8');
const literal = /matcher:\s*\[\s*'((?:[^'\\]|\\.)*)'/.exec(source)?.[1];
if (!literal) throw new Error('matcher literal not found in proxy.ts');
const pattern = new RegExp(`^${literal.replace(/\\\\/g, '\\')}$`);
const protectedByProxy = (path: string) => pattern.test(path);

describe('proxy matcher', () => {
  it.each([
    '/',
    '/system',
    '/admin/queues',
    '/sign-inXYZ',
    '/api/auth-foo',
    '/api/healthz',
    '/api/health/x',
  ])('protects %s', (path) => expect(protectedByProxy(path)).toBe(true));

  it.each([
    '/sign-in',
    '/sign-in/x',
    '/api/auth/session',
    '/api/auth',
    '/api/health',
    '/_next/static/chunk.js',
    '/_next/image',
    '/favicon.ico',
  ])('exempts %s', (path) => expect(protectedByProxy(path)).toBe(false));
});
