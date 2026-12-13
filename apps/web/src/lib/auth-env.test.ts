import { describe, expect, it, vi } from 'vitest';
import { authEnvProblems, createAuthEnvWarner } from './auth-env';

// bcrypt of a throwaway value; public, protects nothing.
const HASH = '$2b$12$Nt/LbLnBWQJuMPOMM4QRgOMpHdn.V79qEVIHkPa1FSmbaG/fVtBmy';
const GOOD = {
  AUTH_SECRET: 's3cret-value',
  ADMIN_EMAIL: 'a@example.com',
  ADMIN_PASSWORD_HASH: HASH,
};

describe('authEnvProblems', () => {
  it('accepts a complete configuration', () => {
    expect(authEnvProblems(GOOD)).toEqual([]);
    expect(authEnvProblems({ ...GOOD, ADMIN_PASSWORD_HASH: HASH.replace('$2b$', '$2y$') })).toEqual(
      [],
    );
  });

  it('names each missing key', () => {
    expect(authEnvProblems({})).toEqual([
      'AUTH_SECRET is not set',
      'ADMIN_EMAIL is not set',
      'ADMIN_PASSWORD_HASH is not set',
    ]);
    expect(authEnvProblems({ ...GOOD, AUTH_SECRET: '  ' })).toEqual(['AUTH_SECRET is not set']);
  });

  it.each([
    ['a plain password', 'hunter2'],
    ['a hash mangled by shell expansion', '.cXsZ7GZ2LFFXzYnbB/0aABc'],
    ['a truncated hash', HASH.slice(0, 59)],
    ['an unsupported prefix', HASH.replace('$2b$', '$2x$')],
  ])('flags %s', (_label, value) => {
    const problems = authEnvProblems({ ...GOOD, ADMIN_PASSWORD_HASH: value });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/not a bcrypt hash/);
  });

  it('never includes the values', () => {
    const text = authEnvProblems({ ...GOOD, ADMIN_PASSWORD_HASH: 'plain-secret-pw' }).join(' ');
    expect(text).not.toContain('plain-secret-pw');
    expect(text).not.toContain(GOOD.AUTH_SECRET);
  });
});

describe('createAuthEnvWarner', () => {
  it('warns once per process, and not at all when configured', () => {
    const warn = createAuthEnvWarner();
    const logger = { warn: vi.fn() };
    expect(warn(GOOD, logger)).toBe(false);
    expect(warn({ ...GOOD, AUTH_SECRET: '' }, logger)).toBe(true);
    expect(warn({}, logger)).toBe(false);
    expect(logger.warn).toHaveBeenCalledOnce();
    expect(logger.warn).toHaveBeenCalledWith(
      { problems: ['AUTH_SECRET is not set'] },
      expect.stringMatching(/Invalid email or password/),
    );
  });
});
