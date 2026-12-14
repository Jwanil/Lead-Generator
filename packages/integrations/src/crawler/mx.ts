import { promises as dns } from 'node:dns';
import type { MxResolver } from './types';

export class DnsMxResolver implements MxResolver {
  constructor(
    private readonly o: { resolveMx?: (d: string) => Promise<{ exchange: string }[]> } = {},
  ) {}
  async hasMx(domain: string): Promise<boolean | null> {
    const resolve = this.o.resolveMx ?? ((d: string) => dns.resolveMx(d));
    try {
      return (await resolve(domain)).length > 0;
    } catch (err) {
      const code = (err as { code?: unknown }).code;
      if (code === 'ENOTFOUND' || code === 'ENODATA') return false;
      return null;
    }
  }
}

export class FakeMxResolver implements MxResolver {
  private readonly noMx: Set<string>;
  constructor(o: { noMx?: string[] } = {}) {
    this.noMx = new Set((o.noMx ?? []).map((d) => d.toLowerCase()));
  }
  async hasMx(domain: string): Promise<boolean | null> {
    return !this.noMx.has(domain.toLowerCase());
  }
}
