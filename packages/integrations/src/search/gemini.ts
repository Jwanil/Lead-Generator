/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 11 implements this */
import type { BudgetGuard, UsageRecorder } from '@leadgen/core/usage';
import { NotImplementedError } from '../not-implemented';
import type { CallCtx } from '../places/types';
import type { GroundingAnswer, GroundingProvider } from './types';

export class GeminiGroundingProvider implements GroundingProvider {
  constructor(
    private readonly o: {
      apiKey: string;
      model: string;
      usage: UsageRecorder & BudgetGuard;
      fetchImpl?: typeof fetch;
    },
  ) {}
  async ask(question: string, ctx?: CallCtx): Promise<GroundingAnswer> {
    throw new NotImplementedError('GeminiGroundingProvider.ask');
  }
}
