/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 14 implements this */
import type { z } from 'zod';
import { NotImplementedError } from '../not-implemented';
import type { LlmProvider, LlmRequest, LlmResult, LlmTask } from './types';

export class FakeLlmProvider implements LlmProvider {
  readonly name = 'fake' as const;
  constructor(
    private readonly o: {
      responders?: Partial<Record<LlmTask, (req: LlmRequest) => unknown>>;
    } = {},
  ) {}
  async run<T>(task: LlmTask, req: LlmRequest, schema: z.ZodType<T>): Promise<LlmResult<T>> {
    throw new NotImplementedError('FakeLlmProvider.run');
  }
}
