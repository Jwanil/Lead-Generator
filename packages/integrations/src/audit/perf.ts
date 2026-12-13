/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 13 implements this */
import type { BudgetGuard, UsageRecorder } from '@leadgen/core/usage';
import { NotImplementedError } from '../not-implemented';
import type { CallCtx } from '../places/types';
import type { LighthouseScores, PerformanceAuditor } from './types';

export class PageSpeedAuditor implements PerformanceAuditor {
  readonly name = 'pagespeed' as const;
  constructor(
    private readonly o: {
      apiKey: string;
      usage: UsageRecorder & BudgetGuard;
      fetchImpl?: typeof fetch;
    },
  ) {}
  async audit(url: string, ctx?: CallCtx): Promise<LighthouseScores | null> {
    throw new NotImplementedError('PageSpeedAuditor.audit');
  }
}

export class LocalLighthouseAuditor implements PerformanceAuditor {
  readonly name = 'lighthouse' as const;
  constructor(
    private readonly o: {
      chromePath?: string;
      run?: (url: string) => Promise<LighthouseScores>;
    } = {},
  ) {}
  async audit(url: string, ctx?: CallCtx): Promise<LighthouseScores | null> {
    throw new NotImplementedError('LocalLighthouseAuditor.audit');
  }
}

export class FakePerformanceAuditor implements PerformanceAuditor {
  readonly name = 'fake' as const;
  /** scores keyed by host */
  constructor(private readonly o: { scores?: Record<string, LighthouseScores> } = {}) {}
  async audit(url: string, ctx?: CallCtx): Promise<LighthouseScores | null> {
    throw new NotImplementedError('FakePerformanceAuditor.audit');
  }
}
