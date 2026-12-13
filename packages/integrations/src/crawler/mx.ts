/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 12 implements this */
import { NotImplementedError } from '../not-implemented';
import type { MxResolver } from './types';

export class DnsMxResolver implements MxResolver {
  constructor(
    private readonly o: { resolveMx?: (d: string) => Promise<{ exchange: string }[]> } = {},
  ) {}
  async hasMx(domain: string): Promise<boolean | null> {
    throw new NotImplementedError('DnsMxResolver.hasMx');
  }
}

export class FakeMxResolver implements MxResolver {
  constructor(private readonly o: { noMx?: string[] } = {}) {}
  async hasMx(domain: string): Promise<boolean | null> {
    throw new NotImplementedError('FakeMxResolver.hasMx');
  }
}
