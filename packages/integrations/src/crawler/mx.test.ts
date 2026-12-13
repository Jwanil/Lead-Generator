import { describe, expect, it } from 'vitest';
import { DnsMxResolver, FakeMxResolver } from './mx';

const err = (code: string) => Object.assign(new Error(code), { code });

describe('DnsMxResolver', () => {
  it('true when there are MX records', async () => {
    const r = new DnsMxResolver({
      resolveMx: async () => [{ exchange: 'mx.sharma-dental.example' }],
    });
    expect(await r.hasMx('sharma-dental.example')).toBe(true);
  });
  it('false for an empty answer, ENOTFOUND and ENODATA', async () => {
    expect(await new DnsMxResolver({ resolveMx: async () => [] }).hasMx('a.example')).toBe(false);
    for (const code of ['ENOTFOUND', 'ENODATA']) {
      const r = new DnsMxResolver({ resolveMx: async () => Promise.reject(err(code)) });
      expect(await r.hasMx('a.example')).toBe(false);
    }
  });
  it('null on other errors', async () => {
    for (const code of ['ETIMEOUT', 'ESERVFAIL', 'ECONNREFUSED']) {
      const r = new DnsMxResolver({ resolveMx: async () => Promise.reject(err(code)) });
      expect(await r.hasMx('a.example')).toBeNull();
    }
  });
});

describe('FakeMxResolver', () => {
  it('false only for configured domains (case-insensitive)', async () => {
    const r = new FakeMxResolver({ noMx: ['dead.example'] });
    expect(await r.hasMx('Dead.example')).toBe(false);
    expect(await r.hasMx('austin-dental.example')).toBe(true);
    expect(await new FakeMxResolver().hasMx('sharma-dental.example')).toBe(true);
  });
});
