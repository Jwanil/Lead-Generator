/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 14 implements this */
import type Anthropic from '@anthropic-ai/sdk';
import type { z } from 'zod';
import type { BudgetGuard, UsageRecorder } from '@leadgen/core/usage';
import { NotImplementedError } from '../not-implemented';
import type { LlmProvider, LlmRequest, LlmResult, LlmTask } from './types';

export class ClaudeApiProvider implements LlmProvider {
  readonly name = 'claude-api' as const;
  constructor(
    private readonly o: { apiKey: string; usage: UsageRecorder & BudgetGuard; client?: Anthropic },
  ) {}
  async run<T>(task: LlmTask, req: LlmRequest, schema: z.ZodType<T>): Promise<LlmResult<T>> {
    throw new NotImplementedError('ClaudeApiProvider.run');
  }
}
